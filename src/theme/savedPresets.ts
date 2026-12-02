import type { MonetSchemeStyle } from './materialYou';

const SAVED_PRESETS_KEY = 'nsac_saved_monet_presets_v1';
const CHANGE_EVENT = 'nsac:saved-monet-presets-changed';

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
}

export function loadSavedMonetPresets(): SavedMonetPreset[] {
  try {
    const raw = localStorage.getItem(SAVED_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is SavedMonetPreset =>
        Boolean(p) &&
        typeof p.id === 'string' &&
        typeof p.name === 'string' &&
        typeof p.seedHex === 'string' &&
        typeof p.paletteStyle === 'string'
    );
  } catch {
    return [];
  }
}

function writeSavedMonetPresets(list: SavedMonetPreset[]): void {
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
  };

  writeSavedMonetPresets([preset, ...list].slice(0, 50));
  return preset;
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
