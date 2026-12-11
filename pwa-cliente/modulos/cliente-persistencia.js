/**
 * PROTOCOLO MACONDO SOLAR - PERSISTENCIA LOCAL-FIRST Y NODO FIREBASE
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-persistencia.js
 */

import { FIREBASE_DB_URL, STORAGE_KEYS } from "./cliente-config.js";

function sanitizarClaveFirebase(idContrato) {
    return encodeURIComponent(
        String(idContrato ?? "").trim().replace(/[.#$\[\]\/]/g, "_")
    );
}

// ============================================================================
// FIREBASE REALTIME DATABASE (SINCRONIZACIÓN EN SEGUNDO PLANO)
// ============================================================================
export async function publicarPedidoEnFirebase(pedido) {
    if (!pedido || !pedido.id) {
        console.warn("⚠️ [FIREBASE_CLIENTE]: Contrato inválido o sin ID; publicación abortada.");
        return false;
    }

    const claveSegura = sanitizarClaveFirebase(pedido.id);
    const payloadPool = {
        ...pedido,
        estado: "POOL_DISPONIBLE",
        publicadoPoolAt: new Date().toISOString()
    };

    try {
        const res = await fetch(`${FIREBASE_DB_URL}/pool_pedidos/${claveSegura}.json`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payloadPool)
        });

        if (!res.ok) {
            throw new Error(`HTTP ${res.status} al publicar en Firebase`);
        }

        console.log(`✅ [POOL_EMIT_OK]: Contrato ${pedido.id} publicado en /pool_pedidos/${claveSegura}`);
        return true;
    } catch (err) {
        console.warn("⚠️ [POOL_EMIT_OFFLINE]: Pedido guardado solo localmente:", err.message);
        return false;
    }
}

export async function notificarRecepcionEnFirebase(idContrato, fechaEntregaIso) {
    if (!idContrato) return false;
    const claveSegura = sanitizarClaveFirebase(idContrato);

    try {
        const res = await fetch(`${FIREBASE_DB_URL}/transito_pedidos/${claveSegura}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                confirmadoPorDestinatario: true,
                fechaConfirmacionDestinatario: fechaEntregaIso
            })
        });
        return res.ok;
    } catch (err) {
        console.warn("⚠️ [FIREBASE_CLIENTE]: Confirmación guardada localmente:", err);
        return false;
    }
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

export function guardarPedidoEnPool(pedido, sincronizarNube = true) {
    if (!pedido || !pedido.id) return false;

    try {
        const actuales = obtenerEnviosLocales();
        const idx = actuales.findIndex((p) => p.id === pedido.id);

        if (idx !== -1) {
            actuales[idx] = pedido;
        } else {
            actuales.unshift(pedido);
        }

        localStorage.setItem(STORAGE_KEYS.POOL_PEDIDOS, JSON.stringify(actuales));
    } catch (e) {
        console.warn("⚠️ [STORAGE_CLIENTE]: Error guardando envío en localStorage:", e);
    }

    if (sincronizarNube && pedido.estado !== "ENTREGADO") {
        publicarPedidoEnFirebase(pedido);
    }

    return true;
}

export function limpiarEnviosLocales() {
    localStorage.removeItem(STORAGE_KEYS.POOL_PEDIDOS);
}

// ============================================================================
// PERFIL Y CONFIGURACIONES DEL CIUDADANO
// ============================================================================
export function obtenerPerfilCiudadano() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEYS.PERFIL_CIUDADANO) || "{}");
    } catch {
        return {};
    }
}

export function guardarPerfilLocal(perfil) {
    localStorage.setItem(STORAGE_KEYS.PERFIL_CIUDADANO, JSON.stringify(perfil));
}

export function obtenerConfigCiudadano() {
    try {
        return JSON.parse(
            localStorage.getItem(STORAGE_KEYS.CONFIG_CIUDADANO) || '{"autocompletar":true,"pagoDefault":"EFECTIVO_ORIGEN"}'
        );
    } catch {
        return { autocompletar: true, pagoDefault: "EFECTIVO_ORIGEN" };
    }
}

export function guardarConfigLocal(cfg) {
    localStorage.setItem(STORAGE_KEYS.CONFIG_CIUDADANO, JSON.stringify(cfg));
}