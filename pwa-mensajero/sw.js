/**
 * PROTOCOLO MACONDO - SERVICE WORKER LOCAL-FIRST
 * Ubicación: pwa-mensajero/sw.js
 * Arquitectura: Precache Core + Caché Dinámica de Módulos ES6 + Fallback Deep-Link
 */

const CACHE_NAME = "pwa-mensajero-v2.4.0";

const CORE_ASSETS = [
    "./",
    "./index2.html",
    "./manifest.json",
    "./icon-512.png",
    "./app.js",
    "./script2.js",
    "./style/style2.css",
    "./style/layout.css",
    "./style/sidebar.css",
    "./style/formularios.css",
    "./style/botones-contenedor.css",
    "./style/barra-inferior.css",
    "./componentes/sidebar.html",
    "./componentes/barra-inferior/inicio-barra-infe.html",
    "./componentes/barra-inferior/mapa-barra-infe.html",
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
    "./vistas/notificaciones/planillas.html",
    "./vistas/notificaciones/reportes.html"
];

self.addEventListener("install", (event) => {
    console.log(`⚙️ [SW]: Instalando Service Worker ${CACHE_NAME}...`);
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
                    keys.map((key) => {
                        if (key !== CACHE_NAME) {
                            console.log(`🗑️ [SW]: Eliminando caché obsoleta -> ${key}`);
                            return caches.delete(key);
                        }
                    })
                )
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET") return;

    const url = new URL(event.request.url);

    // 1. Bypass para Google Maps APIs y Backend PHP dinámico
    if (
        url.hostname.includes("googleapis.com") ||
        url.hostname.includes("gstatic.com") ||
        url.pathname.endsWith(".php") ||
        url.pathname.endsWith("_pedidos.json")
    ) {
        event.respondWith(
            fetch(event.request).catch(() => {
                return new Response(
                    JSON.stringify({ error: "offline", status: "ERR_INTERNET_DISCONNECTED" }),
                    { status: 503, headers: { "Content-Type": "application/json" } }
                );
            })
        );
        return;
    }

    // 2. Navegación HTML (soporta deep-links como index2.html?payload=...)
    if (event.request.mode === "navigate") {
        event.respondWith(
            fetch(event.request)
                .then((networkRes) => {
                    if (networkRes && networkRes.ok) {
                        const clone = networkRes.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put("./index2.html", clone));
                    }
                    return networkRes;
                })
                .catch(async () => {
                    const cachedShell = await caches.match("./index2.html");
                    return cachedShell || new Response("Offline", { status: 503 });
                })
        );
        return;
    }

    // 3. Stale-While-Revalidate con caché dinámica para módulos ES6, CSS, HTML y CDNs
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            const fetchPromise = fetch(event.request)
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.ok) {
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
                    (res) => res || new Response("", { status: 503, statusText: "Offline Resource Unavailable" })
                )
            );
        })
    );
});