import {
  argbFromHex,
  argbFromRgb,
  hexFromArgb,
  Hct,
  DislikeAnalyzer,
  QuantizerCelebi,
  SchemeContent,
  SchemeExpressive,
  SchemeFidelity,
  SchemeFruitSalad,
  SchemeMonochrome,
  SchemeNeutral,
  SchemeRainbow,
  SchemeTonalSpot,
  SchemeVibrant,
  Score,
  TemperatureCache,
  Blend,
  sanitizeDegreesDouble,
} from '@material/material-color-utilities';

export type DesignSystemMode = 'default' | 'material-you';
export type ThemeMode = 'system' | 'adaptive' | 'dark' | 'light' | 'amoled';
export type PaletteStyle =
  | 'editorial'
  | 'tonalSpot'
  | 'expressive'
  | 'vibrant'
  | 'fidelity'
  | 'fruitSalad'
  | 'rainbow'
  | 'content'
  | 'neutral'
  | 'monochrome';
export type MonetSchemeStyle = Exclude<PaletteStyle, 'editorial'>;
export type IconShapeVariant = 'squircle' | 'cookie6' | 'clover' | 'pill' | 'pentagon' | 'random';
export type AvatarShapeVariant = 'circle' | 'squircle' | 'rounded' | 'square';

export const CUSTOM_MONET_PRESET_ID = 'custom-monet';

export interface MonetAdvancedParams {
  /** Multiplier for HCT seed chroma (0.4 .. 1.6, default 1.0). */
  chromaScale?: number;
  /** Hue rotation in HCT degrees (-60 .. +60, default 0). */
  hueShift?: number;
  /** Tonal brightness shift (-12 .. +12, default 0). */
  toneShift?: number;
  /** Whether approval/warning grade colors harmonize toward the Monet seed (default true). */
  harmonizeGrades?: boolean;
}

export interface MonetSchemeOption {
  id: MonetSchemeStyle;
  label: string;
  shortDesc: string;
}

export const MONET_SCHEME_OPTIONS: MonetSchemeOption[] = [
  { id: 'expressive', label: 'Expressivo', shortDesc: 'Tríades ousadas e vibrantes' },
  { id: 'tonalSpot', label: 'Equilibrado', shortDesc: 'Padrão Android Monet suave' },
  { id: 'vibrant', label: 'Vibrante', shortDesc: 'Saturação máxima nos destaques' },
  { id: 'fidelity', label: 'Fidelidade', shortDesc: 'Preserva exatamente a sua cor' },
  { id: 'fruitSalad', label: 'Salada de Frutas', shortDesc: 'Matizes divertidos e contrastados' },
  { id: 'rainbow', label: 'Arco-Íris', shortDesc: 'Fundos neutros com acentos vivos' },
  { id: 'content', label: 'Conteúdo', shortDesc: 'Inspirado em capas e fotos reais' },
  { id: 'neutral', label: 'Neutro', shortDesc: 'Baixa saturação, elegante e calmo' },
  { id: 'monochrome', label: 'Monocromático', shortDesc: 'Escala pura em tons de cinza' },
];

export function resolveAvatarRadius(shape: AvatarShapeVariant | undefined, size: number): string {
  switch (shape) {
    case 'squircle':
      return `${Math.round(size * 0.34)}px`;
    case 'rounded':
      return `${Math.round(size * 0.24)}px`;
    case 'square':
      return `${Math.max(4, Math.round(size * 0.1))}px`;
    case 'circle':
    default:
      return '50%';
  }
}

export const EDITORIAL_PRESET_ID = 'editorial-default';
export const EDITORIAL_SEED_HEX = '#10A37F';

export interface AndroidDynamicColorPayload {
  seedHex: string;
  secondaryHex?: string;
  tertiaryHex?: string;
  isSystemDark?: boolean;
  source?: 'android-aosp' | 'css-accent';
}

declare global {
  interface Window {
    __NSAC_ANDROID_DYNAMIC_COLOR__?: string | AndroidDynamicColorPayload;
  }
}

export interface AperturePalettePreset {
  id: string;
  label: string;
  courseTag?: string;
  seedHex: string;
  primaryPreview: string;
  secondaryPreview: string;
  tertiaryPreview: string;
  isEditorial?: boolean;
}

export const APERTURE_PALETTE_PRESETS: AperturePalettePreset[] = [
  {
    id: EDITORIAL_PRESET_ID,
    label: 'Padrão',
    courseTag: 'Editorial',
    seedHex: EDITORIAL_SEED_HEX,
    primaryPreview: '#10A37F',
    secondaryPreview: '#0E2E26',
    tertiaryPreview: '#D1F4E8',
    isEditorial: true,
  },
  {
    id: 'cti-info',
    label: 'Azul Informática',
    courseTag: 'INI / INF',
    seedHex: '#3B82F6',
    primaryPreview: '#3B82F6',
    secondaryPreview: '#60A5FA',
    tertiaryPreview: '#93C5FD',
  },
  {
    id: 'cti-eletronica',
    label: 'Âmbar Eletrônica',
    courseTag: 'ELI / ELE',
    seedHex: '#F59E0B',
    primaryPreview: '#F59E0B',
    secondaryPreview: '#FBBF24',
    tertiaryPreview: '#FDE68A',
  },
  {
    id: 'cti-mecanica',
    label: 'Verde Mecânica',
    courseTag: 'MEI / MEC',
    seedHex: '#22C55E',
    primaryPreview: '#22C55E',
    secondaryPreview: '#4ADE80',
    tertiaryPreview: '#86EFAC',
  },
  {
    id: 'aperture-purple',
    label: 'Violeta',
    courseTag: 'Clássico',
    seedHex: '#7C4DFF',
    primaryPreview: '#7C4DFF',
    secondaryPreview: '#A78BFA',
    tertiaryPreview: '#DDD6FE',
  },
  {
    id: 'ocean-teal',
    label: 'Ciano Oceano',
    seedHex: '#06B6D4',
    primaryPreview: '#06B6D4',
    secondaryPreview: '#22D3EE',
    tertiaryPreview: '#A5F3FC',
  },
  {
    id: 'cinema-red',
    label: 'Coral',
    seedHex: '#EF4444',
    primaryPreview: '#EF4444',
    secondaryPreview: '#F87171',
    tertiaryPreview: '#FCA5A5',
  },
  {
    id: 'neon-pink',
    label: 'Rosa',
    seedHex: '#EC4899',
    primaryPreview: '#EC4899',
    secondaryPreview: '#F472B6',
    tertiaryPreview: '#FBCFE8',
  },
];

export interface AdaptiveLuxStep {
  id: string;
  label: string;
  lux: number;
  description: string;
}

export const ADAPTIVE_LUX_STEPS: AdaptiveLuxStep[] = [
  { id: 'DARK', label: 'Escuridão Total', lux: 0, description: '0 lx • Quarto escuro' },
  { id: 'DIM', label: 'Penumbra', lux: 1, description: '1 lx • Luz noturna mínima' },
  { id: 'SOFT', label: 'Luz Suave', lux: 10, description: '10 lx • Ambiente interno noturno' },
  { id: 'BRIGHT', label: 'Iluminado', lux: 100, description: '100 lx • Sala de aula / Laboratório CTI' },
  { id: 'DAYLIGHT', label: 'Luz do Dia', lux: 1000, description: '1.000 lx • Pátio coberto / Janela' },
  { id: 'SUNLIGHT', label: 'Sol Direto', lux: 10000, description: '10.000 lx • Área externa UNESP' },
];

export interface M3ColorTokens {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  inversePrimary: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  background: string;
  onBackground: string;
  surface: string;
  onSurface: string;
  surfaceVariant: string;
  onSurfaceVariant: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  outline: string;
  outlineVariant: string;
  gradeSuccess: string;
  onGradeSuccess: string;
  gradeSuccessContainer: string;
  onGradeSuccessContainer: string;
  gradeWarning: string;
  onGradeWarning: string;
  gradeWarningContainer: string;
  onGradeWarningContainer: string;
  mixedContainer: string;
  onMixedContainer: string;
}

export function normalizeHexColor(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Number(rgbMatch[1])));
    const g = Math.max(0, Math.min(255, Number(rgbMatch[2])));
    const b = Math.max(0, Math.min(255, Number(rgbMatch[3])));
    const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }
  return null;
}

/** Appends a 2-digit hex alpha channel (`0..1`) to a 6-digit `#RRGGBB` color for translucent glass borders. */
export function hexWithAlpha(hex: string, alpha: number): string {
  const clean = normalizeHexColor(hex);
  if (!clean) return hex;
  const byte = Math.max(0, Math.min(255, Math.round(alpha * 255)));
  return `${clean}${byte.toString(16).padStart(2, '0').toUpperCase()}`;
}

/**
 * Probes Android AOSP / System Dynamic Color from:
 * 1. Native Android 12+ (API 31+) bridge (`window.__NSAC_ANDROID_DYNAMIC_COLOR__` injected from `android.R.color.system_accent1_500`)
 * 2. CSS `AccentColor` system keyword exposed by the OS / Chromium WebView
 */
export function probeSystemDynamicColor(): AndroidDynamicColorPayload | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  // 1a. Synchronous native Android 12+ bridge pull (avoids cold-start evaluateJavascript race).
  try {
    const nativeThemeBridge = (window as unknown as {
      NsacAndroidTheme?: { getSystemDynamicColorJson?: () => string };
    }).NsacAndroidTheme;
    if (nativeThemeBridge && typeof nativeThemeBridge.getSystemDynamicColorJson === 'function') {
      const rawJson = nativeThemeBridge.getSystemDynamicColorJson();
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as AndroidDynamicColorPayload;
        const hex = normalizeHexColor(parsed?.seedHex);
        if (hex) {
          return {
            seedHex: hex,
            secondaryHex: normalizeHexColor(parsed.secondaryHex) ?? undefined,
            tertiaryHex: normalizeHexColor(parsed.tertiaryHex) ?? undefined,
            isSystemDark: parsed.isSystemDark,
            source: 'android-aosp',
          };
        }
      }
    }
  } catch {
    // Fall through to pushed global or CSS AccentColor.
  }

  // 1b. Pushed native bridge global (`window.__NSAC_ANDROID_DYNAMIC_COLOR__`).
  const nativeBridge = window.__NSAC_ANDROID_DYNAMIC_COLOR__;
  if (nativeBridge) {
    if (typeof nativeBridge === 'string') {
      const hex = normalizeHexColor(nativeBridge);
      if (hex) {
        return { seedHex: hex, source: 'android-aosp' };
      }
    } else if (typeof nativeBridge === 'object' && nativeBridge.seedHex) {
      const hex = normalizeHexColor(nativeBridge.seedHex);
      if (hex) {
        return {
          seedHex: hex,
          secondaryHex: normalizeHexColor(nativeBridge.secondaryHex) ?? undefined,
          tertiaryHex: normalizeHexColor(nativeBridge.tertiaryHex) ?? undefined,
          isSystemDark: nativeBridge.isSystemDark,
          source: 'android-aosp',
        };
      }
    }
  }

  try {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
      if (!CSS.supports('color', 'AccentColor')) return null;
    }
    const probe = document.createElement('div');
    probe.style.position = 'fixed';
    probe.style.left = '-9999px';
    probe.style.top = '-9999px';
    probe.style.width = '1px';
    probe.style.height = '1px';
    probe.style.pointerEvents = 'none';
    probe.style.backgroundColor = 'rgb(1, 2, 3)';
    probe.style.backgroundColor = 'AccentColor';
    document.body.appendChild(probe);
    const computed = window.getComputedStyle(probe).backgroundColor;
    document.body.removeChild(probe);

    if (computed && computed !== 'rgb(1, 2, 3)' && computed !== 'rgba(0, 0, 0, 0)') {
      const hex = normalizeHexColor(computed);
      if (hex) {
        return { seedHex: hex, source: 'css-accent' };
      }
    }
  } catch {
    // ignore DOM probe error
  }

  return null;
}

export function detectCoursePresetFromClassCode(classCode?: string | null): AperturePalettePreset {
  const normalized = (classCode ?? '').trim().toUpperCase();
  if (normalized.startsWith('ELI') || normalized.startsWith('ELE')) {
    return APERTURE_PALETTE_PRESETS.find((p) => p.id === 'cti-eletronica') ?? APERTURE_PALETTE_PRESETS[0]!;
  }
  if (normalized.startsWith('MEI') || normalized.startsWith('MEC')) {
    return APERTURE_PALETTE_PRESETS.find((p) => p.id === 'cti-mecanica') ?? APERTURE_PALETTE_PRESETS[0]!;
  }
  if (normalized.startsWith('INI') || normalized.startsWith('INF')) {
    return APERTURE_PALETTE_PRESETS.find((p) => p.id === 'cti-info') ?? APERTURE_PALETTE_PRESETS[0]!;
  }
  return APERTURE_PALETTE_PRESETS[0]!;
}

/**
 * Generates exact OpenAI Design System (`nexu-io/open-design/design-systems/openai`)
 * monochrome neutral surfaces + hairline borders + `#10a37f` Teal accent + `#0d0d0d` Ink Black,
 * mapped seamlessly onto all 34 Material 3 tokens so spring physics & components remain 100% alive.
 */
export function generateEditorialColorTokens(
  isDark: boolean,
  isAmoled: boolean,
  contrastLevel: number = 0,
  seedHex: string = EDITORIAL_SEED_HEX
): M3ColorTokens {
  const highContrast = contrastLevel >= 0.4;
  const accentHex = normalizeHexColor(seedHex) ?? EDITORIAL_SEED_HEX;
  let accentArgb: number;
  try {
    accentArgb = argbFromHex(accentHex);
  } catch {
    accentArgb = argbFromHex(EDITORIAL_SEED_HEX);
  }
  const accentHct = Hct.fromInt(accentArgb);
  const hctTone = (targetTone: number, minChroma = 36) =>
    hexFromArgb(Hct.from(accentHct.hue, Math.max(minChroma, accentHct.chroma), targetTone).toInt());

  const isDefaultTeal = accentHex.toUpperCase() === EDITORIAL_SEED_HEX;
  const darkPrimary = isDefaultTeal ? '#10A37F' : hctTone(72);
  const darkPrimaryContainer = isDefaultTeal ? '#0E2E26' : hctTone(22, 24);
  const darkOnPrimaryContainer = isDefaultTeal ? '#D1F4E8' : hctTone(90, 24);

  const lightAccent = isDefaultTeal ? '#10A37F' : hctTone(40);
  const lightPrimaryContainer = isDefaultTeal ? '#E8F5F0' : hctTone(92, 20);
  const lightOnPrimaryContainer = isDefaultTeal ? '#0A7A5E' : hctTone(22, 28);

  if (isDark) {
    return {
      primary: darkPrimary,
      onPrimary: isDefaultTeal ? '#FFFFFF' : '#0D0D0D',
      primaryContainer: darkPrimaryContainer,
      onPrimaryContainer: darkOnPrimaryContainer,
      inversePrimary: lightAccent,
      secondary: '#ECECEC',
      onSecondary: '#0D0D0D',
      secondaryContainer: '#212121',
      onSecondaryContainer: '#F5F5F5',
      tertiary: '#A3A3A3',
      onTertiary: '#0D0D0D',
      tertiaryContainer: '#262626',
      onTertiaryContainer: '#ECECEC',
      error: '#F87171',
      onError: '#2D090A',
      errorContainer: '#3B1214',
      onErrorContainer: '#FECACA',
      background: isAmoled ? '#000000' : '#0D0D0D',
      onBackground: '#F5F5F5',
      surface: isAmoled ? '#000000' : '#0D0D0D',
      onSurface: '#F5F5F5',
      surfaceVariant: isAmoled ? '#050505' : '#212121',
      onSurfaceVariant: highContrast ? '#D4D4D4' : '#A3A3A3',
      surfaceDim: isAmoled ? '#000000' : '#0A0A0A',
      surfaceBright: isAmoled ? '#0A0A0A' : '#1E1E1E',
      surfaceContainerLowest: isAmoled ? '#000000' : '#0A0A0A',
      surfaceContainerLow: isAmoled ? '#000000' : '#141414',
      surfaceContainer: isAmoled ? '#000000' : '#171717',
      surfaceContainerHigh: isAmoled ? '#030303' : '#1E1E1E',
      surfaceContainerHighest: isAmoled ? '#0D0D0D' : '#262626',
      outline: highContrast ? '#FFFFFF47' : '#FFFFFF33',
      outlineVariant: highContrast ? '#FFFFFF2E' : isAmoled ? '#FFFFFF1F' : '#FFFFFF1A',
      gradeSuccess: darkPrimary,
      onGradeSuccess: '#FFFFFF',
      gradeSuccessContainer: darkPrimaryContainer,
      onGradeSuccessContainer: darkOnPrimaryContainer,
      gradeWarning: '#F5A623',
      onGradeWarning: '#291800',
      gradeWarningContainer: '#382405',
      onGradeWarningContainer: '#FDE68A',
      mixedContainer: isAmoled ? '#000000' : '#1A1A1A',
      onMixedContainer: '#F5F5F5',
    };
  }

  return {
    primary: '#0D0D0D',
    onPrimary: '#FFFFFF',
    primaryContainer: lightPrimaryContainer,
    onPrimaryContainer: lightOnPrimaryContainer,
    inversePrimary: lightAccent,
    secondary: lightAccent,
    onSecondary: '#FFFFFF',
    secondaryContainer: '#ECECEC',
    onSecondaryContainer: '#0D0D0D',
    tertiary: '#3C3C3C',
    onTertiary: '#FFFFFF',
    tertiaryContainer: '#F5F5F5',
    onTertiaryContainer: '#1A1A1A',
    error: '#EF4146',
    onError: '#FFFFFF',
    errorContainer: '#FEE2E2',
    onErrorContainer: '#991B1B',
    background: '#FFFFFF',
    onBackground: '#0D0D0D',
    surface: '#FFFFFF',
    onSurface: '#0D0D0D',
    surfaceVariant: '#F5F5F5',
    onSurfaceVariant: highContrast ? '#3C3C3C' : '#6E6E6E',
    surfaceDim: '#ECECEC',
    surfaceBright: '#FFFFFF',
    surfaceContainerLowest: '#FFFFFF',
    surfaceContainerLow: '#FAFAFA',
    surfaceContainer: '#F5F5F5',
    surfaceContainerHigh: '#FFFFFF',
    surfaceContainerHighest: '#ECECEC',
    outline: highContrast ? '#0D0D0D4D' : '#0D0D0D36',
    outlineVariant: highContrast ? '#0D0D0D2B' : '#0D0D0D1A',
    gradeSuccess: lightAccent,
    onGradeSuccess: '#FFFFFF',
    gradeSuccessContainer: lightPrimaryContainer,
    onGradeSuccessContainer: lightOnPrimaryContainer,
    gradeWarning: '#D97706',
    onGradeWarning: '#FFFFFF',
    gradeWarningContainer: '#FEF3C7',
    onGradeWarningContainer: '#92400E',
    mixedContainer: '#FAFAFA',
    onMixedContainer: '#1A1A1A',
  };
}

export function generateM3ColorTokens(
  seedHex: string,
  isDark: boolean,
  isAmoled: boolean,
  contrastLevel: number = 0,
  style: PaletteStyle = 'editorial',
  advanced?: MonetAdvancedParams
): M3ColorTokens {
  if (style === 'editorial') {
    return generateEditorialColorTokens(isDark, isAmoled, contrastLevel, seedHex);
  }

  let seedArgb: number;
  try {
    seedArgb = argbFromHex(seedHex);
  } catch {
    seedArgb = argbFromHex('#7C4DFF');
  }

  const rawHct = Hct.fromInt(seedArgb);
  const chromaScale = Math.max(0.4, Math.min(1.6, advanced?.chromaScale ?? 1));
  const hueShift = Math.max(-60, Math.min(60, advanced?.hueShift ?? 0));
  const toneShift = Math.max(-12, Math.min(12, advanced?.toneShift ?? 0));
  const harmonizeGrades = advanced?.harmonizeGrades ?? true;

  const sourceHct =
    chromaScale !== 1 || hueShift !== 0
      ? Hct.from(
          sanitizeDegreesDouble(rawHct.hue + hueShift),
          Math.max(4, Math.min(120, rawHct.chroma * chromaScale)),
          rawHct.tone
        )
      : rawHct;
  const effectiveSeedArgb = sourceHct.toInt();
  const clampedContrast = Math.max(-1, Math.min(1, contrastLevel));

  const scheme = (() => {
    switch (style) {
      case 'vibrant':
        return new SchemeVibrant(sourceHct, isDark, clampedContrast);
      case 'expressive':
        return new SchemeExpressive(sourceHct, isDark, clampedContrast);
      case 'fidelity':
        return new SchemeFidelity(sourceHct, isDark, clampedContrast);
      case 'fruitSalad':
        return new SchemeFruitSalad(sourceHct, isDark, clampedContrast);
      case 'rainbow':
        return new SchemeRainbow(sourceHct, isDark, clampedContrast);
      case 'content':
        return new SchemeContent(sourceHct, isDark, clampedContrast);
      case 'neutral':
        return new SchemeNeutral(sourceHct, isDark, clampedContrast);
      case 'monochrome':
        return new SchemeMonochrome(sourceHct, isDark, clampedContrast);
      case 'tonalSpot':
      default:
        return new SchemeTonalSpot(sourceHct, isDark, clampedContrast);
    }
  })();

  const p = scheme.primaryPalette;
  const s = scheme.secondaryPalette;
  const t = scheme.tertiaryPalette;
  const n = scheme.neutralPalette;
  const nv = scheme.neutralVariantPalette;
  const e = scheme.errorPalette;

  const rawGreenArgb = argbFromHex('#22C55E');
  const rawAmberArgb = argbFromHex('#F59E0B');
  const harmonizedGreen = Hct.fromInt(
    harmonizeGrades ? Blend.harmonize(rawGreenArgb, effectiveSeedArgb) : rawGreenArgb
  );
  const harmonizedAmber = Hct.fromInt(
    harmonizeGrades ? Blend.harmonize(rawAmberArgb, effectiveSeedArgb) : rawAmberArgb
  );

  const tone = (
    palette: { hue: number; chroma: number; tone: (t: number) => number },
    value: number,
    scaleChroma = true
  ) => {
    const tVal = Math.max(0, Math.min(100, Math.round(value + toneShift)));
    if (scaleChroma && chromaScale !== 1) {
      const cVal = Math.max(0, Math.min(120, palette.chroma * chromaScale));
      return hexFromArgb(Hct.from(palette.hue, cVal, tVal).toInt());
    }
    return hexFromArgb(palette.tone(tVal));
  };

  const hctTone = (hct: Hct, targetTone: number) =>
    hexFromArgb(Hct.from(hct.hue, Math.max(28, hct.chroma), targetTone).toInt());

  const cShift = Math.round(clampedContrast * 8);

  if (isDark) {
    return {
      primary: tone(p, 80 + cShift),
      onPrimary: tone(p, 20 - cShift),
      primaryContainer: tone(p, 30),
      onPrimaryContainer: tone(p, 90),
      inversePrimary: tone(p, 40),
      secondary: tone(s, 80 + cShift),
      onSecondary: tone(s, 20 - cShift),
      secondaryContainer: tone(s, 30),
      onSecondaryContainer: tone(s, 90),
      tertiary: tone(t, 80 + cShift),
      onTertiary: tone(t, 20 - cShift),
      tertiaryContainer: tone(t, 30),
      onTertiaryContainer: tone(t, 90),
      error: tone(e, 80),
      onError: tone(e, 20),
      errorContainer: tone(e, 30),
      onErrorContainer: tone(e, 90),
      background: isAmoled ? '#000000' : tone(n, 6),
      onBackground: tone(n, 92),
      surface: isAmoled ? '#000000' : tone(n, 6),
      onSurface: tone(n, 93),
      surfaceVariant: isAmoled ? '#050505' : tone(nv, 30),
      onSurfaceVariant: tone(nv, 82),
      surfaceDim: isAmoled ? '#000000' : tone(n, 6),
      surfaceBright: isAmoled ? '#0A0A0A' : tone(n, 24),
      surfaceContainerLowest: isAmoled ? '#000000' : tone(n, 4),
      surfaceContainerLow: isAmoled ? '#000000' : tone(n, 10),
      surfaceContainer: isAmoled ? '#000000' : tone(n, 12),
      surfaceContainerHigh: isAmoled ? '#030303' : tone(n, 17),
      surfaceContainerHighest: isAmoled ? '#0D0D0D' : tone(n, 22),
      outline: hexWithAlpha(tone(n, 92), isAmoled ? 0.30 : 0.28),
      outlineVariant: hexWithAlpha(tone(n, 92), isAmoled ? 0.16 : 0.14),
      gradeSuccess: hctTone(harmonizedGreen, 82),
      onGradeSuccess: hctTone(harmonizedGreen, 18),
      gradeSuccessContainer: hctTone(harmonizedGreen, 26),
      onGradeSuccessContainer: hctTone(harmonizedGreen, 92),
      gradeWarning: hctTone(harmonizedAmber, 82),
      onGradeWarning: hctTone(harmonizedAmber, 20),
      gradeWarningContainer: hctTone(harmonizedAmber, 28),
      onGradeWarningContainer: hctTone(harmonizedAmber, 92),
      mixedContainer: isAmoled ? '#000000' : tone(p, 24),
      onMixedContainer: tone(p, 92),
    };
  }

  return {
    primary: tone(p, 40 - cShift),
    onPrimary: '#FFFFFF',
    primaryContainer: tone(p, 90),
    onPrimaryContainer: tone(p, 12),
    inversePrimary: tone(p, 80),
    secondary: tone(s, 40 - cShift),
    onSecondary: '#FFFFFF',
    secondaryContainer: tone(s, 90),
    onSecondaryContainer: tone(s, 14),
    tertiary: tone(t, 40 - cShift),
    onTertiary: '#FFFFFF',
    tertiaryContainer: tone(t, 90),
    onTertiaryContainer: tone(t, 14),
    error: tone(e, 40),
    onError: '#FFFFFF',
    errorContainer: tone(e, 90),
    onErrorContainer: tone(e, 12),
    background: tone(n, 98),
    onBackground: tone(n, 10),
    surface: tone(n, 98),
    onSurface: tone(n, 10),
    surfaceVariant: tone(nv, 90),
    onSurfaceVariant: tone(nv, 30),
    surfaceDim: tone(n, 87),
    surfaceBright: tone(n, 98),
    surfaceContainerLowest: '#FFFFFF',
    surfaceContainerLow: tone(n, 96),
    surfaceContainer: tone(n, 94),
    surfaceContainerHigh: tone(n, 92),
    surfaceContainerHighest: tone(n, 90),
    outline: hexWithAlpha(tone(n, 18), 0.28),
    outlineVariant: hexWithAlpha(tone(n, 18), 0.13),
    gradeSuccess: hctTone(harmonizedGreen, 34),
    onGradeSuccess: '#FFFFFF',
    gradeSuccessContainer: hctTone(harmonizedGreen, 90),
    onGradeSuccessContainer: hctTone(harmonizedGreen, 14),
    gradeWarning: hctTone(harmonizedAmber, 36),
    onGradeWarning: '#FFFFFF',
    gradeWarningContainer: hctTone(harmonizedAmber, 90),
    onGradeWarningContainer: hctTone(harmonizedAmber, 16),
    mixedContainer: tone(p, 92),
    onMixedContainer: tone(p, 16),
  };
}

/**
 * Harmonizes a semantic role/tag base hex color toward the active Material You (Monet)
 * seed/primary color using HCT tonal blending, returning accessible container/text/border colors.
 */
export function harmonizeRoleBadgeColors(
  baseHex: string,
  seedHex: string,
  isDark: boolean,
  harmonizeWithMonet: boolean
): { bg: string; fg: string; border: string } {
  const safeBase = /^#[0-9a-fA-F]{6}$/.test(baseHex) ? baseHex : '#6366F1';
  const safeSeed = /^#[0-9a-fA-F]{6}$/.test(seedHex) ? seedHex : '#6750A4';
  const baseArgb = argbFromHex(safeBase);
  const seedArgb = argbFromHex(safeSeed);
  const hct = Hct.fromInt(harmonizeWithMonet ? Blend.harmonize(baseArgb, seedArgb) : baseArgb);
  const chroma = Math.max(32, Math.min(64, hct.chroma));

  if (isDark) {
    return {
      bg: hexFromArgb(Hct.from(hct.hue, chroma, 24).toInt()),
      fg: hexFromArgb(Hct.from(hct.hue, Math.max(36, chroma), 90).toInt()),
      border: hexFromArgb(Hct.from(hct.hue, chroma, 42).toInt()),
    };
  }
  return {
    bg: hexFromArgb(Hct.from(hct.hue, chroma, 91).toInt()),
    fg: hexFromArgb(Hct.from(hct.hue, Math.max(40, chroma), 22).toInt()),
    border: hexFromArgb(Hct.from(hct.hue, chroma, 76).toInt()),
  };
}

export interface MonetImageExtraction {
  seeds: string[];
  primarySeed: string;
  previewUrl: string;
}

/**
 * 100% local AOSP Monet wallpaper color extractor:
 * Downsamples any local image onto a 128x128 offscreen canvas and runs
 * `QuantizerCelebi` + `Score.score` from `@material/material-color-utilities`.
 */
export async function extractMonetSeedsFromImageFile(file: File): Promise<MonetImageExtraction> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler essa imagem.'));
      el.src = objectUrl;
    });

    // 1) Quantize on a compact 128x128 canvas (fast even on low-end Android phones)
    const sampleSize = 128;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleSize;
    sampleCanvas.height = sampleSize;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sampleCtx) throw new Error('Canvas indisponível neste navegador.');
    sampleCtx.drawImage(img, 0, 0, sampleSize, sampleSize);
    const { data } = sampleCtx.getImageData(0, 0, sampleSize, sampleSize);

    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] ?? 255;
      if (a < 128) continue;
      pixels.push(argbFromRgb(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0));
    }

    const quantized = QuantizerCelebi.quantize(pixels, 128);
    const fallbackArgb = argbFromHex('#7C4DFF');
    const ranked = Score.score(quantized, {
      desired: 6,
      fallbackColorARGB: fallbackArgb,
      filter: true,
    });

    const uniqueSeeds: string[] = [];
    for (const argb of ranked) {
      const fixed = DislikeAnalyzer.fixIfDisliked(Hct.fromInt(argb)).toInt();
      const hex = hexFromArgb(fixed).toUpperCase();
      if (!uniqueSeeds.includes(hex)) uniqueSeeds.push(hex);
    }

    // Pad with harmonious neighbors if the image is nearly monochrome
    if (uniqueSeeds.length < 4) {
      const baseHct = Hct.fromInt(argbFromHex(uniqueSeeds[0] ?? '#7C4DFF'));
      const temp = new TemperatureCache(baseHct);
      for (const neighbor of [...temp.analogous(4, 6), temp.complement]) {
        const hex = hexFromArgb(DislikeAnalyzer.fixIfDisliked(neighbor).toInt()).toUpperCase();
        if (!uniqueSeeds.includes(hex)) uniqueSeeds.push(hex);
        if (uniqueSeeds.length >= 6) break;
      }
    }

    // 2) Lightweight display thumbnail (max 720px) kept only in memory
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    thumbCanvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const thumbCtx = thumbCanvas.getContext('2d');
    let previewUrl = '';
    if (thumbCtx) {
      thumbCtx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
      previewUrl = thumbCanvas.toDataURL('image/jpeg', 0.84);
    }

    const primarySeed = uniqueSeeds[0] ?? '#7C4DFF';
    return {
      seeds: uniqueSeeds.slice(0, 6),
      primarySeed,
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface MonetRandomVariation {
  seedHex: string;
  paletteStyle: MonetSchemeStyle;
  harmonyLabel: string;
}

const HARMONY_STRATEGIES: {
  name: string;
  style: MonetSchemeStyle;
  pick: (base: Hct, temp: TemperatureCache, jitter: number) => Hct;
}[] = [
  {
    name: 'Análoga Quente',
    style: 'expressive',
    pick: (base, temp, jitter) => {
      const list = temp.analogous(5, 8);
      const chosen = list[Math.min(list.length - 1, 3)] ?? base;
      return Hct.from(sanitizeDegreesDouble(chosen.hue + jitter * 8), Math.max(46, chosen.chroma), 52);
    },
  },
  {
    name: 'Tríade Vibrante',
    style: 'vibrant',
    pick: (base, _temp, jitter) =>
      Hct.from(sanitizeDegreesDouble(base.hue + 115 + jitter * 14), Math.max(54, base.chroma), 50),
  },
  {
    name: 'Complementar Suave',
    style: 'tonalSpot',
    pick: (_base, temp, jitter) => {
      const comp = temp.complement;
      return Hct.from(sanitizeDegreesDouble(comp.hue + jitter * 12), Math.max(44, comp.chroma), 50);
    },
  },
  {
    name: 'Salada de Frutas',
    style: 'fruitSalad',
    pick: (base, _temp, jitter) =>
      Hct.from(sanitizeDegreesDouble(base.hue + 48 + jitter * 18), Math.max(52, base.chroma), 54),
  },
  {
    name: 'Split-Complementar',
    style: 'rainbow',
    pick: (base, _temp, jitter) =>
      Hct.from(sanitizeDegreesDouble(base.hue + 150 + jitter * 14), Math.max(48, base.chroma), 50),
  },
  {
    name: 'Fidelidade Pura',
    style: 'fidelity',
    pick: (base, _temp, jitter) =>
      Hct.from(sanitizeDegreesDouble(base.hue + jitter * 16), Math.max(48, Math.min(82, base.chroma + 10)), 50),
  },
];

/**
 * Generates a fresh, guaranteed-harmonious Material You variation derived from `baseSeedHex`
 * using HCT TemperatureCache + DislikeAnalyzer + cycling AOSP Monet schemes.
 */
export function generateRandomMonetVariation(
  baseSeedHex: string,
  currentStyle: PaletteStyle,
  iteration: number
): MonetRandomVariation {
  const safeHex = normalizeHexColor(baseSeedHex) ?? '#7C4DFF';
  const baseHct = Hct.fromInt(argbFromHex(safeHex));
  const temp = new TemperatureCache(baseHct);
  const jitter = (Math.random() - 0.5) * 2; // -1..+1

  // Pick a strategy different from the current style so every tap feels fresh
  const offset = (iteration + Math.floor(Math.random() * (HARMONY_STRATEGIES.length - 1)) + 1) % HARMONY_STRATEGIES.length;
  let strat = HARMONY_STRATEGIES[offset] ?? HARMONY_STRATEGIES[0]!;
  if (strat.style === currentStyle) {
    strat = HARMONY_STRATEGIES[(offset + 1) % HARMONY_STRATEGIES.length]!;
  }

  const candidate = DislikeAnalyzer.fixIfDisliked(strat.pick(baseHct, temp, jitter));
  const styleMeta = MONET_SCHEME_OPTIONS.find((s) => s.id === strat.style);
  return {
    seedHex: hexFromArgb(candidate.toInt()).toUpperCase(),
    paletteStyle: strat.style,
    harmonyLabel: `${strat.name} • ${styleMeta?.label ?? strat.style}`,
  };
}

/** Generates a completely random, pleasant HCT seed color (independent of previous color). */
export function generateCompletelyRandomMonetSeed(): string {
  const hue = Math.random() * 360;
  const chroma = 46 + Math.random() * 44;
  const toneVal = 46 + Math.random() * 14;
  const candidate = DislikeAnalyzer.fixIfDisliked(Hct.from(hue, chroma, toneVal));
  return hexFromArgb(candidate.toInt()).toUpperCase();
}

/** Computes the 3 preview swatch colors (primary / secondary / tertiary) for any Monet seed & scheme. */
export function previewSwatchForSeed(
  seedHex: string,
  style: MonetSchemeStyle,
  isDark: boolean,
  advanced?: MonetAdvancedParams
): { primary: string; secondary: string; tertiary: string } {
  const tokens = generateM3ColorTokens(seedHex, isDark, false, 0, style, advanced);
  return {
    primary: tokens.primary,
    secondary: tokens.secondary,
    tertiary: tokens.tertiary,
  };
}
