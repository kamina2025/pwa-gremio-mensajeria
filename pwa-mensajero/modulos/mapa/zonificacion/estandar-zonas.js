/**
 * PROTOCOLO MACONDO - MÓDULO ESTÁNDAR UNIFICADO DE NORMALIZACIÓN DE ZONAS DE CALI
 * Ubicación: pwa-mensajero/modulos/mapa/zonificacion/estandar-zonas.js
 */

import { MAPA_ZONAS_CALI } from "./geojson-cali.js";

const CLAVES_OFICIALES_GEOJSON =
  MAPA_ZONAS_CALI && Array.isArray(MAPA_ZONAS_CALI.features)
    ? MAPA_ZONAS_CALI.features.map((f) => f.properties?.key).filter(Boolean)
    : [];

function obtenerClavesOficialesGeoJSON() {
  return CLAVES_OFICIALES_GEOJSON;
}
const MAPEO_DIRECTO_CANONICO = {
  CENTRO: "CENTRO",
  "NORTE-1": "NORTE-1",
  "NORTE-2": "NORTE-2",
  OESTE: "OESTE",
  OCCIDENTE: "OESTE",
  "OCCIDENTE-1": "OESTE",
  ORIENTE: "ORIENTE",
  "SUR-1": "SUR-1",
  "SUR-2": "SUR-2",
  "SUR-3": "SUR-3",
  "SUR-4": "SUR-4",
  NORTE1: "NORTE-1",
  NORTE2: "NORTE-2",
  SUR1: "SUR-1",
  SUR2: "SUR-2",
  SUR3: "SUR-3",
  SUR4: "SUR-4",
  NORTE: "NORTE-1",
  SUR: "SUR-1",
  "ORIENTE-1": "ORIENTE",
  "OESTE-1": "OESTE",
  GENERAL: "GENERAL"
};

export function estandarizarZonaCanonica(input) {
  if (!input) return "GENERAL";

  const str =
    typeof input === "object" ? input.key || input.zonaKey || input.nombre || input.codigo || "" : String(input);

  if (!str.trim()) return "GENERAL";

  let limpia = str
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^(ZONA|Z|ZN)[._\s-]*/i, "")
    .replace(/[^A-Z0-9\s_-]/g, "")
    .trim();

  if (!limpia) return "GENERAL";

  limpia = limpia
    .replace(/[\s_]+/g, "-")
    .replace(/([A-Z]+)[\s_]*(\d+)/g, "$1-$2")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  const clavesOficiales = obtenerClavesOficialesGeoJSON();

  // 1. Coincidencia exacta en GeoJSON
  if (clavesOficiales.length > 0 && clavesOficiales.includes(limpia)) {
    return limpia;
  }

  // 2. Coincidencia exacta en diccionario de alias
  if (MAPEO_DIRECTO_CANONICO[limpia]) {
    return MAPEO_DIRECTO_CANONICO[limpia];
  }

  // 3. Coincidencia por prefijo para etiquetas compuestas (ej. "SUR-1-MELENDEZ" -> "SUR-1")
  const todasLasClaves = [...new Set([...clavesOficiales, ...Object.keys(MAPEO_DIRECTO_CANONICO)])]
    .filter((k) => k !== "GENERAL")
    .sort((a, b) => b.length - a.length);

  for (const clave of todasLasClaves) {
    if (limpia.startsWith(`${clave}-`)) {
      return MAPEO_DIRECTO_CANONICO[clave] || clave;
    }
  }

  return "GENERAL";
}

export function obtenerZonaParadaCanonica(parada) {
  if (!parada || typeof parada !== "object") return "GENERAL";

  const candidatos = [
    parada.zonaKey,
    parada.nombreZona,
    parada.zona,
    parada.zonaNombre,
    parada.zona_id,
    parada.zona && typeof parada.zona === "object" ? parada.zona.key || parada.zona.nombre || parada.zona.codigo : null
  ];

  for (const cand of candidatos) {
    if (cand) {
      const canonica = estandarizarZonaCanonica(cand);
      if (canonica && canonica !== "GENERAL") {
        return canonica;
      }
    }
  }

  return "GENERAL";
}

if (typeof window !== "undefined") {
  window.estandarizarZonaCanonica = estandarizarZonaCanonica;
  window.obtenerZonaParadaCanonica = obtenerZonaParadaCanonica;
}
