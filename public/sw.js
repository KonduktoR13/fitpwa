// __REVISION__ and __SHELL__ are filled in by vite.config.js during the build.
const PREFIX = "training-log-pwa-";
const CACHE_NAME = `${PREFIX}__REVISION__`;
const SHELL = __SHELL__;
const ROOT = self.registration.scope;

self.addEventListener("install", (event) => {
  // addAll rejects on any non-2xx answer, so an error page can never
  // replace the working application shell.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL.map((path) => new Request(new URL(path, ROOT), { cache: "reload" }))))
      .catch(async (error) => {
        await caches.delete(CACHE_NAME);
        throw error;
      })
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // Other PWAs can share this origin: only touch our own caches.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(ROOT)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request.mode === "navigate" ? ROOT : request);
    return cached || fetch(request);
  })());
});
