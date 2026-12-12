/**
 * PROTOCOLO MACONDO - FÁBRICA DE NODOS DOM VECTORIALES
 * Ubicación: pwa-mensajero/modulos/mapa/marcadores/mapa-marcadores-fabrica.js
 * Función: Fábrica de Nodos DOM Vectoriales para Leaflet con anclaje estático anti-flicker
 */

import { obtenerStringSVGParadaCyberpunk, extraerNumeroSecuenciaParada } from "../mapa-iconos.js";

/**
 * Sanitiza la cadena SVG y la inyecta dentro de un nodo <div> con dimensiones fijas y secuencia reevaluada.
 * @param {HTMLElement|string|Object} contenidoIcono
 * @param {Object} [paradaDatos=null]
 * @param {string} [tituloContexto=""]
 * @returns {HTMLElement}
 */
export function convertirAElementoNodoDOM(contenidoIcono, paradaDatos = null, tituloContexto = "") {
    const wrapper = document.createElement("div");
    wrapper.className = "macondo-cyberpunk-pin-wrapper";

    wrapper.style.width = "54px";
    wrapper.style.height = "72px";
    wrapper.style.display = "block";
    wrapper.style.position = "relative";
    wrapper.style.cursor = "pointer";
    wrapper.style.pointerEvents = "auto";
    wrapper.style.userSelect = "none";
    wrapper.style.webkitUserSelect = "none";

    let svgTexto = "";
    const numSeq = extraerNumeroSecuenciaParada(paradaDatos || contenidoIcono, tituloContexto);
    const seqStr = String(numSeq).padStart(2, "0");

    if (paradaDatos && typeof paradaDatos === "object") {
        svgTexto = obtenerStringSVGParadaCyberpunk(paradaDatos, tituloContexto);
    } else if (typeof contenidoIcono === "string" && contenidoIcono.includes("<svg")) {
        svgTexto = contenidoIcono.replace(/(<text[^>]*>[\s\S]*?)\d+([\s\S]*?<\/text>)/i, `$1${seqStr}$2`);
    } else if (typeof HTMLElement !== "undefined" && contenidoIcono instanceof HTMLElement) {
        svgTexto = contenidoIcono.outerHTML.replace(/(<text[^>]*>[\s\S]*?)\d+([\s\S]*?<\/text>)/i, `$1${seqStr}$2`);
    } else if (contenidoIcono && typeof contenidoIcono === "object") {
        svgTexto = obtenerStringSVGParadaCyberpunk(contenidoIcono, tituloContexto);
    }

    const matchSvg = svgTexto.match(/<svg[\s\S]*<\/svg>/i);

    if (matchSvg) {
        let limpio = matchSvg[0];
        if (!limpio.includes("xmlns=")) {
            limpio = limpio.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
        }

        wrapper.innerHTML = limpio;

        const svgElemento = wrapper.querySelector("svg");
        if (svgElemento) {
            svgElemento.setAttribute("width", "54");
            svgElemento.setAttribute("height", "72");
            svgElemento.style.width = "54px";
            svgElemento.style.height = "72px";
            svgElemento.style.display = "block";
            svgElemento.style.pointerEvents = "none";
            svgElemento.style.filter = "drop-shadow(0px 4px 10px rgba(0, 229, 255, 0.5))";
        }
    } else {
        wrapper.innerHTML = '<span style="font-size:28px;">📍</span>';
    }

    return wrapper;
}

export function construirDataURISVG(svgString, paradaDatos = null, tituloContexto = "") {
    let limpio = "";
    if (paradaDatos && typeof paradaDatos === "object") {
        limpio = obtenerStringSVGParadaCyberpunk(paradaDatos, tituloContexto);
    } else if (typeof svgString === "string") {
        limpio = svgString.trim();
    } else if (svgString && typeof svgString === "object") {
        limpio = obtenerStringSVGParadaCyberpunk(svgString, tituloContexto);
    }

    const matchSvg = limpio.match(/<svg[\s\S]*<\/svg>/i);
    if (matchSvg) limpio = matchSvg[0];

    if (!limpio.includes("xmlns=")) {
        limpio = limpio.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    const encoded = encodeURIComponent(limpio)
        .replace(/'/g, "%27")
        .replace(/"/g, "%22")
        .replace(/\(/g, "%28")
        .replace(/\)/g, "%29");

    return `data:image/svg+xml;charset=UTF-8,${encoded}`;
}

function normalizarCoordenadasLeaflet(posicion) {
    if (!posicion) return null;
    if (Array.isArray(posicion) && posicion.length >= 2) {
        return [Number(posicion[0]), Number(posicion[1])];
    }
    const rawLat = typeof posicion.lat === "function" ? posicion.lat() : posicion.lat;
    const rawLng = typeof posicion.lng === "function" ? posicion.lng() : posicion.lng;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return [lat, lng];
}

export function crearMarcadorEnPosicion({ mapaInstancia, posicion, contenidoIcono, titulo, paradaDatos = null }) {
    if (!mapaInstancia || typeof L === "undefined") return null;

    const latLngArr = normalizarCoordenadasLeaflet(posicion);
    if (!latLngArr) return null;

    const datosParadaCombinados =
        paradaDatos ||
        (typeof contenidoIcono === "object" && contenidoIcono !== null && !contenidoIcono.nodeType
            ? contenidoIcono
            : null);
    const numSeq = extraerNumeroSecuenciaParada(datosParadaCombinados, titulo);
    const elementoNodo = convertirAElementoNodoDOM(contenidoIcono, datosParadaCombinados, titulo);

    const iconoDiv = L.divIcon({
        className: "macondo-div-icon",
        html: elementoNodo.outerHTML,
        iconSize: [54, 72],
        iconAnchor: [27, 68]
    });

    const marcador = L.marker(latLngArr, {
        icon: iconoDiv,
        title: titulo || `[STOP #${numSeq}]`,
        zIndexOffset: 999999
    }).addTo(mapaInstancia);

    marcador.esAvanzado = false;
    console.log(`📌 [MAPA_MARCADORES]: Marcador Leaflet instanciado [#${numSeq}] -> "${titulo || `STOP #${numSeq}`}"`);

    return marcador;
}

if (typeof window !== "undefined") {
    window.convertirAElementoNodoDOM = convertirAElementoNodoDOM;
    window.construirDataURISVG = construirDataURISVG;
    window.crearMarcadorEnPosicion = crearMarcadorEnPosicion;
}