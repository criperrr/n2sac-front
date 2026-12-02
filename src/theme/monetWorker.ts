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

export type MonetWorkerRequest =
  | {
      id: number;
      type: 'quantize_image';
      pixels: Uint32Array;
    }
  | {
      id: number;
      type: 'random_full_monet';
      currentStyle: MonetSchemeStyle;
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
    };

export type MonetWorkerResponse =
  | {
      id: number;
      type: 'quantize_image';
      seeds: string[];
      primarySeed: string;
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
    }
  | {
      id: number;
      type: 'scheme_previews';
      previews: Record<string, { primary: string; secondary: string; tertiary: string }>;
    }
  | {
      id: number;
      type: 'generate_tokens';
      tokens: M3ColorTokens;
      previews?: Record<string, { primary: string; secondary: string; tertiary: string }>;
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

self.onmessage = (ev: MessageEvent<MonetWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'quantize_image') {
    const pixelArr = Array.from(msg.pixels);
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

    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'quantize_image',
      seeds: uniqueSeeds.slice(0, 6),
      primarySeed: uniqueSeeds[0] ?? '#7C4DFF',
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
    };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'scheme_previews') {
    const previews: Record<string, { primary: string; secondary: string; tertiary: string }> = {};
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
    let previews: Record<string, { primary: string; secondary: string; tertiary: string }> | undefined;
    if (msg.includeSchemePreviews) {
      previews = {};
      for (const opt of MONET_SCHEME_OPTIONS) {
        previews[opt.id] = previewSwatchForSeed(msg.seedHex, opt.id, msg.isDark, msg.advanced);
      }
    }
    const res: MonetWorkerResponse = {
      id: msg.id,
      type: 'generate_tokens',
      tokens,
      previews,
    };
    self.postMessage(res);
  }
};
