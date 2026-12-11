/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE CAPAS Y ZONIFICACIÓN DE MAPA (PWA MENSAJERO)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-mensajero-zonas.js
 */

import { MAPA_ZONAS_CALI, PALETA_ZONAS, obtenerZonaPorNombre } from "./zonificacion/mensajero-zonificacion.js";

const mapasConGeoJsonCargado = new WeakSet();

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

export function desplegarZonaMensajeroEnMapa(instanciaMapa, zonaTargetKey = null) {
  if (!instanciaMapa || typeof google === "undefined" || !google.maps) {
    console.warn(">>> [ZONAS_WARN]: Instancia de Google Maps no está lista.");
    return;
  }

  try {
    const rawTarget = limpiarClaveZona(zonaTargetKey);
    const targetClean = (rawTarget === "TODAS" || rawTarget === "ALL") ? "" : rawTarget;

   if (!mapasConGeoJsonCargado.has(instanciaMapa) && MAPA_ZONAS_CALI && Array.isArray(MAPA_ZONAS_CALI.features)) {
      instanciaMapa.data.forEach((feature) => {
        instanciaMapa.data.remove(feature);
      });

      instanciaMapa.data.addGeoJson(MAPA_ZONAS_CALI);
      mapasConGeoJsonCargado.add(instanciaMapa);
      console.log(">>> [ZONAS_OK]: Capas vectoriales de GeoJSON cargadas exitosamente.");
    }

    instanciaMapa.data.setStyle((feature) => {
      const keyZona = feature.getProperty("key") || "";
      const nombreZona = feature.getProperty("nombre") || "";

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
        fillOpacity: esTarget ? 0.45 : 0.15,
        strokeColor: colores.stroke,
        strokeWeight: esTarget ? 3 : 1,
        clickable: true
      };
    });
  } catch (err) {
    console.error(">>> [ZONAS_ERROR]: Falló la inyección o estilizado GeoJSON en el mapa:", err);
  }
}

window.desplegarZonaMensajeroEnMapa = desplegarZonaMensajeroEnMapa;
window.obtenerZonaPorNombre = obtenerZonaPorNombre;