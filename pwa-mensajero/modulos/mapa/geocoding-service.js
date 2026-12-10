/**
 * PROTOCOLO MACONDO - SERVICIO DE GEOCODIFICACIÓN GRATUITO / LOCAL
 * Ubicación: pwa-mensajero/modulos/mapa/geocoding-service.js
 * Reemplaza Google Geocoding API usando OpenStreetMap Nominatim + Cache Local ($0 USD)
 */

import { esCoordenadaValida } from "./utils/mapa-coordenadas.js";

const GEOCODE_CACHE_KEY = "macondo_geocode_cache_v1";
const MAX_CACHE_ENTRIES = 300;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const NOMINATIM_TIMEOUT_MS = 6000;
const FALLO_CACHE_TTL_MS = 30000;

const peticionesEnVuelo = new Map();
const fallosRecientes = new Map();
let colaNominatim = Promise.resolve();
let ultimoRequestNominatimMs = 0;

function obtenerCacheGeocode() {
  try {
    return JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY)) || {};
  } catch (e) {
    return {};
  }
}

function guardarCacheGeocode(cache) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      const recortado = {};
      keys.slice(keys.length - MAX_CACHE_ENTRIES).forEach((k) => {
        recortado[k] = cache[k];
      });
      cache = recortado;
    }
    localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch (e) {
    console.warn("⚠️ [GEOCODE]: No se pudo guardar en caché local:", e);
  }
}

function construirQueryNormalizada(direccion, ciudad = "Cali, Colombia") {
  const ciudadSegura = typeof ciudad === "string" && ciudad.trim()
    ? ciudad.trim().toLowerCase()
    : "cali, colombia";

  const dirLimpia = direccion
    .trim()
    .replace(/#/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();

  if (
    dirLimpia.includes("cali") ||
    dirLimpia.includes("jamundi") ||
    dirLimpia.includes("jamundí") ||
    dirLimpia.includes("yumbo") ||
    dirLimpia.includes("palmira")
  ) {
    return dirLimpia.includes("colombia") ? dirLimpia : `${dirLimpia}, colombia`;
  }

  return `${dirLimpia}, ${ciudadSegura}`;
}

function tieneFalloReciente(clave) {
  const ts = fallosRecientes.get(clave);
  if (!ts) return false;
  if (Date.now() - ts > FALLO_CACHE_TTL_MS) {
    fallosRecientes.delete(clave);
    return false;
  }
  return true;
}

function encolarPeticionNominatim(tareaFn) {
  const ejecucion = colaNominatim.then(async () => {
    const ahora = Date.now();
    const espera = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (ahora - ultimoRequestNominatimMs));
    if (espera > 0) {
      await new Promise((r) => setTimeout(r, espera));
    }
    ultimoRequestNominatimMs = Date.now();
    return tareaFn();
  });

  colaNominatim = ejecucion.catch(() => {});
  return ejecucion;
}

async function fetchJsonConTimeout(url, timeoutMs = NOMINATIM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error(`HTTP Error ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Geocodifica una dirección usando OpenStreetMap Nominatim ($0 USD)
 * @param {string} direccion - Dirección textual
 * @param {string} ciudad - Ciudad base para acotar (ej. 'Cali, Colombia')
 * @returns {Promise<{lat: number, lng: number}|null>}
 */
export async function geocodificarDireccionGratis(direccion, ciudad = "Cali, Colombia") {
  if (!direccion || typeof direccion !== "string" || !direccion.trim()) return null;

  const queryLimpia = construirQueryNormalizada(direccion, ciudad);
  const cache = obtenerCacheGeocode();

  if (cache[queryLimpia] && esCoordenadaValida(cache[queryLimpia].lat, cache[queryLimpia].lng)) {
    console.log(`⚡ [GEOCODE_CACHE]: Dirección encontrada en caché local: "${direccion}"`);
    return cache[queryLimpia];
  }

  if (tieneFalloReciente(queryLimpia)) {
    return null;
  }

  if (peticionesEnVuelo.has(queryLimpia)) {
    return peticionesEnVuelo.get(queryLimpia);
  }

  const promesa = encolarPeticionNominatim(async () => {
    console.log(`🔍 [GEOCODE_NOMINATIM]: Buscando coordenadas en OpenStreetMap para: "${queryLimpia}"`);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=co&accept-language=es&q=${encodeURIComponent(queryLimpia)}&limit=1`;
      const data = await fetchJsonConTimeout(url);

      if (Array.isArray(data) && data.length > 0) {
        const lat = parseFloat(data[0].lat);
        const lng = parseFloat(data[0].lon);

        if (esCoordenadaValida(lat, lng)) {
          const coords = { lat, lng };
          const cacheActual = obtenerCacheGeocode();
          cacheActual[queryLimpia] = coords;
          guardarCacheGeocode(cacheActual);
          fallosRecientes.delete(queryLimpia);

          console.log("✅ [GEOCODE_NOMINATIM]: Coordenadas obtenidas:", coords);
          return coords;
        }
      }

      fallosRecientes.set(queryLimpia, Date.now());
      console.warn(`⚠️ [GEOCODE_NOMINATIM]: Sin resultados válidos para "${queryLimpia}"`);
      return null;
    } catch (error) {
      fallosRecientes.set(queryLimpia, Date.now());
      console.error("❌ [GEOCODE_NOMINATIM]: Error al consultar Nominatim:", error);
      return null;
    } finally {
      peticionesEnVuelo.delete(queryLimpia);
    }
  });

  peticionesEnVuelo.set(queryLimpia, promesa);
  return promesa;
}

/**
 * Geocodificación inversa gratuita ($0 USD) a partir de coordenadas Lat/Lng
 * @param {number} lat
 * @param {number} lng
 * @returns {Promise<string|null>}
 */
export async function geocodificarInversaGratis(lat, lng) {
  const numLat = parseFloat(lat);
  const numLng = parseFloat(lng);
  if (!esCoordenadaValida(numLat, numLng)) return null;

  const cacheKey = `rev_${numLat.toFixed(5)}_${numLng.toFixed(5)}`;
  const cache = obtenerCacheGeocode();
  if (typeof cache[cacheKey] === "string" && cache[cacheKey].length > 0) {
    return cache[cacheKey];
  }

  if (tieneFalloReciente(cacheKey)) {
    return null;
  }

  if (peticionesEnVuelo.has(cacheKey)) {
    return peticionesEnVuelo.get(cacheKey);
  }

  const promesa = encolarPeticionNominatim(async () => {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&accept-language=es&lat=${numLat}&lon=${numLng}`;
      const data = await fetchJsonConTimeout(url);

      if (data && data.display_name) {
        const direccionCorta = data.display_name.split(",").slice(0, 3).join(",").trim();
        const cacheActual = obtenerCacheGeocode();
        cacheActual[cacheKey] = direccionCorta;
        guardarCacheGeocode(cacheActual);
        fallosRecientes.delete(cacheKey);
        return direccionCorta;
      }
      fallosRecientes.set(cacheKey, Date.now());
      return null;
    } catch (error) {
      fallosRecientes.set(cacheKey, Date.now());
      console.warn("⚠️ [GEOCODE_REVERSE]: Fallo en geocodificación inversa OSM:", error);
      return null;
    } finally {
      peticionesEnVuelo.delete(cacheKey);
    }
  });

  peticionesEnVuelo.set(cacheKey, promesa);
  return promesa;
}

if (typeof window !== "undefined") {
  window.geocodificarDireccionGratis = geocodificarDireccionGratis;
  window.geocodificarInversaGratis = geocodificarInversaGratis;
}