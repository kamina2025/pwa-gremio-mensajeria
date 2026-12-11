/**
 * PROTOCOLO MACONDO - MÓDULO DE UTILIDADES GEOESPACIALES Y ALGORITMOS DE DISTANCIA
 * Ubicación: pwa-mensajero/modulos/mapa/zonificacion/geo-utils.js
 * Arquitectura: Local-First / ES6 Module / Bindings Globales
 */

import { MAPA_ZONAS_CALI } from './geojson-cali.js';
import { obtenerCoordenadasValidasParada } from '../utils/mapa-coordenadas.js';
import { estandarizarZonaCanonica } from './estandar-zonas.js';

/**
 * Extrae y normaliza las coordenadas (lat, lng) de un objeto de parada o nodo.
 * @param {Object} p
 * @returns {{lat: number, lng: number}|null}
 */
function extraerCoordenadasValidas(p) {
  if (!p || typeof p !== "object") return null;
  return obtenerCoordenadasValidasParada(p.centroide ? p.centroide : p);
}

/**
 * Evalúa si un punto de coordenadas [lng, lat] se encuentra dentro de un polígono (Ray-casting algorithm).
 * @param {Array<number>} punto - Arreglo [longitud, latitud]
 * @param {Array<Array<number>>} vs - Matriz de vértices del polígono [[lng, lat], ...]
 * @returns {boolean} True si el punto está dentro del polígono
 */
export function puntoEnPoligono(punto, vs) {
  if (!punto || !vs || !Array.isArray(vs) || vs.length === 0) return false;
  const x = punto[0], y = punto[1];
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i][0], yi = vs[i][1];
    const xj = vs[j][0], yj = vs[j][1];
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Busca una zona dentro del FeatureCollection GeoJSON por su nombre, clave o alias.
 * @param {string} nombreZona - Nombre, key o alias de la zona
 * @returns {Object|null} Feature GeoJSON de la zona encontrada o null
 */
export function obtenerZonaPorNombre(nombreZona) {
  if (!nombreZona || !MAPA_ZONAS_CALI || !Array.isArray(MAPA_ZONAS_CALI.features)) return null;
  const target = String(nombreZona).toLowerCase().trim();
  const claveCanonica = estandarizarZonaCanonica(nombreZona);

  return MAPA_ZONAS_CALI.features.find(
    (feat) => feat.properties && (
      (feat.properties.key && feat.properties.key === claveCanonica) ||
      (feat.properties.nombre && String(feat.properties.nombre).toLowerCase().trim() === target) ||
      (feat.properties.key && String(feat.properties.key).toLowerCase().trim() === target)
    )
  ) || null;
}

/**
 * Determina a qué polígono de zona pertenece un par de coordenadas (lat, lng).
 * @param {number|string} lat - Latitud
 * @param {number|string} lng - Longitud
 * @returns {Object|null} Feature GeoJSON de la zona coincidente o null
 */
function puntoEnAnillosPoligono(punto, anillos) {
  if (!Array.isArray(anillos) || anillos.length === 0) return false;
  if (!puntoEnPoligono(punto, anillos[0])) return false;

  // Excluir si cae dentro de algún anillo interior (hueco GeoJSON)
  for (let i = 1; i < anillos.length; i++) {
    if (puntoEnPoligono(punto, anillos[i])) return false;
  }
  return true;
}

export function obtenerZonaPorCoordenadas(lat, lng) {
  const coords = extraerCoordenadasValidas({ lat, lng });
  if (!coords) return null;

  if (!MAPA_ZONAS_CALI || !Array.isArray(MAPA_ZONAS_CALI.features)) return null;

  const punto = [coords.lng, coords.lat];

  for (const feature of MAPA_ZONAS_CALI.features) {
    const geom = feature.geometry;
    if (!geom || !Array.isArray(geom.coordinates)) continue;

    if (geom.type === "Polygon") {
      if (puntoEnAnillosPoligono(punto, geom.coordinates)) return feature;
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates) {
        if (puntoEnAnillosPoligono(punto, poly)) return feature;
      }
    }
  }
  return null;
}
/**
 * Calcula la distancia en kilómetros entre dos coordenadas usando la fórmula de Haversine.
 * @param {number|string} lat1 - Latitud origen
 * @param {number|string} lon1 - Longitud origen
 * @param {number|string} lat2 - Latitud destino
 * @param {number|string} lon2 - Longitud destino
 * @returns {number} Distancia en kilómetros
 */
export function calcularDistanciaHaversine(lat1, lon1, lat2, lon2) {
  const c1 = extraerCoordenadasValidas({ lat: lat1, lng: lon1 });
  const c2 = extraerCoordenadasValidas({ lat: lat2, lng: lon2 });

  if (!c1 || !c2) return Infinity;

  const R = 6371;
  const dLat = (c2.lat - c1.lat) * (Math.PI / 180);
  const dLon = (c2.lng - c1.lng) * (Math.PI / 180);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(c1.lat * (Math.PI / 180)) * Math.cos(c2.lat * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calcula el centroide (latitud y longitud promedio) de un listado de paradas/nodos.
 * @param {Array<Object>} paradas - Lista de objetos de parada
 * @returns {{lat: number, lng: number}|null} Coordenadas del centroide o null si no hay puntos válidos
 */
export function calcularCentroide(paradas) {
  if (!paradas || !Array.isArray(paradas) || paradas.length === 0) {
    return null;
  }

  let sumLat = 0;
  let sumLng = 0;
  let validos = 0;

  paradas.forEach(p => {
    const coords = extraerCoordenadasValidas(p);
    if (coords) {
      sumLat += coords.lat;
      sumLng += coords.lng;
      validos++;
    }
  });

  if (validos === 0) return null;
  return { lat: sumLat / validos, lng: sumLng / validos };
}

/**
 * Encuentra la parada no visitada más cercana a un punto de origen dado.
 * @param {Object} origen - Objeto con latitud y longitud {lat, lng}
 * @param {Array<Object>} pendientes - Lista de paradas aún no visitadas
 * @returns {{parada: Object|null, indice: number, distanciaKm: number}}
 */
export function buscarParadaMasCercana(origen, pendientes) {
  let paradaMasCercana = null;
  let menorDistancia = Infinity;
  let indiceEncontrado = -1;

  if (!origen || !pendientes || !Array.isArray(pendientes)) {
    return { parada: null, indice: -1, distanciaKm: Infinity };
  }

  const coordsOrigen = extraerCoordenadasValidas(origen);
  if (!coordsOrigen) {
    return { parada: null, indice: -1, distanciaKm: Infinity };
  }

  pendientes.forEach((parada, idx) => {
    const coordsDestino = extraerCoordenadasValidas(parada);
    if (!coordsDestino) return;

    const dist = calcularDistanciaHaversine(
      coordsOrigen.lat,
      coordsOrigen.lng,
      coordsDestino.lat,
      coordsDestino.lng
    );

    if (dist < menorDistancia) {
      menorDistancia = dist;
      paradaMasCercana = parada;
      indiceEncontrado = idx;
    }
  });

  return { parada: paradaMasCercana, indice: indiceEncontrado, distanciaKm: menorDistancia };
}

if (typeof window !== "undefined") {
  window.puntoEnPoligono = puntoEnPoligono;
  window.obtenerZonaPorNombre = obtenerZonaPorNombre;
  window.obtenerZonaPorCoordenadas = obtenerZonaPorCoordenadas;
  window.calcularDistanciaHaversine = calcularDistanciaHaversine;
  window.calcularCentroide = calcularCentroide;
  window.buscarParadaMasCercana = buscarParadaMasCercana;
}