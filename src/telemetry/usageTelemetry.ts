import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { getApiBaseUrl } from '../api/nsacClient';
import { APP_VERSION } from '../appVersion';
import { collectHardwareProfile, getTelemetryConsent } from './telemetryEngine';

const FINGERPRINT_KEY = 'n2sac_device_fp_v1';
const BUFFER_STORAGE_KEY = 'n2sac_usage_buffer_v1';
const THEME_STORAGE_KEY = 'nsac_design_system_theme_v4';
const CUSTOMIZED_THEME_KEY = 'nsac_user_customized_theme_v1';
const ANDROID_MONET_STORAGE_KEY = 'n2sac_last_android_monet_v1';

/** Flush in background after the user leaves the app for at least 30 seconds. */
const BACKGROUND_FLUSH_DELAY_MS = 30_000;
/** Cap single screen slice to 15 minutes so OS sleep doesn't inflate active time. */
const MAX_SINGLE_SLICE_MS = 15 * 60 * 1000;

export interface UsageSessionBuffer {
  session_id: string;
  started_at: number;
  backgrounded_at: number | null;
  launch_source: string;
  active_ms: number;
  screens_ms: Record<string, number>;
  screen_visits: Record<string, number>;
  features: Record<string, number>;
  notification_opens: Record<string, number>;
  notification_received: Record<string, number>;
  settings_snapshot: Record<string, unknown>;
  account_prefs_snapshot: Record<string, unknown>;
}

let installed = false;
let currentScreen = 'boletim';
let screenEnteredAt = Date.now();
let isForeground = true;
let backgroundTimer: number | null = null;
let buffer: UsageSessionBuffer | null = null;

function getDeviceFingerprint(): string {
  try {
    const existing = localStorage.getItem(FINGERPRINT_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(FINGERPRINT_KEY, generated);
    return generated;
  } catch {
    return 'ephemeral-device';
  }
}

function detectPlatform(): string {
  if (typeof window === 'undefined') return 'unknown';
  if (Capacitor.isNativePlatform()) {
    return Capacitor.getPlatform() === 'ios' ? 'ios_native' : 'android_apk';
  }
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'web';
}

function isDesktopBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return false;
  const ua = navigator.userAgent || '';
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

function collectThemeAndAppSettingsSnapshot(): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {
    is_native: Capacitor.isNativePlatform(),
    telemetry_consent: getTelemetryConsent(),
  };

  try {
    const rawTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (rawTheme) {
      const parsed = JSON.parse(rawTheme) as Record<string, unknown>;
      snapshot.design_system = parsed.designSystem ?? 'default';
      snapshot.mode = parsed.mode ?? 'system';
      snapshot.palette_style = parsed.paletteStyle ?? 'editorial';
      snapshot.preset_id = parsed.presetId ?? 'editorial-default';
      snapshot.seed_hex = parsed.seedHex ?? null;
      snapshot.use_system_dynamic_color = Boolean(parsed.useSystemDynamicColor);
      snapshot.auto_course_seed = Boolean(parsed.autoCourseSeed);
      snapshot.amoled_in_adaptive_dark = Boolean(parsed.amoledInAdaptiveDark);
      snapshot.stay_dark_at_night = Boolean(parsed.stayDarkAtNight);
      snapshot.contrast_level = parsed.contrastLevel ?? 0;
      snapshot.icon_shape = parsed.iconShape ?? null;
      snapshot.avatar_shape = parsed.avatarShape ?? null;
      if (parsed.useSystemDynamicColor) {
        const rawMonet = localStorage.getItem(ANDROID_MONET_STORAGE_KEY);
        if (rawMonet) {
          const monet = JSON.parse(rawMonet) as { seedHex?: string } | null;
          snapshot.effective_seed_hex = monet?.seedHex ?? parsed.seedHex ?? null;
        } else {
          snapshot.effective_seed_hex = parsed.seedHex ?? null;
        }
      } else {
        snapshot.effective_seed_hex = parsed.seedHex ?? null;
      }
    } else {
      snapshot.design_system = 'default';
      snapshot.mode = 'system';
      snapshot.preset_id = 'editorial-default';
      snapshot.effective_seed_hex = '#10A37F';
    }
    snapshot.user_customized_theme = localStorage.getItem(CUSTOMIZED_THEME_KEY) === '1';
  } catch {
    // ignore storage errors
  }

  if (typeof document !== 'undefined') {
    snapshot.effective_theme = document.documentElement.dataset.theme ?? null;
    snapshot.effective_style = document.documentElement.dataset.style ?? null;
    snapshot.low_end_mode = document.documentElement.classList.contains('n2sac-low-end');
  }

  if (typeof window !== 'undefined') {
    snapshot.is_standalone_pwa =
      window.matchMedia?.('(display-mode: standalone)').matches ?? false;
    if ('Notification' in window) {
      snapshot.notification_permission = Notification.permission;
    }
  }

  return snapshot;
}

function createFreshBuffer(initialScreen: string): UsageSessionBuffer {
  const now = Date.now();
  return {
    session_id: `sess-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    started_at: now,
    backgrounded_at: null,
    launch_source: 'direct',
    active_ms: 0,
    screens_ms: {},
    screen_visits: { [initialScreen]: 1 },
    features: {},
    notification_opens: {},
    notification_received: {},
    settings_snapshot: collectThemeAndAppSettingsSnapshot(),
    account_prefs_snapshot: {},
  };
}

function ensureBuffer(): UsageSessionBuffer {
  if (!buffer) {
    buffer = createFreshBuffer(currentScreen);
  }
  return buffer;
}

function persistBufferLocally(): void {
  if (!buffer) return;
  try {
    localStorage.setItem(BUFFER_STORAGE_KEY, JSON.stringify(buffer));
  } catch {
    // ignore quota errors
  }
}

function clearPersistedBuffer(): void {
  try {
    localStorage.removeItem(BUFFER_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function settleActiveScreenSlice(now = Date.now()): void {
  if (!isForeground) return;
  const b = ensureBuffer();
  const rawDelta = Math.max(0, now - screenEnteredAt);
  const clamped = Math.min(rawDelta, MAX_SINGLE_SLICE_MS);
  if (clamped > 0) {
    b.active_ms += clamped;
    b.screens_ms[currentScreen] = (b.screens_ms[currentScreen] ?? 0) + clamped;
  }
  screenEnteredAt = now;
}

function hasMeaningfulData(b: UsageSessionBuffer): boolean {
  return (
    b.active_ms >= 500 ||
    Object.keys(b.features).length > 0 ||
    Object.keys(b.notification_opens).length > 0 ||
    Object.keys(b.notification_received).length > 0 ||
    Object.keys(b.settings_snapshot).length > 0
  );
}

function buildPayload(b: UsageSessionBuffer, flushReason: string): string {
  // Round ms to integer seconds for compact storage while keeping precision in ms too
  const screensSec: Record<string, number> = {};
  for (const [k, ms] of Object.entries(b.screens_ms)) {
    screensSec[k] = Math.round(ms / 100) / 10;
  }

  return JSON.stringify({
    event_type: 'usage',
    app_version: APP_VERSION,
    platform: detectPlatform(),
    device_fingerprint: getDeviceFingerprint(),
    hardware: collectHardwareProfile(),
    metrics: {
      session_id: b.session_id,
      flush_reason: flushReason,
      launch_source: b.launch_source,
      active_sec: Math.round(b.active_ms / 100) / 10,
      screens_sec: screensSec,
      screen_visits: b.screen_visits,
      features: b.features,
      notification_opens: b.notification_opens,
      notification_received: b.notification_received,
      settings: b.settings_snapshot,
      account_prefs: b.account_prefs_snapshot,
    },
    crash: null,
  });
}

function sendUsageBeacon(payloadJson: string): void {
  if (getTelemetryConsent() === 'denied') return;
  try {
    const url = `${getApiBaseUrl()}/api/v1/telemetry`;
    // Always use fetch(..., { keepalive: true }) instead of sendBeacon(Blob('application/json')):
    // sendBeacon forces `credentials: 'include'`, which browsers reject on cross-origin
    // preflights when the API replies with `Access-Control-Allow-Origin: *` (e.g. Capacitor APK).
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: payloadJson,
    }).catch(() => {
      // ignore network errors during background/unload
    });
  } catch {
    // never interrupt user experience
  }
}

function flushBufferNow(reason: string): void {
  if (!buffer) return;
  settleActiveScreenSlice();
  buffer.settings_snapshot = collectThemeAndAppSettingsSnapshot();
  if (!hasMeaningfulData(buffer)) {
    clearPersistedBuffer();
    return;
  }
  const payload = buildPayload(buffer, reason);
  sendUsageBeacon(payload);
  clearPersistedBuffer();
  buffer = createFreshBuffer(currentScreen);
  screenEnteredAt = Date.now();
}

function flushRecoveredPreviousSession(): void {
  try {
    const raw = localStorage.getItem(BUFFER_STORAGE_KEY);
    if (!raw) return;
    const prev = JSON.parse(raw) as UsageSessionBuffer;
    if (!prev || typeof prev.started_at !== 'number') {
      clearPersistedBuffer();
      return;
    }
    const bgAt = prev.backgrounded_at ?? prev.started_at;
    // Flush if the previous session was backgrounded >= 30s ago or killed by OS.
    if (Date.now() - bgAt >= BACKGROUND_FLUSH_DELAY_MS && hasMeaningfulData(prev)) {
      sendUsageBeacon(buildPayload(prev, 'recovered_after_background'));
      clearPersistedBuffer();
    }
  } catch {
    clearPersistedBuffer();
  }
}

function cancelBackgroundTimer(): void {
  if (backgroundTimer !== null) {
    window.clearTimeout(backgroundTimer);
    backgroundTimer = null;
  }
}

function handleEnterBackground(): void {
  if (!isForeground) return;
  const now = Date.now();
  settleActiveScreenSlice(now);
  isForeground = false;

  const b = ensureBuffer();
  b.backgrounded_at = now;
  b.settings_snapshot = collectThemeAndAppSettingsSnapshot();
  persistBufferLocally();

  cancelBackgroundTimer();
  backgroundTimer = window.setTimeout(() => {
    backgroundTimer = null;
    if (!isForeground) {
      flushBufferNow('background_30s');
    }
  }, BACKGROUND_FLUSH_DELAY_MS);
}

function handleEnterForeground(): void {
  if (isForeground) return;
  cancelBackgroundTimer();
  isForeground = true;
  screenEnteredAt = Date.now();

  if (buffer) {
    // If the app was suspended by OS for >= 30s without firing JS timer, flush previous session now.
    if (
      buffer.backgrounded_at !== null &&
      Date.now() - buffer.backgrounded_at >= BACKGROUND_FLUSH_DELAY_MS
    ) {
      flushBufferNow('resumed_after_30s');
    } else {
      buffer.backgrounded_at = null;
      persistBufferLocally();
    }
  }
}

export function installUsageTelemetry(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  flushRecoveredPreviousSession();
  isForeground = typeof document === 'undefined' ? true : !document.hidden;
  screenEnteredAt = Date.now();
  buffer = createFreshBuffer(currentScreen);
  persistBufferLocally();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      handleEnterBackground();
    } else {
      handleEnterForeground();
    }
  });

  // Desktop & iOS Safari exit: flush immediately on pagehide / beforeunload
  // (iOS Safari freezes JS timers immediately on background, so pagehide is the reliable hook).
  const handlePageExit = () => {
    cancelBackgroundTimer();
    const plat = detectPlatform();
    if (isDesktopBrowser() || plat === 'ios' || plat === 'ios_native') {
      flushBufferNow(isDesktopBrowser() ? 'browser_unload' : 'ios_pagehide');
    } else {
      // On Android, persist state so either the 30s timer or next open flushes it.
      settleActiveScreenSlice();
      const b = ensureBuffer();
      b.backgrounded_at = Date.now();
      b.settings_snapshot = collectThemeAndAppSettingsSnapshot();
      persistBufferLocally();
    }
  };
  window.addEventListener('pagehide', handlePageExit);
  window.addEventListener('beforeunload', handlePageExit);

  if (Capacitor.isNativePlatform()) {
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        handleEnterForeground();
      } else {
        handleEnterBackground();
      }
    }).catch(() => {
      // ignore if plugin unavailable
    });
  }
}

export function trackScreenChange(nextScreen: string): void {
  if (!nextScreen) return;
  const now = Date.now();
  settleActiveScreenSlice(now);
  currentScreen = nextScreen;
  screenEnteredAt = now;
  const b = ensureBuffer();
  b.screen_visits[nextScreen] = (b.screen_visits[nextScreen] ?? 0) + 1;
  persistBufferLocally();
}

export function trackFeatureUsage(featureKey: string, delta = 1): void {
  if (!featureKey) return;
  const b = ensureBuffer();
  b.features[featureKey] = (b.features[featureKey] ?? 0) + delta;
  persistBufferLocally();
}

export function trackNotificationOpen(kind: string, isLaunch = false): void {
  const key = (kind || 'unknown').trim() || 'unknown';
  const b = ensureBuffer();
  b.notification_opens[key] = (b.notification_opens[key] ?? 0) + 1;
  if (isLaunch && b.launch_source === 'direct') {
    b.launch_source = `push:${key}`;
  }
  persistBufferLocally();
}

export function trackNotificationReceived(kind: string): void {
  const key = (kind || 'unknown').trim() || 'unknown';
  const b = ensureBuffer();
  b.notification_received[key] = (b.notification_received[key] ?? 0) + 1;
  persistBufferLocally();
}

export function updateUsageAccountPrefs(patch: Record<string, unknown>): void {
  const b = ensureBuffer();
  b.account_prefs_snapshot = {
    ...b.account_prefs_snapshot,
    ...patch,
  };
  persistBufferLocally();
}
