/**
 * ECOSISTEMA MACONDO P2P - ÁRBOL RADIAL DE CONFIANZA Y HUMANIDAD (SVG INTERACTIVO)
 * Ubicación: shared/carne-ui/arbol-confianza-svg.js
 */

import { ROLES_RED_CONFIANZA, escapeHTML, normalizarCodigoNodo } from "./carne-config-sanitizador.js";

export function construirArbolConfianzaSVG(carne, avales = [], esCyber = false) {
    const cx = 190;
    const cy = 165;
    const radios = { RESPALDO_PLENO: 64, TRABAJO_COMPROBADO: 106, CONOCIDO_BARRIO: 144 };
    const colorAcc = esCyber ? "#00ff66" : "#10b981";
    const colorCyan = esCyber ? "#00e5ff" : "#6ee7b7";
    const colorAmber = esCyber ? "#ffaa00" : "#fbbf24";
    const colorHuman = esCyber ? "#d946ef" : "#f472b6";

    const listaAvales = Array.isArray(avales) ? avales : [];
    const grupos = { RESPALDO_PLENO: [], TRABAJO_COMPROBADO: [], CONOCIDO_BARRIO: [] };
    listaAvales.forEach((a, idx) => {
        const nivel = a?.payload?.nivel || "TRABAJO_COMPROBADO";
        (grupos[nivel] || grupos.TRABAJO_COMPROBADO).push({ ...a, _idx: idx });
    });

    let lineasSVG = "";
    let nodosSVG = "";

    Object.entries(grupos).forEach(([nivel, lista], idxNivel) => {
        const r = radios[nivel] || 106;
        const colorNodo = nivel === "RESPALDO_PLENO" ? colorAcc : nivel === "TRABAJO_COMPROBADO" ? colorCyan : colorAmber;
        const dash = nivel === "CONOCIDO_BARRIO" ? 'stroke-dasharray="4 3"' : "";

        lista.forEach((aval, i) => {
            const angulo = ((2 * Math.PI) / lista.length) * i - Math.PI / 2 + idxNivel * 0.45;
            const nx = Number((cx + r * Math.cos(angulo)).toFixed(1));
            const ny = Number((cy + r * Math.sin(angulo)).toFixed(1));
            const nombrePlano = String(aval?.payload?.para_nombre || "Nodo");
            const nombreCorto = escapeHTML(nombrePlano.slice(0, 11));
            const peso = Number(aval?.payload?.peso_otorgado || 5);
            const rolKey = String(aval?.payload?.rol_red || aval?.payload?.rol_destino || "VECINO").toUpperCase();
            const rolInfo = ROLES_RED_CONFIANZA[rolKey] || ROLES_RED_CONFIANZA.VECINO;

            lineasSVG += `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${colorNodo}" stroke-width="${nivel === "RESPALDO_PLENO" ? 2.2 : 1.4}" stroke-opacity="0.7" ${dash} />`;
            nodosSVG += `
                <g class="mcn-nodo-interactivo" role="button" tabindex="0" aria-label="Inspeccionar nodo ${escapeHTML(nombrePlano)}" data-action="inspeccionar-nodo" data-idx="${aval._idx}">
                    <circle cx="${nx}" cy="${ny}" r="19" fill="#091311" stroke="${colorNodo}" stroke-width="2" />
                    <text x="${nx}" y="${ny - 2}" text-anchor="middle" font-size="10">${rolInfo.icono}</text>
                    <text x="${nx}" y="${ny + 10}" text-anchor="middle" fill="${colorNodo}" font-size="8.5" font-weight="bold" font-family="monospace">+${peso}</text>
                    <text x="${nx}" y="${ny + 30}" text-anchor="middle" fill="#ecfdf5" font-size="9.5" font-weight="600">${nombreCorto}</text>
                </g>`;
        });
    });

    const miNombreCorto = escapeHTML(String(carne?.nombre || "TÚ").split(" ")[0].slice(0, 10));

    return `
        <div class="mcn-arbol-contenedor">
            <svg class="mcn-arbol-svg" viewBox="0 0 380 330" role="img" aria-label="Árbol radial de confianza y humanidad">
                <circle cx="${cx}" cy="${cy}" r="144" fill="none" stroke="${colorAmber}" stroke-opacity="0.22" stroke-dasharray="4 4" />
                <circle cx="${cx}" cy="${cy}" r="106" fill="none" stroke="${colorCyan}" stroke-opacity="0.28" stroke-dasharray="3 3" />
                <circle cx="${cx}" cy="${cy}" r="64"  fill="none" stroke="${colorAcc}" stroke-opacity="0.38" />
                ${lineasSVG}
                ${nodosSVG}
                <g>
                    <circle cx="${cx}" cy="${cy}" r="26" fill="${colorAcc}" fill-opacity="0.18" stroke="${colorHuman}" stroke-width="2.5" />
                    <circle cx="${cx}" cy="${cy}" r="20" fill="#071512" stroke="${colorAcc}" stroke-width="2" />
                    <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="${colorAcc}" font-size="9.5" font-weight="800" font-family="monospace">TÚ</text>
                    <text x="${cx}" y="${cy + 9}" text-anchor="middle" fill="#ffffff" font-size="8.5" font-weight="600">${miNombreCorto}</text>
                </g>
            </svg>
            <div class="mcn-leyenda-anillos">
                <span>🟢 Centro: <strong>Tú</strong></span>
                <span>● Órbita 1: Plena (QR/Humano)</span>
                <span>● Órbita 2: Trabajo</span>
                <span>◌ Órbita 3: Barrio</span>
            </div>
        </div>
    `;
}

export function renderizarDetalleNodo(aval, idxAval, cajaElemento) {
    if (!aval || !cajaElemento) return;

    const codigoLimpio = normalizarCodigoNodo(aval.payload?.para_codigo);
    const rolRaw = String(aval.payload?.rol_red || aval.payload?.rol_destino || "VECINO").toUpperCase();
    const rolActual = rolRaw === "NEGOCIO" ? "COMERCIO" : rolRaw;
    const nivelActual = aval.payload?.nivel || "RESPALDO_PLENO";
    const rolInfo = ROLES_RED_CONFIANZA[rolActual] || ROLES_RED_CONFIANZA.VECINO;

    const opcionesRol = Object.entries(ROLES_RED_CONFIANZA)
        .filter(([k]) => k !== "NEGOCIO")
        .map(([k, v]) => `<option value="${k}" ${k === rolActual ? "selected" : ""}>${v.icono} ${v.corto}</option>`)
        .join("");

    cajaElemento.style.display = "block";
    cajaElemento.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong>${rolInfo.icono} ${escapeHTML(aval.payload?.para_nombre)}</strong>
                <span class="mcn-chip-rol">${escapeHTML(rolInfo.corto)}</span>
            </div>
            <span class="mcn-badge" style="font-size:0.72rem; padding:2px 7px;">${escapeHTML(codigoLimpio)}</span>
        </div>

        <div style="color:var(--mcn-muted); font-size:0.8rem; margin-bottom:8px;">
            Peso aportado: <strong>+${Number(aval.payload?.peso_otorgado || 0)}</strong> ·
            ${aval.payload?.verificado_qr ? "💗 Humanidad verificada por QR" : "✍️ Aval registrado"}
            ${aval.payload?.nota ? `<br>Nota: "${escapeHTML(aval.payload.nota)}"` : ""}
        </div>

        <div class="mcn-grid-2" style="margin-bottom:0; gap:8px;">
            <div>
                <label class="mcn-label" style="font-size:0.7rem;">Rol en tu red:</label>
                <select class="mcn-select" style="min-height:38px; padding:6px 8px; font-size:16px;"
                        data-action="actualizar-nodo-arbol" data-campo="rol_red" data-idx="${idxAval}">
                    ${opcionesRol}
                </select>
            </div>
            <div>
                <label class="mcn-label" style="font-size:0.7rem;">Órbita de cercanía:</label>
                <select class="mcn-select" style="min-height:38px; padding:6px 8px; font-size:16px;"
                        data-action="actualizar-nodo-arbol" data-campo="nivel" data-idx="${idxAval}">
                    <option value="RESPALDO_PLENO" ${nivelActual === "RESPALDO_PLENO" ? "selected" : ""}>Órbita 1 · Plena</option>
                    <option value="TRABAJO_COMPROBADO" ${nivelActual === "TRABAJO_COMPROBADO" ? "selected" : ""}>Órbita 2 · Trabajo</option>
                    <option value="CONOCIDO_BARRIO" ${nivelActual === "CONOCIDO_BARRIO" ? "selected" : ""}>Órbita 3 · Barrio</option>
                </select>
            </div>
        </div>
    `;
}