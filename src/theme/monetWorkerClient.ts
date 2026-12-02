import { argbFromRgb } from '@material/material-color-utilities';
import {
  extractMonetSeedsFromImageFile,
  generateCompletelyRandomMonetSeed,
  generateM3ColorTokens,
  MONET_SCHEME_OPTIONS,
  previewSwatchForSeed,
  type M3ColorTokens,
  type MonetAdvancedParams,
  type MonetImageExtraction,
  type MonetSchemeStyle,
} from './materialYou';
import type { MonetWorkerRequest, MonetWorkerResponse } from './monetWorker';

let sharedWorker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (res: MonetWorkerResponse) => void>();

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(new URL('./monetWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (ev: MessageEvent<MonetWorkerResponse>) => {
      const res = ev.data;
      const resolve = pending.get(res.id);
      if (resolve) {
        pending.delete(res.id);
        resolve(res);
      }
    };
    worker.onerror = () => {
      sharedWorker = null;
      pending.clear();
    };
    sharedWorker = worker;
    return worker;
  } catch {
    return null;
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function callWorker<T extends MonetWorkerResponse>(
  req: DistributiveOmit<MonetWorkerRequest, 'id'>,
  transfer?: Transferable[]
): Promise<T | null> {
  const worker = getWorker();
  if (!worker) return Promise.resolve(null);
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, (res) => resolve(res as T));
    worker.postMessage({ ...req, id } as MonetWorkerRequest, transfer ?? []);
  });
}

/** Extracts Monet seeds from a local image file with Celebi quantization running off the main thread. */
export async function extractMonetImageOffThread(file: File): Promise<MonetImageExtraction> {
  const worker = getWorker();
  if (!worker) {
    return extractMonetSeedsFromImageFile(file);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler essa imagem.'));
      el.src = objectUrl;
    });

    const sampleSize = 128;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleSize;
    sampleCanvas.height = sampleSize;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sampleCtx) throw new Error('Canvas indisponível neste navegador.');
    sampleCtx.drawImage(img, 0, 0, sampleSize, sampleSize);
    const { data } = sampleCtx.getImageData(0, 0, sampleSize, sampleSize);

    const rawPixels = new Uint32Array(sampleSize * sampleSize);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i + 3] ?? 255) < 128) continue;
      rawPixels[count++] = argbFromRgb(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) >>> 0;
    }
    const pixels = rawPixels.slice(0, count);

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

    const res = await callWorker<Extract<MonetWorkerResponse, { type: 'quantize_image' }>>(
      { type: 'quantize_image', pixels },
      [pixels.buffer]
    );

    if (!res) {
      return extractMonetSeedsFromImageFile(file);
    }

    return {
      seeds: res.seeds,
      primarySeed: res.primarySeed,
      previewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface FullRandomMonetResult {
  seedHex: string;
  paletteStyle: MonetSchemeStyle;
  monetChromaScale: number;
  monetHueShift: number;
  monetToneShift: number;
  contrastLevel: number;
  monetHarmonizeGrades: boolean;
}

/** Generates a complete random Monet theme (color + scheme + advanced Monet params) in the Web Worker. */
export async function generateFullRandomMonetOffThread(
  currentStyle: MonetSchemeStyle
): Promise<FullRandomMonetResult> {
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'random_full_monet' }>>({
    type: 'random_full_monet',
    currentStyle,
  });
  if (res) {
    return {
      seedHex: res.seedHex,
      paletteStyle: res.paletteStyle,
      monetChromaScale: res.monetChromaScale,
      monetHueShift: res.monetHueShift,
      monetToneShift: res.monetToneShift,
      contrastLevel: res.contrastLevel,
      monetHarmonizeGrades: res.monetHarmonizeGrades,
    };
  }
  return {
    seedHex: generateCompletelyRandomMonetSeed(),
    paletteStyle: currentStyle === 'expressive' ? 'vibrant' : 'expressive',
    monetChromaScale: 1.15,
    monetHueShift: 15,
    monetToneShift: 0,
    contrastLevel: 0,
    monetHarmonizeGrades: true,
  };
}

/** Computes all 9 AOSP scheme swatch previews in the Web Worker without blocking main-thread renders. */
export async function computeSchemePreviewsOffThread(
  seedHex: string,
  isDark: boolean,
  advanced: MonetAdvancedParams
): Promise<Record<string, { primary: string; secondary: string; tertiary: string }>> {
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'scheme_previews' }>>({
    type: 'scheme_previews',
    seedHex,
    isDark,
    advanced,
  });
  if (res) return res.previews;
  const fallback: Record<string, { primary: string; secondary: string; tertiary: string }> = {};
  for (const opt of MONET_SCHEME_OPTIONS) {
    fallback[opt.id] = previewSwatchForSeed(seedHex, opt.id, isDark, advanced);
  }
  return fallback;
}

/**
 * Computes the complete M3ColorTokens (and optionally all 9 scheme swatch previews)
 * off the main thread in the Web Worker so applying a theme costs 0ms of HCT math on the UI thread.
 */
export async function generateM3TokensOffThread(params: {
  seedHex: string;
  isDark: boolean;
  isAmoled: boolean;
  contrastLevel: number;
  style: MonetSchemeStyle;
  advanced: MonetAdvancedParams;
  includeSchemePreviews?: boolean;
}): Promise<{
  tokens: M3ColorTokens;
  previews?: Record<string, { primary: string; secondary: string; tertiary: string }>;
}> {
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'generate_tokens' }>>({
    type: 'generate_tokens',
    seedHex: params.seedHex,
    isDark: params.isDark,
    isAmoled: params.isAmoled,
    contrastLevel: params.contrastLevel,
    style: params.style,
    advanced: params.advanced,
    includeSchemePreviews: params.includeSchemePreviews,
  });
  if (res) {
    return { tokens: res.tokens, previews: res.previews };
  }
  const tokens = generateM3ColorTokens(
    params.seedHex,
    params.isDark,
    params.isAmoled,
    params.contrastLevel,
    params.style,
    params.advanced
  );
  let previews: Record<string, { primary: string; secondary: string; tertiary: string }> | undefined;
  if (params.includeSchemePreviews) {
    previews = {};
    for (const opt of MONET_SCHEME_OPTIONS) {
      previews[opt.id] = previewSwatchForSeed(params.seedHex, opt.id, params.isDark, params.advanced);
    }
  }
  return { tokens, previews };
}
