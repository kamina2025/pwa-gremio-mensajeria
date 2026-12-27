/**
 * PROTOCOLO MACONDO SOLAR - PANEL DE CONFIRMACIÓN DE PINES (A, P1..Pn, B Y RETORNO)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/mapa-verificacion/mapa-verif-panel.js
 * Versión compacta: botones de zoom integrados en cada tarjeta y coordenadas ocultas al confirmar.
 */

import { estadoCliente } from "../cliente-config.js";
import { escaparHTML } from "../cliente-dom-utils.js";
import {
    estadoMapaVerif,
    obtenerLon,
    esCoordValida,
    calcularDistanciaMetros,
    obtenerParadasLista,
    obtenerEstadoRetornoActivo,
    validarRutaCompletaMapa
} from "./mapa-verif-estado.js";

export function actualizarEstadoBotonConfirmar() {
    const btn = document.getElementById("btn-confirmar-pines-cotizar");
    if (!btn) return;
    const { valido } = validarRutaCompletaMapa();
    btn.disabled = !valido;
    btn.style.opacity = valido ? "1" : "0.55";
}

function estiloBotonZoomTarjeta(colorBorde, colorBg, habilitado) {
    return `flex-shrink:0; width:34px; height:34px; display:inline-flex; align-items:center; justify-content:center; border-radius:8px; border:1px solid ${colorBorde}; background:${colorBg}; color:${colorBorde}; font-size:0.9rem; cursor:${habilitado ? "pointer" : "not-allowed"}; opacity:${habilitado ? "1" : "0.4"}; touch-action:manipulation;`;
}

function formatearMetaPin(tieneCoord, verificado, lat, lon, ajusteMetros, estadoGuardado) {
    if (!tieneCoord) return "Pendiente por ubicar";
    const partes = [];
    if (!verificado) {
        partes.push(`(${Number(lat).toFixed(6)}, ${Number(lon).toFixed(6)})`);
    }
    partes.push(`Ajuste: ${Number(ajusteMetros || 0)} m`);
    if (estadoGuardado) {
        partes.push(escaparHTML(estadoGuardado));
    }
    return partes.join(" · ");
}

export function renderizarPanelConfirmacion({
    onEnfocarCruce,
    onEncuadrarTodos,
    onToggleParada
}) {
    const canvas = document.getElementById("mapa-verificacion-cliente");
    if (!canvas) return;

    let contenedor = document.getElementById("panel-confirmacion-pines");
    if (!contenedor) {
        contenedor = document.createElement("div");
        contenedor.id = "panel-confirmacion-pines";
        canvas.insertAdjacentElement("afterend", contenedor);
    }

    const dirA = document.getElementById("comun-origen")?.value.trim() || "Sin dirección";
    const dirB = document.getElementById("comun-destino")?.value.trim() || "Sin dirección";
    const dirASafe = escaparHTML(dirA);
    const dirBSafe = escaparHTML(dirB);
    const cA = estadoCliente.coordsOrigen;
    const cB = estadoCliente.coordsDestino;
    const tieneCoordA = esCoordValida(cA);
    const tieneCoordB = esCoordValida(cB);
    const verifA = Boolean(estadoMapaVerif.confirmacionPuntos.ORIGEN);
    const verifB = Boolean(estadoMapaVerif.confirmacionPuntos.DESTINO);
    const paradas = obtenerParadasLista();
    const retornoActivo = obtenerEstadoRetornoActivo();

    const deltaA =
        tieneCoordA && estadoMapaVerif.coordsInicialesGeo.ORIGEN
            ? calcularDistanciaMetros(estadoMapaVerif.coordsInicialesGeo.ORIGEN, cA)
            : 0;
    const deltaB =
        tieneCoordB && estadoMapaVerif.coordsInicialesGeo.DESTINO
            ? calcularDistanciaMetros(estadoMapaVerif.coordsInicialesGeo.DESTINO, cB)
            : 0;

    const htmlParadas = paradas
        .map((p, idx) => {
            const num = idx + 1;
            const idSafe = escaparHTML(p.id);
            const dirParadaSafe = escaparHTML(p.direccion || "Sin dirección");
            const tieneCoord = esCoordValida(p);
            const verifP = Boolean(p.verificado);
            const estadoGuardado = estadoMapaVerif.estadoGuardadoParada.get(p.id) || "";
            const metaContacto = [
                p.nombre ? `👤 ${escaparHTML(p.nombre)}` : "",
                p.telefono ? `📞 ${escaparHTML(p.telefono)}` : ""
            ]
                .filter(Boolean)
                .join(" · ");

            return `
            <div style="display:flex; align-items:center; gap:8px; background:#0b1f29; border:1px solid ${verifP ? "#00ff88" : "rgba(56,189,248,0.45)"}; padding:8px 10px; border-radius:8px;">
                <label style="display:flex; align-items:flex-start; gap:8px; flex:1; min-width:0; cursor:${tieneCoord ? "pointer" : "default"};">
                    <input type="checkbox" class="chk-confirmar-parada" data-parada-id="${idSafe}" ${verifP ? "checked" : ""} ${!tieneCoord ? "disabled" : ""} style="margin-top:2px; flex-shrink:0;" />
                    <span style="flex:1; min-width:0; word-break:break-word;">
                        <strong style="color:#38bdf8;">Pin P${num} (Parada):</strong> ${dirParadaSafe}<br>
                        ${metaContacto ? `<small style="color:#cbd5e1;">${metaContacto}</small><br>` : ""}
                        <small style="color:#8faea2;">
                            ${formatearMetaPin(tieneCoord, verifP, p.lat, obtenerLon(p), p.ajusteMetros, estadoGuardado)}
                        </small>
                    </span>
                </label>
                <button
                    type="button"
                    class="btn-zoom-cruce-parada"
                    data-parada-id="${idSafe}"
                    title="Acercar al cruce P${num}"
                    aria-label="Acercar al cruce de la parada ${num}"
                    style="${estiloBotonZoomTarjeta("#38bdf8", "rgba(56,189,248,0.12)", tieneCoord)}"
                    ${!tieneCoord ? "disabled" : ""}>
                    🔍
                </button>
            </div>`;
        })
        .join("");

    const htmlRetorno = retornoActivo
        ? `
        <div style="display:flex; align-items:center; gap:8px; background:#231d0d; border:1px dashed #ffd166; padding:7px 10px; border-radius:8px; color:#ffd166; font-size:0.76rem;">
            <span>↩️</span>
            <span><strong>Retorno al Inicio (Ida y vuelta):</strong> Regresa al <b>Pin A</b> · ${dirASafe} · Trazado en línea punteada amarilla.</span>
        </div>`
        : "";

    contenedor.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:10px; font-size:0.78rem;">
            <div style="display:flex; align-items:center; gap:8px; background:#0d231c; border:1px solid ${verifA ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px;">
                <label style="display:flex; align-items:flex-start; gap:8px; flex:1; min-width:0; cursor:${tieneCoordA ? "pointer" : "default"};">
                    <input type="checkbox" id="chk-confirmar-pin-a" ${verifA ? "checked" : ""} ${!tieneCoordA ? "disabled" : ""} style="margin-top:2px; flex-shrink:0;" />
                    <span style="flex:1; min-width:0; word-break:break-word;">
                        <strong style="color:#ffd166;">Pin A (Origen):</strong> ${dirASafe}<br>
                        <small style="color:#8faea2;">
                            ${formatearMetaPin(tieneCoordA, verifA, cA?.lat, obtenerLon(cA), deltaA, estadoMapaVerif.estadoGuardadoPin.ORIGEN)}
                        </small>
                    </span>
                </label>
                <button
                    type="button"
                    id="btn-zoom-cruce-a"
                    title="Acercar al cruce A"
                    aria-label="Acercar al cruce del origen A"
                    style="${estiloBotonZoomTarjeta("#ffd166", "rgba(255,209,102,0.12)", tieneCoordA)}"
                    ${!tieneCoordA ? "disabled" : ""}>
                    🔍
                </button>
            </div>

            ${htmlParadas}

            <div style="display:flex; align-items:center; gap:8px; background:#0d231c; border:1px solid ${verifB ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px;">
                <label style="display:flex; align-items:flex-start; gap:8px; flex:1; min-width:0; cursor:${tieneCoordB ? "pointer" : "default"};">
                    <input type="checkbox" id="chk-confirmar-pin-b" ${verifB ? "checked" : ""} ${!tieneCoordB ? "disabled" : ""} style="margin-top:2px; flex-shrink:0;" />
                    <span style="flex:1; min-width:0; word-break:break-word;">
                        <strong style="color:#00ff88;">Pin B (Entrega):</strong> ${dirBSafe}<br>
                        <small style="color:#8faea2;">
                            ${formatearMetaPin(tieneCoordB, verifB, cB?.lat, obtenerLon(cB), deltaB, estadoMapaVerif.estadoGuardadoPin.DESTINO)}
                        </small>
                    </span>
                </label>
                <button
                    type="button"
                    id="btn-zoom-cruce-b"
                    title="Acercar al cruce B"
                    aria-label="Acercar al cruce de la entrega B"
                    style="${estiloBotonZoomTarjeta("#00ff88", "rgba(0,255,136,0.12)", tieneCoordB)}"
                    ${!tieneCoordB ? "disabled" : ""}>
                    🔍
                </button>
            </div>

            ${htmlRetorno}
        </div>
    `;

    const rerender = () => renderizarPanelConfirmacion({ onEnfocarCruce, onEncuadrarTodos, onToggleParada });

    document.getElementById("chk-confirmar-pin-a")?.addEventListener("change", (e) => {
        estadoMapaVerif.confirmacionPuntos.ORIGEN = e.target.checked;
        actualizarEstadoBotonConfirmar();
        rerender();
    });

    document.getElementById("chk-confirmar-pin-b")?.addEventListener("change", (e) => {
        estadoMapaVerif.confirmacionPuntos.DESTINO = e.target.checked;
        actualizarEstadoBotonConfirmar();
        rerender();
    });

    contenedor.querySelectorAll(".chk-confirmar-parada").forEach((chk) => {
        chk.addEventListener("change", (e) => {
            if (typeof onToggleParada === "function") {
                onToggleParada(chk.dataset.paradaId, e.target.checked);
            }
            actualizarEstadoBotonConfirmar();
            rerender();
        });
    });

    contenedor.querySelectorAll(".btn-zoom-cruce-parada").forEach((btn) => {
        btn.addEventListener("click", () => onEnfocarCruce?.("PARADA", btn.dataset.paradaId));
    });

    document.getElementById("btn-zoom-cruce-a")?.addEventListener("click", () => onEnfocarCruce?.("ORIGEN"));
    document.getElementById("btn-zoom-cruce-b")?.addEventListener("click", () => onEnfocarCruce?.("DESTINO"));

    actualizarEstadoBotonConfirmar();
}