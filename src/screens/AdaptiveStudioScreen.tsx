import { Capacitor } from '@capacitor/core';
import { formatVersionLabel } from '../appVersion';
import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sun,
  Moon,
  Sparkles,
  Palette,
  Shapes,
  Smartphone,
  Feather,
  Layers,
  BookmarkPlus,
  Check,
  ChevronRight,
  Paintbrush,
  Pencil,
  RefreshCw,
  Shuffle,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  applyOtaUpdate,
  checkAllUpdates,
  fetchLatestServerVersion,
  getEffectiveAppVersion,
  getInstalledNativeVersion,
  type NativeUpdateInfo,
  type ServerVersionSnapshot,
} from '../updater/autoUpdater';
import {
  EDITORIAL_PRESET_ID,
  EDITORIAL_SEED_HEX,
  generateM3ColorTokens,
  type AvatarShapeVariant,
  type IconShapeVariant,
  type ThemeMode,
  resolveAvatarRadius,
} from '../theme/materialYou';
import {
  addOrBumpSavedMonetPreset,
  deleteSavedMonetPreset,
  loadSavedMonetPresets,
  patchSavedPresetPreviewsSilently,
  renameSavedMonetPreset,
  subscribeSavedMonetPresets,
  type SavedMonetPreset,
  type SavedPresetSwatch,
} from '../theme/savedPresets';
import {
  PROFILE_AVATAR_PRESET_ID,
  PROFILE_BANNER_PRESET_ID,
  loadProfileMediaThemes,
  subscribeProfileMediaThemes,
  syncProfileMediaThemeFromDataUrl,
  type ProfileMediaThemeEntry,
  type ProfileMediaThemesStore,
} from '../theme/profileMediaThemes';
import { fetchUserProfile, loadCachedUserProfile } from '../api/nsacClient';
import {
  computePresetPreviewsBatchOffThread,
  generateFullRandomMonetOffThread,
  generateM3TokensOffThread,
} from '../theme/monetWorkerClient';
import { MonetStudioPage } from './MonetStudioPage';
import { ExpressiveModal, ModalHeader } from '../components/expressive/ExpressiveModal';
import {
  applyM3TokensToRoot,
  buildM3TokenCacheKey,
  FreezeThemeContext,
  primePrecomputedM3Tokens,
  useM3Theme,
} from '../theme/ThemeContext';
import { runCircularThemeTransition } from '../theme/viewTransition';
import {
  ApertureThemeSwatch,
  EnhancedConnectedButtonGroup,
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
  IconShapeContainer,
  MainSwitchPillCard,
} from '../components/expressive/ExpressivePrimitives';
import { MorphingShapeIndicator } from '../components/expressive/ShapeMorph';
import { useMinimumBusy } from '../theme/motion';

const UNSAVED_RANDOM_PRESET_ID = 'unsaved-random-monet';

const editorialPreviewCache: { light?: SavedPresetSwatch; dark?: SavedPresetSwatch } = {};

function getEditorialPreview(isDark: boolean): SavedPresetSwatch {
  const key = isDark ? 'dark' : 'light';
  let cached = editorialPreviewCache[key];
  if (!cached) {
    const t = generateM3ColorTokens(EDITORIAL_SEED_HEX, isDark, false, 0, 'editorial');
    cached = {
      primary: t.primary,
      secondary: t.primaryContainer,
      tertiary: t.onPrimaryContainer,
    };
    editorialPreviewCache[key] = cached;
  }
  return cached;
}

export const AdaptiveStudioScreen: React.FC<{
  detectedClassCode: string | null;
  token?: string | null;
  accountId?: number | null;
  onMonetStudioOpenChange?: (open: boolean) => void;
  onMonetStudioExitingChange?: (exiting: boolean) => void;
}> = ({
  detectedClassCode,
  token = null,
  accountId = null,
  onMonetStudioOpenChange,
  onMonetStudioExitingChange,
}) => {
  const {
    settings,
    isMaterialYou,
    isTransitioningDesignSystem,
    tokens,
    effectiveSeedHex,
    effectiveIsDark,
    effectiveIsAmoled,
    systemDynamicColor,
    updateSettings,
    switchDesignSystemWithAnimation,
    refreshSystemDynamicColor,
  } = useM3Theme();

  // Only show Android Dynamic Color toggle when running on an Android device or inside the Android bridge
  const isAndroid = useMemo(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    return (
      /Android/i.test(navigator.userAgent) ||
      Boolean(window.__NSAC_ANDROID_DYNAMIC_COLOR__)
    );
  }, []);

  const displayMode: ThemeMode =
    settings.mode === 'adaptive' ? 'system' : settings.mode;

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const showChecking = useMinimumBusy(checkingUpdate);
  const [updateResult, setUpdateResult] = useState<NativeUpdateInfo | null>(null);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);
  const [latestServer, setLatestServer] = useState<ServerVersionSnapshot>({ version: null, apkVersion: null });
  const [monetStudioOpen, setMonetStudioOpen] = useState(false);
  const [monetStudioExiting, setMonetStudioExiting] = useState(false);
  const [belowFoldReady, setBelowFoldReady] = useState(false);
  const [designCtaPressed, setDesignCtaPressed] = useState(false);
  const [savedPresets, setSavedPresets] = useState<SavedMonetPreset[]>(() => loadSavedMonetPresets());
  const [profileMediaThemes, setProfileMediaThemes] = useState<ProfileMediaThemesStore>(() =>
    loadProfileMediaThemes()
  );
  const [presetsModalOpen, setPresetsModalOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editingPresetName, setEditingPresetName] = useState('');
  const [randomizingPreset, setRandomizingPreset] = useState(false);
  const [legacyPresetPreviews, setLegacyPresetPreviews] = useState<
    Record<string, SavedPresetSwatch>
  >({});
  const applyingPresetRef = useRef(0);
  const onMonetStudioOpenChangeRef = useRef(onMonetStudioOpenChange);
  onMonetStudioOpenChangeRef.current = onMonetStudioOpenChange;
  const onMonetStudioExitingChangeRef = useRef(onMonetStudioExitingChange);
  onMonetStudioExitingChangeRef.current = onMonetStudioExitingChange;
  const isNative = Capacitor.isNativePlatform();

  // Stage heavy below-the-fold cards (swatches grid, shape selectors, background fetches) until
  // after the PushedPage entrance slide finishes (or immediately on scroll), keeping frame 0 at 60 FPS.
  useEffect(() => {
    const reveal = () => startTransition(() => setBelowFoldReady(true));
    const timer = window.setTimeout(reveal, 260);
    window.addEventListener('scroll', reveal, { passive: true, capture: true, once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', reveal, { capture: true });
    };
  }, []);

  useEffect(() => {
    onMonetStudioOpenChangeRef.current?.(monetStudioOpen);
    if (!monetStudioOpen) {
      setMonetStudioExiting(false);
      onMonetStudioExitingChangeRef.current?.(false);
    }
  }, [monetStudioOpen]);

  useEffect(() => {
    onMonetStudioExitingChangeRef.current?.(monetStudioExiting);
  }, [monetStudioExiting]);

  useEffect(() => {
    return () => {
      onMonetStudioOpenChangeRef.current?.(false);
      onMonetStudioExitingChangeRef.current?.(false);
    };
  }, []);

  // Unfreeze Settings theme immediately when predictive-back starts/commits on MonetStudioPage
  // so sliding MonetStudio away always reveals the NEW live theme, never the frozen old one.
  useEffect(() => {
    if (!monetStudioOpen) return;
    const onNativeBack = (ev: Event) => {
      const phase = (ev as CustomEvent<{ phase?: string }>).detail?.phase;
      if (phase === 'start' || phase === 'commit') {
        setMonetStudioExiting(true);
      } else if (phase === 'cancel') {
        setMonetStudioExiting(false);
      }
    };
    window.addEventListener('nsac:back', onNativeBack);
    return () => window.removeEventListener('nsac:back', onNativeBack);
  }, [monetStudioOpen]);

  useEffect(() => {
    return subscribeSavedMonetPresets(() => {
      React.startTransition(() => {
        setSavedPresets(loadSavedMonetPresets());
      });
    });
  }, []);

  useEffect(() => {
    if (!belowFoldReady) return;
    let cancelled = false;
    void fetchLatestServerVersion().then((snap) => {
      if (!cancelled) setLatestServer(snap);
    });
    return () => {
      cancelled = true;
    };
  }, [belowFoldReady]);

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateStatusMsg(null);
    try {
      const [found, latest] = await Promise.all([checkAllUpdates(), fetchLatestServerVersion()]);
      setLatestServer(latest);
      setUpdateResult(found);
      if (found) {
        setUpdateStatusMsg(`Nova versão ${formatVersionLabel(found.version)} disponível.`);
      } else {
        setUpdateStatusMsg(`Você já está na versão mais recente (${formatVersionLabel(getEffectiveAppVersion())}).`);
      }
    } catch {
      setUpdateStatusMsg('Não foi possível verificar atualizações agora.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const editorialPreview = useMemo(
    () => (belowFoldReady ? getEditorialPreview(effectiveIsDark) : null),
    [belowFoldReady, effectiveIsDark]
  );

  useEffect(() => {
    return subscribeProfileMediaThemes(() => {
      React.startTransition(() => {
        setProfileMediaThemes(loadProfileMediaThemes());
      });
    });
  }, []);

  useEffect(() => {
    if (!belowFoldReady || (!accountId && !token)) return;
    let cancelled = false;
    const cached = accountId ? loadCachedUserProfile(accountId) : null;
    if (cached) {
      void syncProfileMediaThemeFromDataUrl('avatar', cached.avatar_data_url);
      void syncProfileMediaThemeFromDataUrl('banner', cached.banner_data_url);
      return;
    }
    const existing = loadProfileMediaThemes();
    if ((existing.avatar || existing.banner) || !token) return;
    void fetchUserProfile(token)
      .then((data) => {
        if (cancelled) return;
        void syncProfileMediaThemeFromDataUrl('avatar', data.avatar_data_url);
        void syncProfileMediaThemeFromDataUrl('banner', data.banner_data_url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [belowFoldReady, accountId, token]);

  const applyProfileMediaTheme = async (
    presetId: typeof PROFILE_AVATAR_PRESET_ID | typeof PROFILE_BANNER_PRESET_ID,
    entry: ProfileMediaThemeEntry | undefined,
    origin?: HTMLElement | null
  ) => {
    if (!entry) return;
    const seq = ++applyingPresetRef.current;
    const workerResult = await generateM3TokensOffThread({
      seedHex: entry.seedHex,
      isDark: effectiveIsDark,
      isAmoled: effectiveIsAmoled,
      contrastLevel: 0,
      style: 'fidelity',
      advanced: {
        chromaScale: 1,
        hueShift: 0,
        toneShift: 0,
        harmonizeGrades: true,
      },
      includeSchemePreviews: false,
    });
    if (seq !== applyingPresetRef.current) return;
    const cacheKey = buildM3TokenCacheKey(
      entry.seedHex,
      effectiveIsDark,
      effectiveIsAmoled,
      0,
      'fidelity',
      1,
      0,
      0,
      true
    );
    primePrecomputedM3Tokens(cacheKey, workerResult.tokens);
    runCircularThemeTransition(origin, () => {
      applyM3TokensToRoot(workerResult.tokens);
      updateSettings({
        designSystem: 'material-you',
        presetId,
        seedHex: entry.seedHex,
        paletteStyle: 'fidelity',
        contrastLevel: 0,
        monetChromaScale: 1,
        monetHueShift: 0,
        monetToneShift: 0,
        monetHarmonizeGrades: true,
        autoCourseSeed: false,
        useSystemDynamicColor: false,
      });
    });
  };

  const polarityPrefix = effectiveIsDark ? 'd:' : 'l:';

  // Backfill legacy saved presets that lack cached light/dark swatches off-thread (first 5 prioritized)
  useEffect(() => {
    if (!belowFoldReady) return;
    const missing = savedPresets.filter((p) => !(effectiveIsDark ? p.previewDark : p.previewLight));
    if (missing.length === 0) return;

    let cancelled = false;
    const visibleIds = new Set(savedPresets.slice(0, 5).map((p) => p.id));
    const priority = missing.filter((p) => visibleIds.has(p.id));
    const rest = missing.filter((p) => !visibleIds.has(p.id));

    const commitBatch = (computed: Record<string, SavedPresetSwatch>) => {
      if (cancelled || Object.keys(computed).length === 0) return;
      const silentPatch: Record<
        string,
        { previewLight?: SavedPresetSwatch; previewDark?: SavedPresetSwatch }
      > = {};
      const statePatch: Record<string, SavedPresetSwatch> = {};
      for (const [id, swatch] of Object.entries(computed)) {
        silentPatch[id] = effectiveIsDark ? { previewDark: swatch } : { previewLight: swatch };
        statePatch[`${polarityPrefix}${id}`] = swatch;
      }
      patchSavedPresetPreviewsSilently(silentPatch);
      setLegacyPresetPreviews((prev) => ({ ...prev, ...statePatch }));
    };

    void (async () => {
      if (priority.length > 0) {
        const firstBatch = await computePresetPreviewsBatchOffThread(priority, effectiveIsDark);
        commitBatch(firstBatch);
      }
      if (!cancelled && rest.length > 0) {
        const restBatch = await computePresetPreviewsBatchOffThread(rest, effectiveIsDark);
        commitBatch(restBatch);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [belowFoldReady, savedPresets, effectiveIsDark, polarityPrefix]);

  const resolvePresetPreview = (preset: SavedMonetPreset): SavedPresetSwatch | undefined =>
    (effectiveIsDark ? preset.previewDark : preset.previewLight) ??
    legacyPresetPreviews[`${polarityPrefix}${preset.id}`];

  const applySavedPreset = async (preset: SavedMonetPreset, origin?: HTMLElement | null) => {
    const seq = ++applyingPresetRef.current;
    const workerResult = await generateM3TokensOffThread({
      seedHex: preset.seedHex,
      isDark: effectiveIsDark,
      isAmoled: effectiveIsAmoled,
      contrastLevel: preset.contrastLevel,
      style: preset.paletteStyle,
      advanced: {
        chromaScale: preset.monetChromaScale,
        hueShift: preset.monetHueShift,
        toneShift: preset.monetToneShift,
        harmonizeGrades: preset.monetHarmonizeGrades,
      },
      includeSchemePreviews: false,
    });
    if (seq !== applyingPresetRef.current) return;
    const cacheKey = buildM3TokenCacheKey(
      preset.seedHex,
      effectiveIsDark,
      effectiveIsAmoled,
      preset.contrastLevel,
      preset.paletteStyle,
      preset.monetChromaScale,
      preset.monetHueShift,
      preset.monetToneShift,
      preset.monetHarmonizeGrades
    );
    primePrecomputedM3Tokens(cacheKey, workerResult.tokens);
    runCircularThemeTransition(origin, () => {
      applyM3TokensToRoot(workerResult.tokens);
      updateSettings({
        designSystem: 'material-you',
        presetId: preset.id,
        seedHex: preset.seedHex,
        paletteStyle: preset.paletteStyle,
        contrastLevel: preset.contrastLevel,
        monetChromaScale: preset.monetChromaScale,
        monetHueShift: preset.monetHueShift,
        monetToneShift: preset.monetToneShift,
        monetHarmonizeGrades: preset.monetHarmonizeGrades,
        autoCourseSeed: false,
        useSystemDynamicColor: false,
      });
    });
  };

  const handleQuickRandomPreset = async (origin?: HTMLElement | null) => {
    if (randomizingPreset) return;
    setRandomizingPreset(true);
    try {
      const curStyle = settings.paletteStyle === 'editorial' ? 'expressive' : settings.paletteStyle;
      const next = await generateFullRandomMonetOffThread(curStyle, {
        isDark: effectiveIsDark,
        isAmoled: effectiveIsAmoled,
        includeSchemePreviews: false,
      });
      const resolvedTokens =
        next.tokens ??
        (
          await generateM3TokensOffThread({
            seedHex: next.seedHex,
            isDark: effectiveIsDark,
            isAmoled: effectiveIsAmoled,
            contrastLevel: next.contrastLevel,
            style: next.paletteStyle,
            advanced: {
              chromaScale: next.monetChromaScale,
              hueShift: next.monetHueShift,
              toneShift: next.monetToneShift,
              harmonizeGrades: next.monetHarmonizeGrades,
            },
            includeSchemePreviews: false,
          })
        ).tokens;
      const cacheKey = buildM3TokenCacheKey(
        next.seedHex,
        effectiveIsDark,
        effectiveIsAmoled,
        next.contrastLevel,
        next.paletteStyle,
        next.monetChromaScale,
        next.monetHueShift,
        next.monetToneShift,
        next.monetHarmonizeGrades
      );
      primePrecomputedM3Tokens(cacheKey, resolvedTokens);
      runCircularThemeTransition(origin, () => {
        applyM3TokensToRoot(resolvedTokens);
        updateSettings({
          designSystem: 'material-you',
          presetId: UNSAVED_RANDOM_PRESET_ID,
          seedHex: next.seedHex,
          paletteStyle: next.paletteStyle,
          contrastLevel: next.contrastLevel,
          monetChromaScale: next.monetChromaScale,
          monetHueShift: next.monetHueShift,
          monetToneShift: next.monetToneShift,
          monetHarmonizeGrades: next.monetHarmonizeGrades,
          autoCourseSeed: false,
          useSystemDynamicColor: false,
        });
      });
    } finally {
      setRandomizingPreset(false);
    }
  };

  const hasUnsavedRandom =
    !settings.useSystemDynamicColor && settings.presetId === UNSAVED_RANDOM_PRESET_ID;

  const handleSaveCurrentRandom = () => {
    if (!hasUnsavedRandom) return;
    const currentSwatch: SavedPresetSwatch = {
      primary: tokens.primary,
      secondary: tokens.secondary,
      tertiary: tokens.tertiary,
    };
    const saved = addOrBumpSavedMonetPreset({
      seedHex: settings.seedHex,
      paletteStyle: settings.paletteStyle === 'editorial' ? 'expressive' : settings.paletteStyle,
      contrastLevel: settings.contrastLevel ?? 0,
      monetChromaScale: settings.monetChromaScale ?? 1,
      monetHueShift: settings.monetHueShift ?? 0,
      monetToneShift: settings.monetToneShift ?? 0,
      monetHarmonizeGrades: settings.monetHarmonizeGrades ?? true,
      ...(effectiveIsDark ? { previewDark: currentSwatch } : { previewLight: currentSwatch }),
    });
    updateSettings({ presetId: saved.id });
  };

  const formatShortV = (v: string | null) => (v ? `v${v.replace(/^v/i, '')}` : '—');
  const installedWebV = formatShortV(getEffectiveAppVersion());
  const installedApkV = formatShortV(getInstalledNativeVersion());
  const latestWebV = formatShortV(latestServer.version);
  const latestApkV = latestServer.apkVersion ? formatShortV(latestServer.apkVersion) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: isMaterialYou ? 18 : 20 }}>
      <FreezeThemeContext frozen={monetStudioOpen && !monetStudioExiting}>
      {/* 0. APP UPDATES SECTION (TOP OF CONFIGURAÇÕES) */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ExpressiveSegmentedCard
          index={0}
          total={1}
          style={{ padding: isMaterialYou ? '18px 20px' : '20px 24px', animation: 'none' }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <IconShapeContainer size={42} active>
                <RefreshCw size={18} />
              </IconShapeContainer>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                  Atualizações do App
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr',
                    columnGap: 10,
                    rowGap: 2,
                    fontSize: '0.8rem',
                    color: tokens.onSurfaceVariant,
                    lineHeight: 1.4,
                    marginTop: 2,
                  }}
                >
                  <span>Versão instalada:</span>
                  <strong style={{ color: tokens.onSurface, fontVariantNumeric: 'tabular-nums' }}>
                    {installedWebV}
                    {isNative ? ` (apk ${installedApkV})` : ''}
                  </strong>
                  <span>Última versão:</span>
                  <strong style={{ color: tokens.onSurface, fontVariantNumeric: 'tabular-nums' }}>
                    {latestWebV}
                    {isNative && latestApkV ? ` (apk ${latestApkV})` : ''}
                  </strong>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdates()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '9px 14px',
                borderRadius: 999,
                border: `1px solid ${tokens.outlineVariant}`,
                backgroundColor: tokens.primaryContainer,
                color: tokens.onPrimaryContainer,
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: checkingUpdate ? 'wait' : 'pointer',
              }}
            >
              {showChecking ? <MorphingShapeIndicator size={15} label="Verificando" /> : <RefreshCw size={14} />}
              <span>{showChecking ? 'Verificando...' : 'Verificar atualizações'}</span>
            </button>
          </div>

          {updateStatusMsg && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 12px',
                borderRadius: 12,
                backgroundColor: tokens.surfaceContainerHigh,
                border: `1px solid ${tokens.outlineVariant}`,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: '0.8rem',
              }}
            >
              <span>{updateStatusMsg}</span>
              {updateResult &&
                (updateResult.source === 'server-ota' ? (
                  <button
                    type="button"
                    onClick={() => void applyOtaUpdate(updateResult.buildId, updateResult.version)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 999,
                      border: 'none',
                      backgroundColor: tokens.primary,
                      color: tokens.onPrimary,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Atualizar agora
                  </button>
                ) : (
                  <a
                    href={updateResult.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      padding: '6px 12px',
                      borderRadius: 999,
                      backgroundColor: tokens.primary,
                      color: tokens.onPrimary,
                      textDecoration: 'none',
                      fontWeight: 700,
                    }}
                  >
                    Baixar APK
                  </a>
                ))}
            </div>
          )}
        </ExpressiveSegmentedCard>
      </section>

      {/* 1. UNIFIED PERSONALIZAÇÃO SECTION (Arquitetura, Modo, Monet, Cores, Avatares & Ícones) */}
      <section
        id="settings-section-personalization"
        style={{
          borderRadius: isMaterialYou ? 28 : 16,
          padding: isMaterialYou
            ? 'clamp(16px, 4vw, 24px) clamp(12px, 3vw, 20px)'
            : 'clamp(16px, 4vw, 24px) clamp(14px, 3.4vw, 22px)',
          backgroundColor: isMaterialYou ? tokens.surfaceContainerLow : tokens.background,
          border: `1px solid ${tokens.outlineVariant}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 6 }}>
          <IconShapeContainer size={isMaterialYou ? 50 : 42} active>
            <Paintbrush size={isMaterialYou ? 21 : 19} />
          </IconShapeContainer>
          <h1
            className={!isMaterialYou ? 'openai-serif-display' : undefined}
            style={{
              margin: 0,
              fontSize: isMaterialYou ? '1.65rem' : '2.15rem',
              fontWeight: isMaterialYou ? 800 : 400,
              letterSpacing: '-0.02em',
              lineHeight: 1.1,
            }}
          >
            Personalização
          </h1>
        </div>

        {/* DESIGN SYSTEM ARCHITECTURE SELECTOR CARDS */}
        <div style={{ marginBottom: 22 }}>
          <div
            style={{
              fontSize: '0.74rem',
              fontWeight: 600,
              color: tokens.onSurfaceVariant,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              marginBottom: 10,
            }}
          >
            Arquitetura Visual
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
              gap: 12,
            }}
          >
            {/* Card 1: Design Padrão (OpenAI Editorial Reference) */}
            <button
              type="button"
              disabled={isTransitioningDesignSystem}
              onClick={() => switchDesignSystemWithAnimation('default', detectedClassCode)}
              style={{
                textAlign: 'left',
                padding: '18px 20px',
                borderRadius: isMaterialYou ? 22 : 14,
                backgroundColor: !isMaterialYou
                  ? tokens.surfaceContainerLow
                  : tokens.surfaceContainer,
                color: tokens.onSurface,
                border: `1.5px solid ${!isMaterialYou ? tokens.primary : tokens.outlineVariant}`,
                cursor: isTransitioningDesignSystem ? 'wait' : 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
                transition: 'all 180ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      flexShrink: 0,
                      backgroundColor: '#0D0D0D',
                      color: '#FFFFFF',
                      border: '1px solid #262626',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Feather size={16} />
                  </div>
                  <div>
                    <div
                      className="openai-serif-display"
                      style={{ fontWeight: 500, fontSize: '1.1rem' }}
                    >
                      Design Padrão (Editorial)
                    </div>
                    <div style={{ fontSize: '0.73rem', color: tokens.onSurfaceVariant }}>
                      Tipografia serifa & sans, linhas hairline e calma visual
                    </div>
                  </div>
                </div>
                {!isMaterialYou && (
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      backgroundColor: tokens.primary,
                      color: tokens.onPrimary,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Check size={14} />
                  </span>
                )}
              </div>
              <div style={{ fontSize: '0.79rem', color: tokens.onSurfaceVariant, lineHeight: 1.5 }}>
                Títulos editoriais em serifa, espaço em branco generoso, divisores hairline de 1px e leitura tabular limpa.
              </div>
            </button>

            {/* Card 2: Redesign Material You */}
            <button
              type="button"
              disabled={isTransitioningDesignSystem}
              onClick={() => switchDesignSystemWithAnimation('material-you', detectedClassCode)}
              style={{
                textAlign: 'left',
                padding: '18px 20px',
                borderRadius: isMaterialYou ? 22 : 14,
                backgroundColor: isMaterialYou
                  ? tokens.primaryContainer
                  : tokens.surfaceContainer,
                color: isMaterialYou ? tokens.onPrimaryContainer : tokens.onSurface,
                border: `1.5px solid ${isMaterialYou ? tokens.primary : tokens.outlineVariant}`,
                cursor: isTransitioningDesignSystem ? 'wait' : 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
                transition: 'all 180ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      flexShrink: 0,
                      backgroundColor: isMaterialYou ? tokens.primary : '#7C4DFF',
                      color: '#FFFFFF',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Layers size={16} />
                  </div>
                  <div>
                    <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '1.02rem' }}>
                      Redesign Material You
                    </div>
                    <div
                      style={{
                        fontSize: '0.73rem',
                        color: isMaterialYou ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                        opacity: 0.85,
                      }}
                    >
                      Formas dinâmicas AOSP, cartões tonais e física de mola
                    </div>
                  </div>
                </div>
                {isMaterialYou && (
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      backgroundColor: tokens.primary,
                      color: tokens.onPrimary,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Check size={14} />
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: '0.79rem',
                  color: isMaterialYou ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                  opacity: 0.9,
                  lineHeight: 1.5,
                }}
              >
                Cards agrupados com morphing de cantos (28px/6px), molduras geométricas AOSP e superfícies tonais vibrantes.
              </div>
            </button>
          </div>
        </div>

        {/* Display Mode Selector (Available in BOTH design systems!) */}
        <div>
          <div
            style={{
              fontSize: '0.74rem',
              fontWeight: 600,
              color: tokens.onSurfaceVariant,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              marginBottom: 8,
            }}
          >
            Modo de Exibição
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: 6,
            }}
          >
            {(
              [
                { value: 'system', label: 'Sistema', icon: <Smartphone size={15} /> },
                { value: 'light', label: 'Claro', icon: <Sun size={15} /> },
                { value: 'dark', label: 'Escuro', icon: <Moon size={15} /> },
                { value: 'amoled', label: 'OLED', icon: <Sparkles size={15} /> },
              ] as const
            ).map((opt) => {
              const active = displayMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={(e) =>
                    runCircularThemeTransition(e.currentTarget, () =>
                      updateSettings({ mode: opt.value })
                    )
                  }
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    padding: '10px 6px',
                    borderRadius: isMaterialYou ? 16 : 10,
                    border: `1.5px solid ${active ? tokens.primary : tokens.outlineVariant}`,
                    backgroundColor: active ? tokens.primary : tokens.surfaceContainerHigh,
                    color: active ? tokens.onPrimary : tokens.onSurface,
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'all 180ms ease',
                  }}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. COLOR PALETTES, MONET STUDIO & SHAPES (unified inside Personalização) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: isMaterialYou ? 6 : 12 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isAndroid ? 'repeat(auto-fit, minmax(250px, 1fr))' : 'minmax(0, 1fr)',
              gap: 10,
              marginBottom: 4,
            }}
          >
          {isAndroid && (
            <MainSwitchPillCard
              title="Usar cores do sistema"
              subtitle={
                settings.useSystemDynamicColor
                  ? systemDynamicColor
                    ? `Sincronizado com o papel de parede (${systemDynamicColor.seedHex})`
                    : `Ativo (${effectiveSeedHex})`
                  : 'Desativado • Usando tema selecionado abaixo'
              }
              checked={settings.useSystemDynamicColor}
              onChange={(checked) => {
                refreshSystemDynamicColor();
                updateSettings({
                  useSystemDynamicColor: checked,
                  autoCourseSeed: false,
                  paletteStyle: isMaterialYou ? 'tonalSpot' : 'editorial',
                });
              }}
              icon={<Smartphone size={20} />}
            />
          )}

          {/* Dedicated Custom Monet Studio Entry Card (elastic scale press) */}
          <button
            type="button"
            onPointerDown={() => setDesignCtaPressed(true)}
            onPointerUp={() => setDesignCtaPressed(false)}
            onPointerLeave={() => setDesignCtaPressed(false)}
            onPointerCancel={() => setDesignCtaPressed(false)}
            onClick={() => {
              setDesignCtaPressed(false);
              window.setTimeout(() => {
                setMonetStudioExiting(false);
                setMonetStudioOpen(true);
              }, 120);
            }}
            style={{
              width: '100%',
              textAlign: 'left',
              padding: isMaterialYou ? '16px 18px' : '15px 18px',
              borderRadius: isMaterialYou ? 26 : 16,
              border: `1.5px solid ${
                !settings.useSystemDynamicColor && settings.presetId !== EDITORIAL_PRESET_ID
                  ? tokens.primary
                  : tokens.outlineVariant
              }`,
              backgroundColor:
                !settings.useSystemDynamicColor && settings.presetId !== EDITORIAL_PRESET_ID
                  ? tokens.primaryContainer
                  : isMaterialYou
                    ? tokens.surfaceContainer
                    : tokens.surfaceContainerLow,
              color:
                !settings.useSystemDynamicColor && settings.presetId !== EDITORIAL_PRESET_ID
                  ? tokens.onPrimaryContainer
                  : tokens.onSurface,
              cursor: 'pointer',
              transform: designCtaPressed ? 'scale(0.955)' : 'scale(1)',
              transition: designCtaPressed
                ? 'transform 110ms cubic-bezier(0.2, 0, 0, 1)'
                : 'transform 460ms cubic-bezier(0.34, 1.56, 0.64, 1)',
              willChange: 'transform',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <IconShapeContainer
                  size={42}
                  active
                  containerColor={tokens.primaryContainer}
                  contentColor={tokens.onPrimaryContainer}
                >
                  <Wand2 size={19} />
                </IconShapeContainer>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                      Crie seu próprio design!
                    </span>
                    {!settings.useSystemDynamicColor &&
                      settings.presetId !== EDITORIAL_PRESET_ID && (
                        <span
                          style={{
                            padding: '1px 8px',
                            borderRadius: 999,
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            backgroundColor: tokens.primary,
                            color: tokens.onPrimary,
                          }}
                        >
                          {settings.presetId === PROFILE_AVATAR_PRESET_ID
                            ? 'Sua foto de perfil'
                            : settings.presetId === PROFILE_BANNER_PRESET_ID
                              ? 'Seu banner'
                              : (savedPresets.find((p) => p.id === settings.presetId)?.name ??
                                settings.seedHex)}
                        </span>
                      )}
                  </div>
                  <div
                    style={{
                      fontSize: '0.77rem',
                      opacity: 0.84,
                      marginTop: 2,
                      lineHeight: 1.35,
                    }}
                  >
                    Motor Monet completo: extraia cores de uma imagem ou personalize cada detalhe
                  </div>
                </div>
              </div>
              <ChevronRight size={20} style={{ flexShrink: 0, opacity: 0.78 }} />
            </div>
          </button>
        </div>

        {belowFoldReady && editorialPreview ? (
        <>
        <ExpressiveSegmentedCard
          index={0}
          total={isMaterialYou ? 3 : 2}
          style={{
            padding: 'clamp(14px, 3.5vw, 20px) clamp(12px, 3vw, 20px)',
            animation: 'none',
            contentVisibility: 'auto',
            containIntrinsicSize: 'auto 240px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              marginBottom: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <IconShapeContainer size={38}>
                <Palette size={17} />
              </IconShapeContainer>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                  Meus designs e padrão
                </div>
                <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant }}>
                  Use o Padrão, gere um aleatório ou escolha um dos seus presets salvos.
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
              <div onClick={(e) => void handleQuickRandomPreset(e.currentTarget)}>
                <EnhancedMorphButton
                  size="sm"
                  variant="tonal"
                  disabled={randomizingPreset}
                  icon={
                    randomizingPreset ? (
                      <MorphingShapeIndicator size={14} label="Gerando design aleatório" />
                    ) : (
                      <Shuffle size={14} />
                    )
                  }
                >
                  {randomizingPreset ? 'Gerando...' : 'Aleatório'}
                </EnhancedMorphButton>
              </div>
              {hasUnsavedRandom && (
                <EnhancedMorphButton
                  size="sm"
                  variant="filled"
                  icon={<BookmarkPlus size={14} />}
                  onClick={handleSaveCurrentRandom}
                >
                  Salvar
                </EnhancedMorphButton>
              )}
              {savedPresets.length > 0 && (
                <EnhancedMorphButton
                  size="sm"
                  variant="outlined"
                  onClick={() => setPresetsModalOpen(true)}
                >
                  Gerenciar
                </EnhancedMorphButton>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(84px, 30%), 1fr))',
              gap: 8,
              alignItems: 'stretch',
            }}
          >
            {/* Fixed Default Preset 1: Editorial */}
            <div
              style={{ minWidth: 0, display: 'flex' }}
              onClick={(e) =>
                runCircularThemeTransition(e.currentTarget, () =>
                  updateSettings({
                    presetId: EDITORIAL_PRESET_ID,
                    seedHex: EDITORIAL_SEED_HEX,
                    autoCourseSeed: false,
                    useSystemDynamicColor: false,
                    paletteStyle: 'editorial',
                    contrastLevel: 0,
                    monetChromaScale: 1,
                    monetHueShift: 0,
                    monetToneShift: 0,
                    monetHarmonizeGrades: true,
                  })
                )
              }
            >
              <ApertureThemeSwatch
                fullWidth
                primary={editorialPreview.primary}
                secondary={editorialPreview.secondary}
                tertiary={editorialPreview.tertiary}
                selected={!settings.useSystemDynamicColor && settings.presetId === EDITORIAL_PRESET_ID}
                label="Padrão"
                sublabel="Editorial"
                onClick={() => {}}
              />
            </div>

            {/* Fixed Default Preset 2: Profile Avatar (non-removable, locally generated & cached) */}
            {(() => {
              const entry = profileMediaThemes.avatar;
              const prev = entry ? (effectiveIsDark ? entry.previewDark : entry.previewLight) : null;
              return (
                <div
                  style={{
                    minWidth: 0,
                    display: 'flex',
                    opacity: entry ? 1 : 0.55,
                    cursor: entry ? 'pointer' : 'not-allowed',
                  }}
                  title={entry ? `Gerado da sua foto de perfil (${entry.seedHex})` : 'Adicione uma foto de perfil para gerar este tema'}
                  onClick={(e) => {
                    if (entry) void applyProfileMediaTheme(PROFILE_AVATAR_PRESET_ID, entry, e.currentTarget);
                  }}
                >
                  <ApertureThemeSwatch
                    fullWidth
                    primary={prev?.primary ?? tokens.surfaceContainerHighest}
                    secondary={prev?.secondary ?? tokens.outlineVariant}
                    tertiary={prev?.tertiary ?? tokens.onSurfaceVariant}
                    selected={!settings.useSystemDynamicColor && settings.presetId === PROFILE_AVATAR_PRESET_ID}
                    label="Sua foto de perfil"
                    sublabel={entry ? entry.seedHex : 'Sem foto'}
                    onClick={() => {}}
                  />
                </div>
              );
            })()}

            {/* Fixed Default Preset 3: Profile Banner (non-removable, locally generated & cached) */}
            {(() => {
              const entry = profileMediaThemes.banner;
              const prev = entry ? (effectiveIsDark ? entry.previewDark : entry.previewLight) : null;
              return (
                <div
                  style={{
                    minWidth: 0,
                    display: 'flex',
                    opacity: entry ? 1 : 0.55,
                    cursor: entry ? 'pointer' : 'not-allowed',
                  }}
                  title={entry ? `Gerado do seu banner (${entry.seedHex})` : 'Adicione um banner no perfil para gerar este tema'}
                  onClick={(e) => {
                    if (entry) void applyProfileMediaTheme(PROFILE_BANNER_PRESET_ID, entry, e.currentTarget);
                  }}
                >
                  <ApertureThemeSwatch
                    fullWidth
                    primary={prev?.primary ?? tokens.surfaceContainerHighest}
                    secondary={prev?.secondary ?? tokens.outlineVariant}
                    tertiary={prev?.tertiary ?? tokens.onSurfaceVariant}
                    selected={!settings.useSystemDynamicColor && settings.presetId === PROFILE_BANNER_PRESET_ID}
                    label="Seu banner"
                    sublabel={entry ? entry.seedHex : 'Sem banner'}
                    onClick={() => {}}
                  />
                </div>
              );
            })()}

            {/* Up to 5 Saved User Presets */}
            {savedPresets.slice(0, 5).map((preset) => {
              const isSelected =
                !settings.useSystemDynamicColor && settings.presetId === preset.id;
              const prev = resolvePresetPreview(preset);
              return (
                <div
                  key={preset.id}
                  style={{ minWidth: 0, display: 'flex' }}
                  onClick={(e) => void applySavedPreset(preset, e.currentTarget)}
                >
                  <ApertureThemeSwatch
                    fullWidth
                    primary={prev?.primary ?? preset.seedHex}
                    secondary={prev?.secondary ?? preset.seedHex}
                    tertiary={prev?.tertiary ?? preset.seedHex}
                    selected={isSelected}
                    label={preset.name}
                    sublabel={preset.seedHex}
                    onClick={() => {}}
                  />
                </div>
              );
            })}
          </div>

          {savedPresets.length > 5 && (
            <div style={{ marginTop: 12 }}>
              <EnhancedMorphButton
                size="sm"
                variant="tonal"
                fullWidth
                onClick={() => setPresetsModalOpen(true)}
              >
                Ver todos os presets salvos ({savedPresets.length})
              </EnhancedMorphButton>
            </div>
          )}
        </ExpressiveSegmentedCard>

        {/* Profile Photo Shape Selector (available in all design systems; defaults to circle) */}
        <ExpressiveSegmentedCard
          index={1}
          total={isMaterialYou ? 3 : 2}
          style={{
            padding: '18px 20px',
            animation: 'none',
            contentVisibility: 'auto',
            containIntrinsicSize: 'auto 130px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <span
              aria-hidden="true"
              style={{
                width: 44,
                height: 44,
                borderRadius: resolveAvatarRadius(settings.avatarShape, 44),
                backgroundColor: tokens.primaryContainer,
                color: tokens.onPrimaryContainer,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '0.92rem',
                flexShrink: 0,
                transition: 'border-radius 220ms cubic-bezier(0.2, 0, 0, 1)',
              }}
            >
              NS
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                Formato das Fotos de Perfil
              </div>
              <div style={{ fontSize: '0.8rem', color: tokens.onSurfaceVariant }}>
                Escolha o formato dos avatares nos chats, ranking e canal da turma.
              </div>
            </div>
          </div>

          <EnhancedConnectedButtonGroup<AvatarShapeVariant>
            wrap={true}
            value={settings.avatarShape}
            onChange={(avatarShape) => updateSettings({ avatarShape })}
            options={[
              { value: 'circle', label: 'Redondo' },
              { value: 'squircle', label: 'Squircle' },
              { value: 'rounded', label: 'Arredondado' },
              { value: 'square', label: 'Quadrado' },
            ]}
          />
        </ExpressiveSegmentedCard>

        {/* Icon Shape Selector (Only applicable in Material You Redesign mode) */}
        {isMaterialYou && (
          <ExpressiveSegmentedCard
            index={2}
            total={3}
            style={{
              padding: '18px 20px',
              animation: 'none',
              contentVisibility: 'auto',
              containIntrinsicSize: 'auto 150px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <IconShapeContainer size={44} active>
                <Shapes size={19} />
              </IconShapeContainer>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                  Formato dos Ícones
                </div>
                <div style={{ fontSize: '0.8rem', color: tokens.onSurfaceVariant }}>
                  Escolha a moldura geométrica exibida nos cartões do modo Material You.
                </div>
              </div>
            </div>

            <EnhancedConnectedButtonGroup<IconShapeVariant>
              wrap={true}
              value={settings.iconShape}
              onChange={(iconShape) => updateSettings({ iconShape })}
              options={[
                { value: 'random', label: 'Aleatório' },
                { value: 'cookie6', label: 'Estrela Suave' },
                { value: 'squircle', label: 'Quadrado Suave' },
                { value: 'clover', label: 'Trevo' },
                { value: 'pentagon', label: 'Pentágono' },
                { value: 'pill', label: 'Círculo' },
              ]}
            />
          </ExpressiveSegmentedCard>
        )}
        </>
        ) : (
          <div style={{ minHeight: isMaterialYou ? 520 : 370 }} aria-hidden="true" />
        )}
        </div>
      </section>
      </FreezeThemeContext>

      {monetStudioOpen && (
        <MonetStudioPage
          onExitStart={() => setMonetStudioExiting(true)}
          onClose={() => {
            setMonetStudioOpen(false);
            setMonetStudioExiting(false);
          }}
        />
      )}

      {presetsModalOpen && (
        <ExpressiveModal
          ariaLabel="Meus presets salvos"
          maxWidth={480}
          onClose={() => {
            setPresetsModalOpen(false);
            setEditingPresetId(null);
          }}
        >
          {(close) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <ModalHeader
                icon={<Palette size={20} />}
                eyebrow={`${savedPresets.length} ${savedPresets.length === 1 ? 'preset salvo' : 'presets salvos'}`}
                title="Meus designs"
                onClose={() =>
                  close(() => {
                    setPresetsModalOpen(false);
                    setEditingPresetId(null);
                  })
                }
              />

              {savedPresets.length === 0 ? (
                <div
                  style={{
                    padding: '20px 14px',
                    textAlign: 'center',
                    borderRadius: 16,
                    backgroundColor: tokens.surfaceContainer,
                    color: tokens.onSurfaceVariant,
                    fontSize: '0.84rem',
                  }}
                >
                  Nenhum design salvo ainda. Use “Crie seu próprio design!” ou “Aleatório” para salvar seus favoritos.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {savedPresets.map((preset) => {
                    const prev = resolvePresetPreview(preset);
                    const isSelected =
                      !settings.useSystemDynamicColor && settings.presetId === preset.id;
                    const isEditing = editingPresetId === preset.id;

                    return (
                      <div
                        key={preset.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 16,
                          backgroundColor: isSelected
                            ? tokens.primaryContainer
                            : tokens.surfaceContainer,
                          color: isSelected ? tokens.onPrimaryContainer : tokens.onSurface,
                          border: `1px solid ${isSelected ? tokens.primary : tokens.outlineVariant}`,
                        }}
                      >
                        <div
                          onClick={(e) => {
                            if (!isEditing) void applySavedPreset(preset, e.currentTarget);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            minWidth: 0,
                            flex: 1,
                            cursor: isEditing ? 'default' : 'pointer',
                          }}
                        >
                          <span
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 999,
                              background: `conic-gradient(${prev?.primary ?? preset.seedHex} 0deg 180deg, ${prev?.secondary ?? preset.seedHex} 180deg 270deg, ${prev?.tertiary ?? preset.seedHex} 270deg 360deg)`,
                              border: `1.5px solid ${tokens.outlineVariant}`,
                              flexShrink: 0,
                            }}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            {isEditing ? (
                              <input
                                type="text"
                                maxLength={32}
                                autoFocus
                                value={editingPresetName}
                                onChange={(e) => setEditingPresetName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    renameSavedMonetPreset(preset.id, editingPresetName);
                                    setEditingPresetId(null);
                                  } else if (e.key === 'Escape') {
                                    setEditingPresetId(null);
                                  }
                                }}
                                style={{
                                  width: '100%',
                                  padding: '5px 8px',
                                  borderRadius: 8,
                                  border: `1px solid ${tokens.primary}`,
                                  backgroundColor: tokens.surfaceContainerLowest,
                                  color: tokens.onSurface,
                                  fontSize: '0.84rem',
                                  fontWeight: 700,
                                  boxSizing: 'border-box',
                                }}
                              />
                            ) : (
                              <>
                                <div
                                  style={{
                                    fontWeight: 800,
                                    fontSize: '0.88rem',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {preset.name}
                                </div>
                                <div style={{ fontSize: '0.72rem', opacity: 0.78 }}>
                                  {preset.seedHex} • {preset.paletteStyle}
                                </div>
                              </>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {isEditing ? (
                            <button
                              type="button"
                              aria-label="Salvar nome"
                              onClick={() => {
                                renameSavedMonetPreset(preset.id, editingPresetName);
                                setEditingPresetId(null);
                              }}
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 999,
                                border: 'none',
                                backgroundColor: tokens.primary,
                                color: tokens.onPrimary,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                              }}
                            >
                              <Check size={15} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Renomear ${preset.name}`}
                              title="Renomear"
                              onClick={() => {
                                setEditingPresetId(preset.id);
                                setEditingPresetName(preset.name);
                              }}
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 999,
                                border: 'none',
                                backgroundColor: tokens.surfaceContainerHigh,
                                color: tokens.onSurface,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                              }}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Apagar ${preset.name}`}
                            title="Apagar"
                            onClick={() => {
                              deleteSavedMonetPreset(preset.id);
                              if (editingPresetId === preset.id) setEditingPresetId(null);
                            }}
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 999,
                              border: 'none',
                              backgroundColor: tokens.errorContainer,
                              color: tokens.onErrorContainer,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </ExpressiveModal>
      )}
    </div>
  );
};
