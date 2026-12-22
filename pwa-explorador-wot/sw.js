const CACHE_PREFIX = "macondo-explorador-wot-";
const CACHE_NAME = `${CACHE_PREFIX}v2.1.1`;
const ASSETS_PRECACHE = [
  "./",
  "./index.html",
  "./explorador-wot.js",
  "./manifest.json",
  "../shared/wot-keyserver/wot-reglas-niveles.js",
  "../shared/wot-keyserver/wot-firebase-sync.js",
  "../shared/wot-keyserver/wot-permisos-guard.js",
  "../shared/p2p-evidencia-canal.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        ASSETS_PRECACHE.map(async (url) => {
          const resp = await fetch(url, { cache: "reload" });
          if (resp && resp.status === 200) {
            await cache.put(url, resp);
          }
        })
      );
      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.cache === "only-if-cached" && event.request.mode !== "same-origin") return;
  if (event.request.method !== "GET") return;
  if (event.request.headers.has("range")) return;

  const url = new URL(event.request.url);
  if (!url.protocol.startsWith("http")) return;

  // Firebase RTDB: network-first con guardado dinámico para fallback offline real
  if (url.hostname.includes("firebaseio.com") || url.hostname.includes("firebasedatabase.app")) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" })
        .then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return resp;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  const esOrigenLocal = url.origin === self.location.origin;

  event.respondWith(
    caches.match(event.request, { ignoreSearch: esOrigenLocal }).then((cached) => {
      const fetchNet = fetch(event.request)
        .then((resp) => {
          const esTipoValido = resp.type === "basic" || resp.type === "cors";
          if (resp && resp.status === 200 && esOrigenLocal && esTipoValido) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || fetchNet;
    })
  );
});