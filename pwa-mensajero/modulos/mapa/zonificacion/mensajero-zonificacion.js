/**
 * PROTOCOLO MACONDO - MAPA INTEGRADO DE ZONAS SANITIZADAS (PWA MENSAJERO)
 * Ubicación: pwa-mensajero/modulos/mapa/zonificacion/mensajero-zonificacion.js
 */

import { PALETA_ZONAS } from './paleta-zonas.js';
import { MAPA_ZONAS_CALI } from './geojson-cali.js';
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from './estandar-zonas.js';
import {
  obtenerZonaPorNombre,
  obtenerZonaPorCoordenadas,
  puntoEnPoligono,
  calcularDistanciaHaversine,
  calcularCentroide,
  buscarParadaMasCercana
} from './geo-utils.js';
import {
  clasificarParadasPorZona,
  validarYAgruparParadasPorZonaEstricta
} from './clasificador-zonas.js';

export {
  PALETA_ZONAS,
  MAPA_ZONAS_CALI,
  estandarizarZonaCanonica,
  obtenerZonaParadaCanonica,
  obtenerZonaPorNombre,
  obtenerZonaPorCoordenadas,
  puntoEnPoligono,
  calcularDistanciaHaversine,
  calcularCentroide,
  buscarParadaMasCercana,
  clasificarParadasPorZona,
  validarYAgruparParadasPorZonaEstricta
};