/**
 * PROTOCOLO MACONDO SOLAR - ESTADO Y UTILIDADES GEOGRÁFICAS DEL MAPA DE VERIFICACIÓN
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/mapa-verificacion/mapa-verif-estado.js
 */

import { estadoCliente } from "../cliente-config.js";

export const CALI_CENTRO = [3.4372, -76.5225];
export const ZOOM_CRUCE_EXACTO = 18;

export const SELECTORES_CHECK_RETORNO = [
    "#comun-retorno-inicio",
    "#chk-retorno-inicio",
    "#parada-retorno-inicio",
    "[data-retorno-inicio]",
    "input[name='retorno_inicio']"
];

export const estadoMapaVerif = {
    coordsInicialesGeo: { ORIGEN: null, DESTINO: null },
    confirmacionPuntos: { ORIGEN: false, DESTINO: false },
    estadoGuardadoPin: { ORIGEN: "", DESTINO: "" },
    estadoGuardadoParada: new Map() // idParada -> texto estado
};

// Garantizar estructura en estado global
estadoCliente.paradasAdicionales = Array.isArray(estadoCliente.paradasAdicionales)
    ? estadoCliente.paradasAdicionales
    : [];

if (typeof estadoCliente.incluirRetorno !== "boolean") {
    estadoCliente.incluirRetorno = false;
}

export function obtenerLon(c) {
    return c?.lon ?? c?.lng;
}

export function esCoordValida(c) {
    if (!c) return false;
    const lat = Number(c.lat);
    const lon = Number(obtenerLon(c));
    return (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) > 0.01 &&
        Math.abs(lon) > 0.01
    );
}

export function calcularDistanciaMetros(a, b) {
    const lonA = Number(obtenerLon(a));
    const lonB = Number(obtenerLon(b));
    const latA = Number(a?.lat);
    const latB = Number(b?.lat);
    if (!Number.isFinite(latA) || !Number.isFinite(lonA) || !Number.isFinite(latB) || !Number.isFinite(lonB)) {
        return 0;
    }
    const R = 6371000;
    const dLat = ((latB - latA) * Math.PI) / 180;
    const dLon = ((lonB - lonA) * Math.PI) / 180;
    const lat1 = (latA * Math.PI) / 180;
    const lat2 = (latB * Math.PI) / 180;
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export function obtenerParadasLista() {
    if (!Array.isArray(estadoCliente.paradasAdicionales)) {
        estadoCliente.paradasAdicionales = [];
    }
    return estadoCliente.paradasAdicionales;
}

export function obtenerCheckboxRetornoDOM() {
    for (const sel of SELECTORES_CHECK_RETORNO) {
        const el = document.querySelector(sel);
        if (el) return el;
    }
    return null;
}

export function obtenerEstadoRetornoActivo() {
    const chk = obtenerCheckboxRetornoDOM();
    if (chk) {
        estadoCliente.incluirRetorno = Boolean(chk.checked);
    }
    return Boolean(estadoCliente.incluirRetorno);
}

export function sincronizarSelectorDistanciaDesdePines(distanciaKmReal, incluyeRetorno = false) {
    const distKm = Number(distanciaKmReal);
    if (!Number.isFinite(distKm) || distKm <= 0) return;

    estadoCliente.distanciaOsrmKm = Number(distKm.toFixed(1));

    const selDist = document.getElementById("comun-distancia-est");
    if (selDist) {
        const opciones = Array.from(selDist.options).map((o) => Number(o.value));
        if (opciones.length > 0) {
            const masCercana = opciones.reduce((prev, curr) =>
                Math.abs(curr - distKm) < Math.abs(prev - distKm) ? curr : prev
            );
            selDist.value = String(masCercana.toFixed(1));
        }
    }

    const totalParadas = obtenerParadasLista().filter((p) => p.direccion?.trim() || esCoordValida(p)).length;
    const sufijoParadas = totalParadas > 0 ? ` · ${totalParadas} parada(s)` : "";
    const sufijoRetorno = incluyeRetorno ? " · Ida y vuelta" : "";

    const resumenPaso3 = document.getElementById("resumen-paso-3");
    if (resumenPaso3) {
        resumenPaso3.textContent = `Ruta calculada: ~${distKm.toFixed(1)} km${sufijoParadas}${sufijoRetorno} · Cali`;
    }
}

export function validarRutaCompletaMapa() {
    const origenOk = esCoordValida(estadoCliente.coordsOrigen) && estadoMapaVerif.confirmacionPuntos.ORIGEN;
    const destinoOk = esCoordValida(estadoCliente.coordsDestino) && estadoMapaVerif.confirmacionPuntos.DESTINO;

    const paradasActivas = obtenerParadasLista().filter(
        (p) => (p.direccion && p.direccion.trim().length > 0) || esCoordValida(p)
    );
    const paradasPendientes = paradasActivas.filter(
        (p) => !esCoordValida(p) || !p.verificado
    );

    const retornoActivo = obtenerEstadoRetornoActivo();
    const valido = origenOk && destinoOk && paradasPendientes.length === 0;

    return {
        valido,
        origenOk,
        destinoOk,
        totalParadas: paradasActivas.length,
        paradasPendientes: paradasPendientes.length,
        retornoActivo
    };
}

export function limpiarRegistrosEstadoMapa() {
    estadoMapaVerif.coordsInicialesGeo.ORIGEN = null;
    estadoMapaVerif.coordsInicialesGeo.DESTINO = null;
    estadoMapaVerif.confirmacionPuntos.ORIGEN = false;
    estadoMapaVerif.confirmacionPuntos.DESTINO = false;
    estadoMapaVerif.estadoGuardadoPin.ORIGEN = "";
    estadoMapaVerif.estadoGuardadoPin.DESTINO = "";
    estadoMapaVerif.estadoGuardadoParada.clear();
    estadoCliente.distanciaOsrmKm = null;
    estadoCliente.incluirRetorno = false;
}