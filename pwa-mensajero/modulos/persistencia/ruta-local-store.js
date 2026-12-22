/**
 * PROTOCOLO MACONDO - ALMACENAMIENTO LOCAL-FIRST DE RUTA ACTIVA (INDEXEDDB + STORAGE + RAM)
 * Ubicación: pwa-mensajero/modulos/persistencia/ruta-local-store.js
 */

import { indexedStore } from "../db/indexed-store.js";

export const CLAVE_RUTA_ACTIVA = "pwa_mensajero_paradas_zonificadas";
export const CLAVE_STORAGE_PARADAS = "macondo_paradas_cache_v1";

let ultimaFirmaEscritura = null;
let colaEscritura = Promise.resolve(true);
let timerDebounceRuta = null;
let promesasDebounce = [];
let ultimaRutaPendiente = null;

function cancelarDebouncePendiente(resultado = true) {
    if (timerDebounceRuta) {
        clearTimeout(timerDebounceRuta);
        timerDebounceRuta = null;
    }
    ultimaRutaPendiente = null;
    if (promesasDebounce.length > 0) {
        const resolvers = promesasDebounce.splice(0);
        resolvers.forEach((fn) => fn(resultado));
    }
}

function construirRutaLigera(ruta = []) {
    return ruta.map((p) => {
        if (!p?.registroOperaciones?.novedad) return p;
        return {
            ...p,
            registroOperaciones: {
                ...p.registroOperaciones,
                novedad: {
                    ...p.registroOperaciones.novedad,
                    fotoTirilla: p.registroOperaciones.novedad.fotoTirilla ? "[STORED_IN_IDB]" : null,
                    fotoFachada: p.registroOperaciones.novedad.fotoFachada ? "[STORED_IN_IDB]" : null
                }
            }
        };
    });
}

function calcularFirmaFotos(ruta = []) {
    return ruta
        .map((p) => {
            const nov = p?.registroOperaciones?.novedad;
            if (!nov) return "";
            const tLen = typeof nov.fotoTirilla === "string" ? nov.fotoTirilla.length : 0;
            const fLen = typeof nov.fotoFachada === "string" ? nov.fotoFachada.length : 0;
            return `${p.id || p.ssc || ""}:${tLen}:${fLen}`;
        })
        .join("|");
}

export function actualizarCachesRAMGlobales(paradas = []) {
    if (!Array.isArray(paradas)) return;
    window.__CACHE_PARADAS_MACONDO__ = paradas;
    window.paradasMemoriaLocal = paradas;
    window.paradasRutaActiva = paradas;
    window.pedidosGlobales = paradas;
}

export async function guardarRutaZonificada(ruta, { forzar = false } = {}) {
    if (!Array.isArray(ruta)) {
        console.error("❌ [PERSISTENCIA_ERROR]: Se esperaba un arreglo de paradas.");
        return false;
    }

    if (forzar) {
        cancelarDebouncePendiente(true);
    }

    const ejecutar = async () => {
        const rutaLigera = construirRutaLigera(ruta);
        let payloadJson = null;
        try {
            payloadJson = JSON.stringify(rutaLigera);
        } catch {
            payloadJson = null;
        }

        const firmaActual = payloadJson !== null ? `${payloadJson}::${calcularFirmaFotos(ruta)}` : null;

        // Evitar escrituras redundantes solo si ni los datos ni las evidencias fotográficas cambiaron
        if (!forzar && firmaActual !== null && firmaActual === ultimaFirmaEscritura) {
            actualizarCachesRAMGlobales(ruta);
            return true;
        }

        console.log(`>>> [PERSISTENCIA]: Guardando ${ruta.length} parada(s) en la base local...`);

        let indexedOk = false;
        try {
            if (indexedStore && typeof indexedStore.guardarColeccionParadas === "function") {
                await indexedStore.guardarColeccionParadas(ruta);
                indexedOk = true;
                console.log("✅ [PERSISTENCIA_INDEXED_OK]: Ruta sincronizada en IndexedDB.");
            }
        } catch (errIndexed) {
            console.error("❌ [PERSISTENCIA_INDEXED_FAIL]: Falló la escritura en IndexedDB:", errIndexed);
        }

        try {
            if (payloadJson !== null) {
                localStorage.setItem(CLAVE_RUTA_ACTIVA, payloadJson);
                localStorage.setItem(CLAVE_STORAGE_PARADAS, payloadJson);
            }
            actualizarCachesRAMGlobales(ruta);
            if (indexedOk || !indexedStore?.guardarColeccionParadas) {
                ultimaFirmaEscritura = firmaActual;
            }
        } catch (errStorage) {
            console.warn("⚠️ [PERSISTENCIA_STORAGE_WARN]: No se pudo escribir en localStorage:", errStorage);
            actualizarCachesRAMGlobales(ruta);
        }

        return true;
    };

    // Serializar escrituras concurrentes sin romper await del llamador
    const siguiente = colaEscritura.then(ejecutar, ejecutar);
    colaEscritura = siguiente.catch(() => true);
    return siguiente;
}

export function guardarRutaZonificadaDebounced(ruta, delayMs = 400) {
    if (!Array.isArray(ruta)) {
        console.error("❌ [PERSISTENCIA_ERROR]: Se esperaba un arreglo de paradas.");
        return Promise.resolve(false);
    }

    ultimaRutaPendiente = ruta;
    actualizarCachesRAMGlobales(ruta);

    return new Promise((resolve) => {
        promesasDebounce.push(resolve);
        if (timerDebounceRuta) clearTimeout(timerDebounceRuta);
        timerDebounceRuta = setTimeout(async () => {
            timerDebounceRuta = null;
            const rutaFinal = ultimaRutaPendiente;
            const resolvers = promesasDebounce.splice(0);
            ultimaRutaPendiente = null;
            if (!Array.isArray(rutaFinal)) {
                resolvers.forEach((fn) => fn(false));
                return;
            }
            const ok = await guardarRutaZonificada(rutaFinal);
            resolvers.forEach((fn) => fn(ok));
        }, delayMs);
    });
}

export function obtenerParadasLocalStorage() {
    try {
        const data = localStorage.getItem(CLAVE_RUTA_ACTIVA) || localStorage.getItem(CLAVE_STORAGE_PARADAS);
        if (data) {
            const parsed = JSON.parse(data);
            return Array.isArray(parsed) ? parsed : [];
        }
    } catch (e) {
        console.error("❌ [PERSISTENCIA_ERROR]: Error leyendo de localStorage:", e);
    }
    return window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
}

export async function obtenerParadasGuardadas() {
    try {
        if (indexedStore && typeof indexedStore.obtenerParadas === "function") {
            const registros = await indexedStore.obtenerParadas();
            if (Array.isArray(registros) && registros.length > 0) {
                actualizarCachesRAMGlobales(registros);
                return registros;
            }
        } else if (indexedStore && typeof indexedStore._execTx === "function") {
            const registros = await indexedStore._execTx("paradas_rutas", "readonly", (store) => {
                return new Promise((resolve, reject) => {
                    const req = store.getAll();
                    req.onsuccess = () => resolve(req.result || []);
                    req.onerror = () => reject(req.error);
                });
            });
            if (Array.isArray(registros) && registros.length > 0) {
                actualizarCachesRAMGlobales(registros);
                return registros;
            }
        }
    } catch (err) {
        console.warn(
            "⚠️ [PERSISTENCIA_WARN]: Falló la lectura de IndexedDB. Conmutando a localStorage:",
            err.message || err
        );
    }

    const resultadoFallback = obtenerParadasLocalStorage();
    actualizarCachesRAMGlobales(resultadoFallback);
    return resultadoFallback;
}

export async function obtenerRutaZonificada() {
    return await obtenerParadasGuardadas();
}

export async function eliminarParadaLocal(idParada) {
    console.log(`>>> [PERSISTENCIA]: Eliminando parada local con ID: ${idParada}`);
    const rutaActual = await obtenerParadasGuardadas();
    const rutaFiltrada = rutaActual.filter((p) => String(p.id || p.ssc) !== String(idParada));

    await guardarRutaZonificada(rutaFiltrada, { forzar: true });

    try {
        if (indexedStore && typeof indexedStore.eliminarParada === "function") {
            await indexedStore.eliminarParada(idParada);
        }
    } catch (e) {
        console.warn("⚠️ Error limpiando registro individual en IndexedDB:", e);
    }

    return rutaFiltrada;
}

export async function borrarRutaCompletaLocal() {
    console.log(">>> [PERSISTENCIA]: Purgando todos los datos de ruta de la base local...");
    cancelarDebouncePendiente(true);
    ultimaFirmaEscritura = null;
    localStorage.removeItem(CLAVE_RUTA_ACTIVA);
    localStorage.removeItem(CLAVE_STORAGE_PARADAS);
    actualizarCachesRAMGlobales([]);

    try {
        if (indexedStore && typeof indexedStore.limpiarStore === "function") {
            await indexedStore.limpiarStore("paradas_rutas");
        }
    } catch (e) {
        console.warn("⚠️ Error purgando IndexedDB:", e);
    }

    return [];
}

export async function capturarCoordenadasGPS() {
    return new Promise((resolve) => {
        if (!navigator.geolocation) {
            resolve({ lat: 0, lng: 0, error: "Geolocalización no soportada" });
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            (err) => resolve({ lat: 0, lng: 0, error: err.message }),
            { enableHighAccuracy: true, timeout: 10000 }
        );
    });
}

export function convertirArchivoBase64(file) {
    return new Promise((resolve, reject) => {
        if (!file) {
            resolve(null);
            return;
        }
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result);
        reader.onerror = (error) => reject(error);
    });
}