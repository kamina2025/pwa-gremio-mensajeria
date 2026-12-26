/**
 * PROTOCOLO MACONDO - GENERADOR DE ICONOS Y PINS CYBERPUNK (LEAFLET / OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-iconos.js
 */

const ESTADOS_PARADA = {
    "creacion": { color: "#b359ff", glow: "#d980ff", tag: "DRAFT", path: '<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" fill="currentColor"/>' },
    "asignado": { color: "#00e5ff", glow: "#80f2ff", tag: "ASSIGNED", path: '<path d="M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z" fill="currentColor"/>' },
    "en-camino": { color: "#ffb300", glow: "#ffd166", tag: "EN_ROUTE", path: '<path d="M7 2v11h3v9l7-12h-4l4-8z" fill="currentColor"/>' },
    "en-punto": { color: "#00ff66", glow: "#66ff99", tag: "ARRIVED", path: '<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z" fill="currentColor"/>' },
    "entregado": { color: "#39ff14", glow: "#00ffcc", tag: "COMPLETED", path: '<path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-5.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z" fill="currentColor"/>' },
    "no-entregado": { color: "#ff3366", glow: "#ff8080", tag: "FAIL_ERR", path: '<path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" fill="currentColor"/>' },
    "retorno": { color: "#ffd166", glow: "#00ff88", tag: "RETURN", path: '<path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z" fill="currentColor"/>' }
};

function escaparXML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

export function obtenerPaletaEstado(estado) {
    const est = String(estado || "asignado").toLowerCase().trim();
    return ESTADOS_PARADA[est] || ESTADOS_PARADA["asignado"];
}

export function extraerNumeroSecuenciaParada(datos) {
    if (typeof datos === "number") return datos;
    if (typeof datos === "string" && !isNaN(parseInt(datos, 10))) {
        return parseInt(datos, 10);
    }
    if (datos && typeof datos === "object") {
        const num = datos.consecutivoZona || datos.secuenciaZona || datos.orden || datos.secuencia || datos.numero || datos.stop_num || datos.stop;
        const parsed = parseInt(num, 10);
        if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    return 1;
}

export function obtenerStringSVGParadaCyberpunk(params = {}) {
    const estadoLimpio = String(params.estado || params.estado_parada || "asignado").toLowerCase().trim();
    const esRetornoDual = Boolean(params.esRetornoDual);
    const config = esRetornoDual
        ? (estadoLimpio === "en-camino" || estadoLimpio === "en-punto"
            ? { ...ESTADOS_PARADA["retorno"], color: "#ffd166", glow: "#00ff88" }
            : ESTADOS_PARADA["retorno"])
        : (ESTADOS_PARADA[estadoLimpio] || ESTADOS_PARADA["asignado"]);

    const numeroSecuencia = extraerNumeroSecuenciaParada(params);
    const etiquetaRaw = params.etiqueta
        ? String(params.etiqueta).trim()
        : String(numeroSecuencia).padStart(2, "0");
    const seqStr = escaparXML(etiquetaRaw);

    const colorFill = config.color;
    const colorGlow = config.glow;

    const txtCausalLimpia = String(params.causal || params.motivo_fallo || "").trim().toUpperCase();
    const txtCausal =
        estadoLimpio === "no-entregado" && txtCausalLimpia.length > 0
            ? escaparXML(txtCausalLimpia.substring(0, 8))
            : esRetornoDual
                ? "IDA↺VTA"
                : null;

    const badgeFill = estadoLimpio === "no-entregado" ? "#ff3333" : "#1f1907";
    const badgeStroke = estadoLimpio === "no-entregado" ? "#ffffff" : "#ffd166";
    const badgeTextColor = estadoLimpio === "no-entregado" ? "#ffffff" : "#ffd166";
    const fontSizeSeq = etiquetaRaw.length > 3 ? "9.5" : "14";
    const xSeq = etiquetaRaw.length > 3 ? "21" : "19";
    const xLinea = etiquetaRaw.length > 3 ? "35" : "28";
    const xIcono = etiquetaRaw.length > 3 ? "37" : "32";

    return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${esRetornoDual ? 66 : 54}" height="72" viewBox="0 0 ${esRetornoDual ? 66 : 54} 72">
        <g transform="translate(${esRetornoDual ? 6 : 0}, 0)">
            ${txtCausal ? `
                <polygon points="3,2 51,2 47,13 7,13" fill="${badgeFill}" stroke="${badgeStroke}" stroke-width="0.9"/>
                <text x="27" y="7.5" fill="${badgeTextColor}" font-family="'Fira Code', 'Roboto Mono', monospace" font-weight="900" font-size="6.8" text-anchor="middle" dominant-baseline="central" letter-spacing="0.4">${txtCausal}</text>
            ` : ""}

            <polygon points="${esRetornoDual ? -2 : 3},14 ${esRetornoDual ? 56 : 51},14 ${esRetornoDual ? 56 : 51},48 33,48 27,65 21,48 ${esRetornoDual ? -2 : 3},48"
                     fill="none"
                     stroke="${colorGlow}"
                     stroke-width="1.3"
                     opacity="0.55"/>

            <polygon points="${esRetornoDual ? -1 : 4},15 ${esRetornoDual ? 55 : 50},15 ${esRetornoDual ? 55 : 50},47 32,47 27,64 22,47 ${esRetornoDual ? -1 : 4},47"
                     fill="#080c14"
                     stroke="${colorFill}"
                     stroke-width="2.5"
                     stroke-linejoin="round"/>

            <polygon points="${esRetornoDual ? 2 : 7},18 ${esRetornoDual ? 52 : 47},18 ${esRetornoDual ? 52 : 47},44 ${esRetornoDual ? 2 : 7},44"
                     fill="none"
                     stroke="${colorGlow}"
                     stroke-width="1"
                     stroke-dasharray="3 2"
                     opacity="0.6"/>

            <text x="${esRetornoDual ? 19 : xSeq}" y="31" fill="#ffffff" font-family="'Fira Code', 'Roboto', sans-serif" font-weight="900" font-size="${esRetornoDual ? "9.5" : fontSizeSeq}" text-anchor="middle" dominant-baseline="central">${seqStr}</text>

            <line x1="${esRetornoDual ? 37 : xLinea}" y1="23" x2="${esRetornoDual ? 37 : xLinea}" y2="39" stroke="${colorFill}" stroke-width="1.5" opacity="0.7"/>

            <g transform="translate(${esRetornoDual ? 39 : xIcono}, 23) scale(0.60)" fill="${colorFill}">
                ${config.path}
            </g>

            <circle cx="27" cy="64" r="3.5" fill="#080c14" stroke="${colorFill}" stroke-width="1.5"/>
            <circle cx="27" cy="64" r="1.2" fill="${colorGlow}"/>
        </g>
    </svg>`.trim();
}

export function crearIconoParadaCyberpunkSVG(params = {}) {
    const esRetornoDual = Boolean(params.esRetornoDual);
    const width = esRetornoDual ? 66 : 54;
    const anchorX = esRetornoDual ? 33 : 27;
    const svgText = obtenerStringSVGParadaCyberpunk(params);
    const encoded = encodeURIComponent(svgText)
        .replace(/'/g, "%27")
        .replace(/"/g, "%22")
        .replace(/\(/g, "%28")
        .replace(/\)/g, "%29");

    return {
        url: `data:image/svg+xml;charset=UTF-8,${encoded}`,
        html: svgText,
        iconSize: [width, 72],
        iconAnchor: [anchorX, 64],
        popupAnchor: [0, -64]
    };
}

export function crearIconoParadaRadarSVG(colorFill = "#00e5ff", colorStroke = "#ffffff") {
    const fillSeguro = escaparXML(colorFill);
    const strokeSeguro = escaparXML(colorStroke);
    const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 100 100">
        <rect x="5" y="5" width="90" height="90" fill="#080c14" fill-opacity="0.6" stroke="${fillSeguro}" stroke-width="6" rx="10"/>
        <circle cx="50" cy="50" r="32" fill="none" stroke="${strokeSeguro}" stroke-width="5" stroke-dasharray="4 4"/>
        <circle cx="50" cy="50" r="6" fill="${fillSeguro}"/>
    </svg>`.trim();

    const encoded = encodeURIComponent(svg)
        .replace(/'/g, "%27")
        .replace(/"/g, "%22");

    return {
        url: `data:image/svg+xml;charset=UTF-8,${encoded}`,
        html: svg,
        iconSize: [40, 40],
        iconAnchor: [20, 20]
    };
}

if (typeof window !== "undefined") {
    window.extraerNumeroSecuenciaParada = extraerNumeroSecuenciaParada;
    window.obtenerStringSVGParadaCyberpunk = obtenerStringSVGParadaCyberpunk;
    window.crearIconoParadaCyberpunkSVG = crearIconoParadaCyberpunkSVG;
    window.crearIconoParadaRadarSVG = crearIconoParadaRadarSVG;
    window.obtenerPaletaEstado = obtenerPaletaEstado;
}