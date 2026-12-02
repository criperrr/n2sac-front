import type { MonetSchemeStyle } from './materialYou';

const SAVED_PRESETS_KEY = 'nsac_saved_monet_presets_v1';
const CHANGE_EVENT = 'nsac:saved-monet-presets-changed';

export interface SavedPresetSwatch {
  primary: string;
  secondary: string;
  tertiary: string;
}

export interface SavedMonetPreset {
  id: string;
  name: string;
  seedHex: string;
  paletteStyle: MonetSchemeStyle;
  contrastLevel: number;
  monetChromaScale: number;
  monetHueShift: number;
  monetToneShift: number;
  monetHarmonizeGrades: boolean;
  createdAt: string;
  previewLight?: SavedPresetSwatch;
  previewDark?: SavedPresetSwatch;
}

let presetsMemoryCache: SavedMonetPreset[] | null = null;
let presetsStorageListenerBound = false;

function ensurePresetsStorageSync(): void {
  if (presetsStorageListenerBound || typeof window === 'undefined') return;
  presetsStorageListenerBound = true;
  window.addEventListener('storage', (ev) => {
    if (ev.key === null || ev.key === SAVED_PRESETS_KEY) {
      presetsMemoryCache = null;
    }
  });
}

export function loadSavedMonetPresets(): SavedMonetPreset[] {
  ensurePresetsStorageSync();
  if (presetsMemoryCache !== null) return presetsMemoryCache;
  try {
    const raw = localStorage.getItem(SAVED_PRESETS_KEY);
    if (!raw) {
      presetsMemoryCache = [];
      return presetsMemoryCache;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      presetsMemoryCache = [];
      return presetsMemoryCache;
    }
    presetsMemoryCache = parsed.filter(
      (p): p is SavedMonetPreset =>
        Boolean(p) &&
        typeof p.id === 'string' &&
        typeof p.name === 'string' &&
        typeof p.seedHex === 'string' &&
        typeof p.paletteStyle === 'string'
    );
    return presetsMemoryCache;
  } catch {
    presetsMemoryCache = [];
    return presetsMemoryCache;
  }
}

function writeSavedMonetPresets(list: SavedMonetPreset[]): void {
  presetsMemoryCache = list;
  try {
    localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }
}

export function subscribeSavedMonetPresets(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function addOrBumpSavedMonetPreset(
  input: Omit<SavedMonetPreset, 'id' | 'name' | 'createdAt'> & { name?: string }
): SavedMonetPreset {
  const list = loadSavedMonetPresets();
  const normalizedHex = input.seedHex.toUpperCase();

  // If an identical preset already exists, bump it to the top (updating name if provided)
  const existingIdx = list.findIndex(
    (p) =>
      p.seedHex.toUpperCase() === normalizedHex &&
      p.paletteStyle === input.paletteStyle &&
      p.contrastLevel === input.contrastLevel &&
      p.monetChromaScale === input.monetChromaScale &&
      p.monetHueShift === input.monetHueShift &&
      p.monetToneShift === input.monetToneShift &&
      p.monetHarmonizeGrades === input.monetHarmonizeGrades
  );

  if (existingIdx >= 0) {
    const existing = list[existingIdx]!;
    const trimmedName = input.name?.trim();
    const updated: SavedMonetPreset = {
      ...existing,
      name: trimmedName || existing.name,
      createdAt: new Date().toISOString(),
      ...(input.previewLight ? { previewLight: input.previewLight } : {}),
      ...(input.previewDark ? { previewDark: input.previewDark } : {}),
    };
    const next = [updated, ...list.filter((_, i) => i !== existingIdx)];
    writeSavedMonetPresets(next);
    return updated;
  }

  const nextNum = list.length + 1;
  const preset: SavedMonetPreset = {
    id: `monet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: input.name?.trim() || `Meu Design #${nextNum}`,
    seedHex: normalizedHex,
    paletteStyle: input.paletteStyle,
    contrastLevel: input.contrastLevel,
    monetChromaScale: input.monetChromaScale,
    monetHueShift: input.monetHueShift,
    monetToneShift: input.monetToneShift,
    monetHarmonizeGrades: input.monetHarmonizeGrades,
    createdAt: new Date().toISOString(),
    ...(input.previewLight ? { previewLight: input.previewLight } : {}),
    ...(input.previewDark ? { previewDark: input.previewDark } : {}),
  };

  writeSavedMonetPresets([preset, ...list].slice(0, 50));
  return preset;
}

/**
 * Persists computed light/dark swatches for legacy presets into localStorage
 * WITHOUT dispatching CHANGE_EVENT (prevents redundant re-render loops).
 */
export function patchSavedPresetPreviewsSilently(
  updates: Record<string, { previewLight?: SavedPresetSwatch; previewDark?: SavedPresetSwatch }>
): void {
  const keys = Object.keys(updates);
  if (keys.length === 0) return;
  const list = loadSavedMonetPresets();
  let changed = false;
  const next = list.map((p) => {
    const patch = updates[p.id];
    if (!patch) return p;
    const nextLight = patch.previewLight ?? p.previewLight;
    const nextDark = patch.previewDark ?? p.previewDark;
    if (nextLight === p.previewLight && nextDark === p.previewDark) return p;
    changed = true;
    return {
      ...p,
      ...(nextLight ? { previewLight: nextLight } : {}),
      ...(nextDark ? { previewDark: nextDark } : {}),
    };
  });
  if (!changed) return;
  try {
    localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function renameSavedMonetPreset(id: string, nextName: string): SavedMonetPreset[] {
  const trimmed = nextName.trim().slice(0, 32);
  if (!trimmed) return loadSavedMonetPresets();
  const next = loadSavedMonetPresets().map((p) => (p.id === id ? { ...p, name: trimmed } : p));
  writeSavedMonetPresets(next);
  return next;
}

export function deleteSavedMonetPreset(id: string): SavedMonetPreset[] {
  const next = loadSavedMonetPresets().filter((p) => p.id !== id);
  writeSavedMonetPresets(next);
  return next;
}
