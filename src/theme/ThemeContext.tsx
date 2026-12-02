import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DesignSystemTransitionOverlay } from '../components/DesignSystemTransitionOverlay';
import { recordProfileThemeCopy } from '../api/nsacClient';
import type { ProfileThemePayload } from '../api/types';
import {
  ADAPTIVE_LUX_STEPS,
  APERTURE_PALETTE_PRESETS,
  CUSTOM_MONET_PRESET_ID,
  detectCoursePresetFromClassCode,
  EDITORIAL_PRESET_ID,
  EDITORIAL_SEED_HEX,
  generateM3ColorTokens,
  normalizeHexColor,
  probeSystemDynamicColor,
  type AndroidDynamicColorPayload,
  type AvatarShapeVariant,
  type DesignSystemMode,
  type IconShapeVariant,
  type M3ColorTokens,
  type MonetSchemeStyle,
  type PaletteStyle,
  type ThemeMode,
} from './materialYou';
import {
  computePresetPreviewsBatchOffThread,
  generateM3TokensOffThread,
} from './monetWorkerClient';
import { addOrBumpSavedMonetPreset } from './savedPresets';
import {
  runCircularThemeTransition,
  withInstantThemeSwap,
  type CircularOrigin,
} from './viewTransition';

export { withInstantThemeSwap };

const STORAGE_KEY = 'nsac_design_system_theme_v4';
const CUSTOMIZED_THEME_KEY = 'nsac_user_customized_theme_v1';

// O(1) cache of off-thread precomputed M3 tokens from monetWorker so applying a theme
// never runs heavy HCT math synchronously on the main thread.
let precomputedCache: { key: string; tokens: M3ColorTokens } | null = null;

export function buildM3TokenCacheKey(
  seedHex: string,
  isDark: boolean,
  isAmoled: boolean,
  contrastLevel: number,
  style: PaletteStyle,
  chromaScale: number,
  hueShift: number,
  toneShift: number,
  harmonizeGrades: boolean
): string {
  return `${seedHex}|${isDark ? 1 : 0}|${isAmoled ? 1 : 0}|${contrastLevel}|${style}|${chromaScale}|${hueShift}|${toneShift}|${harmonizeGrades ? 1 : 0}`;
}

const TOKEN_CSS_NAMES: Partial<Record<keyof M3ColorTokens, string>> = {};
let lastAppliedTokens: M3ColorTokens | null = null;

function getTokenCssName(key: keyof M3ColorTokens): string {
  let cssName = TOKEN_CSS_NAMES[key];
  if (!cssName) {
    cssName = `--m3-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    TOKEN_CSS_NAMES[key] = cssName;
  }
  return cssName;
}

/** Builds an inline CSS custom-properties object (`--m3-*`) scoped to a DOM subtree without touching `:root`. */
export function buildScopedM3CssVars(tokens: M3ColorTokens): React.CSSProperties {
  const vars: Record<string, string> = {};
  const keys = Object.keys(tokens) as Array<keyof M3ColorTokens>;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    vars[getTokenCssName(key)] = tokens[key];
  }
  return vars as React.CSSProperties;
}

export function applyM3TokensToRoot(tokens: M3ColorTokens): void {
  if (typeof document === 'undefined') return;
  if (lastAppliedTokens === tokens) return;
  const root = document.documentElement;
  const prev = lastAppliedTokens;
  const keys = Object.keys(tokens) as Array<keyof M3ColorTokens>;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    const val = tokens[key];
    if (!prev || prev[key] !== val) {
      root.style.setProperty(getTokenCssName(key), val);
    }
  }
  lastAppliedTokens = tokens;
}

export function primePrecomputedM3Tokens(key: string, tokens: M3ColorTokens): void {
  precomputedCache = { key, tokens };
}

function resolveLauncherThemeKey(
  settings: Pick<AdaptiveThemeSettings, 'presetId' | 'useSystemDynamicColor'>,
  effectiveSeedHex: string,
  hasUserCustomized: boolean
): string {
  // Default fallback before user explicitly picks a theme in-app (or when following Android Monet):
  if (!hasUserCustomized || settings.useSystemDynamicColor) {
    return 'system';
  }
  if (settings.presetId === EDITORIAL_PRESET_ID) {
    return 'editorial';
  }
  switch (settings.presetId) {
    case 'cti-info':
      return 'blue';
    case 'cti-mecanica':
      return 'green';
    case 'aperture-purple':
      return 'purple';
    case 'ocean-teal':
      return 'teal';
    case 'cti-eletronica':
      return 'amber';
    case 'cinema-red':
      return 'coral';
    case 'neon-pink':
      return 'rose';
    default: {
      // Closest Monet hue family for custom color picker hexes
      const clean = effectiveSeedHex.replace('#', '');
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max - min < 0.08) return 'editorial';
      let h = 0;
      if (max === r) h = ((g - b) / (max - min)) % 6;
      else if (max === g) h = (b - r) / (max - min) + 2;
      else h = (r - g) / (max - min) + 4;
      const deg = (h * 60 + 360) % 360;
      if (deg < 22 || deg >= 342) return 'coral';
      if (deg < 68) return 'amber';
      if (deg < 165) return 'green';
      if (deg < 205) return 'teal';
      if (deg < 252) return 'blue';
      if (deg < 305) return 'purple';
      return 'rose';
    }
  }
}

export interface AdaptiveThemeSettings {
  designSystem: DesignSystemMode;
  mode: ThemeMode;
  presetId: string;
  seedHex: string;
  useSystemDynamicColor: boolean;
  autoCourseSeed: boolean;
  paletteStyle: PaletteStyle;
  contrastLevel: number;
  monetChromaScale: number;
  monetHueShift: number;
  monetToneShift: number;
  monetHarmonizeGrades: boolean;
  iconShape: IconShapeVariant;
  avatarShape: AvatarShapeVariant;
  thresholdIndex: number;
  customThresholdLux: number | null;
  simulatedSensorLux: number;
  useRealAmbientSensor: boolean;
  stayDarkAtNight: boolean;
  nightStartMinutes: number;
  nightEndMinutes: number;
  amoledInAdaptiveDark: boolean;
}

export const DEFAULT_THEME_SETTINGS: AdaptiveThemeSettings = {
  designSystem: 'default',
  mode: 'system',
  presetId: EDITORIAL_PRESET_ID,
  seedHex: EDITORIAL_SEED_HEX,
  useSystemDynamicColor: false,
  autoCourseSeed: false,
  paletteStyle: 'editorial',
  contrastLevel: 0,
  monetChromaScale: 1,
  monetHueShift: 0,
  monetToneShift: 0,
  monetHarmonizeGrades: true,
  iconShape: 'cookie6',
  avatarShape: 'circle',
  thresholdIndex: 3,
  customThresholdLux: null,
  simulatedSensorLux: 35,
  useRealAmbientSensor: true,
  stayDarkAtNight: true,
  nightStartMinutes: 21 * 60,
  nightEndMinutes: 6 * 60 + 30,
  amoledInAdaptiveDark: false,
};

export interface ActiveThemeTrial {
  ownerAccountId: number;
  ownerName: string;
  ownerAvatarUrl?: string | null;
  ownerClassCode?: string | null;
  ownerRank?: number | null;
  ownerAverage?: number | null;
  onCompare?: (() => void) | undefined;
  theme: ProfileThemePayload;
  previousSettings: AdaptiveThemeSettings;
  previousTokens?: M3ColorTokens;
  previousPolarity?: { isDark: boolean; isAmoled: boolean };
  /** True while the ProfileViewer modal is still morphing into the docked orb. */
  awaitingOrbArrival?: boolean;
}

export interface StartThemeTrialMeta {
  avatarUrl?: string | null;
  classCode?: string | null;
  rank?: number | null;
  average?: number | null;
  onCompare?: (() => void) | undefined;
  /** Precomputed tokens (e.g. from ScopedProfileTheme) to skip worker/main-thread recompute. */
  tokens?: M3ColorTokens | null;
  /** Skip ViewTransition bitmap freeze so a live DOM morph can run in parallel. */
  skipCircularTransition?: boolean;
  /** Keep the floating orb hidden until `markThemeTrialOrbArrived()` fires at morph end. */
  awaitOrbArrival?: boolean;
}

export interface CancelThemeTrialOptions {
  /** Skip ViewTransition bitmap freeze so a live reverse morph can run in parallel. */
  skipCircularTransition?: boolean;
}

export interface ThemeContextValue {
  settings: AdaptiveThemeSettings;
  isMaterialYou: boolean;
  isTransitioningDesignSystem: boolean;
  tokens: M3ColorTokens;
  effectiveSeedHex: string;
  effectiveStyle: PaletteStyle;
  systemDynamicColor: AndroidDynamicColorPayload | null;
  effectiveIsDark: boolean;
  effectiveIsAmoled: boolean;
  effectiveThresholdLux: number;
  currentLux: number;
  hasHardwareLightSensor: boolean;
  isWithinNightWindow: boolean;
  activeTrial: ActiveThemeTrial | null;
  updateSettings: (patch: Partial<AdaptiveThemeSettings>) => void;
  switchDesignSystemWithAnimation: (target: DesignSystemMode, detectedClassCode?: string | null) => void;
  applyCourseClassCode: (classCode?: string | null) => void;
  refreshSystemDynamicColor: () => void;
  startThemeTrial: (
    ownerAccountId: number,
    ownerName: string,
    theme: ProfileThemePayload,
    origin?: CircularOrigin,
    meta?: StartThemeTrialMeta
  ) => Promise<void>;
  markThemeTrialOrbArrived: () => void;
  dismissThemeTrial: () => void;
  cancelThemeTrial: (origin?: CircularOrigin, options?: CancelThemeTrialOptions) => Promise<void>;
  commitThemeTrial: (token?: string | null, origin?: CircularOrigin) => Promise<void>;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

const VALID_PALETTE_STYLES = new Set<PaletteStyle>([
  'editorial',
  'tonalSpot',
  'expressive',
  'vibrant',
  'fidelity',
  'fruitSalad',
  'rainbow',
  'content',
  'neutral',
  'monochrome',
]);

function clampNumber(val: number, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeThemeForTrial(theme: ProfileThemePayload): ProfileThemePayload {
  const seed_hex = normalizeHexColor(theme.seed_hex) ?? EDITORIAL_SEED_HEX;
  const palette_style: PaletteStyle = VALID_PALETTE_STYLES.has(theme.palette_style)
    ? theme.palette_style
    : 'fidelity';
  return {
    v: theme.v ?? 1,
    name: theme.name ? theme.name.trim().slice(0, 32) : null,
    seed_hex,
    palette_style,
    contrast_level: clampNumber(theme.contrast_level, -1, 1, 0),
    chroma_scale: clampNumber(theme.chroma_scale, 0.2, 2.0, 1),
    hue_shift: clampNumber(theme.hue_shift, -180, 180, 0),
    tone_shift: clampNumber(theme.tone_shift, -20, 20, 0),
    harmonize_grades: typeof theme.harmonize_grades === 'boolean' ? theme.harmonize_grades : true,
  };
}

function resolveEffectiveSeed(
  s: AdaptiveThemeSettings,
  systemDynamicColor: AndroidDynamicColorPayload | null
): string {
  if (s.useSystemDynamicColor && systemDynamicColor?.seedHex) {
    return systemDynamicColor.seedHex;
  }
  return s.seedHex;
}

function resolveEffectiveStyle(
  s: AdaptiveThemeSettings,
  systemDynamicColor: AndroidDynamicColorPayload | null
): PaletteStyle {
  if (s.designSystem !== 'material-you') {
    return 'editorial';
  }
  if (s.useSystemDynamicColor && systemDynamicColor?.seedHex) {
    return s.paletteStyle === 'editorial' ? 'tonalSpot' : s.paletteStyle;
  }
  if (s.presetId === EDITORIAL_PRESET_ID) {
    return 'editorial';
  }
  return s.paletteStyle === 'editorial' ? 'expressive' : s.paletteStyle;
}

function resolveEffectivePolarity(
  s: AdaptiveThemeSettings,
  systemDynamicColor: AndroidDynamicColorPayload | null,
  osPrefersDark: boolean,
  hardwareLux: number | null
): { isDark: boolean; isAmoled: boolean } {
  const thresholdLux =
    s.customThresholdLux !== null
      ? s.customThresholdLux
      : ADAPTIVE_LUX_STEPS[s.thresholdIndex]?.lux ?? 100;
  const lux = s.useRealAmbientSensor && hardwareLux !== null ? hardwareLux : s.simulatedSensorLux;
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const inNight = checkInNightWindow(nowMinutes, s.nightStartMinutes, s.nightEndMinutes);

  let isDark: boolean;
  if (s.mode === 'dark' || s.mode === 'amoled') isDark = true;
  else if (s.mode === 'light') isDark = false;
  else if (s.mode === 'system') {
    isDark =
      typeof systemDynamicColor?.isSystemDark === 'boolean'
        ? systemDynamicColor.isSystemDark
        : osPrefersDark;
  } else if (s.stayDarkAtNight && inNight) {
    isDark = true;
  } else {
    isDark = lux <= thresholdLux;
  }

  const isAmoled =
    s.mode === 'amoled' ||
    ((s.mode === 'adaptive' || s.mode === 'system') && isDark && s.amoledInAdaptiveDark);

  return { isDark, isAmoled };
}

function checkInNightWindow(nowMinutes: number, startMinutes: number, endMinutes: number): boolean {
  if (startMinutes === endMinutes) return false;
  if (startMinutes > endMinutes) {
    return nowMinutes >= startMinutes || nowMinutes < endMinutes;
  }
  return nowMinutes >= startMinutes && nowMinutes < endMinutes;
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AdaptiveThemeSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_THEME_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // Fallback to default
    }
    return DEFAULT_THEME_SETTINGS;
  });

  const [transitionTarget, setTransitionTarget] = useState<DesignSystemMode | null>(null);
  const [transitionPhase, setTransitionPhase] = useState<'entering' | 'exiting' | null>(null);
  const [transitionOverlayPreview, setTransitionOverlayPreview] = useState<{
    tokens: M3ColorTokens;
    seedHex: string;
  } | null>(null);
  const transitionTimersRef = useRef<number[]>([]);
  const [activeTrial, setActiveTrial] = useState<ActiveThemeTrial | null>(null);
  const activeTrialRef = useRef<ActiveThemeTrial | null>(null);
  const settingsRef = useRef<AdaptiveThemeSettings>(settings);
  settingsRef.current = settings;

  const [systemDynamicColor, setSystemDynamicColor] =
    useState<AndroidDynamicColorPayload | null>(() => {
      const live = probeSystemDynamicColor();
      if (live) return live;
      try {
        const cached = localStorage.getItem('n2sac_last_android_monet_v1');
        if (cached) {
          const parsed = JSON.parse(cached) as AndroidDynamicColorPayload;
          if (parsed?.seedHex) return parsed;
        }
      } catch {
        // ignore
      }
      return null;
    });

  const [osPrefersDark, setOsPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [hardwareLux, setHardwareLux] = useState<number | null>(null);
  const [hasHardwareLightSensor, setHasHardwareLightSensor] = useState(false);

  const persistAndSetDynamicColor = useCallback((payload: AndroidDynamicColorPayload) => {
    setSystemDynamicColor(payload);
    try {
      localStorage.setItem('n2sac_last_android_monet_v1', JSON.stringify(payload));
    } catch {
      // ignore
    }
  }, []);

  const refreshSystemDynamicColor = useCallback(() => {
    const detected = probeSystemDynamicColor();
    if (detected) {
      persistAndSetDynamicColor(detected);
      return;
    }
    try {
      const cached = localStorage.getItem('n2sac_last_android_monet_v1');
      if (cached) {
        const parsed = JSON.parse(cached) as AndroidDynamicColorPayload;
        if (parsed?.seedHex) setSystemDynamicColor(parsed);
      }
    } catch {
      // ignore
    }
  }, [persistAndSetDynamicColor]);

  useEffect(() => {
    refreshSystemDynamicColor();

    const onAndroidColorEvent = (evt: Event) => {
      const customEvt = evt as CustomEvent<string | AndroidDynamicColorPayload>;
      const detail = customEvt.detail;
      if (typeof detail === 'string') {
        const hex = normalizeHexColor(detail);
        if (hex) {
          persistAndSetDynamicColor({ seedHex: hex, source: 'android-aosp' });
        }
      } else if (detail && typeof detail === 'object' && detail.seedHex) {
        const hex = normalizeHexColor(detail.seedHex);
        if (hex) {
          persistAndSetDynamicColor({
            seedHex: hex,
            secondaryHex: normalizeHexColor(detail.secondaryHex) ?? undefined,
            tertiaryHex: normalizeHexColor(detail.tertiaryHex) ?? undefined,
            isSystemDark: detail.isSystemDark,
            source: 'android-aosp',
          });
          if (typeof detail.isSystemDark === 'boolean') {
            setOsPrefersDark(detail.isSystemDark);
          }
        }
      } else {
        refreshSystemDynamicColor();
      }
    };

    window.addEventListener('nsac:android-dynamic-color', onAndroidColorEvent);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const onMediaChange = (e: MediaQueryListEvent) => {
      setOsPrefersDark(e.matches);
      refreshSystemDynamicColor();
    };

    mediaQuery?.addEventListener('change', onMediaChange);

    return () => {
      window.removeEventListener('nsac:android-dynamic-color', onAndroidColorEvent);
      mediaQuery?.removeEventListener('change', onMediaChange);
    };
  }, [refreshSystemDynamicColor]);

  useEffect(() => {
    if (!settings.useRealAmbientSensor) return;
    const win = window as unknown as {
      AmbientLightSensor?: new () => {
        illuminance?: number;
        addEventListener: (evt: string, cb: () => void) => void;
        start: () => void;
        stop: () => void;
      };
    };
    if (typeof win.AmbientLightSensor !== 'function') return;

    try {
      const sensor = new win.AmbientLightSensor();
      const onReading = () => {
        if (typeof sensor.illuminance === 'number') {
          setHardwareLux(sensor.illuminance);
          setHasHardwareLightSensor(true);
        }
      };
      sensor.addEventListener('reading', onReading);
      sensor.start();
      return () => {
        try {
          sensor.stop();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }, [settings.useRealAmbientSensor]);

  useEffect(() => {
    // Live Theme Trial Mode is strictly in-memory: never persist trial settings to localStorage
    // so reloading or closing the app always returns cleanly to the user's own saved theme.
    if (activeTrial !== null) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings, activeTrial]);

  const effectiveThresholdLux = useMemo(() => {
    if (settings.customThresholdLux !== null) {
      return settings.customThresholdLux;
    }
    return ADAPTIVE_LUX_STEPS[settings.thresholdIndex]?.lux ?? 100;
  }, [settings.customThresholdLux, settings.thresholdIndex]);

  const currentLux =
    settings.useRealAmbientSensor && hardwareLux !== null
      ? hardwareLux
      : settings.simulatedSensorLux;

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const isWithinNightWindow = checkInNightWindow(
    nowMinutes,
    settings.nightStartMinutes,
    settings.nightEndMinutes
  );

  const effectiveIsDark = useMemo(() => {
    if (settings.mode === 'dark' || settings.mode === 'amoled') return true;
    if (settings.mode === 'light') return false;
    if (settings.mode === 'system') {
      if (typeof systemDynamicColor?.isSystemDark === 'boolean') {
        return systemDynamicColor.isSystemDark;
      }
      return osPrefersDark;
    }
    if (settings.stayDarkAtNight && isWithinNightWindow) {
      return true;
    }
    return currentLux <= effectiveThresholdLux;
  }, [
    settings.mode,
    settings.stayDarkAtNight,
    isWithinNightWindow,
    currentLux,
    effectiveThresholdLux,
    osPrefersDark,
    systemDynamicColor?.isSystemDark,
  ]);

  const effectiveIsAmoled =
    settings.mode === 'amoled' ||
    ((settings.mode === 'adaptive' || settings.mode === 'system') &&
      effectiveIsDark &&
      settings.amoledInAdaptiveDark);

  const isMaterialYou = settings.designSystem === 'material-you';

  const effectiveSeedHex = useMemo(() => {
    if (settings.useSystemDynamicColor && systemDynamicColor?.seedHex) {
      return systemDynamicColor.seedHex;
    }
    return settings.seedHex;
  }, [settings.useSystemDynamicColor, systemDynamicColor, settings.seedHex]);

  const effectiveStyle: PaletteStyle = useMemo(() => {
    if (!isMaterialYou) {
      return 'editorial';
    }
    if (settings.useSystemDynamicColor && systemDynamicColor?.seedHex) {
      return settings.paletteStyle === 'editorial' ? 'tonalSpot' : settings.paletteStyle;
    }
    if (settings.presetId === EDITORIAL_PRESET_ID) {
      return 'editorial';
    }
    return settings.paletteStyle === 'editorial' ? 'expressive' : settings.paletteStyle;
  }, [
    isMaterialYou,
    settings.useSystemDynamicColor,
    systemDynamicColor?.seedHex,
    settings.presetId,
    settings.paletteStyle,
  ]);

  const tokens = useMemo(() => {
    const key = buildM3TokenCacheKey(
      effectiveSeedHex,
      effectiveIsDark,
      effectiveIsAmoled,
      settings.contrastLevel,
      effectiveStyle,
      settings.monetChromaScale,
      settings.monetHueShift,
      settings.monetToneShift,
      settings.monetHarmonizeGrades
    );
    if (precomputedCache && precomputedCache.key === key) {
      return precomputedCache.tokens;
    }
    return generateM3ColorTokens(
      effectiveSeedHex,
      effectiveIsDark,
      effectiveIsAmoled,
      settings.contrastLevel,
      effectiveStyle,
      {
        chromaScale: settings.monetChromaScale,
        hueShift: settings.monetHueShift,
        toneShift: settings.monetToneShift,
        harmonizeGrades: settings.monetHarmonizeGrades,
      }
    );
  }, [
    effectiveSeedHex,
    effectiveIsDark,
    effectiveIsAmoled,
    settings.contrastLevel,
    effectiveStyle,
    settings.monetChromaScale,
    settings.monetHueShift,
    settings.monetToneShift,
    settings.monetHarmonizeGrades,
  ]);

  const tokensRef = useRef<M3ColorTokens>(tokens);
  tokensRef.current = tokens;

  // Inject CSS custom properties & design-system dataset on :root synchronously before paint
  // (deduplicated) so View Transitions (`flushSync`) always snapshot the new `--m3-*` tokens.
  useLayoutEffect(() => {
    applyM3TokensToRoot(tokens);
    const root = document.documentElement;
    const nextTheme = effectiveIsDark ? (effectiveIsAmoled ? 'amoled' : 'dark') : 'light';
    if (root.dataset.theme !== nextTheme) {
      root.dataset.theme = nextTheme;
    }
    if (root.dataset.style !== effectiveStyle) {
      root.dataset.style = effectiveStyle;
    }
    if (root.dataset.designSystem !== settings.designSystem) {
      root.dataset.designSystem = settings.designSystem;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme && metaTheme.getAttribute('content') !== tokens.background) {
      metaTheme.setAttribute('content', tokens.background);
    }
  }, [
    tokens,
    effectiveIsDark,
    effectiveIsAmoled,
    effectiveStyle,
    settings.designSystem,
  ]);

  const lastLightBarsRef = useRef<boolean | null>(null);
  const lastLauncherKeyRef = useRef<string | null>(null);

  // Sync Android native system bars & dynamic launcher icon only when relevant values actually change
  useEffect(() => {
    try {
      const androidTheme = (window as unknown as {
        NsacAndroidTheme?: {
          setLightSystemBars?: (isLight: boolean) => void;
          setAppThemeIcon?: (themeKey: string) => void;
        };
      }).NsacAndroidTheme;
      if (!androidTheme) return;

      const lightBars = !effectiveIsDark;
      if (lastLightBarsRef.current !== lightBars) {
        lastLightBarsRef.current = lightBars;
        androidTheme.setLightSystemBars?.(lightBars);
      }

      if (activeTrial !== null) return;

      const hasUserCustomized = localStorage.getItem(CUSTOMIZED_THEME_KEY) === '1';
      const launcherKey = resolveLauncherThemeKey(
        {
          presetId: settings.presetId,
          useSystemDynamicColor: settings.useSystemDynamicColor,
        },
        effectiveSeedHex,
        hasUserCustomized
      );
      if (lastLauncherKeyRef.current !== launcherKey) {
        lastLauncherKeyRef.current = launcherKey;
        androidTheme.setAppThemeIcon?.(launcherKey);
      }
    } catch {
      // ignore non-Android environments
    }
  }, [
    activeTrial,
    effectiveIsDark,
    effectiveSeedHex,
    settings.presetId,
    settings.useSystemDynamicColor,
  ]);

  const updateSettings = useCallback((patch: Partial<AdaptiveThemeSettings>) => {
    if (
      activeTrialRef.current === null &&
      (patch.designSystem !== undefined ||
        patch.presetId !== undefined ||
        patch.seedHex !== undefined ||
        patch.useSystemDynamicColor !== undefined)
    ) {
      try {
        localStorage.setItem(CUSTOMIZED_THEME_KEY, '1');
      } catch {
        // ignore storage errors
      }
    }
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    return () => {
      transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
      transitionTimersRef.current = [];
    };
  }, []);

  /**
   * Choreographed full-screen transition when switching between:
   * - `default -> material-you` (AOSP Material You morphing animation)
   * - `material-you -> default` (OpenAI Editorial geometric animation)
   */
  const switchDesignSystemWithAnimation = useCallback(
    (target: DesignSystemMode, detectedClassCode?: string | null) => {
      const curSettings = settingsRef.current;
      if (target === curSettings.designSystem && !transitionTarget) return;

      transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
      transitionTimersRef.current = [];

      const nextSettings: AdaptiveThemeSettings =
        target === 'material-you'
          ? (() => {
              const fallbackPreset =
                curSettings.presetId === EDITORIAL_PRESET_ID
                  ? detectCoursePresetFromClassCode(detectedClassCode) ??
                    APERTURE_PALETTE_PRESETS.find((p) => p.id === 'aperture-purple')!
                  : APERTURE_PALETTE_PRESETS.find((p) => p.id === curSettings.presetId) ??
                    APERTURE_PALETTE_PRESETS[1]!;

              return {
                ...curSettings,
                designSystem: 'material-you',
                presetId: fallbackPreset.id,
                seedHex: fallbackPreset.seedHex,
                paletteStyle: 'expressive',
              };
            })()
          : {
              ...curSettings,
              designSystem: 'default',
              presetId: EDITORIAL_PRESET_ID,
              seedHex: EDITORIAL_SEED_HEX,
              useSystemDynamicColor: false,
              autoCourseSeed: false,
              paletteStyle: 'editorial',
            };

      const { isDark, isAmoled } = resolveEffectivePolarity(
        nextSettings,
        systemDynamicColor,
        osPrefersDark,
        hardwareLux
      );
      const targetSeed = resolveEffectiveSeed(nextSettings, systemDynamicColor);
      const targetStyle = resolveEffectiveStyle(nextSettings, systemDynamicColor);
      const targetTokens = generateM3ColorTokens(
        targetSeed,
        isDark,
        isAmoled,
        nextSettings.contrastLevel,
        targetStyle,
        {
          chromaScale: nextSettings.monetChromaScale,
          hueShift: nextSettings.monetHueShift,
          toneShift: nextSettings.monetToneShift,
          harmonizeGrades: nextSettings.monetHarmonizeGrades,
        }
      );
      const targetKey = buildM3TokenCacheKey(
        targetSeed,
        isDark,
        isAmoled,
        nextSettings.contrastLevel,
        targetStyle,
        nextSettings.monetChromaScale,
        nextSettings.monetHueShift,
        nextSettings.monetToneShift,
        nextSettings.monetHarmonizeGrades
      );
      primePrecomputedM3Tokens(targetKey, targetTokens);

      setTransitionOverlayPreview({ tokens: targetTokens, seedHex: targetSeed });
      setTransitionTarget(target);
      setTransitionPhase('entering');

      // Apply the new design system while 100% covered by the opaque overlay (750ms,
      // after step 2's crossfade completes) using `withInstantThemeSwap` so the underlying
      // app switches in 1 clean frame with zero background flash or transition storm.
      const applyTimer = window.setTimeout(() => {
        try {
          localStorage.setItem(CUSTOMIZED_THEME_KEY, '1');
        } catch {
          // ignore storage errors
        }
        withInstantThemeSwap(() => {
          applyM3TokensToRoot(targetTokens);
          setSettings(nextSettings);
        });
      }, 750);

      const exitTimer = window.setTimeout(() => {
        setTransitionPhase('exiting');
      }, 1150);

      const doneTimer = window.setTimeout(() => {
        setTransitionTarget(null);
        setTransitionPhase(null);
        setTransitionOverlayPreview(null);
      }, 1450);

      transitionTimersRef.current = [applyTimer, exitTimer, doneTimer];
    },
    [transitionTarget, systemDynamicColor, osPrefersDark, hardwareLux]
  );

  const applyCourseClassCode = useCallback((classCode?: string | null) => {
    if (!classCode) return;
    setSettings((prev) => {
      if (!prev.autoCourseSeed) return prev;
      const preset = detectCoursePresetFromClassCode(classCode);
      if (prev.seedHex === preset.seedHex && prev.presetId === preset.id) return prev;
      return {
        ...prev,
        presetId: preset.id,
        seedHex: preset.seedHex,
        paletteStyle: prev.designSystem === 'material-you' ? 'expressive' : 'editorial',
      };
    });
  }, []);

  const startThemeTrial = useCallback(
    async (
      ownerAccountId: number,
      ownerName: string,
      rawTheme: ProfileThemePayload,
      origin?: CircularOrigin,
      meta?: StartThemeTrialMeta
    ): Promise<void> => {
      const theme = sanitizeThemeForTrial(rawTheme);
      const isEditorial = theme.palette_style === 'editorial';
      const curSettings = settingsRef.current;
      const basePrevious = activeTrialRef.current?.previousSettings ?? curSettings;

      const { isDark, isAmoled } = resolveEffectivePolarity(
        curSettings,
        systemDynamicColor,
        osPrefersDark,
        hardwareLux
      );
      const basePreviousTokens = activeTrialRef.current?.previousTokens ?? tokensRef.current;
      const basePreviousPolarity = activeTrialRef.current?.previousPolarity ?? { isDark, isAmoled };

      let nextTokens: M3ColorTokens;
      if (meta?.tokens) {
        nextTokens = meta.tokens;
      } else if (isEditorial) {
        nextTokens = generateM3ColorTokens(
          theme.seed_hex,
          isDark,
          isAmoled,
          theme.contrast_level,
          'editorial',
          {
            chromaScale: theme.chroma_scale,
            hueShift: theme.hue_shift,
            toneShift: theme.tone_shift,
            harmonizeGrades: theme.harmonize_grades,
          }
        );
      } else {
        const res = await generateM3TokensOffThread({
          seedHex: theme.seed_hex,
          isDark,
          isAmoled,
          contrastLevel: theme.contrast_level,
          style: theme.palette_style as MonetSchemeStyle,
          advanced: {
            chromaScale: theme.chroma_scale,
            hueShift: theme.hue_shift,
            toneShift: theme.tone_shift,
            harmonizeGrades: theme.harmonize_grades,
          },
        });
        nextTokens = res.tokens;
      }

      const key = buildM3TokenCacheKey(
        theme.seed_hex,
        isDark,
        isAmoled,
        theme.contrast_level,
        theme.palette_style,
        theme.chroma_scale,
        theme.hue_shift,
        theme.tone_shift,
        theme.harmonize_grades
      );
      primePrecomputedM3Tokens(key, nextTokens);

      const nextTrial: ActiveThemeTrial = {
        ownerAccountId,
        ownerName: ownerName.trim() || 'Colega',
        ownerAvatarUrl: meta?.avatarUrl ?? null,
        ownerClassCode: meta?.classCode ?? null,
        ownerRank: meta?.rank ?? null,
        ownerAverage: meta?.average ?? null,
        onCompare: meta?.onCompare,
        theme,
        previousSettings: basePrevious,
        previousTokens: basePreviousTokens,
        previousPolarity: basePreviousPolarity,
        awaitingOrbArrival: Boolean(meta?.awaitOrbArrival),
      };
      const trialSettings: AdaptiveThemeSettings = {
        ...curSettings,
        designSystem: isEditorial ? 'default' : 'material-you',
        presetId: isEditorial ? EDITORIAL_PRESET_ID : CUSTOM_MONET_PRESET_ID,
        seedHex: theme.seed_hex,
        useSystemDynamicColor: false,
        autoCourseSeed: false,
        paletteStyle: theme.palette_style,
        contrastLevel: theme.contrast_level,
        monetChromaScale: theme.chroma_scale,
        monetHueShift: theme.hue_shift,
        monetToneShift: theme.tone_shift,
        monetHarmonizeGrades: theme.harmonize_grades,
      };

      activeTrialRef.current = nextTrial;
      const commitState = () => {
        withInstantThemeSwap(() => {
          applyM3TokensToRoot(nextTokens);
          setActiveTrial(nextTrial);
          setSettings(trialSettings);
        });
      };

      if (meta?.skipCircularTransition) {
        commitState();
      } else {
        runCircularThemeTransition(origin, commitState);
      }
    },
    [hardwareLux, osPrefersDark, systemDynamicColor]
  );

  const markThemeTrialOrbArrived = useCallback(() => {
    const cur = activeTrialRef.current;
    if (!cur || !cur.awaitingOrbArrival) return;
    const updated: ActiveThemeTrial = { ...cur, awaitingOrbArrival: false };
    activeTrialRef.current = updated;
    setActiveTrial(updated);
  }, []);

  const dismissThemeTrial = useCallback(() => {
    if (activeTrialRef.current === null) return;
    activeTrialRef.current = null;
    setActiveTrial(null);
  }, []);

  const cancelThemeTrial = useCallback(
    async (origin?: CircularOrigin, options?: CancelThemeTrialOptions): Promise<void> => {
      const trial = activeTrialRef.current;
      if (!trial) return;
      const prev = trial.previousSettings;

      const { isDark, isAmoled } = resolveEffectivePolarity(
        prev,
        systemDynamicColor,
        osPrefersDark,
        hardwareLux
      );
      const prevSeed = resolveEffectiveSeed(prev, systemDynamicColor);
      const prevStyle = resolveEffectiveStyle(prev, systemDynamicColor);

      let prevTokens: M3ColorTokens;
      if (
        trial.previousTokens &&
        trial.previousPolarity &&
        trial.previousPolarity.isDark === isDark &&
        trial.previousPolarity.isAmoled === isAmoled
      ) {
        prevTokens = trial.previousTokens;
      } else if (prevStyle === 'editorial') {
        prevTokens = generateM3ColorTokens(
          prevSeed,
          isDark,
          isAmoled,
          prev.contrastLevel,
          'editorial',
          {
            chromaScale: prev.monetChromaScale,
            hueShift: prev.monetHueShift,
            toneShift: prev.monetToneShift,
            harmonizeGrades: prev.monetHarmonizeGrades,
          }
        );
      } else {
        const res = await generateM3TokensOffThread({
          seedHex: prevSeed,
          isDark,
          isAmoled,
          contrastLevel: prev.contrastLevel,
          style: prevStyle,
          advanced: {
            chromaScale: prev.monetChromaScale,
            hueShift: prev.monetHueShift,
            toneShift: prev.monetToneShift,
            harmonizeGrades: prev.monetHarmonizeGrades,
          },
        });
        prevTokens = res.tokens;
      }

      const prevKey = buildM3TokenCacheKey(
        prevSeed,
        isDark,
        isAmoled,
        prev.contrastLevel,
        prevStyle,
        prev.monetChromaScale,
        prev.monetHueShift,
        prev.monetToneShift,
        prev.monetHarmonizeGrades
      );
      primePrecomputedM3Tokens(prevKey, prevTokens);

      const restoreState = () => {
        withInstantThemeSwap(() => {
          applyM3TokensToRoot(prevTokens);
          activeTrialRef.current = null;
          setActiveTrial(null);
          setSettings(prev);
        });
      };

      if (options?.skipCircularTransition) {
        restoreState();
      } else {
        runCircularThemeTransition(origin, restoreState);
      }
    },
    [hardwareLux, osPrefersDark, systemDynamicColor]
  );

  const commitThemeTrial = useCallback(async (token?: string | null, origin?: CircularOrigin): Promise<void> => {
    const trial = activeTrialRef.current;
    if (!trial) return;

    const theme = sanitizeThemeForTrial(trial.theme);
    const isEditorial = theme.palette_style === 'editorial';
    const monetStyle: MonetSchemeStyle =
      theme.palette_style === 'editorial' ? 'fidelity' : theme.palette_style;
    const firstName = trial.ownerName.trim().split(/\s+/)[0] || 'colega';
    const presetName = (theme.name?.trim() || `Tema de ${firstName}`).slice(0, 32);

    const batchInput = [
      {
        id: 'trial',
        seedHex: theme.seed_hex,
        paletteStyle: monetStyle,
        contrastLevel: theme.contrast_level,
        monetChromaScale: theme.chroma_scale,
        monetHueShift: theme.hue_shift,
        monetToneShift: theme.tone_shift,
        monetHarmonizeGrades: theme.harmonize_grades,
      },
    ];

    const [lightMap, darkMap] = await Promise.all([
      computePresetPreviewsBatchOffThread(batchInput, false),
      computePresetPreviewsBatchOffThread(batchInput, true),
    ]);

    const saved = addOrBumpSavedMonetPreset({
      name: presetName,
      seedHex: theme.seed_hex,
      paletteStyle: monetStyle,
      contrastLevel: theme.contrast_level,
      monetChromaScale: theme.chroma_scale,
      monetHueShift: theme.hue_shift,
      monetToneShift: theme.tone_shift,
      monetHarmonizeGrades: theme.harmonize_grades,
      previewLight: lightMap.trial,
      previewDark: darkMap.trial,
    });

    try {
      localStorage.setItem(CUSTOMIZED_THEME_KEY, '1');
    } catch {
      // ignore storage errors
    }

    const finalizeCommit = () => {
      activeTrialRef.current = null;
      setActiveTrial(null);
      setSettings((prev) => ({
        ...prev,
        designSystem: isEditorial ? 'default' : 'material-you',
        presetId: isEditorial ? EDITORIAL_PRESET_ID : saved.id,
        seedHex: theme.seed_hex,
        useSystemDynamicColor: false,
        autoCourseSeed: false,
        paletteStyle: theme.palette_style,
        contrastLevel: theme.contrast_level,
        monetChromaScale: theme.chroma_scale,
        monetHueShift: theme.hue_shift,
        monetToneShift: theme.tone_shift,
        monetHarmonizeGrades: theme.harmonize_grades,
      }));
    };

    if (origin) {
      runCircularThemeTransition(origin, finalizeCommit);
    } else {
      withInstantThemeSwap(finalizeCommit);
    }

    if (token) {
      void recordProfileThemeCopy(token, trial.ownerAccountId).catch(() => {});
    }
  }, []);

  const contextValue = useMemo<ThemeContextValue>(
    () => ({
      settings,
      isMaterialYou,
      isTransitioningDesignSystem: transitionTarget !== null,
      tokens,
      effectiveSeedHex,
      effectiveStyle,
      systemDynamicColor,
      effectiveIsDark,
      effectiveIsAmoled,
      effectiveThresholdLux,
      currentLux,
      hasHardwareLightSensor,
      isWithinNightWindow,
      activeTrial,
      updateSettings,
      switchDesignSystemWithAnimation,
      applyCourseClassCode,
      refreshSystemDynamicColor,
      startThemeTrial,
      markThemeTrialOrbArrived,
      dismissThemeTrial,
      cancelThemeTrial,
      commitThemeTrial,
    }),
    [
      settings,
      isMaterialYou,
      transitionTarget,
      tokens,
      effectiveSeedHex,
      effectiveStyle,
      systemDynamicColor,
      effectiveIsDark,
      effectiveIsAmoled,
      effectiveThresholdLux,
      currentLux,
      hasHardwareLightSensor,
      isWithinNightWindow,
      activeTrial,
      updateSettings,
      switchDesignSystemWithAnimation,
      applyCourseClassCode,
      refreshSystemDynamicColor,
      startThemeTrial,
      markThemeTrialOrbArrived,
      dismissThemeTrial,
      cancelThemeTrial,
      commitThemeTrial,
    ]
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
      <DesignSystemTransitionOverlay
        targetMode={transitionTarget}
        phase={transitionPhase}
        tokens={transitionOverlayPreview?.tokens ?? tokens}
        seedHex={transitionOverlayPreview?.seedHex ?? effectiveSeedHex}
      />
    </ThemeContext.Provider>
  );
};

export function useM3Theme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useM3Theme must be used inside ThemeProvider');
  }
  return ctx;
}


const FrozenThemeInner = React.memo<{ frozen: boolean; children: React.ReactNode }>(
  ({ children }) => <>{children}</>,
  (_prev, next) => next.frozen
);

/**
 * Freezes theme context propagation to an obscured background subtree (e.g. Boletim behind
 * Settings/MonetStudio) without unmounting it or losing scroll position. Eliminates ~200ms
 * synchronous React re-renders of hidden screens during View Transitions.
 */
export const FreezeThemeContext: React.FC<{
  frozen: boolean;
  children: React.ReactNode;
}> = ({ frozen, children }) => {
  const live = useM3Theme();
  const frozenRef = useRef<ThemeContextValue>(live);
  if (!frozen) {
    frozenRef.current = live;
  }
  return (
    <ThemeContext.Provider value={frozen ? frozenRef.current : live}>
      <FrozenThemeInner frozen={frozen}>{children}</FrozenThemeInner>
    </ThemeContext.Provider>
  );
};
