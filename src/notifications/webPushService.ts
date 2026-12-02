/**
 * Cross-browser W3C Web Push service (RFC 8030 / 8291 / 8292 + Declarative Web Push).
 * Supports Safari (iOS/iPadOS 16.4+ PWA & 18.4+ Declarative, macOS 13+),
 * Chrome (Android & Desktop), Firefox (Android & Desktop), Edge, Samsung Internet, Brave, Opera.
 */

import { Capacitor } from '@capacitor/core';
import {
  deleteWebPushSubscription,
  fetchWebPushConfig,
  sendWebPushTest,
  upsertWebPushSubscription,
  type TestWebPushResponse,
  type WebPushSubscriptionSummary,
} from '../api/nsacClient';

export type WebPushEnvStatus =
  | 'native_android'
  | 'ios_needs_a2hs'
  | 'ios_too_old'
  | 'in_app_browser'
  | 'unsupported'
  | 'denied'
  | 'ready';

export interface WebPushEnvironment {
  status: WebPushEnvStatus;
  isIOS: boolean;
  iosMajorMinor: [number, number] | null;
  isMobile: boolean;
  isStandalone: boolean;
  isBrave: boolean;
  browserFamily: string;
  deviceLabel: string;
  supportsDeclarative: boolean;
  permission: NotificationPermission | 'unsupported';
}

let cachedVapidPublicKey: string | null = null;
let cachedServerEnabled: boolean | null = null;

function detectIOS(ua: string): { isIOS: boolean; version: [number, number] | null } {
  const isClassicIOS = /iPhone|iPad|iPod/i.test(ua);
  const isIPadOSDesktopMode =
    typeof navigator !== 'undefined' &&
    navigator.platform === 'MacIntel' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  const isIOS = isClassicIOS || isIPadOSDesktopMode;
  if (!isIOS) return { isIOS: false, version: null };

  const match = ua.match(/OS (\d+)[_.](\d+)/i);
  if (match && match[1] && match[2]) {
    return { isIOS: true, version: [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10)] };
  }
  return { isIOS: true, version: null };
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia('(display-mode: fullscreen)').matches) return true;
  } catch {
    // ignore
  }
  return false;
}

function detectBrowserFamily(ua: string): string {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { brave?: unknown }) : undefined;
  if (nav?.brave) return 'brave';
  if (/SamsungBrowser/i.test(ua)) return 'samsung';
  if (/EdgA|EdgiOS|Edg\//i.test(ua)) return 'edge';
  if (/OPR\/|Opera/i.test(ua)) return 'opera';
  if (/FxiOS|Firefox/i.test(ua)) return 'firefox';
  if (/CriOS|Chrome/i.test(ua)) return 'chrome';
  if (/Safari/i.test(ua)) return 'safari';
  return 'unknown';
}

function formatDeviceLabel(ua: string, browserFamily: string, isIOS: boolean, isStandalone: boolean): string {
  const os = isIOS
    ? /iPad/i.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel')
      ? 'iPad'
      : 'iPhone'
    : /Android/i.test(ua)
      ? 'Android'
      : /Mac OS X/i.test(ua)
        ? 'macOS'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Navegador';

  const browserNames: Record<string, string> = {
    safari: 'Safari',
    chrome: 'Chrome',
    firefox: 'Firefox',
    edge: 'Edge',
    samsung: 'Samsung Internet',
    brave: 'Brave',
    opera: 'Opera',
    unknown: 'Browser',
  };
  const bName = browserNames[browserFamily] ?? 'Browser';
  return isStandalone ? `${os} • ${bName} PWA` : `${os} • ${bName}`;
}

export function detectWebPushEnvironment(): WebPushEnvironment {
  if (Capacitor.isNativePlatform()) {
    return {
      status: 'native_android',
      isIOS: false,
      iosMajorMinor: null,
      isMobile: true,
      isStandalone: true,
      isBrave: false,
      browserFamily: 'android-apk',
      deviceLabel: 'App Android n²sac',
      supportsDeclarative: false,
      permission: 'default',
    };
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const { isIOS, version: iosVersion } = detectIOS(ua);
  const isStandalone = detectStandalone();
  const isMobile = isIOS || /Android|Mobile|Tablet/i.test(ua);
  const browserFamily = detectBrowserFamily(ua);
  const isBrave = browserFamily === 'brave';
  const deviceLabel = formatDeviceLabel(ua, browserFamily, isIOS, isStandalone);
  // Safari 18.4+ (iOS/iPadOS) & 18.5+ (macOS) expose `window.pushManager` for Declarative Web Push.
  const supportsDeclarative = typeof window !== 'undefined' && 'pushManager' in window;
  const permission: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';

  // Embedded in-app browsers (WhatsApp, Instagram, Facebook, TikTok, Discord) cannot register Web Push or A2HS.
  const isInAppWebView = /FBAN|FBAV|Instagram|WhatsApp|Line\/|TikTok|BytedanceWebview|Snapchat/i.test(ua);
  if (isInAppWebView && !isStandalone) {
    return {
      status: 'in_app_browser',
      isIOS,
      iosMajorMinor: iosVersion,
      isMobile,
      isStandalone,
      isBrave,
      browserFamily,
      deviceLabel,
      supportsDeclarative,
      permission,
    };
  }

  if (isIOS) {
    if (iosVersion && (iosVersion[0] < 16 || (iosVersion[0] === 16 && iosVersion[1] < 4))) {
      return {
        status: 'ios_too_old',
        isIOS,
        iosMajorMinor: iosVersion,
        isMobile: true,
        isStandalone,
        isBrave,
        browserFamily,
        deviceLabel,
        supportsDeclarative,
        permission,
      };
    }
    if (!isStandalone) {
      return {
        status: 'ios_needs_a2hs',
        isIOS: true,
        iosMajorMinor: iosVersion,
        isMobile: true,
        isStandalone: false,
        isBrave,
        browserFamily,
        deviceLabel,
        supportsDeclarative,
        permission,
      };
    }
  }

  const hasApis =
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  if (!hasApis) {
    return {
      status: 'unsupported',
      isIOS,
      iosMajorMinor: iosVersion,
      isMobile,
      isStandalone,
      isBrave,
      browserFamily,
      deviceLabel,
      supportsDeclarative,
      permission,
    };
  }

  if (permission === 'denied') {
    return {
      status: 'denied',
      isIOS,
      iosMajorMinor: iosVersion,
      isMobile,
      isStandalone,
      isBrave,
      browserFamily,
      deviceLabel,
      supportsDeclarative,
      permission,
    };
  }

  return {
    status: 'ready',
    isIOS,
    iosMajorMinor: iosVersion,
    isMobile,
    isStandalone,
    isBrave,
    browserFamily,
    deviceLabel,
    supportsDeclarative,
    permission,
  };
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

/**
 * Preloads the server's VAPID public key ahead of time so `Notification.requestPermission()`
 * can execute synchronously inside the user's click gesture (mandatory on iOS Safari & Firefox).
 */
export async function preloadWebPushConfig(authToken: string): Promise<{ enabled: boolean; vapidPublicKey: string | null }> {
  if (Capacitor.isNativePlatform()) {
    return { enabled: false, vapidPublicKey: null };
  }
  try {
    const cfg = await fetchWebPushConfig(authToken);
    cachedServerEnabled = cfg.enabled;
    cachedVapidPublicKey = cfg.vapid_public_key;
    return { enabled: cfg.enabled, vapidPublicKey: cfg.vapid_public_key };
  } catch {
    return {
      enabled: cachedServerEnabled ?? false,
      vapidPublicKey: cachedVapidPublicKey,
    };
  }
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration> {
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  }
  return navigator.serviceWorker.ready;
}

function getWindowPushManager(): PushManager | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { pushManager?: PushManager };
  return win.pushManager ?? null;
}

export async function getCurrentBrowserSubscription(): Promise<PushSubscription | null> {
  if (Capacitor.isNativePlatform() || typeof navigator === 'undefined') {
    return null;
  }
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg?.pushManager) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) return sub;
      }
    }
    const winPm = getWindowPushManager();
    if (winPm) {
      return await winPm.getSubscription();
    }
    return null;
  } catch {
    return null;
  }
}

async function uploadSubscriptionToServer(
  authToken: string,
  sub: PushSubscription,
  env: WebPushEnvironment
): Promise<{ subscription: WebPushSubscriptionSummary; total_count: number }> {
  const json = sub.toJSON();
  const endpoint = json.endpoint?.trim();
  const p256dh = json.keys?.p256dh?.trim();
  const auth = json.keys?.auth?.trim();
  if (!endpoint || !p256dh || !auth) {
    throw new Error('O navegador retornou uma assinatura de push incompleta.');
  }
  return upsertWebPushSubscription(authToken, {
    endpoint,
    keys: { p256dh, auth },
    device_label: env.deviceLabel,
    browser_family: env.browserFamily,
    is_mobile: env.isMobile,
    is_standalone: env.isStandalone,
    supports_declarative: env.supportsDeclarative,
  });
}

/**
 * Registers W3C Web Push directly inside a user click/tap gesture.
 * IMPORTANT: Calls `Notification.requestPermission()` before any network await!
 */
export async function registerWebPush(
  authToken: string
): Promise<{ subscription: WebPushSubscriptionSummary; totalCount: number; endpoint: string }> {
  const env = detectWebPushEnvironment();
  if (env.status === 'ios_needs_a2hs') {
    throw new Error('No iPhone/iPad, adicione o n²sac à Tela de Início pelo botão Compartilhar e abra por lá.');
  }
  if (env.status === 'ios_too_old') {
    throw new Error('Atualize o iOS para a versão 16.4 ou superior para receber notificações no Safari.');
  }
  if (env.status === 'in_app_browser') {
    throw new Error('Abra o n²sac no Safari ou Chrome (fora do navegador interno de apps) para ativar notificações.');
  }
  if (env.status === 'unsupported') {
    throw new Error('Este navegador ou modo anônimo não suporta notificações Web Push.');
  }
  if (env.status === 'denied') {
    throw new Error('As notificações foram bloqueadas para este site. Libere nas configurações do navegador.');
  }

  // Step 1: Request permission IMMEDIATELY inside the user gesture stack!
  let perm: NotificationPermission = Notification.permission;
  if (perm === 'default') {
    perm = await Notification.requestPermission();
  }
  if (perm !== 'granted') {
    throw new Error('Permissão de notificações não concedida no navegador.');
  }

  // Step 2: Ensure VAPID public key is available.
  let vapidKey = cachedVapidPublicKey;
  if (!vapidKey) {
    const cfg = await preloadWebPushConfig(authToken);
    if (!cfg.enabled || !cfg.vapidPublicKey) {
      throw new Error('Notificações Web Push ainda não foram configuradas no servidor.');
    }
    vapidKey = cfg.vapidPublicKey;
  }

  // Step 3: Ensure Service Worker is active and subscribe via PushManager.
  const reg = await ensureServiceWorkerReady();
  const appServerKey = urlBase64ToUint8Array(vapidKey);

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    } catch (err) {
      // If an older subscription had a different VAPID key, clear and retry once.
      const existing = await reg.pushManager.getSubscription().catch(() => null);
      if (existing) {
        await existing.unsubscribe().catch(() => {});
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        if (env.isBrave || /push service error|AbortError/i.test(msg)) {
          throw new Error(
            'O navegador recusou o registro de push. No Brave, ative "Usar serviços do Google para mensagens push" nas configurações de Privacidade.'
          );
        }
        throw new Error(`Não foi possível assinar notificações no navegador: ${msg}`);
      }
    }
  }

  // Step 4: Upload subscription to n²sac backend.
  const saved = await uploadSubscriptionToServer(authToken, sub, env);
  return {
    subscription: saved.subscription,
    totalCount: saved.total_count,
    endpoint: sub.endpoint,
  };
}

/**
 * Unsubscribes the current browser locally and removes its endpoint from the backend.
 * Safe to call during logout (prevents leaking notifications on shared lab PCs!).
 */
export async function unregisterCurrentWebPush(authToken: string): Promise<void> {
  if (Capacitor.isNativePlatform()) return;
  const sub = await getCurrentBrowserSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  try {
    await deleteWebPushSubscription(authToken, { endpoint });
  } catch {
    // Non-fatal: still unsubscribe locally.
  }
  try {
    await sub.unsubscribe();
  } catch {
    // Ignore browser errors during unsubscribe.
  }
}

/**
 * Silently syncs an already-granted browser subscription on app startup
 * (keeps the backend updated if Safari/Firefox rotated the endpoint in background).
 */
export async function syncExistingWebPushIfGranted(authToken: string): Promise<void> {
  if (Capacitor.isNativePlatform()) return;
  const env = detectWebPushEnvironment();
  if (env.status !== 'ready' || env.permission !== 'granted') return;

  const sub = await getCurrentBrowserSubscription();
  if (!sub) return;

  try {
    const cfg = await preloadWebPushConfig(authToken);
    if (!cfg.enabled) return;
    await uploadSubscriptionToServer(authToken, sub, env);
  } catch {
    // Non-fatal background sync.
  }
}

export async function triggerWebPushTest(authToken: string): Promise<TestWebPushResponse> {
  const sub = await getCurrentBrowserSubscription();
  return sendWebPushTest(authToken, sub?.endpoint);
}

export async function collectWebPushDiagnostics(lastError?: string | null): Promise<string> {
  const env = detectWebPushEnvironment();
  const sub = await getCurrentBrowserSubscription();
  const swReg =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined)
      : undefined;

  return JSON.stringify(
    {
      status: env.status,
      browser: env.browserFamily,
      device: env.deviceLabel,
      isIOS: env.isIOS,
      iosVersion: env.iosMajorMinor,
      isStandalone: env.isStandalone,
      supportsDeclarative: env.supportsDeclarative,
      secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
      permission: env.permission,
      swState: swReg?.active?.state ?? swReg?.installing?.state ?? 'none',
      hasSubscription: Boolean(sub),
      endpointHost: sub ? new URL(sub.endpoint).host : null,
      lastError: lastError ?? null,
    },
    null,
    2
  );
}
