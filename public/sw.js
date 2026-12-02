/* n²sac Offline App Shell Service Worker (Option A: keeps instant OTA via Nginx) */
const SHELL_CACHE = 'n2sac-shell-v1';
const NAV_TIMEOUT_MS = 3500;
const STATIC_ICON_RE = /^\/(logo\.svg|logo-oauth\.png|manifest\.webmanifest|favicon\.ico|icons\/[a-z0-9._-]+\.png)$/;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache
          .addAll([
            '/',
            '/index.html',
            '/manifest.webmanifest',
            '/logo.svg',
            '/icons/icon-192.png',
            '/icons/badge-96-mono.png',
          ])
          .catch(() => {})
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith('n2sac-shell-') && k !== SHELL_CACHE)
              .map((k) => caches.delete(k))
          )
        ),
    ])
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'PRECACHE_SHELL') {
    event.waitUntil(precacheCurrentShell());
  }
});

async function precacheAssetsFromHtml(html) {
  try {
    const cache = await caches.open(SHELL_CACHE);
    const urls = new Set();
    for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
      if (m[1]) urls.add(m[1]);
    }
    await Promise.all(
      [...urls].map(async (url) => {
        const hit = await cache.match(url);
        if (hit) return;
        const res = await fetch(url).catch(() => null);
        if (res && res.ok) {
          await cache.put(url, res.clone());
        }
      })
    );
  } catch {
    // Best effort only.
  }
}

async function precacheCurrentShell() {
  try {
    const res = await fetch('/index.html', { cache: 'no-store' });
    if (!res.ok) return;
    const clone = res.clone();
    const html = await res.text();
    const cache = await caches.open(SHELL_CACHE);
    await cache.put('/index.html', clone.clone());
    await cache.put('/', clone);
    await precacheAssetsFromHtml(html);
  } catch {
    // Offline: keep existing cached shell.
  }
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error('SW_NAV_TIMEOUT'));
    }, timeoutMs);
    fetch(request, { signal: controller.signal })
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API calls, OTA version checks, or APK downloads.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/version.json' ||
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/downloads/')
  ) {
    return;
  }

  // 1. HTML Navigation: Network-First (3.5s timeout) so OTA updates apply deterministically,
  //    falling back to cached App Shell on offline/timeout.
  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const networkRes = await fetchWithTimeout(request, NAV_TIMEOUT_MS);
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            cache.put('/index.html', copy.clone()).catch(() => {});
            cache.put('/', copy).catch(() => {});
            networkRes
              .clone()
              .text()
              .then((html) => precacheAssetsFromHtml(html))
              .catch(() => {});
            return networkRes;
          }
        } catch {
          // Offline or timeout: serve cached shell below.
        }
        const cached = (await cache.match('/index.html')) || (await cache.match('/'));
        if (cached) return cached;

        return new Response(
          '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>n²sac Offline</title><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111214;color:#f5f5f5;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><h2 style="margin:0 0 8px">Sem conexão</h2><p style="opacity:.75;margin:0">Conecte-se à internet uma vez para salvar o app offline.</p></div></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      })()
    );
    return;
  }

  // 2. Hashed Vite chunks (/assets/*) and static icons: Cache-First with network backfill.
  if (url.pathname.startsWith('/assets/') || STATIC_ICON_RE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok) {
          cache.put(request, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      })()
    );
  }
});

/* ─────────────────────────────────────────────────────────────────────────────
 * W3C Web Push (RFC 8030 / 8291 / 8292) + Declarative Web Push fallback
 * Supports Safari (iOS/iPadOS/macOS), Chrome, Firefox, Edge, Samsung Internet.
 * ───────────────────────────────────────────────────────────────────────────── */

function formatGradeBr(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return num.toFixed(1).replace('.', ',');
}

function buildAccumulatedGradeNotification(existingNotifs, incomingHighlights, classCode, fallbackTitle, fallbackBody) {
  const prevHighlights = [];
  for (const notif of existingNotifs) {
    if (notif && notif.data && Array.isArray(notif.data.highlights)) {
      prevHighlights.push(...notif.data.highlights);
    }
  }
  const byKey = new Map();
  for (const h of [...prevHighlights, ...incomingHighlights]) {
    if (!h || !h.subject) continue;
    const key = `${String(h.subject).trim().toLowerCase()}|${h.bimester ?? 1}|${h.year ?? ''}`;
    byKey.set(key, h);
  }
  const merged = Array.from(byKey.values());
  if (merged.length <= 1) {
    return { title: fallbackTitle, body: fallbackBody, highlights: merged };
  }
  if (merged.length <= 3) {
    const title = classCode
      ? `${merged.length} novas notas lançadas (${classCode})`
      : `${merged.length} novas notas lançadas`;
    const body = merged
      .map((h) =>
        h.personal_grade != null
          ? `${h.subject}: ${formatGradeBr(h.personal_grade)} (${h.bimester}ºB)`
          : `${h.subject} (${h.bimester}ºB)`
      )
      .join(' • ');
    return { title, body, highlights: merged };
  }
  const suffix = classCode ? ` (${classCode})` : '';
  return {
    title: `Múltiplas novas notas saíram (${merged.length})`,
    body: `Múltiplas notas novas saíram no boletim${suffix}. Toque para ver o resumo completo.`,
    highlights: merged,
  };
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let raw = {};
      try {
        if (event.data) {
          raw = event.data.json();
        }
      } catch {
        const text = event.data ? event.data.text() : '';
        raw = { notification: { title: 'n²sac', body: text || 'Nova atualização disponível.' } };
      }

      const n = raw && typeof raw.notification === 'object' && raw.notification ? raw.notification : raw;
      const incomingData = (n && typeof n.data === 'object' && n.data) || (raw && typeof raw.data === 'object' && raw.data) || {};

      let title = (n && typeof n.title === 'string' && n.title.trim()) || 'n²sac';
      let body = (n && typeof n.body === 'string' && n.body.trim()) || 'Você tem uma nova atualização no n²sac.';
      let tag = (n && typeof n.tag === 'string' && n.tag.trim()) || `n2sac-${incomingData.kind || 'general'}`;
      let mergedData = {
        ...incomingData,
        title,
        body,
        navigate: (n && typeof n.navigate === 'string' && n.navigate) || '/',
      };

      // Smart grade accumulation matching Android's GradeNotificationAccumulator (1, 2..3, 4+ modes).
      if (incomingData.kind === 'grade_update' && Array.isArray(incomingData.highlights) && incomingData.highlights.length > 0) {
        tag = 'n2sac-grades';
        try {
          const existing = await self.registration.getNotifications({ tag });
          const acc = buildAccumulatedGradeNotification(
            existing,
            incomingData.highlights,
            incomingData.class_code || '',
            title,
            body
          );
          title = acc.title;
          body = acc.body;
          mergedData = {
            ...mergedData,
            title,
            body,
            highlights: acc.highlights,
            subjects: acc.highlights.map((h) => h.subject).join(', '),
          };
        } catch {
          // Non-fatal: show incoming payload as-is.
        }
      }

      // App Badging API (iOS 16.4+ PWA, Safari macOS, Chrome/Edge Desktop).
      try {
        const badgeRaw = (raw && raw.app_badge) ?? (n && n.app_badge);
        if (self.navigator && typeof self.navigator.setAppBadge === 'function' && badgeRaw != null) {
          const count = Number.parseInt(String(badgeRaw), 10);
          if (Number.isFinite(count) && count > 0) {
            await self.navigator.setAppBadge(count);
          }
        }
      } catch {
        // Unsupported or blocked in this context.
      }

      // Broadcast to open app tabs so UI/caches can react immediately.
      try {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({ type: 'N2SAC_PUSH_RECEIVED', payload: mergedData, title, body });
        }
      } catch {
        // Non-fatal.
      }

      // CRITICAL: Always show a visible notification to satisfy userVisibleOnly (prevents Safari/Chrome revocation).
      const options = {
        body,
        icon: (n && typeof n.icon === 'string' && n.icon) || '/icons/icon-192.png',
        badge: (n && typeof n.badge === 'string' && n.badge) || '/icons/badge-96-mono.png',
        tag,
        renotify: n && typeof n.renotify === 'boolean' ? n.renotify : true,
        silent: Boolean(n && n.silent),
        data: mergedData,
      };
      await self.registration.showNotification(title, options);
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetUrl = typeof data.navigate === 'string' && data.navigate ? data.navigate : '/';

  event.waitUntil(
    (async () => {
      try {
        if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
          await self.navigator.clearAppBadge();
        }
      } catch {
        // ignore
      }

      const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windowClients) {
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          try {
            await client.focus();
            client.postMessage({ type: 'N2SAC_PUSH_OPEN', payload: data });
            return;
          } catch {
            // Fall through to openWindow
          }
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldSub = event.oldSubscription;
        const appServerKey = oldSub && oldSub.options && oldSub.options.applicationServerKey;
        if (!appServerKey) return;
        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({
            type: 'N2SAC_PUSH_SUBSCRIPTION_CHANGED',
            oldEndpoint: oldSub ? oldSub.endpoint : null,
            subscription: newSub.toJSON(),
          });
        }
      } catch {
        // Will resync automatically on next app open.
      }
    })()
  );
});
