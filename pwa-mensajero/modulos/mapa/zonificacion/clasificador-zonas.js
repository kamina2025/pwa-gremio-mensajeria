/**
 * PROTOCOLO MACONDO - SERVICIOS DE CLASIFICACIÓN Y AGRUPACIÓN POR ZONAS
 * Ubicación: pwa-mensajero/modulos/mapa/zonificacion/clasificador-zonas.js
 */

import { PALETA_ZONAS } from "./paleta-zonas.js";
import { obtenerZonaPorCoordenadas } from "./geo-utils.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./estandar-zonas.js";
import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";

/**
 * Clasifica un listado de paradas asignándoles propiedades de zonificación
 * basadas en polígonos GeoJSON de Cali, zona preexistente o cuadrantes geodésicos de fallback.
 *
 * @param {Array<Object>} listaParadas - Lista de paradas a procesar
 * @returns {Array<Object>} Lista de paradas con atributos de zona enriquecidos y consecutivos
 */
export function clasificarParadasPorZona(listaParadas) {
    if (!Array.isArray(listaParadas) || listaParadas.length === 0) {
        console.warn("⚠️ [CLASIFICADOR]: Lista de paradas vacía o inválida.");
        return [];
    }

    const paradasValidas = listaParadas.filter((p) => p && typeof p === "object");
    if (paradasValidas.length === 0) {
        return [];
    }

    const contadoresZona = {};

    const paradasClasificadas = paradasValidas.map((parada, idx) => {
        const coords = obtenerCoordenadasValidasParada(parada);
        const zonaDetectada = coords ? obtenerZonaPorCoordenadas(coords.lat, coords.lng) : null;
        const zonaPrevia = obtenerZonaParadaCanonica(parada);

        let zonaKeyRaw = "GENERAL";

        if (zonaDetectada?.properties?.key) {
            zonaKeyRaw = zonaDetectada.properties.key;
        } else if (zonaPrevia !== "GENERAL") {
            zonaKeyRaw = zonaPrevia;
        } else if (coords) {
            const { lat: pLat, lng: pLng } = coords;
            if (pLng > -76.505 && pLat >= 3.39 && pLat < 3.455) zonaKeyRaw = "ORIENTE";
            else if (pLng < -76.535 && pLat >= 3.41) zonaKeyRaw = "OESTE";
            else if (pLat >= 3.45) zonaKeyRaw = "NORTE-1";
            else if (pLat < 3.41) zonaKeyRaw = "SUR-1";
            else zonaKeyRaw = "CENTRO";
        }

        const zonaKey = estandarizarZonaCanonica(zonaKeyRaw);
        const infoPalette = PALETA_ZONAS[zonaKey] || PALETA_ZONAS["GENERAL"];
        const nombreZona = `zona_${zonaKey.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;

        contadoresZona[zonaKey] = (contadoresZona[zonaKey] || 0) + 1;
        const consecutivo = contadoresZona[zonaKey];

        const idParadaUnico = String(
            parada.id || parada.ssc || parada.scc || parada.idParada || `parada_${idx}`
        ).trim();

        return {
            ...parada,
            ...(coords ? { lat: coords.lat, lng: coords.lng, latitud: coords.lat, longitud: coords.lng } : {}),
            id: idParadaUnico,
            idParada: idParadaUnico,
            zonaKey,
            zona: zonaKey,
            nombreZona,
            zonaNombre: infoPalette.label || zonaKey,
            colorZona: infoPalette.color || "#00e5ff",
            consecutivoZona: consecutivo,
            secuenciaZona: consecutivo,
            orden: consecutivo
        };
    });

    console.log(
        `✅ [CLASIFICADOR]: ${paradasClasificadas.length} paradas clasificadas en ${Object.keys(contadoresZona).length} zona(s).`
    );
    return paradasClasificadas;
}

/**
 * Valida y agrupa paradas estrictamente en contenedores aislados organizados por clave de zona,
 * preservando el orden previo dentro de cada zona y re-indexando consecutivoZona (1..N).
 *
 * @param {Array<Object>} paradas - Lista de paradas a agrupar
 * @returns {Object} Mapa de grupos con las zonas como propiedades y arrays de paradas como valores
 */
export function validarYAgruparParadasPorZonaEstricta(paradas) {
    if (!Array.isArray(paradas) || paradas.length === 0) return {};

    const paradasValidas = paradas.filter((p) => p && typeof p === "object");
    if (paradasValidas.length === 0) return {};

    // Conservar el orden original de cada parada antes de re-indexar por zona
    const conOrdenPrevio = paradasValidas.map((p, idx) => ({
        ...p,
        __seqPrevio: parseInt(p.consecutivoZona || p.secuenciaZona || p.secuencia || p.orden || 0, 10),
        __idxOriginal: idx
    }));

    const paradasClasificadas = clasificarParadasPorZona(conOrdenPrevio);
    const mapaGrupos = {};

    paradasClasificadas.forEach((parada) => {
        const zonaKey = parada.zonaKey;
        if (!mapaGrupos[zonaKey]) {
            mapaGrupos[zonaKey] = [];
        }
        mapaGrupos[zonaKey].push(parada);
    });

    Object.keys(mapaGrupos).forEach((zona) => {
        mapaGrupos[zona].sort((a, b) => {
            if (a.__seqPrevio > 0 && b.__seqPrevio > 0) return a.__seqPrevio - b.__seqPrevio;
            if (a.__seqPrevio > 0) return -1;
            if (b.__seqPrevio > 0) return 1;
            return a.__idxOriginal - b.__idxOriginal;
        });

        mapaGrupos[zona].forEach((p, idx) => {
            const numConsecutivo = idx + 1;
            p.consecutivoZona = numConsecutivo;
            p.secuenciaZona = numConsecutivo;
            p.orden = numConsecutivo;
            delete p.__seqPrevio;
            delete p.__idxOriginal;
        });
    });

    return mapaGrupos;
}

if (typeof window !== "undefined") {
    window.clasificarParadasPorZona = clasificarParadasPorZona;
    window.validarYAgruparParadasPorZonaEstricta = validarYAgruparParadasPorZonaEstricta;
}