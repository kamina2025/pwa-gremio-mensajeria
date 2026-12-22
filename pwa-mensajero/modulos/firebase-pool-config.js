/**
 * PROTOCOLO MACONDO - ADAPTADOR FIREBASE REALTIME DATABASE (PLAN SPARK)
 * Incluye saneamiento automático de campos prohibidos por reglas (.validate: false),
 * deduplicación de logs en polling y diagnóstico detallado de errores HTTP.
 * Ubicación: pwa-mensajero/modulos/firebase-pool-config.js
 */

export const FIREBASE_DB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
const DEFAULT_TIMEOUT_MS = 8000;

const COLECCIONES_SIN_BASE64 = new Set([
    "pool_pedidos",
    "transito_pedidos",
    "finalizados_pedidos"
]);

const CAMPOS_PROHIBIDOS_RTDB = new Set([
    "fotoEntregaBase64",
    "fotoRecogidaBase64"
]);

const ultimoConteoColeccion = new Map();
const ultimoEstadoRegistro = new Map();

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

/**
 * Elimina recursivamente fotoEntregaBase64 / fotoRecogidaBase64 y respeta
 * los límites de longitud definidos en las reglas de evidencias de RTDB.
 */
function limpiarPayloadSegunReglas(coleccion, payload) {
    if (!COLECCIONES_SIN_BASE64.has(coleccion) || !payload || typeof payload !== "object") {
        return payload;
    }

    const clonarYSanear = (obj) => {
        if (Array.isArray(obj)) {
            return obj.map((item) => (item && typeof item === "object" ? clonarYSanear(item) : item));
        }
        const salida = {};
        for (const [k, v] of Object.entries(obj)) {
            if (CAMPOS_PROHIBIDOS_RTDB.has(k)) {
                console.warn(`🛡️ [FIREBASE_ADAPTER]: Campo prohibido '${k}' omitido en /${coleccion} (regla .validate: false).`);
                continue;
            }
            if (k === "magnetURI" && typeof v === "string" && v.length > 512) {
                console.warn(`🛡️ [FIREBASE_ADAPTER]: magnetURI recortado (${v.length} -> 512 chars).`);
                salida[k] = v.slice(0, 512);
                continue;
            }
            if (k === "hashSha256" && typeof v === "string" && v.length > 80) {
                salida[k] = v.slice(0, 80);
                continue;
            }
            if (k === "infoHash" && typeof v === "string" && v.length > 64) {
                salida[k] = v.slice(0, 64);
                continue;
            }
            salida[k] = v && typeof v === "object" ? clonarYSanear(v) : v;
        }
        return salida;
    };

    return clonarYSanear(payload);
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

async function lanzarErrorFirebase(metodo, ruta, res) {
    let detalle = "";
    try {
        detalle = (await res.text())?.trim() || "";
    } catch {
        detalle = "";
    }
    const sufijo = detalle ? ` — ${detalle}` : "";
    throw new Error(`Firebase ${metodo} ${ruta} HTTP ${res.status}${sufijo}`);
}

export async function leerColeccionFirebase(coleccion) {
    const url = urlColeccionFirebase(coleccion);
    const res = await fetchFirebaseConTimeout(url, { cache: "no-store" });
    if (!res.ok) await lanzarErrorFirebase("GET", coleccion, res);
    const data = await res.json();
    const total = data && typeof data === "object" ? Object.keys(data).length : 0;

    if (ultimoConteoColeccion.get(coleccion) !== total) {
        ultimoConteoColeccion.set(coleccion, total);
        console.log(`📡 [FIREBASE_ADAPTER]: GET /${coleccion} -> ${total} registro(s)`);
    }

    return data && typeof data === "object" ? data : {};
}

export async function leerRegistroFirebase(coleccion, idRegistro) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, { cache: "no-store" });
    if (!res.ok) await lanzarErrorFirebase("GET", `${coleccion}/${claveSegura}`, res);
    const data = await res.json();
    const estado = data ? "ENCONTRADO" : "NULL";
    const llaveLog = `${coleccion}/${claveSegura}`;

    if (ultimoEstadoRegistro.get(llaveLog) !== estado) {
        ultimoEstadoRegistro.set(llaveLog, estado);
        console.log(`🔎 [FIREBASE_ADAPTER]: GET /${llaveLog} ->`, estado);
    }

    return data && typeof data === "object" ? data : null;
}

export async function guardarRegistroFirebase(coleccion, idRegistro, payload) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const payloadLimpio = limpiarPayloadSegunReglas(coleccion, payload);

    const res = await fetchFirebaseConTimeout(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadLimpio)
    });
    if (!res.ok) await lanzarErrorFirebase("PUT", `${coleccion}/${claveSegura}`, res);
    ultimoEstadoRegistro.delete(`${coleccion}/${claveSegura}`);
    console.log(`💾 [FIREBASE_ADAPTER]: PUT /${coleccion}/${claveSegura} OK`);
    return await res.json();
}

export async function actualizarRegistroFirebase(coleccion, idRegistro, datosParciales) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const payloadLimpio = limpiarPayloadSegunReglas(coleccion, datosParciales);

    const res = await fetchFirebaseConTimeout(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadLimpio)
    });
    if (!res.ok) await lanzarErrorFirebase("PATCH", `${coleccion}/${claveSegura}`, res);
    console.log(`🩹 [FIREBASE_ADAPTER]: PATCH /${coleccion}/${claveSegura} OK`, Object.keys(payloadLimpio || {}));
    return await res.json();
}

export async function eliminarRegistroFirebase(coleccion, idRegistro) {
    const claveSegura = sanitizarClaveFirebase(idRegistro);
    const url = urlRegistroFirebase(coleccion, idRegistro);
    const res = await fetchFirebaseConTimeout(url, {
        method: "DELETE"
    });
    if (!res.ok) await lanzarErrorFirebase("DELETE", `${coleccion}/${claveSegura}`, res);
    ultimoEstadoRegistro.delete(`${coleccion}/${claveSegura}`);
    console.log(`🗑️ [FIREBASE_ADAPTER]: DELETE /${coleccion}/${claveSegura} OK`);
    return true;
}