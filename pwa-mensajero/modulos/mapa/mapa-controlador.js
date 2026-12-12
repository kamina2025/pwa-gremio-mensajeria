/**
 * PROTOCOLO MACONDO - CONTROLADOR DE LA VISTA MAPA (LEAFLET / OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-controlador.js
 */

import { mutarMarcadorPorId, renderizarMarcadoresInteractivos } from "./mapa-marcadores.js";

window.marcadoresParadasMap = window.marcadoresParadasMap || new Map();

window.mutarEstadoParadaMapaUI = function (idParada, nuevoEstado, causalText = "") {
    mutarMarcadorPorId(idParada, nuevoEstado, causalText);
};

window.renderizarParadasEnMapaCyberpunk = function (listaParadas = []) {
    return renderizarMarcadoresInteractivos(listaParadas, 0);
};