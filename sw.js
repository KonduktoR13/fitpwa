// __REVISION__ and __SHELL__ are filled in by vite.config.js during the build.
const PREFIX = "training-log-pwa-";
const CACHE_NAME = `${PREFIX}45782c27dda4`;
const SHELL = ["./assets/index-Ip1GBadr.css","./assets/index-k7IjIKZa.js","./exercises/bench.webp","./exercises/cable-lateral.webp","./exercises/cable-row.webp","./exercises/calf-raise.webp","./exercises/crunch.webp","./exercises/curl.webp","./exercises/face-pull.webp","./exercises/fly.webp","./exercises/french-press.webp","./exercises/incline-press.webp","./exercises/lateral.webp","./exercises/leg-curl.webp","./exercises/leg-extension.webp","./exercises/lunge.webp","./exercises/press.webp","./exercises/pulldown.webp","./exercises/rdl.webp","./exercises/reverse-cable.webp","./exercises/reverse-dumbbell.webp","./exercises/row.webp","./exercises/rowing.webp","./exercises/squat.webp","./exercises/triceps.webp","./exercises/upright-row.webp","./icons/icon-192.png","./icons/icon-512.png","./","./manifest.webmanifest"];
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
