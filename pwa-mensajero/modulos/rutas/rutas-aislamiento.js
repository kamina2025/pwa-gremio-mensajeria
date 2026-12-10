/**
 * PROTOCOLO MACONDO - MÓDULO DE AISLAMIENTO Y SECUENCIACIÓN DE RUTAS POR ZONA
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-aislamiento.js
 * Arquitectura: Async Local-First / Multi-Zone Mapping / Sincronización RAM Atómica
 */

import { obtenerIdUnicoParada } from "./rutas-normalizador.js";
import { obtenerParadasGuardadas } from "../mensajero-persistencia.js";
import { trazarPolilineaRuta, dibujarTrazadosSecuenciales } from "../mapa/mapa-rutas.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";

let ultimaZonaAislada = null;
let ultimoHashParadas = "";

function obtenerNumeroSecuencia(p) {
    if (!p) return 0;
    const val = p.consecutivoZona ?? p.secuenciaZona ?? p.orden ?? p.secuencia ?? 0;
    const num = parseInt(val, 10);
    return isNaN(num) ? 999999 : num;
}

export async function calcularRutaAisladaPorZona(zonaKeyInput, forzarRefresco = false) {
    if (!zonaKeyInput) {
        console.warn("⚠️ [ZONA_ISOLATION]: Se requiere una zonaKey válida para aislar la ruta.");
        return [];
    }

    const targetCanonico = estandarizarZonaCanonica(zonaKeyInput);

    console.group(`⚡ [ZONA_ISOLATION]: Procesando secuencia exclusiva para zona: [${zonaKeyInput}] -> '${targetCanonico}'`);

    let todasLasParadas = [];
    try {
        todasLasParadas = (await obtenerParadasGuardadas()) || [];
    } catch (err) {
        console.warn("⚠ [ZONA_ISOLATION]: Fallo al consultar IndexedDB local. Recurriendo a RAM:", err);
    }

    if (!todasLasParadas || todasLasParadas.length === 0) {
        todasLasParadas = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || window.pedidosGlobales || [];
    } else {
        window.__CACHE_PARADAS_MACONDO__ = structuredClone(todasLasParadas);
        window.paradasMemoriaLocal = structuredClone(todasLasParadas);
        window.paradasRutaActiva = structuredClone(todasLasParadas);
        window.pedidosGlobales = structuredClone(todasLasParadas);
    }

    const paradasDeZona = todasLasParadas.filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico);

    if (paradasDeZona.length === 0) {
        console.warn(`⚠️ [ZONA_ISOLATION]: No hay paradas registradas para la zona canónica: '${targetCanonico}'`);
        console.groupEnd();
        return [];
    }

    paradasDeZona.sort((a, b) => obtenerNumeroSecuencia(a) - obtenerNumeroSecuencia(b));

    const listaIdsConSecuencia = paradasDeZona
        .map((p) => {
            const idStr = obtenerIdUnicoParada(p);
            const seqNum = obtenerNumeroSecuencia(p);
            const grupoStr = p.grupoId || "";
            const updatedStr = p.updated_at || "";
            const estadoStr = p.estado || p.status || "";
            return `${idStr}_${seqNum}_${grupoStr}_${updatedStr}_${estadoStr}`;
        })
        .join("|");

    const hashActual = `${targetCanonico}_${listaIdsConSecuencia}`;

    if (!forzarRefresco && ultimaZonaAislada === targetCanonico && ultimoHashParadas === hashActual) {
        console.log(`ℹ️ [ZONA_ISOLATION]: Omitiendo re-renderizado duplicado para Zona: [${targetCanonico}] (Sin cambios detectados).`);
        console.groupEnd();
        return paradasDeZona;
    }

    ultimaZonaAislada = targetCanonico;
    ultimoHashParadas = hashActual;

    console.log(`💾 [ZONA_ISOLATION]: ${paradasDeZona.length} parada(s) aisladas y ORDENADAS con éxito.`);

    if (typeof window.actualizarPuntosEnMapa === "function") {
        console.log("🗺️ [ZONA_ISOLATION]: Delegando al renderizador principal del mapa...");
        window.actualizarPuntosEnMapa(paradasDeZona, 0);
    } else {
        const mapaInstancia = window.mapaMensajero || window.mapaInstanciaGlobal;
        if (mapaInstancia && typeof dibujarTrazadosSecuenciales === "function") {
            dibujarTrazadosSecuenciales(mapaInstancia, window.posicionActualMensajero, [paradasDeZona]);
        } else if (typeof trazarPolilineaRuta === "function") {
            trazarPolilineaRuta(paradasDeZona, targetCanonico);
        }
        if (typeof window.enfocarZonaEnMapa === "function") {
            window.enfocarZonaEnMapa(paradasDeZona);
        }
    }

    console.groupEnd();
    return paradasDeZona;
}

if (typeof window !== "undefined") {
    window.calcularRutaAisladaPorZona = calcularRutaAisladaPorZona;
    window.aislarParadasPorZona = calcularRutaAisladaPorZona;
}

console.log("🟢 [ZONA_ISOLATION]: Módulo de aislamiento de rutas por zona inicializado y listo.");