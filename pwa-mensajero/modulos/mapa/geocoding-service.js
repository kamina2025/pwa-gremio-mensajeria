/**
 * PROTOCOLO MACONDO - SERVICIO DE GEOCODIFICACIÓN GRATUITO / LOCAL (ALTA PRECISIÓN CO)
 * Ubicación: pwa-mensajero/modulos/mapa/geocoding-service.js
 * Motor: OpenStreetMap Nominatim + Normalización Vial Colombiana + Fallback Intersección ($0 USD)
 */

import { esCoordenadaValida } from "./utils/mapa-coordenadas.js";

const GEOCODE_CACHE_KEY = "macondo_geocode_cache_v2";
const MAX_CACHE_ENTRIES = 300;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const NOMINATIM_TIMEOUT_MS = 6000;
const FALLO_CACHE_TTL_MS = 30000;

// Perímetro geográfico área metropolitana de Cali (Cali, Jamundí, Yumbo, Candelaria, Palmira)
const CALI_BOUNDS = {
  minLat: 3.22,
  maxLat: 3.60,
  minLng: -76.63,
  maxLng: -76.28
};
const CALI_VIEWBOX = "-76.6300,3.6000,-76.2800,3.2200";

const TIPOS_IMPRECISOS = new Set([
  "city",
  "town",
  "village",
  "municipality",
  "administrative",
  "suburb",
  "neighbourhood",
  "quarter",
  "county",
  "state"
]);

const peticionesEnVuelo = new Map();
const fallosRecientes = new Map();
let colaNominatim = Promise.resolve();
let ultimoRequestNominatimMs = 0;

function obtenerCacheGeocode() {
  try {
    return JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY)) || {};
  } catch {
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

function estaEnPerimetroValido(lat, lng) {
  if (!esCoordenadaValida(lat, lng)) return false;
  return (
    lat >= CALI_BOUNDS.minLat &&
    lat <= CALI_BOUNDS.maxLat &&
    lng >= CALI_BOUNDS.minLng &&
    lng <= CALI_BOUNDS.maxLng
  );
}

/**
 * Normaliza direcciones colombianas y extrae el cruce vial perpendicular.
 * Ej: "Cra 66 # 10-50" ->
 *   queryPrincipal: "carrera 66 10-50, cali, colombia"
 *   queryCruce: "carrera 66 & calle 10, cali, colombia"
 */
export function normalizarDireccionColombia(direccion, ciudad = "Cali, Colombia") {
  const ciudadSegura =
    typeof ciudad === "string" && ciudad.trim()
      ? ciudad.trim().toLowerCase()
      : "cali, colombia";

  let texto = direccion
    .trim()
    .replace(/\s+/g, " ")
    .replace(/no\.?\s*/gi, "# ")
    .replace(/n[°º]\s*/gi, "# ");

  // Expandir abreviaturas viales colombianas
  texto = texto
    .replace(/\b(cra|cr|kr|krr|carrera)\.?\b/gi, "Carrera")
    .replace(/\b(cl|cll|calle)\.?\b/gi, "Calle")
    .replace(/\b(av|avda|avenida)\.?\b/gi, "Avenida")
    .replace(/\b(dg|diag|diagonal)\.?\b/gi, "Diagonal")
    .replace(/\b(tv|transv|transversal)\.?\b/gi, "Transversal")
    .replace(/\b(autop|autopista)\.?\b/gi, "Autopista");

  const lower = texto.toLowerCase();
  const tieneMunicipio =
    lower.includes("cali") ||
    lower.includes("jamundi") ||
    lower.includes("jamundí") ||
    lower.includes("yumbo") ||
    lower.includes("palmira") ||
    lower.includes("candelaria");

  const sufijo = tieneMunicipio
    ? lower.includes("colombia")
      ? ""
      : ", colombia"
    : `, ${ciudadSegura}`;

  // Extraer malla vial: [Via1] [Num1] # [Num2]-[Placa]
  const matchMalla = texto.match(
    /^(Carrera|Calle|Avenida|Diagonal|Transversal)\s+([0-9]+[a-zA-Z]?)\s*(?:#|numero|num)?\s*([0-9]+[a-zA-Z]?)(?:\s*[-–]\s*([0-9]+))?/i
  );

  const limpiaSinNumeral = texto.replace(/#/g, " ").replace(/\s+/g, " ").trim();
  const queryPrincipal = `${limpiaSinNumeral}${sufijo}`.toLowerCase();
  let queryCruce = null;

  if (matchMalla) {
    const via1 = matchMalla[1].toLowerCase();
    const num1 = matchMalla[2].toLowerCase();
    const num2 = matchMalla[3].toLowerCase();
    const via2 = via1 === "carrera" || via1 === "avenida" ? "calle" : "carrera";

    queryCruce = `${via1} ${num1} & ${via2} ${num2}${sufijo}`;
  }

  return { queryPrincipal, queryCruce };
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

async function consultarNominatimAcotado(queryText) {
  const params = new URLSearchParams({
    format: "jsonv2",
    countrycodes: "co",
    "accept-language": "es",
    viewbox: CALI_VIEWBOX,
    bounded: "1",
    q: queryText,
    limit: "4"
  });

  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const data = await fetchJsonConTimeout(url);

  if (!Array.isArray(data) || data.length === 0) return null;

  // Priorizar resultados a nivel de vía, edificio o número de casa dentro de Cali
  const candidato = data.find((item) => {
    const lat = parseFloat(item.lat);
    const lng = parseFloat(item.lon);
    const clase = String(item.class || "").toLowerCase();
    const tipo = String(item.type || "").toLowerCase();

    if (!estaEnPerimetroValido(lat, lng)) return false;
    if (clase === "boundary" || TIPOS_IMPRECISOS.has(tipo)) return false;
    return true;
  });

  if (!candidato) return null;

  return {
    lat: parseFloat(candidato.lat),
    lng: parseFloat(candidato.lon),
    precisionTipo: candidato.type || candidato.class || "vial"
  };
}

/**
 * Geocodifica una dirección usando OpenStreetMap Nominatim ($0 USD)
 * con normalización vial colombiana y respaldo por cruce de calles.
 * @param {string} direccion - Dirección textual
 * @param {string} ciudad - Ciudad base para acotar (ej. 'Cali, Colombia')
 * @returns {Promise<{lat: number, lng: number}|null>}
 */
export async function geocodificarDireccionGratis(direccion, ciudad = "Cali, Colombia") {
  if (!direccion || typeof direccion !== "string" || !direccion.trim()) return null;

  // Soporte directo si el usuario ya ingresó coordenadas "3.4123, -76.5321"
  const matchCoords = direccion.trim().match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (matchCoords) {
    const lat = parseFloat(matchCoords[1]);
    const lng = parseFloat(matchCoords[2]);
    if (estaEnPerimetroValido(lat, lng)) {
      return { lat, lng };
    }
  }

  const { queryPrincipal, queryCruce } = normalizarDireccionColombia(direccion, ciudad);
  const cache = obtenerCacheGeocode();

  if (cache[queryPrincipal] && estaEnPerimetroValido(cache[queryPrincipal].lat, cache[queryPrincipal].lng)) {
    console.log(`⚡ [GEOCODE_CACHE]: Dirección encontrada en caché local: "${direccion}"`);
    return cache[queryPrincipal];
  }

  if (tieneFalloReciente(queryPrincipal)) {
    return null;
  }

  if (peticionesEnVuelo.has(queryPrincipal)) {
    return peticionesEnVuelo.get(queryPrincipal);
  }

  const promesa = encolarPeticionNominatim(async () => {
    console.log(`🔍 [GEOCODE_NOMINATIM]: Buscando coordenadas en OSM para: "${queryPrincipal}"`);
    try {
      let resultado = await consultarNominatimAcotado(queryPrincipal);

      // Segundo intento por intersección vial si la placa exacta no está interpolada en OSM
      if (!resultado && queryCruce && queryCruce !== queryPrincipal) {
        console.log(`🧭 [GEOCODE_CRUCE]: Reintentando por cruce vial OSM: "${queryCruce}"`);
        await new Promise((r) => setTimeout(r, NOMINATIM_MIN_INTERVAL_MS));
        ultimoRequestNominatimMs = Date.now();
        resultado = await consultarNominatimAcotado(queryCruce);
      }

      if (resultado && estaEnPerimetroValido(resultado.lat, resultado.lng)) {
        const coords = { lat: resultado.lat, lng: resultado.lng };
        const cacheActual = obtenerCacheGeocode();
        cacheActual[queryPrincipal] = coords;
        guardarCacheGeocode(cacheActual);
        fallosRecientes.delete(queryPrincipal);

        console.log(`✅ [GEOCODE_NOMINATIM]: Coordenadas obtenidas (${resultado.precisionTipo}):`, coords);
        return coords;
      }

      fallosRecientes.set(queryPrincipal, Date.now());
      console.warn(`⚠️ [GEOCODE_NOMINATIM]: Sin resultados viales válidos para "${queryPrincipal}"`);
      return null;
    } catch (error) {
      fallosRecientes.set(queryPrincipal, Date.now());
      console.error("❌ [GEOCODE_NOMINATIM]: Error al consultar Nominatim:", error);
      return null;
    } finally {
      peticionesEnVuelo.delete(queryPrincipal);
    }
  });

  peticionesEnVuelo.set(queryPrincipal, promesa);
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
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=es&zoom=18&lat=${numLat}&lon=${numLng}`;
      const data = await fetchJsonConTimeout(url);

      if (data && data.display_name) {
        const addr = data.address || {};
        const via = addr.road || addr.pedestrian || "";
        const numero = addr.house_number ? ` # ${addr.house_number}` : "";
        const barrio = addr.neighbourhood || addr.suburb || "";
        const direccionCorta = via
          ? `${via}${numero}${barrio ? `, ${barrio}` : ""}`
          : data.display_name.split(",").slice(0, 3).join(",").trim();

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