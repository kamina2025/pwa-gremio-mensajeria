/**
 * PROTOCOLO MACONDO - SERVICE WORKER LOCAL-FIRST
 * Ubicación: pwa-mensajero/sw.js
 * Arquitectura: Precache Core Completo + WoT Keyserver + P2P Modular + Bypass RTDB/OSRM
 */
const CACHE_PREFIX = "pwa-mensajero-";
const CACHE_NAME = `${CACHE_PREFIX}v3.7.15`;
const PRECACHE_TIMEOUT_MS = 20000;
const ALLOWED_CDN_HOSTS = new Set(["cdnjs.cloudflare.com", "cdn.jsdelivr.net", "unpkg.com"]);

const CORE_ASSETS = [
    "./index2.html",
    "./manifest.json",
    "./icon-512.png",
    "./app.js",
    "./script2.js",
    "../libs/webtorrent.min.js",

    // Subsistemas Core ES6
    "./modulos/ai-agent.js",
    "./modulos/firebase-pool-config.js",
    "./modulos/image-processor.js",
    "./modulos/importador-heuristico-respaldo-ia.js",
    "./modulos/justicia-nodal.js",
    "./modulos/libro-contable.js",
    "./modulos/mensajero-flujo.js",
    "./modulos/mensajero-importer.js",
    "./modulos/mensajero-persistencia.js",
    "./modulos/mensajero-pwa.js",
    "./modulos/mensajero-rutas.js",
    "./modulos/mensajero-sidebar.js",
    "./modulos/mensajero-ui.js",
    "./modulos/modalidad-controller.js",
    "./modulos/motor-crypto.js",
    "./modulos/perfil-ui.js",

    // Persistencia e IndexedDB
    "./modulos/db/indexed-store.js",
    "./modulos/persistencia/contrato-normalizador.js",
    "./modulos/persistencia/ruta-local-store.js",
    "./modulos/persistencia/pool-transito-sync.js",
    "./modulos/persistencia/pool-transito-render.js",
    "./modulos/persistencia/geocerca-presencia-sync.js",
    "./modulos/persistencia/contrato-liquidacion-service.js",

    // Importador y Parsers
    "./modulos/importer/carga-manual-handler.js",
    "./modulos/importer/fusionador.js",
    "./modulos/importer/normalizador.js",
    "./modulos/importer/parser-payload.js",
    "./modulos/importer/ui-bridge.js",

    // Rutas, HUD Modular y Flujo Operativo
    "./modulos/rutas/modo-pedido-hud.js",
    "./modulos/rutas/pedido-hud/pedido-contexto.js",
    "./modulos/rutas/pedido-hud/pedido-cierre-crypto.js",
    "./modulos/rutas/pedido-hud/pedido-modal-ui.js",
    "./modulos/rutas/pedido-hud/pedido-barra-hud.js",
    "./modulos/rutas/puente-contrato-mapa.js",
    "./modulos/rutas/rutas-aislamiento.js",
    "./modulos/rutas/rutas-handlers.js",
    "./modulos/rutas/rutas-normalizador.js",
    "./modulos/rutas/rutas-optimizacion.js",
    "./modulos/rutas/rutas-orquestador-flujo.js",
    "./modulos/rutas/rutas-ui-acordeon.js",
    "./modulos/rutas/shopper-checklist-origen.js",
    "./modulos/rutas/radar-pedidos.js",
    "./modulos/rutas/novedad-tarifa-listener.js",

    // Planillas y Procesamiento de Datos
    "./modulos/planilla/planillas-export.js",
    "./modulos/planilla/planillas-pdf-sync.js",
    "./modulos/planilla/planillas-ui.js",
    "./modulos/procesamiento-datos/base-de-datos.js",
    "./modulos/procesamiento-datos/heuristico.js",
    "./modulos/procesamiento-datos/ia-gemini.js",
    "./modulos/procesamiento-datos/perfil-db.js",
    "./modulos/procesamiento-datos/planillas-db.js",

    // Interfaz y Avisos
    "./modulos/ui/ui-dnd-persistencia.js",
    "./modulos/ui/ui-tarjeta-activa.js",
    "./modulos/ui/ui-zonificacion-mantenimiento.js",
    "./modulos/ui/avisos/visor-animaciones.js",
    "./modulos/ui/avisos/avisos-controller.js",

    // Subsistemas Cartográficos Leaflet + OSM
    "./modulos/mapa/geocoding-service.js",
    "./modulos/mapa/mapa-activa.js",
    "./modulos/mapa/mapa-controlador.js",
    "./modulos/mapa/mapa-eventos.js",
    "./modulos/mapa/mapa-iconos.js",
    "./modulos/mapa/mapa-marcadores.js",
    "./modulos/mapa/mapa-mensajero-zonas.js",
    "./modulos/mapa/mapa-rutas.js",
    "./modulos/mapa/mapa-visor.js",
    "./modulos/mapa/core/mapa-lienzo.js",
    "./modulos/mapa/core/mapa-sincronizacion.js",
    "./modulos/mapa/eventos/mapa-buscador.js",
    "./modulos/mapa/eventos/mapa-controles.js",
    "./modulos/mapa/eventos/mapa-escanner.js",
    "./modulos/mapa/gps/mapa-gps.js",
    "./modulos/mapa/marcadores/mapa-marcadores-acciones.js",
    "./modulos/mapa/marcadores/mapa-marcadores-fabrica.js",
    "./modulos/mapa/marcadores/mapa-modal-parada.js",
    "./modulos/mapa/marcadores/mapa-overlay-orbital.js",
    "./modulos/mapa/utils/mapa-coordenadas.js",
    "./modulos/mapa/zonificacion/clasificador-zonas.js",
    "./modulos/mapa/zonificacion/estandar-zonas.js",
    "./modulos/mapa/zonificacion/geo-utils.js",
    "./modulos/mapa/zonificacion/geojson-cali.js",
    "./modulos/mapa/zonificacion/mensajero-zonificacion.js",
    "./modulos/mapa/zonificacion/paleta-zonas.js",
    "./modulos/mapa/marcadores/sugerir-ubicacion-pedido.js",
    "../shared/novedad-direccion-sync.js",

    // Orquestador y Capas CSS
    "./style/style2.css",
    "./style/layout.css",
    "./style/sidebar.css",
    "./style/barra-inferior.css",
    "./style/formularios.css",
    "./style/botones-contenedor.css",
    "./style/ruta-activa.css",
    "./style/mapa-activa.css",
    "./style/mapa-marcadores.css",
    "./style/planillas.css",
    "./style/monedero-overlays.css",
    "./style/cyber-pin.css",
    "./style/mapa/mapa-radar-niveles.css",

    // Componentes Persistentes
    "./componentes/sidebar.html",
    "./componentes/barra-inferior/inicio-barra-infe.html",
    "./componentes/barra-inferior/mapa-barra-infe.html",

    // Vistas Dinámicas
    "./vistas/modalidad/selector-modalidad.html",
    "./vistas/pedidos/pedido-actual.html",
    "./vistas/pedidos/pedidos-en-pool.html",
    "./vistas/pedidos/pedidos-finalizados.html",
    "./vistas/ruta/ruta-activa.html",
    "./vistas/ruta/crear.html",
    "./vistas/ruta/mapa-activa.html",
    "./vistas/monedero/saldo.html",
    "./vistas/monedero/historial.html",
    "./vistas/perfil/conductor.html",
    "./vistas/perfil/invitar-qr.html",
    "./vistas/notificaciones/planillas.html",
    "./vistas/notificaciones/reportes.html",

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
    "../shared/identidad-wot/wot-qr-protocolo.js",

    // Activos CDN Leaflet para disponibilidad offline inmediata
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css",
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"
];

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
    console.log(`⚙️ [SW]: Instalando Service Worker ${CACHE_NAME}...`);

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

            resultados.forEach((res, i) => {
                if (res.status === "rejected") {
                    console.warn(`⚠️ [SW_PRECACHE_WARN]: No se cacheó ${CORE_ASSETS[i]}:`, res.reason);
                }
            });
        })
    );
});

self.addEventListener("activate", (event) => {
    console.log(`🧹 [SW]: Activando ${CACHE_NAME} y limpiando versiones previas...`);
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
                        .map((key) => {
                            console.log(`🧹 [SW_MENSAJERO]: Purgando caché antigua -> ${key}`);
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
    const esEndpointBackend =
        url.pathname.endsWith(".php") ||
        url.pathname.endsWith("_pedidos.json") ||
        url.pathname.endsWith("cedulas_registro.json");

    if (esHostDinamico || esEndpointBackend) {
        event.respondWith(
            fetch(event.request, { cache: "no-store" }).catch(() => {
                return new Response(JSON.stringify({ error: "offline", status: "ERR_INTERNET_DISCONNECTED" }), {
                    status: 503,
                    headers: { "Content-Type": "application/json" }
                });
            })
        );
        return;
    }

    if (event.request.mode === "navigate") {
        event.respondWith(
            fetch(event.request)
                .then((networkRes) => {
                    if (networkRes && networkRes.status === 200 && networkRes.type === "basic") {
                        const clone = networkRes.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put("./index2.html", clone));
                    }
                    return networkRes;
                })
                .catch(async () => {
                    const cachedShell = await caches.match("./index2.html", { ignoreSearch: true });
                    return (
                        cachedShell ||
                        new Response("Macondo Runner: Sin conexión y sin copia local.", {
                            status: 503,
                            headers: { "Content-Type": "text/plain; charset=utf-8" }
                        })
                    );
                })
        );
        return;
    }

    const esOrigenLocal = url.origin === self.location.origin;
    const esCdnPermitido = ALLOWED_CDN_HOSTS.has(url.hostname);

    event.respondWith(
        caches.match(event.request, { ignoreSearch: esOrigenLocal }).then((cachedResponse) => {
            const fetchPromise = fetch(event.request)
                .then((networkResponse) => {
                    if (
                        networkResponse &&
                        networkResponse.status === 200 &&
                        (esOrigenLocal || esCdnPermitido) &&
                        (networkResponse.type === "basic" || networkResponse.type === "cors")
                    ) {
                        const responseToCache = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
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
// =============================================================================
// WEB PUSH: NOTIFICACIONES EN SEGUNDO PLANO (CON PWA CERRADA O MINIMIZADA)
// =============================================================================

self.addEventListener("push", (event) => {
    let data = {
        titulo: "Nuevo pedido disponible",
        cuerpo: "Hay un contrato en el pool de Macondo.",
        pedidoId: "",
        url: "./index2.html"
    };

    if (event.data) {
        try {
            data = { ...data, ...event.data.json() };
        } catch {
            data.cuerpo = event.data.text() || data.cuerpo;
        }
    }

    const opciones = {
        body: data.cuerpo,
        icon: "./assets/icon-192.png", // Ajusta a la ruta real de tu icono
        badge: "./assets/icon-192.png",
        vibrate: [250, 120, 250, 120, 400],
        tag: data.pedidoId ? `macondo-pedido-${data.pedidoId}` : "macondo-nuevo-pedido",
        renotify: true,
        requireInteraction: true, // Mantiene visible la notificación hasta que el mensajero actúe
        data: {
            url: data.url || "./index2.html",
            pedidoId: data.pedidoId || ""
        },
        actions: [
            { action: "ver", title: "Ver pedido" },
            { action: "ignorar", title: "Más tarde" }
        ]
    };

    event.waitUntil(self.registration.showNotification(data.titulo, opciones));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();

    if (event.action === "ignorar") return;

    const { url, pedidoId } = event.notification.data || {};
    const urlDestino = pedidoId
        ? `${url || "./index2.html"}?abrirPedido=${encodeURIComponent(pedidoId)}`
        : (url || "./index2.html");

    event.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
            // Si la PWA ya está abierta en segundo plano, la enfoca y le avisa
            for (const ventana of ventanas) {
                if (ventana.url.includes("pwa-mensajero") && "focus" in ventana) {
                    ventana.postMessage({
                        type: "ABRIR_MODAL_PEDIDO",
                        pedidoId
                    });
                    return ventana.focus();
                }
            }
            // Si estaba cerrada, la abre en el pedido
            if (clients.openWindow) {
                return clients.openWindow(urlDestino);
            }
        })
    );
});