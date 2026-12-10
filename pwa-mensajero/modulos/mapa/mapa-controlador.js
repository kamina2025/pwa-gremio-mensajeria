/**
 * PROTOCOLO MACONDO - CONTROLADOR DE LA VISTA MAPA (PWA MENSAJERO)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-controlador.js
 * Puente compatible entre AdvancedMarkerElement (mapa-marcadores.js) y marcadores legados
 */

import { crearIconoParadaCyberpunkSVG } from './mapa-iconos.js';
import { mutarMarcadorPorId, renderizarMarcadoresInteractivos } from './mapa-marcadores.js';

window.mapaGoogleInstance = window.mapaGoogleInstance || window.mapaMensajero || null;
window.marcadoresParadasMap = window.marcadoresParadasMap || new Map();

function obtenerMarcadorLegadoPorId(idParada) {
    const idStr = String(idParada).trim();
    const idLimpio = idStr.replace(/^#/, '');

    if (window.marcadoresParadasMap instanceof Map && window.marcadoresParadasMap.size > 0) {
        if (window.marcadoresParadasMap.has(idStr)) return window.marcadoresParadasMap.get(idStr);
        if (window.marcadoresParadasMap.has(idLimpio)) return window.marcadoresParadasMap.get(idLimpio);
    }

    const listaArray = window.marcadoresRutaMensajero || window.marcadoresRuta;
    if (Array.isArray(listaArray)) {
        return listaArray.find((m) => {
            if (!m || typeof m.get !== "function") return false;
            const mId = String(m.get('idParada') || m.id || '').trim();
            return mId === idStr || mId === idLimpio || mId.replace(/^#/, '') === idLimpio;
        }) || null;
    }

    return null;
}

/**
 * Muta el estado de una parada tanto en AdvancedMarkerElement como en marcadores legados
 */
window.mutarEstadoParadaMapaUI = function (idParada, nuevoEstado, causalText = '') {
    // 1. Delegar al orquestador moderno (AdvancedMarkerElement)
    mutarMarcadorPorId(idParada, nuevoEstado, causalText);

    // 2. Sincronizar si existe en la colección legada
    const marker = obtenerMarcadorLegadoPorId(idParada);
    if (!marker) return;

    const secuenciaActual = (typeof marker.get === "function" ? marker.get('secuencia') : null) || 1;
    const nuevoIcono = crearIconoParadaCyberpunkSVG({
        estado: nuevoEstado,
        secuencia: secuenciaActual,
        causal: causalText
    });

    if (typeof marker.setIcon === "function") {
        marker.setIcon(nuevoIcono);
    }
};

/**
 * Renderiza paradas delegando al orquestador interactivo principal
 */
window.renderizarParadasEnMapaCyberpunk = function (listaParadas = []) {
    return renderizarMarcadoresInteractivos(listaParadas, 0);
};