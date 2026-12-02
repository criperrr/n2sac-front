import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ProfileThemePayload } from '../api/types';
import {
  generateM3ColorTokens,
  normalizeHexColor,
  type M3ColorTokens,
  type MonetSchemeStyle,
  type PaletteStyle,
} from './materialYou';
import {
  computeScopedTokensBatchOffThread,
  generateM3TokensOffThread,
  type BatchScopedTokenInput,
} from './monetWorkerClient';
import {
  buildM3TokenCacheKey,
  buildScopedM3CssVars,
  ThemeContext,
  useM3Theme,
  type ThemeContextValue,
} from './ThemeContext';

interface ScopedLruEntry {
  tokens: M3ColorTokens;
  cssVars: React.CSSProperties;
}

const MAX_LRU_ENTRIES = 64;
const scopedTokenLru = new Map<string, ScopedLruEntry>();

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

function clamp(val: number, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function lruPeek(key: string): ScopedLruEntry | undefined {
  return scopedTokenLru.get(key);
}

function lruTouch(key: string): void {
  const hit = scopedTokenLru.get(key);
  if (!hit) return;
  scopedTokenLru.delete(key);
  scopedTokenLru.set(key, hit);
}

function lruGet(key: string): ScopedLruEntry | undefined {
  const hit = scopedTokenLru.get(key);
  if (!hit) return undefined;
  scopedTokenLru.delete(key);
  scopedTokenLru.set(key, hit);
  return hit;
}

function lruSetEntry(key: string, entry: ScopedLruEntry): ScopedLruEntry {
  if (scopedTokenLru.has(key)) {
    scopedTokenLru.delete(key);
  }
  scopedTokenLru.set(key, entry);
  while (scopedTokenLru.size > MAX_LRU_ENTRIES) {
    const oldestKey = scopedTokenLru.keys().next().value;
    if (oldestKey === undefined) break;
    scopedTokenLru.delete(oldestKey);
  }
  return entry;
}

function lruSet(key: string, tokens: M3ColorTokens): ScopedLruEntry {
  return lruSetEntry(key, {
    tokens,
    cssVars: buildScopedM3CssVars(tokens),
  });
}

/**
 * Normalizes a profile theme payload, falling back to a legacy `accent_hex` (`fidelity` recipe)
 * when talking to older servers or legacy profile records.
 */
export function resolveProfileTheme(
  theme?: ProfileThemePayload | null,
  fallbackAccentHex?: string | null
): ProfileThemePayload | null {
  if (theme) {
    const seed = normalizeHexColor(theme.seed_hex);
    if (seed) {
      const style: PaletteStyle = VALID_PALETTE_STYLES.has(theme.palette_style)
        ? theme.palette_style
        : 'fidelity';
      return {
        v: theme.v ?? 1,
        name: theme.name ? theme.name.trim().slice(0, 32) : null,
        seed_hex: seed,
        palette_style: style,
        contrast_level: clamp(theme.contrast_level, -1, 1, 0),
        chroma_scale: clamp(theme.chroma_scale, 0.2, 2.0, 1),
        hue_shift: clamp(theme.hue_shift, -180, 180, 0),
        tone_shift: clamp(theme.tone_shift, -20, 20, 0),
        harmonize_grades:
          typeof theme.harmonize_grades === 'boolean' ? theme.harmonize_grades : true,
      };
    }
  }

  const fallbackSeed = normalizeHexColor(fallbackAccentHex);
  if (fallbackSeed) {
    return {
      v: 1,
      name: null,
      seed_hex: fallbackSeed,
      palette_style: 'fidelity',
      contrast_level: 0,
      chroma_scale: 1,
      hue_shift: 0,
      tone_shift: 0,
      harmonize_grades: true,
    };
  }

  return null;
}

function cacheKeyForTheme(
  theme: ProfileThemePayload,
  isDark: boolean,
  isAmoled: boolean
): string {
  return buildM3TokenCacheKey(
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
}

/**
 * Precomputes adaptive M3 tokens for a profile theme off-thread (via `monetWorker`)
 * and warms the in-memory LRU cache so subsequent renders hit in 0ms.
 */
export async function prefetchScopedProfileTokens(
  theme: ProfileThemePayload | null | undefined,
  isDark: boolean,
  isAmoled: boolean
): Promise<M3ColorTokens | null> {
  const resolved = resolveProfileTheme(theme);
  if (!resolved) return null;
  const key = cacheKeyForTheme(resolved, isDark, isAmoled);
  const existing = lruGet(key);
  if (existing) return existing.tokens;

  let tokens: M3ColorTokens;
  if (resolved.palette_style === 'editorial') {
    tokens = generateM3ColorTokens(
      resolved.seed_hex,
      isDark,
      isAmoled,
      resolved.contrast_level,
      'editorial',
      {
        chromaScale: resolved.chroma_scale,
        hueShift: resolved.hue_shift,
        toneShift: resolved.tone_shift,
        harmonizeGrades: resolved.harmonize_grades,
      }
    );
  } else {
    const res = await generateM3TokensOffThread({
      seedHex: resolved.seed_hex,
      isDark,
      isAmoled,
      contrastLevel: resolved.contrast_level,
      style: resolved.palette_style as MonetSchemeStyle,
      advanced: {
        chromaScale: resolved.chroma_scale,
        hueShift: resolved.hue_shift,
        toneShift: resolved.tone_shift,
        harmonizeGrades: resolved.harmonize_grades,
      },
    });
    tokens = res.tokens;
  }

  lruSet(key, tokens);
  return tokens;
}

/**
 * Batch-precomputes adaptive M3 tokens for multiple profile themes in 1 single
 * `monetWorker` postMessage and warms `scopedTokenLru` (tokens + pre-serialized CSS vars).
 */
export async function prefetchScopedProfileTokensBatch(
  themes: Array<ProfileThemePayload | null | undefined>,
  isDark: boolean,
  isAmoled: boolean
): Promise<void> {
  const pending: BatchScopedTokenInput[] = [];
  const seenKeys = new Set<string>();

  for (const raw of themes) {
    const resolved = resolveProfileTheme(raw);
    if (!resolved) continue;
    const key = cacheKeyForTheme(resolved, isDark, isAmoled);
    if (seenKeys.has(key) || lruGet(key)) continue;
    seenKeys.add(key);
    pending.push({
      key,
      seedHex: resolved.seed_hex,
      paletteStyle: resolved.palette_style,
      contrastLevel: resolved.contrast_level,
      chromaScale: resolved.chroma_scale,
      hueShift: resolved.hue_shift,
      toneShift: resolved.tone_shift,
      harmonizeGrades: resolved.harmonize_grades,
    });
  }

  if (pending.length === 0) return;
  const tokensByKey = await computeScopedTokensBatchOffThread(pending, isDark, isAmoled);
  for (const [key, tokens] of Object.entries(tokensByKey)) {
    if (!lruGet(key)) {
      lruSet(key, tokens);
    }
  }
}

const EMPTY_CSS_VARS: React.CSSProperties = {};

export interface ScopedProfileTokensResult {
  tokens: M3ColorTokens;
  resolvedTheme: ProfileThemePayload | null;
  isScoped: boolean;
  cssVars: React.CSSProperties;
  cacheKey: string | null;
}

/**
 * Generates adaptive M3 tokens for a profile theme in the viewer's current
 * Light / Dark / AMOLED polarity without touching `document.documentElement`.
 *
 * Uses a 64-entry LRU cache (0ms synchronous hits on repeat opens) with a pure
 * read during render (`lruPeek`) and LRU touch/insertion strictly inside `useEffect`.
 */
export function useScopedProfileTokens(
  theme?: ProfileThemePayload | null,
  fallbackAccentHex?: string | null
): ScopedProfileTokensResult {
  const parent = useM3Theme();
  const { effectiveIsDark, effectiveIsAmoled } = parent;

  const resolvedTheme = useMemo(
    () => resolveProfileTheme(theme, fallbackAccentHex),
    [
      theme?.v,
      theme?.name,
      theme?.seed_hex,
      theme?.palette_style,
      theme?.contrast_level,
      theme?.chroma_scale,
      theme?.hue_shift,
      theme?.tone_shift,
      theme?.harmonize_grades,
      fallbackAccentHex,
    ]
  );

  const cacheKey = useMemo(
    () => (resolvedTheme ? cacheKeyForTheme(resolvedTheme, effectiveIsDark, effectiveIsAmoled) : null),
    [resolvedTheme, effectiveIsDark, effectiveIsAmoled]
  );

  // Pure read during render — never mutates `scopedTokenLru` in render/useMemo.
  const cachedEntry = cacheKey ? lruPeek(cacheKey) : undefined;

  const resolvedEntry = useMemo<ScopedLruEntry | null>(() => {
    if (!resolvedTheme || !cacheKey) return null;
    if (cachedEntry) return cachedEntry;
    // First-frame zero-flash synchronous computation when cache hasn't been warmed yet
    const computed = generateM3ColorTokens(
      resolvedTheme.seed_hex,
      effectiveIsDark,
      effectiveIsAmoled,
      resolvedTheme.contrast_level,
      resolvedTheme.palette_style,
      {
        chromaScale: resolvedTheme.chroma_scale,
        hueShift: resolvedTheme.hue_shift,
        toneShift: resolvedTheme.tone_shift,
        harmonizeGrades: resolvedTheme.harmonize_grades,
      }
    );
    return {
      tokens: computed,
      cssVars: buildScopedM3CssVars(computed),
    };
  }, [
    resolvedTheme,
    cacheKey,
    cachedEntry,
    effectiveIsDark,
    effectiveIsAmoled,
  ]);

  // Perform all LRU Map mutations (touch / insertion) strictly outside render.
  useEffect(() => {
    if (!cacheKey || !resolvedEntry) return;
    if (scopedTokenLru.has(cacheKey)) {
      lruTouch(cacheKey);
    } else {
      lruSetEntry(cacheKey, resolvedEntry);
    }
  }, [cacheKey, resolvedEntry]);

  const isScoped = resolvedTheme !== null && resolvedEntry !== null;

  return {
    tokens: resolvedEntry ? resolvedEntry.tokens : parent.tokens,
    resolvedTheme,
    isScoped,
    cssVars: resolvedEntry ? resolvedEntry.cssVars : EMPTY_CSS_VARS,
    cacheKey,
  };
}

/**
 * Wraps a DOM subtree in an isolated adaptive Material 3 theme derived from a profile's
 * Monet recipe, adapted to the viewer's Light / Dark / AMOLED mode.
 *
 * Overrides both local `--m3-*` CSS custom properties and `ThemeContext` without touching
 * `document.documentElement`. Suppresses first-paint / theme-swap CSS transitions inside
 * the scoped subtree for 1 paint cycle via `.nsac-instant-theme`.
 */
export const ScopedProfileTheme: React.FC<{
  theme?: ProfileThemePayload | null;
  fallbackAccentHex?: string | null;
  style?: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
}> = ({ theme, fallbackAccentHex, style, className, children }) => {
  const parentCtx = useM3Theme();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { tokens: scopedTokens, resolvedTheme, isScoped, cssVars, cacheKey } = useScopedProfileTokens(
    theme,
    fallbackAccentHex
  );

  // Suppress CSS color/border transitions across the scoped modal subtree on first paint
  // and whenever the viewed profile's theme changes, preventing dozens of simultaneous
  // transitions from firing during modal open or profile switches.
  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    el.classList.add('nsac-instant-theme');
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        el.classList.remove('nsac-instant-theme');
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      el.classList.remove('nsac-instant-theme');
    };
  }, [cacheKey]);

  const scopedContextValue = useMemo<ThemeContextValue>(() => {
    if (!isScoped || !resolvedTheme) return parentCtx;
    return {
      ...parentCtx,
      tokens: scopedTokens,
      effectiveSeedHex: resolvedTheme.seed_hex,
      effectiveStyle: resolvedTheme.palette_style,
    };
  }, [parentCtx, isScoped, resolvedTheme, scopedTokens]);

  const wrapperStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!isScoped) return style;
    return style ? { ...cssVars, ...style } : cssVars;
  }, [isScoped, cssVars, style]);

  return (
    <div ref={wrapperRef} className={className} style={wrapperStyle}>
      <ThemeContext.Provider value={scopedContextValue}>{children}</ThemeContext.Provider>
    </div>
  );
};
