/**
 * PROTOCOLO MACONDO - ADAPTADOR FIREBASE REALTIME DATABASE (PLAN SPARK)
 * Ubicación: pwa-mensajero/modulos/firebase-pool-config.js
 */

export const FIREBASE_DB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Convierte IDs con caracteres prohibidos por Firebase (#, ., $, [, ], /)
 * en claves seguras (ej: "#SOL-5484" -> "_SOL-5484").
 */
export function sanitizarClaveFirebase(idRegistro) {
    return String(idRegistro ?? "")
        .trim()
        .replace(/[.#$\[\]\/]/g, "_");
}

export function urlColeccionFirebase(coleccion) {
    return `${FIREBASE_DB_URL}/${coleccion}.json`;
}

export function urlRegistroFirebase(coleccion, idRegistro) {
    const claveSegura = encodeURIComponent(sanitizarClaveFirebase(idRegistro));
    return `${FIREBASE_DB_URL}/${coleccion}/${claveSegura}.json`;
}

async function fetchFirebaseConTimeout(url, opciones = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const res = await fetch(url, {
            ...opciones,
            signal: controller.signal
        });
        return res;
    } catch (err) {
        if (err.name === "AbortError") {
            throw new Error(`Timeout (${timeoutMs}ms) conectando con Firebase`);
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

export async function leerColeccionFirebase(coleccion) {
    const url = urlColeccionFirebase(coleccion);
    const res = await fetchFirebaseConTimeout(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Firebase GET ${coleccion} HTTP ${res.status}`);
    const data = await res.json();
    const total = data && typeof data === "object" ? Object.keys(data).length : 0;
    console.log(`📡 [FIREBASE_ADAPTER]: GET /${coleccion} -> ${total} registro(s)`);
    return data && typeof data === "object" ? data : {};
}

export async function leerRegistroFirebase(coleccion, idRegistro) {
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Firebase GET ${coleccion}/${idRegistro} HTTP ${res.status}`);
    const data = await res.json();
    console.log(`🔎 [FIREBASE_ADAPTER]: GET /${coleccion}/${sanitizarClaveFirebase(idRegistro)} ->`, data ? "ENCONTRADO" : "NULL");
    return data && typeof data === "object" ? data : null;
}

export async function guardarRegistroFirebase(coleccion, idRegistro, payload) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Firebase PUT ${coleccion}/${claveSegura} HTTP ${res.status}`);
    console.log(`💾 [FIREBASE_ADAPTER]: PUT /${coleccion}/${claveSegura} OK`);
    return await res.json();
}

export async function actualizarRegistroFirebase(coleccion, idRegistro, datosParciales) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(datosParciales)
    });
    if (!res.ok) throw new Error(`Firebase PATCH ${coleccion}/${claveSegura} HTTP ${res.status}`);
    console.log(`🩹 [FIREBASE_ADAPTER]: PATCH /${coleccion}/${claveSegura} OK`, Object.keys(datosParciales || {}));
    return await res.json();
}

export async function eliminarRegistroFirebase(coleccion, idRegistro) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, {
        method: "DELETE"
    });
    if (!res.ok) throw new Error(`Firebase DELETE ${coleccion}/${claveSegura} HTTP ${res.status}`);
    console.log(`🗑️ [FIREBASE_ADAPTER]: DELETE /${coleccion}/${claveSegura} OK`);
    return true;
}