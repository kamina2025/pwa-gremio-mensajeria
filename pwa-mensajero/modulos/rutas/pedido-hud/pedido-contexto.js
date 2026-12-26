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

const ESTADOS_PARADA_CERRADA = new Set([
    "FINALIZADO",
    "COMPLETADO",
    "ENTREGADO",
    "NO-ENTREGADO",
    "NO ENTREGADO",
    "FALLIDO",
    "NOVEDAD",
    "CANCELADO"
]);

let modoForzadoManual = null; // null (auto) | "pedido" | "ruta"

function obtenerSecuenciaParada(p, idxFallback = 0) {
    const val = parseInt(
        p?.secuencia ?? p?.orden ?? p?.consecutivoZona ?? p?.secuenciaZona ?? idxFallback + 1,
        10
    );
    return Number.isFinite(val) ? val : idxFallback + 1;
}

export function esParadaCerrada(p) {
    if (!p) return true;
    if (p.completada === true || p.completada === "true" || p.completada === 1) return true;
    const est = String(p.estado || p.status || p.causal || "").trim().toUpperCase();
    return ESTADOS_PARADA_CERRADA.has(est);
}

function normalizarIdContratoBase(valor) {
    return String(valor || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT|RET|RETORNO|P\d+)$/i, "");
}

function obtenerClaveParada(p) {
    return String(p?.idParada || p?.id || p?.ssc || p?.scc || "").trim().toUpperCase();
}

export function esParadaRetorno(p) {
    const tipo = String(p?.tipoParada || "").trim().toUpperCase();
    const id = obtenerClaveParada(p);
    return tipo === "RETORNO" || /-(RET|RETORNO)$/i.test(id);
}

export function esParadaDestinoFinal(p) {
    const tipo = String(p?.tipoParada || "").trim().toUpperCase();
    const id = obtenerClaveParada(p);
    return tipo === "ENTREGA" || /-FINAL$/i.test(id);
}

export function esParadaIntermedia(p) {
    const tipo = String(p?.tipoParada || "").trim().toUpperCase();
    const id = obtenerClaveParada(p);
    return tipo === "ENTREGA_PARADA" || /-P\d+$/i.test(id);
}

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
    if (!p || esParadaCerrada(p)) {
        return false;
    }
    const tipo = String(p.tipoParada || "").toUpperCase();
    return Boolean(
        p.contratoId ||
            tipo === "RECOGIDA" ||
            tipo === "ENTREGA" ||
            tipo === "ENTREGA_PARADA" ||
            tipo === "RETORNO" ||
            /^(SOL|MAC|CTR)-/i.test(String(p.id || ""))
    );
}

export function calcularEstadoMacroPedido(recogida, entrega) {
    const estadoGuardado = recogida?.estadoMacroPedido || entrega?.estadoMacroPedido;
    if (estadoGuardado && ESTADOS_PEDIDO_FLUJO.some((e) => e.id === estadoGuardado)) {
        return estadoGuardado;
    }

    if (recogida && !esParadaCerrada(recogida)) {
        return String(recogida.estado || "").toUpperCase() === "LLEGADO" ? "RECOGIENDO" : "EN_RUTA";
    }
    if (entrega && !esParadaCerrada(entrega)) {
        return String(entrega.estado || "").toUpperCase() === "LLEGADO" ? "LLEGANDO" : "TRASLADANDOSE";
    }
    return "FINALIZAR_PEDIDO";
}

export async function obtenerGpsValidoSeguro(paradaFallback = null) {
    try {
        const raw = await capturarCoordenadasGPS();
        const lat = Number(raw?.lat);
        const lng = Number(raw?.lng ?? raw?.lon);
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
    const lngFb = Number(paradaFallback?.lng ?? paradaFallback?.lon);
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

    // Respetar siempre el orden secuencial de la ruta
    const paradasOrdenadas = [...paradas].sort(
        (a, b) => obtenerSecuenciaParada(a) - obtenerSecuenciaParada(b)
    );

    const paradaPedido = paradasOrdenadas.find(esParadaDePedido);
    if (!paradaPedido) return null;

    const contratoId = normalizarIdContratoBase(paradaPedido.contratoId || paradaPedido.id);
    const paradasContrato = paradasOrdenadas.filter(
        (p) => normalizarIdContratoBase(p.contratoId || p.id) === contratoId
    );

    const paradaRecogida =
        paradasContrato.find((p) => String(p.tipoParada || "").toUpperCase() === "RECOGIDA") ||
        paradasContrato[0] ||
        null;

    const claveRecogida = obtenerClaveParada(paradaRecogida);

    // PRIORIDAD #1: primera parada pendiente en estricto orden secuencial distinta de la recogida
    const paradaEntrega =
        paradasContrato.find(
            (p) => obtenerClaveParada(p) !== claveRecogida && !esParadaCerrada(p)
        ) ||
        paradasContrato.find((p) => String(p.tipoParada || "").toUpperCase() === "ENTREGA") ||
        paradasContrato.find((p) => obtenerClaveParada(p) !== claveRecogida) ||
        paradaRecogida;

    const estadoMacro = calcularEstadoMacroPedido(paradaRecogida, paradaEntrega);
    const paradaActiva =
        estadoMacro === "EN_RUTA" || estadoMacro === "RECOGIENDO" ? paradaRecogida : paradaEntrega;

    return {
        contratoId,
        paradaRecogida,
        paradaEntrega,
        paradaActiva,
        estadoMacro,
        esRetorno: esParadaRetorno(paradaActiva),
        esDestinoFinal: esParadaDestinoFinal(paradaActiva),
        esIntermedia: esParadaIntermedia(paradaActiva)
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