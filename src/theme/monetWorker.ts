import {
  argbFromHex,
  DislikeAnalyzer,
  Hct,
  hexFromArgb,
  QuantizerCelebi,
  Score,
} from '@material/material-color-utilities';
import {
  generateM3ColorTokens,
  MONET_SCHEME_OPTIONS,
  previewSwatchForSeed,
  type M3ColorTokens,
  type MonetAdvancedParams,
  type MonetSchemeStyle,
} from './materialYou';

export type MonetSwatchPreview = {
  primary: string;
  secondary: string;
  tertiary: string;
};

export interface BatchPresetPreviewInput {
  id: string;
  seedHex: string;
  paletteStyle: MonetSchemeStyle;
  contrastLevel: number;
  monetChromaScale: number;
  monetHueShift: number;
  monetToneShift: number;
  monetHarmonizeGrades: boolean;
}

export type MonetWorkerRequest =
  | {
      id: number;
      type: 'quantize_image';
      pixels: Uint32Array;
      style?: MonetSchemeStyle;
      isDark?: boolean;
      advanced?: MonetAdvancedParams;
    }
  | {
      id: number;
      type: 'quantize_bitmap';
      bitmap: ImageBitmap;
      style?: MonetSchemeStyle;
      isDark?: boolean;
      advanced?: MonetAdvancedParams;
    }
  | {
      id: number;
      type: 'quantize_rgba';
      rgba: Uint8ClampedArray;
      style?: MonetSchemeStyle;
      isDark?: boolean;
      advanced?: MonetAdvancedParams;
    }
  | {
      id: number;
      type: 'random_full_monet';
      currentStyle: MonetSchemeStyle;
      isDark?: boolean;
      isAmoled?: boolean;
      includeSchemePreviews?: boolean;
      extractedSeeds?: string[];
    }
  | {
      id: number;
      type: 'scheme_previews';
      seedHex: string;
      isDark: boolean;
      advanced: MonetAdvancedParams;
    }
  | {
      id: number;
      type: 'generate_tokens';
      seedHex: string;
      isDark: boolean;
      isAmoled: boolean;
      contrastLevel: number;
      style: MonetSchemeStyle;
      advanced: MonetAdvancedParams;
      includeSchemePreviews?: boolean;
      extractedSeeds?: string[];
    }
  | {
      id: number;
      type: 'batch_preset_previews';
      isDark: boolean;
      presets: BatchPresetPreviewInput[];
    }
  | {
      id: number;
      type: 'batch_scoped_tokens';
      isDark: boolean;
      isAmoled: boolean;
      items: Array<{
        key: string;
        seedHex: string;
        paletteStyle: MonetSchemeStyle | 'editorial';
        contrastLevel: number;
        chromaScale: number;
        hueShift: number;
        toneShift: number;
        harmonizeGrades: boolean;
      }>;
    };

export type MonetWorkerResponse =
  | {
      id: number;
      type: 'quantize_image';
      seeds: string[];
      primarySeed: string;
      extractedSwatches?: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'quantize_bitmap';
      seeds: string[];
      primarySeed: string;
      extractedSwatches?: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'quantize_rgba';
      seeds: string[];
      primarySeed: string;
      extractedSwatches?: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'random_full_monet';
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
  | {
      id: number;
      type: 'scheme_previews';
      previews: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'generate_tokens';
      tokens: M3ColorTokens;
      previews?: Record<string, MonetSwatchPreview>;
      extractedSwatches?: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'batch_preset_previews';
      previews: Record<string, MonetSwatchPreview>;
    }
  | {
      id: number;
      type: 'batch_scoped_tokens';
      tokensByKey: Record<string, M3ColorTokens>;
    };

const RANDOMIZABLE_STYLES: MonetSchemeStyle[] = [
  'expressive',
  'tonalSpot',
  'vibrant',
  'fidelity',
  'fruitSalad',
  'rainbow',
  'content',
];

function rgbaToArgbPixels(data: Uint8ClampedArray): number[] {
  const pixels: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 255) < 128) continue;
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    pixels.push(((255 << 24) | (r << 16) | (g << 8) | b) >>> 0);
  }
  return pixels;
}

function computeSwatchesForSeeds(
  seeds: string[],
  style: MonetSchemeStyle,
  isDark: boolean,
  advanced: MonetAdvancedParams
): Record<string, MonetSwatchPreview> {
  const swatches: Record<string, MonetSwatchPreview> = {};
  for (const hex of seeds) {
    swatches[hex] = previewSwatchForSeed(hex, style, isDark, advanced);
  }
  return swatches;
}

function quantizePixelsToSeeds(
  pixelArr: number[],
  style?: MonetSchemeStyle,
  isDark?: boolean,
  advanced?: MonetAdvancedParams
): {
  seeds: string[];
  primarySeed: string;
  extractedSwatches?: Record<string, MonetSwatchPreview>;
} {
  const quantized = QuantizerCelebi.quantize(pixelArr, 128);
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

  const seeds = uniqueSeeds.slice(0, 6);
  const primarySeed = seeds[0] ?? '#7C4DFF';
  const extractedSwatches =
    style !== undefined && isDark !== undefined && advanced !== undefined
      ? computeSwatchesForSeeds(seeds, style, isDark, advanced)
      : undefined;

  return { seeds, primarySeed, extractedSwatches };
}

self.onmessage = (ev: MessageEvent<MonetWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'quantize_image') {
    const pixelArr = Array.from(msg.pixels);
    const { seeds, primarySeed, extractedSwatches } = quantizePixelsToSeeds(
      pixelArr,
      msg.style,
      msg.isDark,
      msg.advanced
    );
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'quantize_image',
      seeds,
      primarySeed,
      extractedSwatches,
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'quantize_bitmap') {
    let pixelArr: number[] = [];
    try {
      const sampleSize = 128;
      const canvas = new OffscreenCanvas(sampleSize, sampleSize);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(msg.bitmap, 0, 0, sampleSize, sampleSize);
        const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);
        pixelArr = rgbaToArgbPixels(data);
      }
    } finally {
      msg.bitmap.close();
    }
    const { seeds, primarySeed, extractedSwatches } = quantizePixelsToSeeds(
      pixelArr,
      msg.style,
      msg.isDark,
      msg.advanced
    );
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'quantize_bitmap',
      seeds,
      primarySeed,
      extractedSwatches,
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'quantize_rgba') {
    const pixelArr = rgbaToArgbPixels(msg.rgba);
    const { seeds, primarySeed, extractedSwatches } = quantizePixelsToSeeds(
      pixelArr,
      msg.style,
      msg.isDark,
      msg.advanced
    );
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'quantize_rgba',
      seeds,
      primarySeed,
      extractedSwatches,
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'random_full_monet') {
    const hue = Math.random() * 360;
    const chroma = 42 + Math.random() * 52;
    const toneVal = 44 + Math.random() * 18;
    const candidate = DislikeAnalyzer.fixIfDisliked(Hct.from(hue, chroma, toneVal));
    const seedHex = hexFromArgb(candidate.toInt()).toUpperCase();

    const pool = RANDOMIZABLE_STYLES.filter((s) => s !== msg.currentStyle);
    const paletteStyle = pool[Math.floor(Math.random() * pool.length)] ?? 'expressive';
    const chromaSteps = [0.65, 0.8, 0.95, 1.0, 1.15, 1.3, 1.45, 1.6];
    const monetChromaScale = chromaSteps[Math.floor(Math.random() * chromaSteps.length)] ?? 1.0;
    const hueShiftSteps = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
    const monetHueShift = hueShiftSteps[Math.floor(Math.random() * hueShiftSteps.length)] ?? 0;
    const toneShiftSteps = [-10, -6, -4, -2, 0, 2, 4, 6, 10];
    const monetToneShift = toneShiftSteps[Math.floor(Math.random() * toneShiftSteps.length)] ?? 0;
    const contrastSteps = [0, 0, 0, 0.5, 1];
    const contrastLevel = contrastSteps[Math.floor(Math.random() * contrastSteps.length)] ?? 0;
    const monetHarmonizeGrades = true;

    let tokens: M3ColorTokens | undefined;
    let previews: Record<string, MonetSwatchPreview> | undefined;
    let extractedSwatches: Record<string, MonetSwatchPreview> | undefined;

    if (msg.isDark !== undefined) {
      const advanced: MonetAdvancedParams = {
        chromaScale: monetChromaScale,
        hueShift: monetHueShift,
        toneShift: monetToneShift,
        harmonizeGrades: monetHarmonizeGrades,
      };
      tokens = generateM3ColorTokens(
        seedHex,
        msg.isDark,
        msg.isAmoled ?? false,
        contrastLevel,
        paletteStyle,
        advanced
      );
      if (msg.includeSchemePreviews) {
        previews = {};
        for (const opt of MONET_SCHEME_OPTIONS) {
          previews[opt.id] = previewSwatchForSeed(seedHex, opt.id, msg.isDark, advanced);
        }
      }
      if (msg.extractedSeeds && msg.extractedSeeds.length > 0) {
        extractedSwatches = computeSwatchesForSeeds(
          msg.extractedSeeds,
          paletteStyle,
          msg.isDark,
          advanced
        );
      }
    }

    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'random_full_monet',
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
    self.postMessage(res);
    return;
  }

  if (msg.type === 'scheme_previews') {
    const previews: Record<string, MonetSwatchPreview> = {};
    for (const opt of MONET_SCHEME_OPTIONS) {
      previews[opt.id] = previewSwatchForSeed(msg.seedHex, opt.id, msg.isDark, msg.advanced);
    }
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'scheme_previews',
      previews,
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'generate_tokens') {
    const tokens = generateM3ColorTokens(
      msg.seedHex,
      msg.isDark,
      msg.isAmoled,
      msg.contrastLevel,
      msg.style,
      msg.advanced
    );
    let previews: Record<string, MonetSwatchPreview> | undefined;
    if (msg.includeSchemePreviews) {
      previews = {};
      for (const opt of MONET_SCHEME_OPTIONS) {
        previews[opt.id] = previewSwatchForSeed(msg.seedHex, opt.id, msg.isDark, msg.advanced);
      }
    }
    const extractedSwatches =
      msg.extractedSeeds && msg.extractedSeeds.length > 0
        ? computeSwatchesForSeeds(msg.extractedSeeds, msg.style, msg.isDark, msg.advanced)
        : undefined;
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'generate_tokens',
      tokens,
      previews,
      extractedSwatches,
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'batch_scoped_tokens') {
    const tokensByKey: Record<string, M3ColorTokens> = {};
    for (const item of msg.items) {
      tokensByKey[item.key] = generateM3ColorTokens(
        item.seedHex,
        msg.isDark,
        msg.isAmoled,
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
    self.postMessage({
      id: msg.id,
      type: 'batch_scoped_tokens',
      tokensByKey,
    } satisfies MonetWorkerResponse);
    return;
  }

  if (msg.type === 'batch_preset_previews') {
    const previews: Record<string, MonetSwatchPreview> = {};
    for (const p of msg.presets) {
      const t = generateM3ColorTokens(
        p.seedHex,
        msg.isDark,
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
      previews[p.id] = { primary: t.primary, secondary: t.secondary, tertiary: t.tertiary };
    }
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'batch_preset_previews',
      previews,
    };
    self.postMessage(res);
  }
};
