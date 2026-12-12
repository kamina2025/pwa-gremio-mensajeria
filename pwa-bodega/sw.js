/**
 * PROTOCOLO MACONDO - SERVICE WORKER TERMINAL BODEGA
 * Ubicación: pwa-bodega/sw.js
 */

const CACHE_NAME = "pwa-bodega-v1.0.0";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./style.css",
  "./css/billetera-bodega.css",
  "./modulos/ai-agent.js",
  "./modulos/billetera-ui.js",
  "./modulos/cedula-nodal.js",
  "./modulos/config.js",
  "./modulos/crypto.js",
  "./modulos/flota-mensajeros.js",
  "./modulos/importador-masivo.js",
  "./modulos/indexador-pedidos.js",
  "./modulos/interface.js",
  "./modulos/layout-loader.js",
  "./modulos/mapa-zonas.js",
  "./modulos/maps.js",
  "./modulos/masa-sensor.js",
  "./modulos/pool-persistencia.js",
  "./modulos/tablero-bodega.js",
  "./modulos/visor-animaciones.js",
  "./modulos/zonificacion-config.js",
  "./modulos/mapa/mapa-convertidor.js",
  "./modulos/mapa/mapa-geocoder.js",
  "./modulos/mapa/mapa-iconos.js",
  "./modulos/mapa/mapa-rutas.js",
  "./vistas/auth-bloqueo.html",
  "./vistas/paso-1-ingesta.html",
  "./vistas/paso-2-enlistamiento.html",
  "./vistas/paso-3-mapa.html",
  "./vistas/paso-4-asignacion.html",
  "./vistas/pestana-billetera.html",
  "./vistas/pestana-monitorear.html"
];

const HOSTS_NETWORK_ONLY = [
  "firebaseio.com",
  "firebasedatabase.app",
  "project-osrm.org",
  "openstreetmap.org",
  "nominatim"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        CORE_ASSETS.map((url) =>
          fetch(url, { cache: "reload" }).then((res) => {
            if (res.ok) return cache.put(url, res);
          })
        )
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : null)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (!url.protocol.startsWith("http")) return;

  const esHostDinamico = HOSTS_NETWORK_ONLY.some((host) => url.hostname.includes(host));
  const esBackend = url.pathname.endsWith(".php") || url.pathname.endsWith(".json") && !url.pathname.endsWith("manifest.json");

  if (esHostDinamico || esBackend) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" }).catch(
        () =>
          new Response(JSON.stringify({ error: "offline" }), {
            status: 503,
            headers: { "Content-Type": "application/json" }
          })
      )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: url.origin === self.location.origin }).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((networkRes) => {
          if (networkRes && networkRes.ok && url.origin === self.location.origin) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return networkRes;
        })
        .catch(() => null);

      return cached || fetchPromise || new Response("Offline", { status: 503 });
    })
  );
});