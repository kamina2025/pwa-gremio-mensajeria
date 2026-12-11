/**
 * PROTOCOLO MACONDO SOLAR - SERVICE WORKER LOCAL-FIRST
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/sw.js
 * Estrategia: App Shell Precache + Stale-While-Revalidate + Fallback Deep-Link (?track=)
 */
const CACHE_NAME = "macondo-cliente-solar-v2.2.2";
const ALLOWED_CDN_HOSTS = new Set(["unpkg.com"]);

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./modulos/cliente-config.js",
  "./modulos/cliente-persistencia.js",
  "./modulos/cliente-tarifas-gps.js",
  "./modulos/cliente-negocios.js",
  "./modulos/cliente-mapa-verificacion.js"
];
// 1. Instalación y precaché tolerante del App Shell
self.addEventListener("install", (event) => {
  console.log(`🌱 [SW_CLIENTE]: Instalando caché ${CACHE_NAME}...`);
  self.skipWaiting();

  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const resultados = await Promise.allSettled(
        CORE_ASSETS.map(async (url) => {
          const response = await fetch(url, { cache: "reload" });
          if (!response.ok) throw new Error(`HTTP ${response.status} en ${url}`);
          await cache.put(url, response);
        })
      );

      resultados.forEach((res, idx) => {
        if (res.status === "rejected") {
          console.warn(`⚠️ [SW_CLIENTE_WARN]: No se precacheó ${CORE_ASSETS[idx]}:`, res.reason);
        }
      });
    })
  );
});

// 2. Activación y limpieza de versiones obsoletas
self.addEventListener("activate", (event) => {
  console.log(`☀️ [SW_CLIENTE]: Activando ${CACHE_NAME}...`);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME) {
              console.log(`🧹 [SW_CLIENTE]: Purgando caché antigua -> ${key}`);
              return caches.delete(key);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// 3. Interceptación de peticiones (Offline-First + Deep-Links de Destinatario)
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // Bypass estricto para Backend PHP y archivos dinámicos de estado JSON
  if (
    url.pathname.endsWith(".php") ||
    url.pathname.endsWith("_pedidos.json") ||
    url.pathname.endsWith("cedulas_registro.json")
  ) {
    event.respondWith(
      fetch(event.request).catch(
        () =>
          new Response(JSON.stringify({ status: "offline", message: "Nodo operando en modo local sin conexión." }), {
            status: 503,
            headers: { "Content-Type": "application/json" }
          })
      )
    );
    return;
  }

  // Navegación HTML: soporta enlaces compartidos con ?track= y ?data= aun sin internet
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", clone));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedApp = await caches.match("./index.html");
          return (
            cachedApp ||
            new Response("Macondo Solar: Sin conexión y sin copia local.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            })
          );
        })
    );
    return;
  }

  // Recursos estáticos (CSS, JS, fuentes): Stale-While-Revalidate
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const esOrigenCacheable = url.origin === self.location.origin || ALLOWED_CDN_HOSTS.has(url.hostname);

      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && esOrigenCacheable) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => null);

      return (
        cachedResponse ||
        fetchPromise.then((res) => res || new Response("", { status: 503, statusText: "Offline Resource Unavailable" }))
      );
    })
  );
});
