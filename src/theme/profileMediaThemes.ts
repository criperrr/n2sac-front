import { computePresetPreviewsBatchOffThread, extractMonetImageOffThread } from './monetWorkerClient';
import type { SavedPresetSwatch } from './savedPresets';

export const PROFILE_AVATAR_PRESET_ID = 'default-profile-avatar';
export const PROFILE_BANNER_PRESET_ID = 'default-profile-banner';

const MEDIA_THEMES_KEY = 'nsac_profile_media_themes_v2';
const ACCENT_SOURCE_KEY = 'nsac_profile_accent_source_v1';
const CHANGE_EVENT = 'nsac:profile-media-themes-changed';

export type ProfileMediaKind = 'avatar' | 'banner';
export type ProfileAccentSource = 'banner' | 'avatar' | 'theme';

export interface ProfileMediaThemeEntry {
  sourceSig: string;
  seedHex: string;
  previewLight: SavedPresetSwatch;
  previewDark: SavedPresetSwatch;
  updatedAt: string;
}

export interface ProfileMediaThemesStore {
  avatar?: ProfileMediaThemeEntry;
  banner?: ProfileMediaThemeEntry;
}

function computeSourceSignature(dataUrl: string): string {
  const len = dataUrl.length;
  const head = dataUrl.slice(0, 48);
  const tail = dataUrl.slice(Math.max(0, len - 32));
  return `${len}:${head}:${tail}`;
}

let mediaThemesMemoryCache: ProfileMediaThemesStore | null = null;
let accentSourceMemoryCache: ProfileAccentSource | null = null;
let mediaStorageListenerBound = false;

function ensureMediaStorageSync(): void {
  if (mediaStorageListenerBound || typeof window === 'undefined') return;
  mediaStorageListenerBound = true;
  window.addEventListener('storage', (ev) => {
    if (ev.key === null || ev.key === MEDIA_THEMES_KEY) {
      mediaThemesMemoryCache = null;
    }
    if (ev.key === null || ev.key === ACCENT_SOURCE_KEY) {
      accentSourceMemoryCache = null;
    }
  });
}

export function loadProfileMediaThemes(): ProfileMediaThemesStore {
  ensureMediaStorageSync();
  if (mediaThemesMemoryCache !== null) return mediaThemesMemoryCache;
  try {
    const raw = localStorage.getItem(MEDIA_THEMES_KEY);
    if (!raw) {
      mediaThemesMemoryCache = {};
      return mediaThemesMemoryCache;
    }
    const parsed = JSON.parse(raw) as ProfileMediaThemesStore;
    mediaThemesMemoryCache = parsed && typeof parsed === 'object' ? parsed : {};
    return mediaThemesMemoryCache;
  } catch {
    mediaThemesMemoryCache = {};
    return mediaThemesMemoryCache;
  }
}

function writeProfileMediaThemes(store: ProfileMediaThemesStore): void {
  mediaThemesMemoryCache = store;
  try {
    localStorage.setItem(MEDIA_THEMES_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }
}

export function subscribeProfileMediaThemes(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

export function loadProfileAccentSource(): ProfileAccentSource {
  ensureMediaStorageSync();
  if (accentSourceMemoryCache !== null) return accentSourceMemoryCache;
  try {
    const raw = localStorage.getItem(ACCENT_SOURCE_KEY);
    if (raw === 'banner' || raw === 'avatar' || raw === 'theme') {
      accentSourceMemoryCache = raw;
      return raw;
    }
  } catch {
    // ignore
  }
  accentSourceMemoryCache = 'theme';
  return 'theme';
}

export function saveProfileAccentSource(source: ProfileAccentSource): void {
  accentSourceMemoryCache = source;
  try {
    localStorage.setItem(ACCENT_SOURCE_KEY, source);
  } catch {
    // ignore
  }
}

const inflightSync = new Map<string, Promise<ProfileMediaThemeEntry | null>>();

/**
 * Extracts and caches a local Monet theme from the user's profile avatar or banner data URL
 * off the main thread via monetWorker. Reuses the cached theme in O(1) when the image signature
 * matches, and clears the cached theme when the user removes their image.
 */
export async function syncProfileMediaThemeFromDataUrl(
  kind: ProfileMediaKind,
  dataUrl: string | null | undefined
): Promise<ProfileMediaThemeEntry | null> {
  const current = loadProfileMediaThemes();
  if (!dataUrl || !dataUrl.trim()) {
    if (current[kind]) {
      const next: ProfileMediaThemesStore = { ...current };
      delete next[kind];
      writeProfileMediaThemes(next);
    }
    return null;
  }

  const sig = computeSourceSignature(dataUrl);
  const existing = current[kind];
  if (existing && existing.sourceSig === sig) {
    return existing;
  }

  const inflightKey = `${kind}:${sig}`;
  const running = inflightSync.get(inflightKey);
  if (running) return running;

  const task = (async (): Promise<ProfileMediaThemeEntry | null> => {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], `${kind}.jpg`, { type: blob.type || 'image/jpeg' });
      const extracted = await extractMonetImageOffThread(file);
      const seedHex = extracted.primarySeed.toUpperCase();
      if (extracted.previewUrl && extracted.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(extracted.previewUrl);
      }

      const presetInput = [
        {
          id: kind,
          seedHex,
          paletteStyle: 'fidelity' as const,
          contrastLevel: 0,
          monetChromaScale: 1,
          monetHueShift: 0,
          monetToneShift: 0,
          monetHarmonizeGrades: true,
        },
      ];

      const [lightMap, darkMap] = await Promise.all([
        computePresetPreviewsBatchOffThread(presetInput, false),
        computePresetPreviewsBatchOffThread(presetInput, true),
      ]);

      const fallbackSwatch: SavedPresetSwatch = {
        primary: seedHex,
        secondary: seedHex,
        tertiary: seedHex,
      };
      const entry: ProfileMediaThemeEntry = {
        sourceSig: sig,
        seedHex,
        previewLight: lightMap[kind] ?? fallbackSwatch,
        previewDark: darkMap[kind] ?? fallbackSwatch,
        updatedAt: new Date().toISOString(),
      };

      const latest = loadProfileMediaThemes();
      writeProfileMediaThemes({ ...latest, [kind]: entry });
      return entry;
    } catch {
      return null;
    } finally {
      inflightSync.delete(inflightKey);
    }
  })();

  inflightSync.set(inflightKey, task);
  return task;
}
