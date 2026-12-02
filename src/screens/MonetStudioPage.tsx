import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Dices,
  ImagePlus,
  Palette,
  Pipette,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  CUSTOM_MONET_PRESET_ID,
  MONET_SCHEME_OPTIONS,
  generateCompletelyRandomMonetSeed,
  normalizeHexColor,
  type MonetSchemeStyle,
} from '../theme/materialYou';
import {
  applyM3TokensToRoot,
  buildM3TokenCacheKey,
  primePrecomputedM3Tokens,
  useM3Theme,
  type AdaptiveThemeSettings,
} from '../theme/ThemeContext';
import { addOrBumpSavedMonetPreset } from '../theme/savedPresets';
import {
  computeSchemePreviewsOffThread,
  extractMonetImageOffThread,
  generateFullRandomMonetOffThread,
  generateM3TokensOffThread,
} from '../theme/monetWorkerClient';
import { runCircularThemeTransition, type CircularOrigin } from '../theme/viewTransition';
import {
  ApertureThemeSwatch,
  EnhancedConnectedButtonGroup,
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
  ExpressiveSwitch,
  IconShapeContainer,
} from '../components/expressive/ExpressivePrimitives';
import { PushedPage } from '../components/expressive/PushedPage';
import { MorphingShapeIndicator } from '../components/expressive/ShapeMorph';
import { ShimmerVeil } from '../components/expressive/ShimmerVeil';
import { trackFeatureUsage } from '../telemetry/usageTelemetry';

type StudioTab = 'image' | 'color';
type LoadingSection = 'palette' | 'harmony' | 'advanced' | 'bar' | null;

/**
 * Smooth, zero-layout-shift loading morph wrapper: when `busy` is true, all inner content
 * (text, icons, controls) cleanly fades out to empty space and a centered M3 MorphingShapeIndicator
 * animates smoothly at 60fps while the Web Worker computes the new Monet palette off-thread.
 */
const MonetBusySurface: React.FC<{
  busy: boolean;
  indicatorSize?: number;
  children: React.ReactNode;
}> = ({ busy, indicatorSize = 36, children }) => (
  <div style={{ position: 'relative' }}>
    <div
      style={{
        opacity: busy ? 0 : 1,
        transform: busy ? 'scale(0.975)' : 'scale(1)',
        pointerEvents: busy ? 'none' : 'auto',
        transition:
          'opacity 190ms cubic-bezier(0.2, 0, 0, 1), transform 220ms cubic-bezier(0.2, 0, 0, 1)',
        willChange: 'opacity, transform',
      }}
    >
      {children}
    </div>
    <div
      aria-hidden={!busy}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'none',
        opacity: busy ? 1 : 0,
        transform: busy ? 'scale(1)' : 'scale(0.84)',
        transition:
          'opacity 210ms cubic-bezier(0.2, 0, 0, 1), transform 250ms cubic-bezier(0.2, 0, 0, 1)',
        willChange: 'opacity, transform',
      }}
    >
      {busy && <MorphingShapeIndicator size={indicatorSize} label="Calculando paleta Monet" />}
    </div>
  </div>
);

const QUICK_HUE_SWATCHES = [
  { hex: '#EF4444', label: 'Vermelho' },
  { hex: '#F97316', label: 'Laranja' },
  { hex: '#F59E0B', label: 'Âmbar' },
  { hex: '#84CC16', label: 'Lima' },
  { hex: '#10B981', label: 'Esmeralda' },
  { hex: '#06B6D4', label: 'Ciano' },
  { hex: '#3B82F6', label: 'Azul' },
  { hex: '#6366F1', label: 'Índigo' },
  { hex: '#7C4DFF', label: 'Violeta' },
  { hex: '#A855F7', label: 'Roxo' },
  { hex: '#EC4899', label: 'Rosa' },
  { hex: '#F43F5E', label: 'Cereja' },
];

const isLowEndDevice = (): boolean =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('n2sac-low-end');

export const MonetStudioPage: React.FC<{
  onClose: () => void;
  onExitStart?: () => void;
}> = ({ onClose, onExitStart }) => {
  const { settings, tokens, effectiveSeedHex, effectiveIsDark, effectiveIsAmoled, updateSettings } =
    useM3Theme();

  // Snapshot original theme so going back without clicking "Aplicar" cleanly restores it.
  const initialSettingsRef = useRef<AdaptiveThemeSettings>(settings);
  const committedRef = useRef(false);

  const initialStyle: MonetSchemeStyle =
    settings.paletteStyle === 'editorial' ? 'expressive' : settings.paletteStyle;

  const [tab, setTab] = useState<StudioTab>('image');
  const [draftSeed, setDraftSeed] = useState<string>(
    () => normalizeHexColor(effectiveSeedHex) ?? '#7C4DFF'
  );
  const [draftStyle, setDraftStyle] = useState<MonetSchemeStyle>(initialStyle);
  const [contrastLevel, setContrastLevel] = useState<number>(settings.contrastLevel ?? 0);
  const [chromaScale, setChromaScale] = useState<number>(settings.monetChromaScale ?? 1);
  const [hueShift, setHueShift] = useState<number>(settings.monetHueShift ?? 0);
  const [toneShift, setToneShift] = useState<number>(settings.monetToneShift ?? 0);
  const [harmonizeGrades, setHarmonizeGrades] = useState<boolean>(
    settings.monetHarmonizeGrades ?? true
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedMounted, setAdvancedMounted] = useState(false);
  const [advancedAnimOpen, setAdvancedAnimOpen] = useState(false);
  const [cardsReady, setCardsReady] = useState(false);

  // Stage heavy below-the-fold cards (image dropzone / swatch grid / 9 harmony schemes / advanced
  // sliders) until after the PushedPage slide-in settles so entrance stays 60 FPS with 1 animation.
  useEffect(() => {
    const reveal = () => startTransition(() => setCardsReady(true));
    const timer = window.setTimeout(reveal, 240);
    window.addEventListener('scroll', reveal, { passive: true, capture: true, once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', reveal, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (advancedOpen) {
      setAdvancedMounted(true);
      if (isLowEndDevice()) {
        setAdvancedAnimOpen(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setAdvancedAnimOpen(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setAdvancedAnimOpen(false);
    if (isLowEndDevice()) {
      setAdvancedMounted(false);
    }
  }, [advancedOpen]);

  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [extractedSeeds, setExtractedSeeds] = useState<string[]>([]);
  const [extractedSwatches, setExtractedSwatches] = useState<
    Record<string, { primary: string; secondary: string; tertiary: string }>
  >({});
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [pulseKey, setPulseKey] = useState(0);
  const [swatchList, setSwatchList] = useState<{ hex: string; label: string }[]>(QUICK_HUE_SWATCHES);
  const [swatchGenKey, setSwatchGenKey] = useState(0);
  const [diceSpinDeg, setDiceSpinDeg] = useState(0);
  const [loadingSection, setLoadingSection] = useState<LoadingSection>(null);
  const [schemePreviews, setSchemePreviews] = useState<
    Record<string, { primary: string; secondary: string; tertiary: string }>
  >({});
  const [applied, setApplied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const dropzoneRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const calcSeqRef = useRef(0);
  const imagePreviewUrlRef = useRef<string | null>(null);

  const replaceImagePreviewUrl = (nextUrl: string | null) => {
    const prev = imagePreviewUrlRef.current;
    if (prev && prev !== nextUrl && prev.startsWith('blob:')) {
      URL.revokeObjectURL(prev);
    }
    imagePreviewUrlRef.current = nextUrl;
    setImagePreviewUrl(nextUrl);
  };

  useEffect(() => {
    return () => {
      const cur = imagePreviewUrlRef.current;
      if (cur && cur.startsWith('blob:')) {
        URL.revokeObjectURL(cur);
      }
      imagePreviewUrlRef.current = null;
    };
  }, []);

  const triggerShimmerPulse = () => {
    setPulseKey((k) => k + 1);
  };

  /**
   * Computes all 34 M3ColorTokens + 9 scheme previews on the Web Worker thread while smoothly
   * showing a centered loading morph inside `section`, then expands the precomputed theme
   * radially from `origin` with 0ms of main-thread HCT math.
   */
  const applyLiveWholeApp = async (
    next: {
      seedHex?: string;
      paletteStyle?: MonetSchemeStyle;
      contrastLevel?: number;
      monetChromaScale?: number;
      monetHueShift?: number;
      monetToneShift?: number;
      monetHarmonizeGrades?: boolean;
    },
    section: LoadingSection,
    origin?: CircularOrigin,
    animateRipple = true
  ) => {
    const seq = ++calcSeqRef.current;
    const resolvedSeed = next.seedHex ?? draftSeed;
    const resolvedStyle = next.paletteStyle ?? draftStyle;
    const resolvedContrast = next.contrastLevel ?? contrastLevel;
    const resolvedChroma = next.monetChromaScale ?? chromaScale;
    const resolvedHue = next.monetHueShift ?? hueShift;
    const resolvedTone = next.monetToneShift ?? toneShift;
    const resolvedHarmonize = next.monetHarmonizeGrades ?? harmonizeGrades;

    if (section) setLoadingSection(section);
    const startedAt = Date.now();

    try {
      const workerResult = await generateM3TokensOffThread({
        seedHex: resolvedSeed,
        isDark: effectiveIsDark,
        isAmoled: effectiveIsAmoled,
        contrastLevel: resolvedContrast,
        style: resolvedStyle,
        advanced: {
          chromaScale: resolvedChroma,
          hueShift: resolvedHue,
          toneShift: resolvedTone,
          harmonizeGrades: resolvedHarmonize,
        },
        includeSchemePreviews: true,
        extractedSeeds: extractedSeeds.length > 0 ? extractedSeeds : undefined,
      });

      if (seq !== calcSeqRef.current) return;

      // Minimum visual beat so the card fade-out -> centered morph -> reveal never flickers.
      if (section) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < 260) {
          await new Promise((r) => setTimeout(r, 260 - elapsed));
        }
      }
      if (seq !== calcSeqRef.current) return;

      const cacheKey = buildM3TokenCacheKey(
        resolvedSeed,
        effectiveIsDark,
        effectiveIsAmoled,
        resolvedContrast,
        resolvedStyle,
        resolvedChroma,
        resolvedHue,
        resolvedTone,
        resolvedHarmonize
      );
      primePrecomputedM3Tokens(cacheKey, workerResult.tokens);

      const commit = () => {
        // Apply :root CSS variables synchronously inside the View Transition snapshot callback
        // so the browser captures the new theme in a single pass with zero post-effect repaint.
        applyM3TokensToRoot(workerResult.tokens);
        if (next.seedHex !== undefined) setDraftSeed(next.seedHex);
        if (next.paletteStyle !== undefined) setDraftStyle(next.paletteStyle);
        if (next.contrastLevel !== undefined) setContrastLevel(next.contrastLevel);
        if (next.monetChromaScale !== undefined) setChromaScale(next.monetChromaScale);
        if (next.monetHueShift !== undefined) setHueShift(next.monetHueShift);
        if (next.monetToneShift !== undefined) setToneShift(next.monetToneShift);
        if (next.monetHarmonizeGrades !== undefined) setHarmonizeGrades(next.monetHarmonizeGrades);
        if (workerResult.previews) setSchemePreviews(workerResult.previews);
        if (workerResult.extractedSwatches) setExtractedSwatches(workerResult.extractedSwatches);
        setLoadingSection(null);

        updateSettings({
          designSystem: 'material-you',
          presetId: CUSTOM_MONET_PRESET_ID,
          seedHex: resolvedSeed,
          paletteStyle: resolvedStyle,
          contrastLevel: resolvedContrast,
          monetChromaScale: resolvedChroma,
          monetHueShift: resolvedHue,
          monetToneShift: resolvedTone,
          monetHarmonizeGrades: resolvedHarmonize,
          autoCourseSeed: false,
          useSystemDynamicColor: false,
        });
      };

      if (animateRipple) {
        runCircularThemeTransition(origin, commit);
      } else {
        commit();
      }
    } catch {
      if (seq === calcSeqRef.current) setLoadingSection(null);
    }
  };

  const handleImageFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setExtractError('Escolha um arquivo de imagem (PNG, JPG ou WebP).');
      return;
    }
    setExtractError(null);
    setExtracting(true);
    const startedAt = Date.now();
    try {
      const result = await extractMonetImageOffThread(file, {
        style: draftStyle,
        isDark: effectiveIsDark,
        advanced: {
          chromaScale,
          hueShift,
          toneShift,
          harmonizeGrades,
        },
      });
      const elapsed = Date.now() - startedAt;
      if (elapsed < 420) {
        await new Promise((r) => setTimeout(r, 420 - elapsed));
      }
      replaceImagePreviewUrl(result.previewUrl);
      setExtractedSeeds(result.seeds);
      if (result.extractedSwatches) {
        setExtractedSwatches(result.extractedSwatches);
      }
      await applyLiveWholeApp({ seedHex: result.primarySeed }, 'palette', dropzoneRef.current, true);
      trackFeatureUsage('monet_image_extract');
    } catch (err) {
      setExtractError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível extrair as cores dessa imagem.'
      );
    } finally {
      setExtracting(false);
      triggerShimmerPulse();
    }
  };

  const handleRandomizeEverything = async (origin?: CircularOrigin) => {
    if (loadingSection === 'bar') return;
    const seq = ++calcSeqRef.current;
    setLoadingSection('bar');
    const startedAt = Date.now();
    try {
      const next = await generateFullRandomMonetOffThread(draftStyle, {
        isDark: effectiveIsDark,
        isAmoled: effectiveIsAmoled,
        includeSchemePreviews: true,
        extractedSeeds: extractedSeeds.length > 0 ? extractedSeeds : undefined,
      });

      if (seq !== calcSeqRef.current) return;

      if (next.tokens) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < 260) {
          await new Promise((r) => setTimeout(r, 260 - elapsed));
        }
        if (seq !== calcSeqRef.current) return;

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
        primePrecomputedM3Tokens(cacheKey, next.tokens);

        const resolvedTokens = next.tokens;
        runCircularThemeTransition(origin, () => {
          applyM3TokensToRoot(resolvedTokens);
          setDraftSeed(next.seedHex);
          setDraftStyle(next.paletteStyle);
          setContrastLevel(next.contrastLevel);
          setChromaScale(next.monetChromaScale);
          setHueShift(next.monetHueShift);
          setToneShift(next.monetToneShift);
          setHarmonizeGrades(next.monetHarmonizeGrades);
          if (next.previews) setSchemePreviews(next.previews);
          if (next.extractedSwatches) setExtractedSwatches(next.extractedSwatches);
          setLoadingSection(null);

          updateSettings({
            designSystem: 'material-you',
            presetId: CUSTOM_MONET_PRESET_ID,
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
      } else {
        await applyLiveWholeApp(
          {
            seedHex: next.seedHex,
            paletteStyle: next.paletteStyle,
            monetChromaScale: next.monetChromaScale,
            monetHueShift: next.monetHueShift,
            monetToneShift: next.monetToneShift,
            contrastLevel: next.contrastLevel,
            monetHarmonizeGrades: next.monetHarmonizeGrades,
          },
          'bar',
          origin,
          true
        );
      }
      triggerShimmerPulse();
      trackFeatureUsage('monet_shuffle_all');
    } catch {
      if (seq === calcSeqRef.current) setLoadingSection(null);
    }
  };

  const handleRegenerateSwatchList = () => {
    setDiceSpinDeg((d) => d + 360);
    const nextList: { hex: string; label: string }[] = [];
    const seen = new Set<string>();
    let guard = 0;
    while (nextList.length < 12 && guard < 60) {
      guard++;
      const hex = generateCompletelyRandomMonetSeed();
      if (!seen.has(hex)) {
        seen.add(hex);
        nextList.push({ hex, label: hex });
      }
    }
    setSwatchList(nextList);
    setSwatchGenKey((k) => k + 1);
    trackFeatureUsage('monet_shuffle');
  };

  const handlePickBaseColor = (hex: string, origin?: CircularOrigin, animateRipple = true) => {
    const normalized = normalizeHexColor(hex);
    if (!normalized) return;
    void applyLiveWholeApp({ seedHex: normalized }, 'palette', origin, animateRipple);
    if (animateRipple) triggerShimmerPulse();
  };

  const handleResetAdvanced = (origin?: CircularOrigin) => {
    void applyLiveWholeApp(
      {
        contrastLevel: 0,
        monetChromaScale: 1,
        monetHueShift: 0,
        monetToneShift: 0,
        monetHarmonizeGrades: true,
      },
      'advanced',
      origin,
      true
    );
  };

  const handleApplyAndClose = (_origin?: CircularOrigin) => {
    committedRef.current = true;
    const currentSwatch = {
      primary: tokens.primary,
      secondary: tokens.secondary,
      tertiary: tokens.tertiary,
    };
    const saved = addOrBumpSavedMonetPreset({
      seedHex: draftSeed,
      paletteStyle: draftStyle,
      contrastLevel,
      monetChromaScale: chromaScale,
      monetHueShift: hueShift,
      monetToneShift: toneShift,
      monetHarmonizeGrades: harmonizeGrades,
      ...(effectiveIsDark ? { previewDark: currentSwatch } : { previewLight: currentSwatch }),
    });
    updateSettings({
      designSystem: 'material-you',
      presetId: saved.id,
      seedHex: draftSeed,
      paletteStyle: draftStyle,
      contrastLevel,
      monetChromaScale: chromaScale,
      monetHueShift: hueShift,
      monetToneShift: toneShift,
      monetHarmonizeGrades: harmonizeGrades,
      autoCourseSeed: false,
      useSystemDynamicColor: false,
    });
    trackFeatureUsage('monet_apply_theme');
    setApplied(true);
    window.setTimeout(() => {
      onExitStart?.();
      closeRef.current?.();
    }, 360);
  };

  const handleBeforeClose = () => {
    onExitStart?.();
    if (!committedRef.current) {
      updateSettings(initialSettingsRef.current);
    }
    return true;
  };

  const advancedParams = useMemo(
    () => ({
      chromaScale,
      hueShift,
      toneShift,
      harmonizeGrades,
    }),
    [chromaScale, hueShift, toneShift, harmonizeGrades]
  );

  // Compute initial 9 scheme swatch previews in the Web Worker AFTER the PushedPage entrance
  // animation settles so worker replies never trigger a re-render mid-slide.
  useEffect(() => {
    if (!cardsReady) return;
    let cancelled = false;
    if (extractedSeeds.length > 0) {
      void generateM3TokensOffThread({
        seedHex: draftSeed,
        isDark: effectiveIsDark,
        isAmoled: effectiveIsAmoled,
        contrastLevel,
        style: draftStyle,
        advanced: advancedParams,
        includeSchemePreviews: true,
        extractedSeeds,
      }).then((res) => {
        if (cancelled) return;
        if (res.previews) setSchemePreviews(res.previews);
        if (res.extractedSwatches) setExtractedSwatches(res.extractedSwatches);
      });
    } else {
      void computeSchemePreviewsOffThread(draftSeed, effectiveIsDark, advancedParams).then((map) => {
        if (!cancelled) setSchemePreviews(map);
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsReady, effectiveIsDark]);

  const hasCustomAdvanced =
    contrastLevel !== 0 ||
    chromaScale !== 1 ||
    hueShift !== 0 ||
    toneShift !== 0 ||
    !harmonizeGrades;

  const tokenChips = [
    { label: 'Primária', bg: tokens.primary, fg: tokens.onPrimary },
    { label: 'Secundária', bg: tokens.secondary, fg: tokens.onSecondary },
    { label: 'Terciária', bg: tokens.tertiary, fg: tokens.onTertiary },
    { label: 'Container', bg: tokens.primaryContainer, fg: tokens.onPrimaryContainer },
    { label: 'Notas', bg: tokens.gradeSuccess, fg: tokens.onGradeSuccess },
    { label: 'Alerta', bg: tokens.gradeWarning, fg: tokens.onGradeWarning },
  ];

  return (
    <PushedPage
      title="Crie seu próprio design!"
      showTitle={false}
      zIndex={80}
      closeRef={closeRef}
      beforeClose={handleBeforeClose}
      onClose={onClose}
    >
      <div data-no-size-morph style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 96 }}>
        {/* Hidden inputs */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleImageFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={colorInputRef}
          type="color"
          value={draftSeed}
          style={{ position: 'fixed', opacity: 0, pointerEvents: 'none', width: 1, height: 1 }}
          onChange={(e) => handlePickBaseColor(e.target.value, undefined, false)}
        />

        {/* Studio Hero Heading */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <IconShapeContainer
            size={50}
            active
            containerColor={tokens.primaryContainer}
            contentColor={tokens.onPrimaryContainer}
          >
            <Wand2 size={22} />
          </IconShapeContainer>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: '0.72rem',
                fontWeight: 800,
                color: tokens.primary,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
              }}
            >
              Motor Monet • Material You
            </div>
            <h1
              style={{
                margin: '2px 0 0',
                fontFamily: 'Outfit, sans-serif',
                fontSize: '1.55rem',
                fontWeight: 800,
                lineHeight: 1.15,
              }}
            >
              Crie seu próprio design!
            </h1>
          </div>
        </div>

        {/* LIVE PREVIEW STAGE */}
        <div
          style={{
            position: 'relative',
            borderRadius: 28,
            padding: '16px 18px',
            backgroundColor: tokens.surfaceContainerLow,
            border: `1px solid ${tokens.outlineVariant}`,
            color: tokens.onSurface,
            overflow: 'hidden',
          }}
        >
          {(extracting || loadingSection !== null) && (
            <ShimmerVeil active={true} tile radius={28} />
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
            }}
          >
            <span style={{ fontWeight: 800, fontSize: '0.9rem', color: tokens.onSurface }}>
              Prévia
            </span>
            <span
              style={{
                padding: '2px 9px',
                borderRadius: 999,
                backgroundColor: tokens.surfaceContainerHighest,
                color: tokens.onSurfaceVariant,
                fontSize: '0.7rem',
                fontWeight: 700,
                fontFamily: 'monospace',
              }}
            >
              {draftSeed}
            </span>
          </div>

          <div
            style={{
              borderRadius: 20,
              padding: '14px 14px',
              backgroundColor: tokens.surfaceContainer,
              border: `1px solid ${tokens.outlineVariant}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 700, color: tokens.primary, textTransform: 'uppercase' }}>
                  Boletim • CTI UNESP
                </div>
                <div style={{ fontSize: '1.02rem', fontWeight: 800, color: tokens.onSurface, marginTop: 2 }}>
                  Média Geral
                </div>
              </div>
              <span
                key={`grade-${pulseKey}`}
                className={pulseKey > 0 ? 'dev-reaction-bounce' : undefined}
                style={{
                  padding: '6px 12px',
                  borderRadius: 14,
                  backgroundColor: tokens.gradeSuccessContainer,
                  color: tokens.onGradeSuccessContainer,
                  fontFamily: 'Outfit, sans-serif',
                  fontWeight: 800,
                  fontSize: '1.1rem',
                }}
              >
                9,4
              </span>
            </div>

            <div
              style={{
                height: 7,
                borderRadius: 999,
                backgroundColor: tokens.surfaceContainerHighest,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: '86%',
                  height: '100%',
                  borderRadius: 999,
                  backgroundColor: tokens.primary,
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span
                style={{
                  padding: '6px 13px',
                  borderRadius: 999,
                  backgroundColor: tokens.primary,
                  color: tokens.onPrimary,
                  fontSize: '0.74rem',
                  fontWeight: 800,
                }}
              >
                Botão Primário
              </span>
              <span
                style={{
                  padding: '6px 13px',
                  borderRadius: 999,
                  backgroundColor: tokens.secondaryContainer,
                  color: tokens.onSecondaryContainer,
                  fontSize: '0.74rem',
                  fontWeight: 700,
                }}
              >
                Chip Secundário
              </span>
              <span
                style={{
                  padding: '6px 13px',
                  borderRadius: 999,
                  backgroundColor: tokens.tertiaryContainer,
                  color: tokens.onTertiaryContainer,
                  fontSize: '0.74rem',
                  fontWeight: 700,
                }}
              >
                Destaque Terciário
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 6,
              marginTop: 12,
            }}
          >
            {tokenChips.map((chip, idx) => (
              <div
                key={`${chip.label}-${pulseKey}`}
                className={pulseKey > 0 ? 'dev-list-item-in' : undefined}
                style={{
                  ...(pulseKey > 0 ? { animationDelay: `${idx * 24}ms` } : {}),
                  padding: '6px 8px',
                  borderRadius: 12,
                  backgroundColor: chip.bg,
                  color: chip.fg,
                  fontSize: '0.7rem',
                  fontWeight: 800,
                  textAlign: 'center',
                }}
              >
                {chip.label}
              </div>
            ))}
          </div>
        </div>

        {/* MODE SWITCHER: IMAGE vs COLOR */}
        <EnhancedConnectedButtonGroup<StudioTab>
          value={tab}
          onChange={(next) => {
            setCardsReady(true);
            setTab(next);
          }}
          options={[
            { value: 'image', label: 'Extrair de Imagem', icon: <ImagePlus size={15} /> },
            { value: 'color', label: 'Cor & Variações', icon: <Palette size={15} /> },
          ]}
        />

        {/* TIGHTLY GROUPED SEGMENTED CARDS (gap: 4px, matching Configurações) */}
        {cardsReady ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {/* CARD 1: IMAGE EXTRACTOR OR COLOR BASE PICKER */}
          {tab === 'image' ? (
            <ExpressiveSegmentedCard index={0} total={3} style={{ padding: '18px 18px', animation: 'none' }}>
              <MonetBusySurface busy={loadingSection === 'palette'}>
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                  Paleta Monet da sua imagem
                </div>
                <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                  Envie um papel de parede, foto ou arte — extraímos as cores direto no seu aparelho.
                </div>
              </div>

              <div
                ref={dropzoneRef}
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  void handleImageFile(e.dataTransfer.files?.[0]);
                }}
                className="dev-pill-press"
                style={{
                  position: 'relative',
                  minHeight: imagePreviewUrl ? 176 : 144,
                  borderRadius: 22,
                  border: `1.5px dashed ${dragActive ? tokens.primary : tokens.outlineVariant}`,
                  backgroundColor: dragActive ? tokens.primaryContainer : tokens.surfaceContainer,
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  cursor: 'pointer',
                  transition: 'border-color 180ms ease, background-color 180ms ease',
                }}
              >
                {imagePreviewUrl ? (
                  <>
                    <img
                      src={imagePreviewUrl}
                      alt="Imagem selecionada para extração Monet"
                      style={{
                        width: '100%',
                        height: 196,
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        right: 12,
                        bottom: 10,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '6px 12px',
                        borderRadius: 999,
                        backgroundColor: 'rgba(0,0,0,0.64)',
                        color: '#FFFFFF',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        border: '1px solid rgba(255,255,255,0.2)',
                      }}
                    >
                      <Upload size={13} />
                      Trocar imagem
                    </span>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', padding: '16px 20px' }}>
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 16,
                        backgroundColor: tokens.primaryContainer,
                        color: tokens.onPrimaryContainer,
                        display: 'inline-grid',
                        placeItems: 'center',
                        marginBottom: 8,
                      }}
                    >
                      <ImagePlus size={22} />
                    </div>
                    <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>
                      Toque para escolher uma imagem
                    </div>
                    <div style={{ fontSize: '0.75rem', color: tokens.onSurfaceVariant, marginTop: 3 }}>
                      PNG, JPG ou WebP
                    </div>
                  </div>
                )}

                {extracting && <ShimmerVeil active={true} tile radius={20} />}

                {extracting && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      backgroundColor: 'rgba(0,0,0,0.34)',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      fontSize: '0.82rem',
                    }}
                  >
                    <MorphingShapeIndicator size={34} label="Extraindo cores Monet" />
                    <span>Extraindo harmonia Monet...</span>
                  </div>
                )}
              </div>

              {extractError && (
                <div
                  style={{
                    marginTop: 10,
                    padding: '8px 12px',
                    borderRadius: 12,
                    backgroundColor: tokens.errorContainer,
                    color: tokens.onErrorContainer,
                    fontSize: '0.78rem',
                    fontWeight: 600,
                  }}
                >
                  {extractError}
                </div>
              )}

              {extractedSeeds.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: tokens.onSurfaceVariant,
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      marginBottom: 10,
                    }}
                  >
                    Cores extraídas ({extractedSeeds.length})
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {extractedSeeds.map((hex, i) => {
                      const sw = extractedSwatches[hex] ?? {
                        primary: hex,
                        secondary: hex,
                        tertiary: hex,
                      };
                      const isSelected = draftSeed.toUpperCase() === hex.toUpperCase();
                      return (
                        <div
                          key={hex}
                          className="dev-list-item-in"
                          style={{ animationDelay: `${i * 45}ms` }}
                          onClick={(e) => {
                            void applyLiveWholeApp({ seedHex: hex }, 'palette', e.currentTarget, true);
                            triggerShimmerPulse();
                          }}
                        >
                          <ApertureThemeSwatch
                            primary={sw.primary}
                            secondary={sw.secondary}
                            tertiary={sw.tertiary}
                            selected={isSelected}
                            label={i === 0 ? 'Dominante' : `Cor ${i + 1}`}
                            sublabel={hex}
                            onClick={() => {}}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              </MonetBusySurface>
            </ExpressiveSegmentedCard>
          ) : (
            <ExpressiveSegmentedCard index={0} total={3} style={{ padding: '18px 18px', animation: 'none' }}>
              <MonetBusySurface busy={loadingSection === 'palette'}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                    Escolha uma cor base
                  </div>
                  <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                    Toque em uma cor, use o seletor livre ou gere cores totalmente aleatórias.
                  </div>
                </div>
                <button
                  type="button"
                  className="dev-pill-press"
                  onClick={() => colorInputRef.current?.click()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '8px 12px',
                    borderRadius: 999,
                    border: `1.5px solid ${tokens.primary}`,
                    backgroundColor: tokens.primaryContainer,
                    color: tokens.onPrimaryContainer,
                    fontSize: '0.76rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Pipette size={14} />
                  <span>Livre</span>
                </button>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
                {swatchList.map((sw, idx) => {
                  const active = draftSeed.toUpperCase() === sw.hex;
                  return (
                    <button
                      key={`${swatchGenKey}-${idx}`}
                      type="button"
                      title={sw.label}
                      aria-label={sw.label}
                      className={swatchGenKey > 0 ? 'dev-pill-press dev-reaction-bounce' : 'dev-pill-press'}
                      onClick={(e) => handlePickBaseColor(sw.hex, e.currentTarget, true)}
                      style={{
                        ...(swatchGenKey > 0 ? { animationDelay: `${idx * 24}ms` } : {}),
                        width: 38,
                        height: 38,
                        borderRadius: 999,
                        border: active ? `2.5px solid ${tokens.onSurface}` : `1px solid ${sw.hex}88`,
                        backgroundColor: sw.hex,
                        color: '#FFFFFF',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        boxShadow: active ? `0 0 0 4px ${sw.hex}44` : undefined,
                        transition: 'background-color 280ms ease, transform 180ms ease, box-shadow 200ms ease',
                      }}
                    >
                      {active && <Check size={16} strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>

              <div
                onClick={handleRegenerateSwatchList}
                style={{ width: '100%' }}
              >
                <EnhancedMorphButton
                  variant="tonal"
                  size="md"
                  fullWidth
                  icon={
                    <Dices
                      size={18}
                      style={{
                        transform: `rotate(${diceSpinDeg}deg)`,
                        transition: 'transform 420ms cubic-bezier(0.2, 0.9, 0.25, 1)',
                      }}
                    />
                  }
                >
                  Regerar cores aleatórias
                </EnhancedMorphButton>
              </div>
              </MonetBusySurface>
            </ExpressiveSegmentedCard>
          )}

          {/* CARD 2: MONET HARMONY ALGORITHMS (ALL 9 AOSP SCHEMES) */}
          <ExpressiveSegmentedCard
            index={1}
            total={3}
            style={{
              padding: '18px 18px',
              animation: 'none',
              contentVisibility: 'auto',
              containIntrinsicSize: 'auto 300px',
            }}
          >
            <MonetBusySurface busy={loadingSection === 'harmony'}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                Harmonia do Motor Monet
              </div>
              <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                Escolha qualquer um dos 9 algoritmos oficiais do Material You.
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(158px, 1fr))',
                gap: 8,
              }}
            >
              {MONET_SCHEME_OPTIONS.map((opt) => {
                const selected = draftStyle === opt.id;
                const sw = schemePreviews[opt.id] ?? {
                  primary: tokens.primary,
                  secondary: tokens.secondary,
                  tertiary: tokens.tertiary,
                };
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className="dev-pill-press"
                    onClick={(e) => {
                      void applyLiveWholeApp({ paletteStyle: opt.id }, 'harmony', e.currentTarget, true);
                      triggerShimmerPulse();
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 16,
                      border: `1px solid ${selected ? tokens.primary : tokens.outlineVariant}`,
                      backgroundColor: selected ? tokens.primaryContainer : tokens.surfaceContainer,
                      color: selected ? tokens.onPrimaryContainer : tokens.onSurface,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      minWidth: 0,
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, minWidth: 0, width: '100%' }}>
                      <span
                        style={{
                          fontWeight: 800,
                          fontSize: '0.8rem',
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {opt.label}
                      </span>
                      <span style={{ display: 'inline-flex', gap: 3, flexShrink: 0 }}>
                        {[sw.primary, sw.secondary, sw.tertiary].map((c, idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 999,
                              backgroundColor: c,
                            }}
                          />
                        ))}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.7rem', opacity: 0.82, lineHeight: 1.3 }}>
                      {opt.shortDesc}
                    </span>
                  </button>
                );
              })}
            </div>
            </MonetBusySurface>
          </ExpressiveSegmentedCard>

          {/* CARD 3: ADVANCED MONET ENGINE PARAMETERS */}
          <ExpressiveSegmentedCard
            index={2}
            total={3}
            style={{
              padding: '16px 18px',
              animation: 'none',
              contentVisibility: 'auto',
              containIntrinsicSize: 'auto 78px',
            }}
          >
            <MonetBusySurface busy={loadingSection === 'advanced'}>
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: 0,
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 12,
                    backgroundColor: tokens.secondaryContainer,
                    color: tokens.onSecondaryContainer,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <SlidersHorizontal size={17} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 800, fontSize: '0.94rem' }}>
                      Parâmetros avançados do Monet
                    </span>
                    {hasCustomAdvanced && (
                      <span
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          backgroundColor: tokens.primaryContainer,
                          color: tokens.onPrimaryContainer,
                        }}
                      >
                        Personalizado
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: tokens.onSurfaceVariant }}>
                    Contraste, saturação HCT, rotação de matiz, brilho e harmonia de notas
                  </div>
                </div>
              </div>
              <ChevronDown
                size={18}
                color={tokens.onSurfaceVariant}
                className={`nsac-chevron-spin${advancedOpen ? ' is-open' : ''}`}
                style={{ flexShrink: 0 }}
              />
            </button>

            {advancedMounted && (
            <div
              data-no-size-morph
              className={`nsac-collapse${advancedAnimOpen ? ' is-open' : ''}`}
              onTransitionEnd={(e) => {
                if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !advancedOpen) {
                  setAdvancedMounted(false);
                }
              }}
            >
              <div className="nsac-collapse-inner">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 14 }}>
                  {/* 1. Contrast Level */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, marginBottom: 4 }}>
                      <span>Nível de contraste</span>
                      <span style={{ color: tokens.primary, fontFamily: 'monospace' }}>
                        {contrastLevel > 0 ? `+${contrastLevel.toFixed(1)}` : contrastLevel.toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.1}
                      value={contrastLevel}
                      onChange={(e) => setContrastLevel(Number(e.target.value))}
                      onPointerUp={(e) =>
                        void applyLiveWholeApp({ contrastLevel: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onTouchEnd={(e) =>
                        void applyLiveWholeApp({ contrastLevel: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onKeyUp={(e) =>
                        void applyLiveWholeApp({ contrastLevel: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      style={{ width: '100%', accentColor: tokens.primary }}
                    />
                  </div>

                  {/* 2. HCT Chroma Scale */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, marginBottom: 4 }}>
                      <span>Saturação (Croma HCT)</span>
                      <span style={{ color: tokens.primary, fontFamily: 'monospace' }}>
                        {Math.round(chromaScale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={1.6}
                      step={0.05}
                      value={chromaScale}
                      onChange={(e) => setChromaScale(Number(e.target.value))}
                      onPointerUp={(e) =>
                        void applyLiveWholeApp({ monetChromaScale: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onTouchEnd={(e) =>
                        void applyLiveWholeApp({ monetChromaScale: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onKeyUp={(e) =>
                        void applyLiveWholeApp({ monetChromaScale: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      style={{ width: '100%', accentColor: tokens.primary }}
                    />
                  </div>

                  {/* 3. HCT Hue Shift */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, marginBottom: 4 }}>
                      <span>Rotação de matiz (HCT)</span>
                      <span style={{ color: tokens.primary, fontFamily: 'monospace' }}>
                        {hueShift > 0 ? `+${hueShift}°` : `${hueShift}°`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-60}
                      max={60}
                      step={5}
                      value={hueShift}
                      onChange={(e) => setHueShift(Number(e.target.value))}
                      onPointerUp={(e) =>
                        void applyLiveWholeApp({ monetHueShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onTouchEnd={(e) =>
                        void applyLiveWholeApp({ monetHueShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onKeyUp={(e) =>
                        void applyLiveWholeApp({ monetHueShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      style={{ width: '100%', accentColor: tokens.primary }}
                    />
                  </div>

                  {/* 4. Tone Brightness Shift */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, marginBottom: 4 }}>
                      <span>Luminosidade dos tons</span>
                      <span style={{ color: tokens.primary, fontFamily: 'monospace' }}>
                        {toneShift > 0 ? `+${toneShift}` : `${toneShift}`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={1}
                      value={toneShift}
                      onChange={(e) => setToneShift(Number(e.target.value))}
                      onPointerUp={(e) =>
                        void applyLiveWholeApp({ monetToneShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onTouchEnd={(e) =>
                        void applyLiveWholeApp({ monetToneShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      onKeyUp={(e) =>
                        void applyLiveWholeApp({ monetToneShift: Number(e.currentTarget.value) }, 'advanced', e.currentTarget, true)
                      }
                      style={{ width: '100%', accentColor: tokens.primary }}
                    />
                  </div>

                  {/* 5. Harmonize Grades */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 14,
                      backgroundColor: tokens.surfaceContainer,
                      border: `1px solid ${tokens.outlineVariant}`,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>
                        Harmonizar cores de notas
                      </div>
                      <div style={{ fontSize: '0.72rem', color: tokens.onSurfaceVariant }}>
                        Mistura verde/âmbar das notas com a paleta Monet ativa
                      </div>
                    </div>
                    <ExpressiveSwitch
                      checked={harmonizeGrades}
                      onChange={(val) =>
                        void applyLiveWholeApp({ monetHarmonizeGrades: val }, 'advanced', undefined, true)
                      }
                    />
                  </div>

                  {hasCustomAdvanced && (
                    <div onClick={(e) => handleResetAdvanced(e.currentTarget)}>
                      <EnhancedMorphButton
                        variant="outlined"
                        size="sm"
                        fullWidth
                        icon={<RotateCcw size={14} />}
                      >
                        Restaurar parâmetros padrão
                      </EnhancedMorphButton>
                    </div>
                  )}
                </div>
              </div>
            </div>
            )}
            </MonetBusySurface>
          </ExpressiveSegmentedCard>
        </div>
        ) : (
          <div style={{ minHeight: 540 }} aria-hidden="true" />
        )}

        {/* STICKY ACTION BAR */}
        <div
          style={{
            position: 'sticky',
            bottom: 12,
            zIndex: 10,
            padding: '10px 12px',
            borderRadius: 24,
            backgroundColor: tokens.surfaceContainerHigh,
            border: `1px solid ${tokens.outlineVariant}`,
            boxShadow: '0 10px 28px rgba(0,0,0,0.28)',
          }}
        >
          <MonetBusySurface busy={loadingSection === 'bar'} indicatorSize={28}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div onClick={(e) => void handleRandomizeEverything(e.currentTarget)}>
                <EnhancedMorphButton
                  variant="tonal"
                  size="md"
                  disabled={loadingSection === 'bar'}
                  icon={<Shuffle size={16} />}
                >
                  Tudo aleatório
                </EnhancedMorphButton>
              </div>

              <div
                style={{ flex: 1 }}
                onClick={(e) => {
                  if (!applied) handleApplyAndClose(e.currentTarget);
                }}
              >
                <EnhancedMorphButton
                  variant="filled"
                  size="md"
                  fullWidth
                  disabled={applied}
                  icon={applied ? <Check size={17} strokeWidth={3} /> : <Sparkles size={16} />}
                >
                  {applied ? 'Tema aplicado!' : 'Aplicar no n²sac'}
                </EnhancedMorphButton>
              </div>
            </div>
          </MonetBusySurface>
        </div>
      </div>
    </PushedPage>
  );
};
