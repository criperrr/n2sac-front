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
import type {
  BatchPresetPreviewInput,
  MonetSwatchPreview,
  MonetWorkerRequest,
  MonetWorkerResponse,
} from './monetWorker';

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

export interface ExtractMonetImageOptions {
  style?: MonetSchemeStyle;
  isDark?: boolean;
  advanced?: MonetAdvancedParams;
}

export interface MonetImageExtractionResult extends MonetImageExtraction {
  extractedSwatches?: Record<string, MonetSwatchPreview>;
}

function canvasToBlobUrl(canvas: HTMLCanvasElement, mime = 'image/jpeg', quality = 0.84): Promise<string> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob ? URL.createObjectURL(blob) : '');
      },
      mime,
      quality
    );
  });
}

async function createThumbPreviewUrlFromSource(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number
): Promise<string> {
  const maxDim = 720;
  const scale = Math.min(1, maxDim / Math.max(naturalWidth || 1, naturalHeight || 1));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round((naturalWidth || 1) * scale));
  thumbCanvas.height = Math.max(1, Math.round((naturalHeight || 1) * scale));
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) return '';
  thumbCtx.drawImage(source, 0, 0, thumbCanvas.width, thumbCanvas.height);
  return canvasToBlobUrl(thumbCanvas, 'image/jpeg', 0.84);
}

/** Extracts Monet seeds from a local image file with sampling & Celebi quantization running off the main thread. */
export async function extractMonetImageOffThread(
  file: File,
  options?: ExtractMonetImageOptions
): Promise<MonetImageExtractionResult> {
  const worker = getWorker();
  if (!worker) {
    const fallback = await extractMonetSeedsFromImageFile(file);
    let extractedSwatches: Record<string, MonetSwatchPreview> | undefined;
    if (options?.style !== undefined && options.isDark !== undefined && options.advanced !== undefined) {
      extractedSwatches = {};
      for (const hex of fallback.seeds) {
        extractedSwatches[hex] = previewSwatchForSeed(hex, options.style, options.isDark, options.advanced);
      }
    }
    return { ...fallback, extractedSwatches };
  }

  // Fast path: ImageBitmap (128x128 resize) + OffscreenCanvas in Worker (0ms main-thread pixel loop)
  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined') {
    let previewUrl = '';
    try {
      const bitmap = await createImageBitmap(file, { resizeWidth: 128, resizeHeight: 128 });
      const workerPromise = callWorker<Extract<MonetWorkerResponse, { type: 'quantize_bitmap' }>>(
        {
          type: 'quantize_bitmap',
          bitmap,
          style: options?.style,
          isDark: options?.isDark,
          advanced: options?.advanced,
        },
        [bitmap]
      );

      let previewPromise: Promise<string>;
      if (file.size <= 1_500_000) {
        previewUrl = URL.createObjectURL(file);
        previewPromise = Promise.resolve(previewUrl);
      } else {
        previewPromise = createImageBitmap(file).then(async (fullBitmap) => {
          try {
            const url = await createThumbPreviewUrlFromSource(
              fullBitmap,
              fullBitmap.width,
              fullBitmap.height
            );
            previewUrl = url;
            return url;
          } finally {
            fullBitmap.close();
          }
        });
      }

      const [res, resolvedPreviewUrl] = await Promise.all([workerPromise, previewPromise]);
      if (res) {
        return {
          seeds: res.seeds,
          primarySeed: res.primarySeed,
          previewUrl: resolvedPreviewUrl,
          extractedSwatches: res.extractedSwatches,
        };
      }
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    } catch {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
      // Fall through to 128x128 canvas RGBA transfer path (e.g. WebView 91 without resize options)
    }
  }

  // Fallback path (WebView 91 / no OffscreenCanvas): 128x128 canvas getImageData -> transfer [data.buffer]
  const reuseFileObjectUrl = file.size <= 1_500_000;
  const objectUrl = URL.createObjectURL(file);
  let returnedPreviewUrl = '';
  let transferOwnershipToCaller = false;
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

    const workerPromise = callWorker<Extract<MonetWorkerResponse, { type: 'quantize_rgba' }>>(
      {
        type: 'quantize_rgba',
        rgba: data,
        style: options?.style,
        isDark: options?.isDark,
        advanced: options?.advanced,
      },
      [data.buffer]
    );

    const previewPromise = reuseFileObjectUrl
      ? Promise.resolve(objectUrl)
      : createThumbPreviewUrlFromSource(img, img.naturalWidth || 1, img.naturalHeight || 1);

    const [res, previewUrl] = await Promise.all([workerPromise, previewPromise]);
    returnedPreviewUrl = previewUrl;

    if (!res) {
      if (returnedPreviewUrl && returnedPreviewUrl !== objectUrl && returnedPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(returnedPreviewUrl);
      }
      return extractMonetSeedsFromImageFile(file);
    }

    transferOwnershipToCaller = true;
    return {
      seeds: res.seeds,
      primarySeed: res.primarySeed,
      previewUrl: returnedPreviewUrl,
      extractedSwatches: res.extractedSwatches,
    };
  } finally {
    if (!(reuseFileObjectUrl && transferOwnershipToCaller)) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export interface FullRandomMonetOptions {
  isDark?: boolean;
  isAmoled?: boolean;
  includeSchemePreviews?: boolean;
  extractedSeeds?: string[];
}

export interface FullRandomMonetResult {
  seedHex: string;
  paletteStyle: MonetSchemeStyle;
  monetChromaScale: number;
  monetHueShift: number;
  monetToneShift: number;
  contrastLevel: number;
  monetHarmonizeGrades: boolean;
  tokens?: M3ColorTokens;
  previews?: Record<string, MonetSwatchPreview>;
  extractedSwatches?: Record<string, MonetSwatchPreview>;
}

/** Generates a complete random Monet theme (color + scheme + advanced Monet params, and optionally tokens/previews in 1 round-trip) in the Web Worker. */
export async function generateFullRandomMonetOffThread(
  currentStyle: MonetSchemeStyle,
  options?: FullRandomMonetOptions
): Promise<FullRandomMonetResult> {
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'random_full_monet' }>>({
    type: 'random_full_monet',
    currentStyle,
    isDark: options?.isDark,
    isAmoled: options?.isAmoled,
    includeSchemePreviews: options?.includeSchemePreviews,
    extractedSeeds: options?.extractedSeeds,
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
      tokens: res.tokens,
      previews: res.previews,
      extractedSwatches: res.extractedSwatches,
    };
  }
  const seedHex = generateCompletelyRandomMonetSeed();
  const paletteStyle: MonetSchemeStyle = currentStyle === 'expressive' ? 'vibrant' : 'expressive';
  const monetChromaScale = 1.15;
  const monetHueShift = 15;
  const monetToneShift = 0;
  const contrastLevel = 0;
  const monetHarmonizeGrades = true;

  let tokens: M3ColorTokens | undefined;
  let previews: Record<string, MonetSwatchPreview> | undefined;
  let extractedSwatches: Record<string, MonetSwatchPreview> | undefined;

  if (options?.isDark !== undefined) {
    const advanced: MonetAdvancedParams = {
      chromaScale: monetChromaScale,
      hueShift: monetHueShift,
      toneShift: monetToneShift,
      harmonizeGrades: monetHarmonizeGrades,
    };
    tokens = generateM3ColorTokens(
      seedHex,
      options.isDark,
      options.isAmoled ?? false,
      contrastLevel,
      paletteStyle,
      advanced
    );
    if (options.includeSchemePreviews) {
      previews = {};
      for (const opt of MONET_SCHEME_OPTIONS) {
        previews[opt.id] = previewSwatchForSeed(seedHex, opt.id, options.isDark, advanced);
      }
    }
    if (options.extractedSeeds && options.extractedSeeds.length > 0) {
      extractedSwatches = {};
      for (const hex of options.extractedSeeds) {
        extractedSwatches[hex] = previewSwatchForSeed(hex, paletteStyle, options.isDark, advanced);
      }
    }
  }

  return {
    seedHex,
    paletteStyle,
    monetChromaScale,
    monetHueShift,
    monetToneShift,
    contrastLevel,
    monetHarmonizeGrades,
    tokens,
    previews,
    extractedSwatches,
  };
}

/** Computes all 9 AOSP scheme swatch previews in the Web Worker without blocking main-thread renders. */
export async function computeSchemePreviewsOffThread(
  seedHex: string,
  isDark: boolean,
  advanced: MonetAdvancedParams
): Promise<Record<string, MonetSwatchPreview>> {
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'scheme_previews' }>>({
    type: 'scheme_previews',
    seedHex,
    isDark,
    advanced,
  });
  if (res) return res.previews;
  const fallback: Record<string, MonetSwatchPreview> = {};
  for (const opt of MONET_SCHEME_OPTIONS) {
    fallback[opt.id] = previewSwatchForSeed(seedHex, opt.id, isDark, advanced);
  }
  return fallback;
}

/**
 * Computes swatch previews ({ primary, secondary, tertiary }) for a batch of saved Monet presets
 * off the main thread in the Web Worker.
 */
export async function computePresetPreviewsBatchOffThread(
  presets: BatchPresetPreviewInput[],
  isDark: boolean
): Promise<Record<string, MonetSwatchPreview>> {
  if (presets.length === 0) return {};
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'batch_preset_previews' }>>({
    type: 'batch_preset_previews',
    isDark,
    presets,
  });
  if (res) return res.previews;
  const fallback: Record<string, MonetSwatchPreview> = {};
  for (const p of presets) {
    const t = generateM3ColorTokens(
      p.seedHex,
      isDark,
      false,
      p.contrastLevel,
      p.paletteStyle,
      {
        chromaScale: p.monetChromaScale,
        hueShift: p.monetHueShift,
        toneShift: p.monetToneShift,
        harmonizeGrades: p.monetHarmonizeGrades,
      }
    );
    fallback[p.id] = { primary: t.primary, secondary: t.secondary, tertiary: t.tertiary };
  }
  return fallback;
}

/**
 * Computes the complete M3ColorTokens (and optionally all 9 scheme swatch previews + extracted swatches)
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
  extractedSeeds?: string[];
}): Promise<{
  tokens: M3ColorTokens;
  previews?: Record<string, MonetSwatchPreview>;
  extractedSwatches?: Record<string, MonetSwatchPreview>;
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
    extractedSeeds: params.extractedSeeds,
  });
  if (res) {
    return {
      tokens: res.tokens,
      previews: res.previews,
      extractedSwatches: res.extractedSwatches,
    };
  }
  const tokens = generateM3ColorTokens(
    params.seedHex,
    params.isDark,
    params.isAmoled,
    params.contrastLevel,
    params.style,
    params.advanced
  );
  let previews: Record<string, MonetSwatchPreview> | undefined;
  if (params.includeSchemePreviews) {
    previews = {};
    for (const opt of MONET_SCHEME_OPTIONS) {
      previews[opt.id] = previewSwatchForSeed(params.seedHex, opt.id, params.isDark, params.advanced);
    }
  }
  let extractedSwatches: Record<string, MonetSwatchPreview> | undefined;
  if (params.extractedSeeds && params.extractedSeeds.length > 0) {
    extractedSwatches = {};
    for (const hex of params.extractedSeeds) {
      extractedSwatches[hex] = previewSwatchForSeed(hex, params.style, params.isDark, params.advanced);
    }
  }
  return { tokens, previews, extractedSwatches };
}

export interface BatchScopedTokenInput {
  key: string;
  seedHex: string;
  paletteStyle: MonetSchemeStyle | 'editorial';
  contrastLevel: number;
  chromaScale: number;
  hueShift: number;
  toneShift: number;
  harmonizeGrades: boolean;
}

/**
 * Computes adaptive M3 tokens for multiple profile themes in 1 single Worker `postMessage`
 * (used when pre-warming visible Ranking classmates off-thread).
 */
export async function computeScopedTokensBatchOffThread(
  items: BatchScopedTokenInput[],
  isDark: boolean,
  isAmoled: boolean
): Promise<Record<string, M3ColorTokens>> {
  if (items.length === 0) return {};
  const res = await callWorker<Extract<MonetWorkerResponse, { type: 'batch_scoped_tokens' }>>({
    type: 'batch_scoped_tokens',
    isDark,
    isAmoled,
    items,
  });
  if (res?.tokensByKey) {
    return res.tokensByKey;
  }
  const fallback: Record<string, M3ColorTokens> = {};
  for (const item of items) {
    fallback[item.key] = generateM3ColorTokens(
      item.seedHex,
      isDark,
      isAmoled,
      item.contrastLevel,
      item.paletteStyle,
      {
        chromaScale: item.chromaScale,
        hueShift: item.hueShift,
        toneShift: item.toneShift,
        harmonizeGrades: item.harmonizeGrades,
      }
    );
  }
  return fallback;
}
