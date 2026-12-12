/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE CAPAS Y ZONIFICACIÓN DE MAPA (LEAFLET + OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-mensajero-zonas.js
 */

import { MAPA_ZONAS_CALI, PALETA_ZONAS, obtenerZonaPorNombre } from "./zonificacion/mensajero-zonificacion.js";

const capasGeoJsonPorMapa = new WeakMap();

function limpiarClaveZona(str) {
    if (!str) return "";
    return str
        .toString()
        .toUpperCase()
        .replace(/^ZONA\s+/, "")
        .replace(/[^A-Z0-9-]/g, "")
        .trim();
}

function obtenerColorFallback(texto) {
    let hash = 0;
    for (let i = 0; i < texto.length; i++) {
        hash = texto.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return { fill: `hsl(${hue}, 80%, 50%)`, stroke: `hsl(${hue}, 90%, 75%)` };
}

function calcularEstiloFeature(feature, targetClean) {
    const props = feature?.properties || {};
    const keyZona = props.key || "";
    const nombreZona = props.nombre || "";

    const keyLimpia = limpiarClaveZona(keyZona);
    const nombreLimpio = limpiarClaveZona(nombreZona);

    const colores =
        (PALETA_ZONAS && (PALETA_ZONAS[keyZona] || PALETA_ZONAS[keyLimpia])) ||
        obtenerColorFallback(nombreZona || keyZona);

    const esTarget = Boolean(
        targetClean &&
            (keyLimpia === targetClean ||
                nombreLimpio === targetClean ||
                keyLimpia.replace(/-/g, "") === targetClean.replace(/-/g, ""))
    );

    return {
        fillColor: colores.fill,
        fillOpacity: esTarget ? 0.38 : 0.12,
        color: colores.stroke,
        weight: esTarget ? 3 : 1,
        opacity: esTarget ? 0.9 : 0.55
    };
}

export function desplegarZonaMensajeroEnMapa(instanciaMapa, zonaTargetKey = null) {
    if (!instanciaMapa || typeof L === "undefined") {
        console.warn(">>> [ZONAS_WARN]: Instancia de mapa Leaflet no está lista.");
        return;
    }

    try {
        const rawTarget = limpiarClaveZona(zonaTargetKey);
        const targetClean = rawTarget === "TODAS" || rawTarget === "ALL" ? "" : rawTarget;

        let capaGeoJson = capasGeoJsonPorMapa.get(instanciaMapa);

        if (!capaGeoJson && MAPA_ZONAS_CALI && Array.isArray(MAPA_ZONAS_CALI.features)) {
            capaGeoJson = L.geoJSON(MAPA_ZONAS_CALI, {
                style: (feature) => calcularEstiloFeature(feature, targetClean),
                interactive: false
            }).addTo(instanciaMapa);

            capasGeoJsonPorMapa.set(instanciaMapa, capaGeoJson);
            console.log(">>> [ZONAS_OK]: Capas vectoriales GeoJSON cargadas en OpenStreetMap.");
        } else if (capaGeoJson) {
            capaGeoJson.setStyle((feature) => calcularEstiloFeature(feature, targetClean));
        }
    } catch (err) {
        console.error(">>> [ZONAS_ERROR]: Falló la inyección o estilizado GeoJSON en Leaflet:", err);
    }
}

if (typeof window !== "undefined") {
    window.desplegarZonaMensajeroEnMapa = desplegarZonaMensajeroEnMapa;
    window.obtenerZonaPorNombre = obtenerZonaPorNombre;
}