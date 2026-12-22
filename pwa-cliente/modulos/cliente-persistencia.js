/**
 * PROTOCOLO MACONDO SOLAR - PERSISTENCIA LOCAL-FIRST Y NODO FIREBASE
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-persistencia.js
 */

import { FIREBASE_DB_URL, STORAGE_KEYS } from "./cliente-config.js";

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

export function sanitizarClaveFirebase(idContrato) {
    return encodeURIComponent(
        String(idContrato ?? "").trim().replace(/[.#$\[\]\/]/g, "_")
    );
}

// ============================================================================
// FIREBASE REALTIME DATABASE (SINCRONIZACIÓN Y CONSULTA DE CONTRATOS)
// ============================================================================
function sanitizarPayloadPoolParaNube(pedido) {
    const copia = { ...pedido };
    const dataUrl = copia.finanzasExternas?.voucherMercancia?.dataUrl;
    if (typeof dataUrl === "string" && dataUrl.length > 240000) {
        copia.finanzasExternas = {
            ...copia.finanzasExternas,
            voucherMercancia: {
                ...copia.finanzasExternas.voucherMercancia,
                dataUrl: null,
                notaTamano: "Comprobante verificado por SHA-256 en dispositivo emisor"
            }
        };
    }
    return copia;
}

export async function publicarPedidoEnFirebase(pedido) {
    if (!pedido || !pedido.id) {
        console.warn("⚠️ [FIREBASE_CLIENTE]: Contrato inválido o sin ID; publicación abortada.");
        return false;
    }

    const claveSegura = sanitizarClaveFirebase(pedido.id);
    const payloadPool = {
        ...sanitizarPayloadPoolParaNube(pedido),
        estado: "POOL_DISPONIBLE",
        publicadoPoolAt: new Date().toISOString()
    };

    const res = await fetch(`${BASE_RTDB_URL}/pool_pedidos/${claveSegura}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadPool)
    });

    if (!res.ok) {
        throw new Error(`HTTP ${res.status} al publicar en Firebase`);
    }

    console.log(`✅ [POOL_EMIT_OK]: Contrato ${pedido.id} publicado en /pool_pedidos/${claveSegura}`);
    return true;
}

export async function consultarContratoEnFirebase(idContrato) {
    if (!idContrato) return null;
    const claveSegura = sanitizarClaveFirebase(idContrato);
    const nodos = ["transito_pedidos", "pool_pedidos", "finalizados_pedidos"];

    for (const nodo of nodos) {
        try {
            const res = await fetch(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, {
                cache: "no-store"
            });
            if (!res.ok) continue;
            const data = await res.json();
            if (data && typeof data === "object" && (data.id || data.destino || data.direccion)) {
                return { ...data, _nodoOrigen: nodo };
            }
        } catch {
            // Continuar con siguiente nodo o fallback local
        }
    }
    return null;
}

export async function notificarRecepcionEnFirebase(idContrato, fechaEntregaIso, actaRecepcion = null) {
    if (!navigator.onLine || !idContrato) return false;
    const claveSegura = sanitizarClaveFirebase(idContrato);

    const patchPayload = {
        estado: "ENTREGADO",
        estadoOperativo: "ENTREGADO",
        confirmadoPorDestinatario: true,
        fechaConfirmacionDestinatario: fechaEntregaIso || new Date().toISOString(),
        ultimaActualizacion: new Date().toISOString()
    };

    if (actaRecepcion && typeof actaRecepcion === "object") {
        patchPayload.actaRecepcionDestinatario = actaRecepcion;
    }

    const nodosCandidatos = ["transito_pedidos", "finalizados_pedidos"];
    for (const nodo of nodosCandidatos) {
        try {
            const checkResp = await fetch(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, { cache: "no-store" });
            if (!checkResp.ok) continue;
            const existente = await checkResp.json();
            if (!existente || typeof existente !== "object" || !existente.id) continue;

            const patchResp = await fetch(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(patchPayload)
            });

            if (patchResp.ok) {
                console.log(`✅ [FIREBASE_RECEPTOR]: Confirmación registrada en /${nodo}/${claveSegura}`);
                return true;
            }
        } catch (err) {
            console.warn(`⚠️ [FIREBASE_RECEPTOR]: Fallo actualizando /${nodo}/${claveSegura}:`, err);
        }
    }

    return false;
}

// ============================================================================
// BITÁCORA LOCAL DE PEDIDOS (localStorage)
// ============================================================================
export function obtenerEnviosLocales() {
    try {
        const lista = JSON.parse(localStorage.getItem(STORAGE_KEYS.POOL_PEDIDOS) || "[]");
        return Array.isArray(lista) ? lista : [];
    } catch {
        return [];
    }
}

export async function guardarPedidoEnPool(pedido, sincronizarNube = true) {
    if (!pedido || !pedido.id) return false;

    try {
        const actuales = obtenerEnviosLocales();
        const idBuscado = String(pedido.id).toUpperCase();
        const idx = actuales.findIndex((p) => String(p?.id || "").toUpperCase() === idBuscado);

        if (idx !== -1) {
            const previo = actuales[idx];
            const yaEstabaEntregado =
                previo.estado === "ENTREGADO" || previo.estadoOperativo === "ENTREGADO";
            actuales[idx] = yaEstabaEntregado
                ? { ...pedido, estado: "ENTREGADO", estadoOperativo: "ENTREGADO" }
                : pedido;
        } else {
            actuales.unshift(pedido);
        }

        localStorage.setItem(STORAGE_KEYS.POOL_PEDIDOS, JSON.stringify(actuales));
    } catch (e) {
        console.warn("⚠️ [STORAGE_CLIENTE]: Error guardando envío en localStorage:", e);
    }

    if (sincronizarNube && pedido.estado !== "ENTREGADO") {
        return await publicarPedidoEnFirebase(pedido);
    }

    return true;
}

export function limpiarEnviosLocales() {
    localStorage.removeItem(STORAGE_KEYS.POOL_PEDIDOS);
}

// ============================================================================
// ATAJOS UX: ÚLTIMO ENVÍO, LUGARES FRECUENTES Y DESTINATARIOS RECIENTES
// ============================================================================
export function obtenerUltimoEnvioRemitente() {
    const envios = obtenerEnviosLocales();
    return envios.find((e) => e && e.puntoRecogida && (e.direccion || e.destino)) || null;
}

export function obtenerLugaresFrecuentes(maxItems = 4) {
    const vistos = new Set();
    const resultado = [];

    const perfil = obtenerPerfilCiudadano();
    if (perfil.direccion) {
        const clavePerfil = perfil.direccion.trim().toLowerCase();
        vistos.add(clavePerfil);
        resultado.push({
            etiqueta: "Mi dirección",
            direccion:
                perfil.barrio && !perfil.direccion.includes("(")
                    ? `${perfil.direccion} (${perfil.barrio})`
                    : perfil.direccion,
            nombre: perfil.nombre || "",
            telefono: perfil.telefono || ""
        });
    }

    for (const e of obtenerEnviosLocales()) {
        const dir = String(e?.puntoRecogida || "").trim();
        if (!dir) continue;
        const clave = dir.toLowerCase();
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        resultado.push({
            etiqueta: dir.split(",")[0].slice(0, 22),
            direccion: dir,
            nombre: e.remitente || "",
            telefono: e.telefonoRemitente || ""
        });
        if (resultado.length >= maxItems) break;
    }

    return resultado;
}

export function obtenerDestinatariosRecientes(maxItems = 4) {
    const vistos = new Set();
    const resultado = [];

    for (const e of obtenerEnviosLocales()) {
        const nombre = String(e?.destinatario || "").trim();
        const dir = String(e?.direccion || e?.destino || "").trim();
        const tel = String(e?.telefono || e?.telefonoDestinatario || "").replace(/\D/g, "");
        if (!nombre || !dir) continue;

        const clave = `${nombre.toLowerCase()}|${tel}|${dir.toLowerCase()}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);

        resultado.push({
            etiqueta: nombre.split(" ")[0].slice(0, 18),
            nombre,
            telefono: tel,
            direccion: dir
        });
        if (resultado.length >= maxItems) break;
    }

    return resultado;
}

// ============================================================================
// PERFIL Y CONFIGURACIONES DEL CIUDADANO
// ============================================================================
export function obtenerPerfilCiudadano() {
    const clave = STORAGE_KEYS.PERFIL_CIUDADANO || "MACONDO_PERFIL_CIUDADANO";
    try {
        const raw = localStorage.getItem(clave);
        const perfil = raw ? JSON.parse(raw) : {};
        return perfil && typeof perfil === "object" ? perfil : {};
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_PERFIL]: Error leyendo [${clave}]:`, err);
        return {};
    }
}

export function guardarPerfilLocal(perfil) {
    const clave = STORAGE_KEYS.PERFIL_CIUDADANO || "MACONDO_PERFIL_CIUDADANO";
    try {
        localStorage.setItem(clave, JSON.stringify(perfil));
        return true;
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_PERFIL]: Error escribiendo en [${clave}]:`, err);
        return false;
    }
}

export function obtenerConfigCiudadano() {
    const clave = STORAGE_KEYS.CONFIG_CIUDADANO || "MACONDO_CONFIG_CIUDADANO";
    const defaults = { autocompletar: true, pagoDefault: "EFECTIVO_ORIGEN" };
    try {
        const parsed = JSON.parse(localStorage.getItem(clave) || "null");
        return parsed && typeof parsed === "object" ? { ...defaults, ...parsed } : defaults;
    } catch {
        return defaults;
    }
}

export function guardarConfigLocal(cfg) {
    const clave = STORAGE_KEYS.CONFIG_CIUDADANO || "MACONDO_CONFIG_CIUDADANO";
    try {
        localStorage.setItem(clave, JSON.stringify(cfg));
        return true;
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_CONFIG]: Error escribiendo en [${clave}]:`, err);
        return false;
    }
}