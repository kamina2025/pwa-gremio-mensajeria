/**
 * PROTOCOLO MACONDO - PALETA DE COLORES Y BADGES DE ZONIFICACIÓN
 * Ubicación: pwa-mensajero/modulos/mapa/zonificacion/paleta-zonas.js
 */

export const PALETA_ZONAS = {
  "CENTRO":  { color: "#ff007f", fill: "#ff007f", stroke: "#ff66b2", badge: "badge-centro",  label: "ZONA CENTRO" },
  "NORTE-1": { color: "#00f0ff", fill: "#00f0ff", stroke: "#80f8ff", badge: "badge-norte-1", label: "ZONA NORTE 1" },
  "NORTE-2": { color: "#39ff14", fill: "#39ff14", stroke: "#85ff70", badge: "badge-norte-2", label: "ZONA NORTE 2" },
  "OESTE":   { color: "#ff9900", fill: "#ff9900", stroke: "#ffcc80", badge: "badge-oeste",   label: "ZONA OESTE" },
  "ORIENTE": { color: "#ffe600", fill: "#ffe600", stroke: "#ffff80", badge: "badge-oriente", label: "ZONA ORIENTE" },
  "SUR-1":   { color: "#b359ff", fill: "#b359ff", stroke: "#d9b3ff", badge: "badge-sur-1",   label: "ZONA SUR 1" },
  "SUR-2":   { color: "#0077ff", fill: "#0077ff", stroke: "#66abff", badge: "badge-sur-2",   label: "ZONA SUR 2" },
  "SUR-3":   { color: "#ff0033", fill: "#ff0033", stroke: "#ff6680", badge: "badge-sur-3",   label: "ZONA SUR 3" },
  "SUR-4":   { color: "#00ffaa", fill: "#00ffaa", stroke: "#80ffcd", badge: "badge-sur-4",   label: "ZONA SUR 4" },
  "GENERAL": { color: "#79578a", fill: "#79578a", stroke: "#b59bc2", badge: "badge-general", label: "ZONA GENERAL" }
};
if (typeof window !== "undefined") {
  window.PALETA_ZONAS = PALETA_ZONAS;
}