/**
 * PROTOCOLO MACONDO SOLAR - SERVICE WORKER LOCAL-FIRST
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/sw.js
 * Estrategia: App Shell Precache + WoT Keyserver + P2P Modular + Bypass Firebase RTDB
 */
const CACHE_PREFIX = "macondo-cliente-solar-";
const CACHE_NAME = `${CACHE_PREFIX}v3.3.37`;
const PRECACHE_TIMEOUT_MS = 18000;
const ALLOWED_CDN_HOSTS = new Set(["unpkg.com", "cdnjs.cloudflare.com", "cdn.jsdelivr.net"]);

const HOSTS_NETWORK_ONLY = [
  "firebaseio.com",
  "firebasedatabase.app",
  "project-osrm.org",
  "openstreetmap.org",
  "overpass-api.de",
  "nominatim",
  "photon.komoot.io",
  "basemaps.cartocdn.com"
];

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./style/tokens-base.css",
  "./style/app-shell.css",
  "./style/componentes-solar.css",
  "./style/vistas-dominio.css",
  "./style/solicitar-onboarding.css",
  "./style/mapa-solarpunk.css",
  "./modulos/mapa-verificacion/mapa-verif-estado.js",
  "./modulos/mapa-verificacion/mapa-verif-osrm.js",
  "./modulos/mapa-verificacion/mapa-verif-panel.js",
  "./script.js",
  "./manifest.json",
  "../libs/webtorrent.min.js",

  // Subsistemas Modulares Cliente ES6
  "./modulos/handshake-pedido-cliente.js",
  "./modulos/cliente-rol-guard.js",
  "./modulos/cliente-config.js",
  "./modulos/cliente-persistencia.js",
  "./modulos/cliente-tarifas-gps.js",
  "./modulos/cliente-negocios.js",
  "./modulos/cliente-mapa-verificacion.js",
  "./modulos/solarpunk-map-icons.js",
  "./modulos/cliente-envios-remitente.js",
  "./modulos/remitente/remitente-shopper-finanzas.js",
  "./modulos/remitente/remitente-geo-acordeones.js",
  "./modulos/cliente-geocode-db.js",
  "./modulos/cliente-constructor-direccion.js",
  "./modulos/cliente-view-loader.js",
  "./modulos/cliente-ui-router.js",
  "./modulos/cliente-dom-utils.js",
  "./modulos/cliente-receptor-bitacora.js",
  "./modulos/cliente-paradas-ui.js",
  "./modulos/cliente-perfil-ui.js",
  "./modulos/cliente-onboarding-3pasos.js",
  "./modulos/cliente-notificaciones-vivo.js",
  "./modulos/cliente-libreta-contactos.js",
  "./modulos/cliente-solicitar-ux.js",

  // Vistas Parciales Modulares
  "./vistas/solicitar.html",
  "./vistas/negocios.html",
  "./vistas/recibir.html",
  "./vistas/envios.html",
  "./vistas/perfil.html",
  "./vistas/config.html",

  // Identidad Nodal Compartida, Keyserver WoT y Canal P2P Modular Offline
  "../shared/macondo-identidad-wot.js",
  "../shared/macondo-respaldo-ui.js",
  "../shared/macondo-perfil-carne-ui.js",
  "../shared/p2p/p2p-config-utils.js",
  "../shared/p2p/p2p-webtorrent.js",
  "../shared/p2p/p2p-notificaciones-ui.js",
  "../shared/p2p/p2p-signaling-rtdb.js",
  "../shared/p2p-evidencia-canal.js",
  "../shared/p2p-chat-ui.js",
  "../shared/wot-keyserver/wot-reglas-niveles.js",
  "../shared/wot-keyserver/wot-firebase-sync.js",
  "../shared/wot-keyserver/wot-permisos-guard.js",
  "../shared/carne-ui/arbol-confianza-svg.js",
  "../shared/carne-ui/carne-config-sanitizador.js",
  "../shared/carne-ui/carne-estilos.js",
  "../shared/carne-ui/qr-scanner-modal.js",
  "../shared/carne-ui/qr-svg-generator.js",
  "../shared/identidad-wot/wot-crypto-core.js",
  "../shared/identidad-wot/wot-identidad-respaldo.js",
  "../shared/identidad-wot/wot-arbol-humanidad.js",
  "../shared/identidad-wot/wot-minga-mita.js",
  "../shared/identidad-wot/wot-qr-protocolo.js"
];

async function fetchConTimeout(url, init = {}, timeoutMs = PRECACHE_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      signal: controller ? controller.signal : undefined
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  console.log(`🌱 [SW_CLIENTE]: Instalando caché ${CACHE_NAME}...`);

  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const resultados = await Promise.allSettled(
        CORE_ASSETS.map(async (url) => {
          const response = await fetchConTimeout(url, { cache: "reload" });
          if (!response || response.status !== 200) {
            throw new Error(`HTTP ${response ? response.status : "NO_RES"} en ${url}`);
          }
          await cache.put(url, response);
        })
      );

      resultados.forEach((res, idx) => {
        if (res.status === "rejected") {
          console.warn(`⚠️ [SW_CLIENTE_WARN]: No se precacheó ${CORE_ASSETS[idx]}:`, res.reason);
        }
      });

      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  console.log(`☀️ [SW_CLIENTE]: Activando ${CACHE_NAME}...`);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => {
              console.log(`🧹 [SW_CLIENTE]: Purgando caché antigua -> ${key}`);
              return caches.delete(key);
            })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.cache === "only-if-cached" && event.request.mode !== "same-origin") return;
  if (event.request.method !== "GET") return;
  if (event.request.headers.has("range")) return;

  const url = new URL(event.request.url);
  if (!url.protocol.startsWith("http")) return;

  const esHostDinamico = HOSTS_NETWORK_ONLY.some((host) => url.hostname.includes(host));
  const esBackendLocal =
    url.pathname.endsWith(".php") ||
    url.pathname.endsWith("_pedidos.json") ||
    url.pathname.endsWith("cedulas_registro.json");

  if (esHostDinamico || esBackendLocal) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" }).catch(
        () =>
          new Response(JSON.stringify({ status: "offline", message: "Nodo operando en modo local sin conexión." }), {
            status: 503,
            headers: { "Content-Type": "application/json" }
          })
      )
    );
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === "basic") {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", clone));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedApp = await caches.match("./index.html", { ignoreSearch: true });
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

  const esOrigenLocal = url.origin === self.location.origin;
  const esOrigenCacheable = esOrigenLocal || ALLOWED_CDN_HOSTS.has(url.hostname);

  event.respondWith(
    caches.match(event.request, { ignoreSearch: esOrigenLocal }).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            esOrigenCacheable &&
            (networkResponse.type === "basic" || networkResponse.type === "cors")
          ) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => null);

      return (
        cachedResponse ||
        fetchPromise.then(
          (res) =>
            res ||
            new Response("Offline Resource Unavailable", {
              status: 503,
              statusText: "Offline Resource Unavailable",
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            })
        )
      );
    })
  );
});
