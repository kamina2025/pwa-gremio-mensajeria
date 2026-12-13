/**
 * PROTOCOLO MACONDO - ALMACENAMIENTO LOCAL-FIRST DE RUTA ACTIVA (INDEXEDDB + STORAGE + RAM)
 * Ubicación: pwa-mensajero/modulos/persistencia/ruta-local-store.js
 */

import { indexedStore } from "../db/indexed-store.js";

export const CLAVE_RUTA_ACTIVA = "pwa_mensajero_paradas_zonificadas";
export const CLAVE_STORAGE_PARADAS = "macondo_paradas_cache_v1";

export function actualizarCachesRAMGlobales(paradas = []) {
    if (!Array.isArray(paradas)) return;
    window.__CACHE_PARADAS_MACONDO__ = paradas;
    window.paradasMemoriaLocal = paradas;
    window.paradasRutaActiva = paradas;
    window.pedidosGlobales = paradas;
}

export async function guardarRutaZonificada(ruta) {
    if (!Array.isArray(ruta)) {
        console.error("❌ [PERSISTENCIA_ERROR]: Se esperaba un arreglo de paradas.");
        return false;
    }

    console.log(`>>> [PERSISTENCIA]: Guardando ${ruta.length} parada(s) en la base local...`);

    try {
        if (indexedStore && typeof indexedStore.guardarColeccionParadas === "function") {
            await indexedStore.guardarColeccionParadas(ruta);
            console.log("✅ [PERSISTENCIA_INDEXED_OK]: Ruta sincronizada en IndexedDB.");
        }
    } catch (errIndexed) {
        console.error("❌ [PERSISTENCIA_INDEXED_FAIL]: Falló la escritura en IndexedDB:", errIndexed);
    }

    try {
        const rutaLigera = ruta.map((p) => {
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
        const payloadJson = JSON.stringify(rutaLigera);
        localStorage.setItem(CLAVE_RUTA_ACTIVA, payloadJson);
        localStorage.setItem(CLAVE_STORAGE_PARADAS, payloadJson);
        actualizarCachesRAMGlobales(ruta);
    } catch (errStorage) {
        console.warn("⚠️ [PERSISTENCIA_STORAGE_WARN]: No se pudo escribir en localStorage:", errStorage);
        actualizarCachesRAMGlobales(ruta);
    }

    return true;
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

    await guardarRutaZonificada(rutaFiltrada);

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