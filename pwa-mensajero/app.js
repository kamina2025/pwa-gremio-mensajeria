/**
 * PROTOCOLO MACONDO - CARGADOR MODULAR Y REGISTRO SERVICE WORKER
 * Ubicación: pwa-mensajero/app.js
 * Arquitectura: Async Local-First (Service Worker + HTML Inserter Recursivo)
 */

let swRegistrationActivo = null;
let recargandoPorSW = false;

// --- 1. REGISTRO DE SERVICE WORKER CON CONTROL DE ACTUALIZACIONES ---
if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (recargandoPorSW) return;
        recargandoPorSW = true;
        window.location.reload();
    });

    window.addEventListener("load", async () => {
        try {
            const reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
            swRegistrationActivo = reg;
            console.log("✅ [SW]: Registrado correctamente en ámbito:", reg.scope);

            reg.addEventListener("updatefound", () => {
                const nuevoWorker = reg.installing;
                if (!nuevoWorker) return;

                nuevoWorker.addEventListener("statechange", () => {
                    if (nuevoWorker.state === "installed" && navigator.serviceWorker.controller) {
                        console.log("🔄 [SW_UPDATE]: Nueva versión del Service Worker instalada y lista.");
                        document.dispatchEvent(new CustomEvent("swActualizado", { detail: { registration: reg } }));
                    }
                });
            });

            await reg.update();
        } catch (err) {
            console.error("❌ [SW]: Error crítico en el registro del Service Worker:", err);
        }
    });
}

window.aplicarActualizacionSW = function () {
    const waiting = swRegistrationActivo?.waiting;
    if (waiting) {
        waiting.postMessage({ type: "SKIP_WAITING" });
    }
};

// --- 2. CARGADOR MODULAR DESACOPLADO Y RECURSIVO ---
let promesaCargaModulos = null;

function esRutaRelativaSegura(archivo) {
    if (!archivo || typeof archivo !== "string") return false;
    const limpia = archivo.trim();
    if (
        !limpia ||
        limpia.startsWith("//") ||
        limpia.includes("..") ||
        limpia.includes("\\") ||
        /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(limpia)
    ) {
        return false;
    }
    return true;
}

/**
 * Procesa dinámicamente todos los elementos con [data-include],
 * inyectando fragmentos HTML de forma recursiva con protección anti-bucles.
 */
async function cargarModulos() {
    if (promesaCargaModulos) {
        return promesaCargaModulos;
    }

    promesaCargaModulos = (async () => {
        console.group("🚀 [APP_LOADER]: Procesando inyección de componentes dinámicos...");

        try {
            if (!document.body) {
                console.warn("⚠️ [APP_LOADER]: document.body no disponible aún.");
                return;
            }

            let profundidadMax = 5;
            let elementos = Array.from(document.querySelectorAll("[data-include]"));

            if (elementos.length === 0) {
                console.log("ℹ️ [APP_LOADER]: No se detectaron vistas dinámicas inmediatas.");
            }

            while (elementos.length > 0 && profundidadMax > 0) {
                console.log(`🔄 [APP_LOADER]: Procesando nivel de inyección (${elementos.length} componentes encontrados)`);

                const tareasInyeccion = elementos.map(async (el) => {
                    const archivo = el.getAttribute("data-include")?.trim() || "";
                    el.removeAttribute("data-include");

                    if (!esRutaRelativaSegura(archivo)) {
                        console.error(`🛑 [APP_LOADER_GUARD]: Ruta no permitida o vacía para [data-include]: '${archivo}'`);
                        el.innerHTML = `<div class="cyber-alert error-modulo">[ERROR DE RUTA]: Fragmento no válido</div>`;
                        return;
                    }

                    try {
                        const respuesta = await fetch(archivo);
                        if (!respuesta.ok) {
                            console.error(`❌ [APP_LOADER]: Error HTTP ${respuesta.status} al cargar '${archivo}'`);
                            el.innerHTML = `<div class="cyber-alert error-modulo">[ERROR HTTP ${respuesta.status}]: Módulo ${archivo} no disponible</div>`;
                            return;
                        }

                        const html = await respuesta.text();
                        const cabeceraNormalizada = html.slice(0, 250).toLowerCase();

                        if (cabeceraNormalizada.includes("<!doctype html") || cabeceraNormalizada.includes("<html")) {
                            console.error(
                                `🛑 [APP_LOADER_GUARD]: Inyección abortada para '${archivo}' (respuesta es documento completo, no fragmento).`
                            );
                            el.innerHTML = `<div class="cyber-alert error-modulo">[ERROR DE RUTA]: Fragmento ${archivo} no encontrado</div>`;
                            return;
                        }

                        el.innerHTML = html;
                        el.dataset.includeLoaded = archivo;
                        console.log(`✅ [APP_LOADER]: Componente '${archivo}' inyectado correctamente.`);
                    } catch (error) {
                        console.warn(`⚠️ [APP_LOADER]: Modo Offline o fallo de red al cargar '${archivo}':`, error);
                        el.innerHTML = `<div class="cyber-alert offline-modulo">[OFFLINE]: Imposible cargar ${archivo}</div>`;
                    }
                });

                await Promise.allSettled(tareasInyeccion);
                profundidadMax--;
                elementos = Array.from(document.querySelectorAll("[data-include]"));
            }

            if (elementos.length > 0) {
                console.warn("⚠️ [APP_LOADER]: Se alcanzó el límite máximo de recursión con nodos [data-include] pendientes.");
            }
        } finally {
            console.groupEnd();
        }

        window.__MODULOS_CARGADOS__ = true;
        window.__MODULOS_CARGADOS_AT__ = Date.now();
        console.log("📢 [APP_LOADER]: Carga de componentes finalizada. Disparando evento 'modulosCargados'.");

        document.dispatchEvent(new CustomEvent("modulosCargados"));
    })().finally(() => {
        promesaCargaModulos = null;
    });

    return promesaCargaModulos;
}

if (typeof window !== "undefined") {
    window.cargarModulos = cargarModulos;
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", cargarModulos, { once: true });
} else {
    cargarModulos();
}