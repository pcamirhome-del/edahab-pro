/// <reference lib="webworker" />
/* Service Worker: كاش التطبيق + إشعارات Push على الشاشة الرئيسية
   حتى والتطبيق مقفول تماماً. */
const sw = self as unknown as ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision?: string | null }>;
};

const CACHE = 'edahab-shell-v2';
const manifest = (self as unknown as { __WB_MANIFEST: Array<{ url: string }> }).__WB_MANIFEST || [];

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          manifest.map((e) => new URL(e.url, sw.registration.scope).toString())
        )
      )
      .then(() => sw.skipWaiting())
      .catch(() => sw.skipWaiting())
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => sw.clients.claim())
  );
});

sw.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== sw.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(event.request, { ignoreSearch: true });
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const index = await caches.match(new URL('index.html', sw.registration.scope).toString());
          if (index) return index;
        }
        throw new Error('offline');
      })
  );
});

/* ===== إشعارات Push ===== */
sw.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; url?: string } = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'eDahab — أسعار الذهب';
  event.waitUntil(
    sw.registration.showNotification(title, {
      body: data.body || 'تحديث جديد لأسعار الذهب',
      icon: new URL('pwa-192x192.png', sw.registration.scope).toString(),
      badge: new URL('pwa-192x192.png', sw.registration.scope).toString(),
      dir: 'rtl',
      lang: 'ar',
      vibrate: [200, 100, 200],
      data: { url: data.url || sw.registration.scope },
    } as NotificationOptions)
  );
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || sw.registration.scope;
  event.waitUntil(
    sw.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ('focus' in client) return client.focus();
        }
        return sw.clients.openWindow(target);
      })
  );
});
