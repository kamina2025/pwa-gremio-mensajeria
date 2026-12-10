/**
 * PROTOCOLO MACONDO - UTILIDADES DE COORDENADAS
 * Ubicación: pwa-mensajero/modulos/mapa/utils/mapa-coordenadas.js
 * Arquitectura: Validación Geodésica / Multi-Schema Parser / Zero-Dependency
 */

/**
 * Verifica que un par numérico (lat, lng) represente una coordenada terrestre válida y no nula.
 * @param {number} lat
 * @param {number} lng
 * @returns {boolean}
 */
export function esCoordenadaValida(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (lat === 0 && lng === 0) return false;
    if (lat < -90 || lat > 90) return false;
    if (lng < -180 || lng > 180) return false;
    return true;
}

/**
 * Convierte un valor crudo (número o string con coma decimal / caracteres residuales) a float.
 * @param {*} valor
 * @returns {number}
 */
function parsearComponenteCoordenada(valor) {
    if (typeof valor === "number") return valor;
    if (typeof valor !== "string") return NaN;

    const limpio = valor
        .trim()
        .replace(/,/g, ".")
        .replace(/[°'"]/g, "");

    if (!limpio || !/^[+-]?\d+(\.\d+)?$/.test(limpio)) {
        return NaN;
    }

    return parseFloat(limpio);
}

/**
 * Extrae y valida coordenadas numéricas de un objeto parada soportando múltiples esquemas de datos.
 * @param {Object} parada
 * @returns {{lat: number, lng: number}|null}
 */
export function obtenerCoordenadasValidasParada(parada) {
    if (!parada || typeof parada !== "object") return null;

    let rawLat =
        parada.lat ??
        parada.latitud ??
        parada.latitud_num ??
        parada.y ??
        parada.lat_num;

    let rawLng =
        parada.lng ??
        parada.lon ??
        parada.longitud ??
        parada.longitud_num ??
        parada.x ??
        parada.lng_num;

    const contenedorAnidado =
        parada.coordenadas ||
        parada.coords ||
        parada.position ||
        parada.location ||
        parada.geometry?.coordinates ||
        null;

    if ((rawLat === undefined || rawLat === null || rawLng === undefined || rawLng === null) && contenedorAnidado) {
        if (Array.isArray(contenedorAnidado) && contenedorAnidado.length >= 2) {
            // Estándar GeoJSON [lng, lat]
            rawLng = rawLng ?? contenedorAnidado[0];
            rawLat = rawLat ?? contenedorAnidado[1];
        } else if (typeof contenedorAnidado === "object") {
            const latFn = typeof contenedorAnidado.lat === "function" ? contenedorAnidado.lat() : contenedorAnidado.lat;
            const lngFn = typeof contenedorAnidado.lng === "function" ? contenedorAnidado.lng() : contenedorAnidado.lng;
            rawLat = rawLat ?? latFn ?? contenedorAnidado.latitud ?? contenedorAnidado.y;
            rawLng = rawLng ?? lngFn ?? contenedorAnidado.lon ?? contenedorAnidado.longitud ?? contenedorAnidado.x;
        }
    }

    if (rawLat === undefined || rawLng === undefined || rawLat === null || rawLng === null) {
        return null;
    }

    let lat = parsearComponenteCoordenada(rawLat);
    let lng = parsearComponenteCoordenada(rawLng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
        return null;
    }

    // Detección de inversión Lat/Lng (ej. lat: -76.53, lng: 3.45 en Colombia)
    const invertidaPorRango = Math.abs(lat) > 90 && Math.abs(lng) <= 90;
    const invertidaEnColombia = lat >= -82 && lat <= -66 && lng >= -5 && lng <= 14;

    if (invertidaPorRango || invertidaEnColombia) {
        console.warn(`⚠️ [MAPA_COORDS]: Coordenadas invertidas detectadas y corregidas (${lat}, ${lng}) -> (${lng}, ${lat})`);
        [lat, lng] = [lng, lat];
    }

    if (!esCoordenadaValida(lat, lng)) {
        return null;
    }

    return { lat, lng };
}

if (typeof window !== "undefined") {
    window.esCoordenadaValida = esCoordenadaValida;
    window.obtenerCoordenadasValidasParada = obtenerCoordenadasValidasParada;
}