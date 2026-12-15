/**
 * PROTOCOLO MACONDO - CONTEXTO Y ESTADO DEL PEDIDO ACTIVO
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-contexto.js
 */

import { obtenerParadasGuardadas, capturarCoordenadasGPS } from "../../mensajero-persistencia.js";

export const ESTADOS_PEDIDO_FLUJO = [
    {
        id: "EN_RUTA",
        label: "En Ruta",
        desc: "Dirigiéndose al punto de recogida",
        icono: "🏍️",
        accionBtn: "MARCAR: RECOGIENDO 📦"
    },
    {
        id: "RECOGIENDO",
        label: "Recogiendo",
        desc: "En el origen verificando paquete",
        icono: "📦",
        accionBtn: "MARCAR: TRASLADÁNDOSE ➔"
    },
    {
        id: "TRASLADANDOSE",
        label: "Trasladándose",
        desc: "En custodia rumbo al destinatario",
        icono: "⚡",
        accionBtn: "MARCAR: LLEGANDO 📍"
    },
    {
        id: "LLEGANDO",
        label: "Llegando",
        desc: "En el punto de entrega final",
        icono: "📍",
        accionBtn: "PASAR A VALIDACIÓN DE ENTREGA 🔐"
    },
    {
        id: "FINALIZAR_PEDIDO",
        label: "Finalizar",
        desc: "Validación de token PGP y foto obligatoria",
        icono: "✅",
        accionBtn: "VALIDAR TOKEN Y CERRAR ✅"
    }
];

let modoForzadoManual = null; // null (auto) | "pedido" | "ruta"

export function establecerModoForzadoManual(modo) {
    modoForzadoManual = modo;
}

export function escaparHTML(txt) {
    return String(txt ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function sanitizarTelefono(tel) {
    const limpio = String(tel ?? "").replace(/[^\d+]/g, "");
    return limpio.length >= 7 ? limpio : "";
}

export function resolverTelefonoParada(parada, esRecogida = false) {
    if (!parada) return "";
    const candidato = esRecogida
        ? parada.telefonoRemitente || parada.telefono
        : parada.telefonoDestinatario || parada.telefono || parada.telefonoRemitente;
    return sanitizarTelefono(candidato);
}

export function esParadaDePedido(p) {
    if (!p || p.estado === "FINALIZADO" || p.estado === "ENTREGADO" || p.estado === "CANCELADO") {
        return false;
    }
    return Boolean(
        p.contratoId ||
            p.tipoParada === "RECOGIDA" ||
            p.tipoParada === "ENTREGA" ||
            /^(SOL|MAC|CTR)-/i.test(String(p.id || ""))
    );
}

export function calcularEstadoMacroPedido(recogida, entrega) {
    const estadoGuardado = recogida?.estadoMacroPedido || entrega?.estadoMacroPedido;
    if (estadoGuardado && ESTADOS_PEDIDO_FLUJO.some((e) => e.id === estadoGuardado)) {
        return estadoGuardado;
    }

    if (recogida && recogida.estado !== "FINALIZADO") {
        return recogida.estado === "LLEGADO" ? "RECOGIENDO" : "EN_RUTA";
    }
    if (entrega && entrega.estado !== "FINALIZADO") {
        return entrega.estado === "LLEGADO" ? "LLEGANDO" : "TRASLADANDOSE";
    }
    return "FINALIZAR_PEDIDO";
}

export async function obtenerGpsValidoSeguro(paradaFallback = null) {
    try {
        const raw = await capturarCoordenadasGPS();
        const lat = Number(raw?.lat);
        const lng = Number(raw?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 0.1 && Math.abs(lng) > 0.1) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                fuente: "GPS_HARDWARE"
            };
        }
    } catch {
        // Respaldo geodésico de la parada
    }

    const latFb = Number(paradaFallback?.lat);
    const lngFb = Number(paradaFallback?.lng);
    if (Number.isFinite(latFb) && Number.isFinite(lngFb) && Math.abs(latFb) > 0.1) {
        return {
            lat: Number(latFb.toFixed(6)),
            lng: Number(lngFb.toFixed(6)),
            fuente: "FALLBACK_PARADA"
        };
    }
    return null;
}

export async function obtenerContextoPedidoActivo() {
    const paradas = await obtenerParadasGuardadas();
    if (!Array.isArray(paradas) || paradas.length === 0) return null;

    window.__CACHE_PARADAS_MACONDO__ = paradas;

    const paradaPedido = paradas.find(esParadaDePedido);
    if (!paradaPedido) return null;

    const contratoId = String(paradaPedido.contratoId || paradaPedido.id).replace(/-(INICIO|FINAL)$/i, "");
    const paradasContrato = paradas.filter(
        (p) => String(p.contratoId || p.id).replace(/-(INICIO|FINAL)$/i, "") === contratoId
    );

    const paradaRecogida = paradasContrato.find((p) => p.tipoParada === "RECOGIDA") || paradasContrato[0] || null;
    const paradaEntrega =
        paradasContrato.find((p) => p.tipoParada === "ENTREGA") ||
        (paradasContrato.length > 1 ? paradasContrato[paradasContrato.length - 1] : paradaRecogida);

    const estadoMacro = calcularEstadoMacroPedido(paradaRecogida, paradaEntrega);

    return {
        contratoId,
        paradaRecogida,
        paradaEntrega,
        paradaActiva: estadoMacro === "EN_RUTA" || estadoMacro === "RECOGIENDO" ? paradaRecogida : paradaEntrega,
        estadoMacro
    };
}

export function esModoPedidoActivo() {
    if (modoForzadoManual) return modoForzadoManual === "pedido";
    const cache = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    return Array.isArray(cache) && cache.some(esParadaDePedido);
}

export function obtenerModoOperativoMapa() {
    const modo = esModoPedidoActivo() ? "pedido" : "ruta";
    window.modoOperacionMapa = modo;
    return modo;
}