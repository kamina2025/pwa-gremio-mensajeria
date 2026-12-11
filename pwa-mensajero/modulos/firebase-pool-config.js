/**
 * PROTOCOLO MACONDO - ADAPTADOR FIREBASE REALTIME DATABASE (PLAN SPARK)
 * Ubicación: pwa-mensajero/modulos/firebase-pool-config.js
 */

export const FIREBASE_DB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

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

export async function leerColeccionFirebase(coleccion) {
    const res = await fetch(urlColeccionFirebase(coleccion), { cache: "no-store" });
    if (!res.ok) throw new Error(`Firebase GET ${coleccion} HTTP ${res.status}`);
    const data = await res.json();
    return data && typeof data === "object" ? data : {};
}

export async function guardarRegistroFirebase(coleccion, idRegistro, payload) {
    const res = await fetch(urlRegistroFirebase(coleccion, idRegistro), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Firebase PUT ${coleccion}/${idRegistro} HTTP ${res.status}`);
    return await res.json();
}

export async function eliminarRegistroFirebase(coleccion, idRegistro) {
    const res = await fetch(urlRegistroFirebase(coleccion, idRegistro), {
        method: "DELETE"
    });
    if (!res.ok) throw new Error(`Firebase DELETE ${coleccion}/${idRegistro} HTTP ${res.status}`);
    return true;
}