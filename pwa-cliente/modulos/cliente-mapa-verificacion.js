/**
 * PROTOCOLO MACONDO SOLAR - MAPA DE VERIFICACIÓN CIUDADANA Y AJUSTE TERRITORIAL
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-mapa-verificacion.js
 * Soporta: Origen (A) -> Paradas intermedias (P1..Pn) -> Destino (B) -> Retorno opcional (A)
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerEstructuraDesdeInput,
    geocodificarDireccionEstructuradaCali
} from "./cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "./cliente-geocode-db.js";
import { calcularDistanciaHaversineKm } from "./cliente-tarifas-gps.js";
import { escaparHTML } from "./cliente-dom-utils.js";

const CALI_CENTRO = [3.4372, -76.5225];
const ZOOM_CRUCE_EXACTO = 18;

const SELECTORES_CHECK_RETORNO = [
    "#comun-retorno-inicio",
    "#chk-retorno-inicio",
    "#parada-retorno-inicio",
    "[data-retorno-inicio]",
    "input[name='retorno_inicio']"
];

let mapaVerificacion = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let marcadoresParadas = new Map(); // idParada -> L.Marker
let polilineaTrayecto = null;
let polilineaRetorno = null;
let callbackTarifa = null;
let controladorOsrmActivo = null;
let ticketRenderMapa = 0;
let promesaCargaLeaflet = null;

const coordsInicialesGeo = { ORIGEN: null, DESTINO: null };
const confirmacionPuntos = { ORIGEN: false, DESTINO: false };
const estadoGuardadoPin = { ORIGEN: "", DESTINO: "" };
const estadoGuardadoParada = new Map(); // idParada -> texto estado

// Garantizar estructura en estado global
estadoCliente.paradasAdicionales = Array.isArray(estadoCliente.paradasAdicionales)
    ? estadoCliente.paradasAdicionales
    : [];

if (typeof estadoCliente.incluirRetorno !== "boolean") {
    estadoCliente.incluirRetorno = false;
}

// =========================================================================
// UTILIDADES GEOGRÁFICAS Y DE ESTADO
// =========================================================================

function obtenerLon(c) {
    return c?.lon ?? c?.lng;
}

function calcularDistanciaMetros(a, b) {
    const lonA = Number(obtenerLon(a));
    const lonB = Number(obtenerLon(b));
    const latA = Number(a?.lat);
    const latB = Number(b?.lat);
    if (!Number.isFinite(latA) || !Number.isFinite(lonA) || !Number.isFinite(latB) || !Number.isFinite(lonB)) {
        return 0;
    }
    const R = 6371000;
    const dLat = ((latB - latA) * Math.PI) / 180;
    const dLon = ((lonB - lonA) * Math.PI) / 180;
    const lat1 = (latA * Math.PI) / 180;
    const lat2 = (latB * Math.PI) / 180;
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

function esCoordValida(c) {
    if (!c) return false;
    const lat = Number(c.lat);
    const lon = Number(obtenerLon(c));
    return (
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) > 0.01 &&
        Math.abs(lon) > 0.01
    );
}

function obtenerCheckboxRetornoDOM() {
    for (const sel of SELECTORES_CHECK_RETORNO) {
        const el = document.querySelector(sel);
        if (el) return el;
    }
    return null;
}

function obtenerEstadoRetornoActivo() {
    const chk = obtenerCheckboxRetornoDOM();
    if (chk) {
        estadoCliente.incluirRetorno = Boolean(chk.checked);
    }
    return Boolean(estadoCliente.incluirRetorno);
}

function obtenerParadasLista() {
    if (!Array.isArray(estadoCliente.paradasAdicionales)) {
        estadoCliente.paradasAdicionales = [];
    }
    return estadoCliente.paradasAdicionales;
}

function sincronizarSelectorDistanciaDesdePines(distanciaKmReal, incluyeRetorno = false) {
    const distKm = Number(distanciaKmReal);
    if (!Number.isFinite(distKm) || distKm <= 0) return;

    estadoCliente.distanciaOsrmKm = Number(distKm.toFixed(1));

    const selDist = document.getElementById("comun-distancia-est");
    if (selDist) {
        const opciones = Array.from(selDist.options).map((o) => Number(o.value));
        if (opciones.length > 0) {
            const masCercana = opciones.reduce((prev, curr) =>
                Math.abs(curr - distKm) < Math.abs(prev - distKm) ? curr : prev
            );
            selDist.value = String(masCercana.toFixed(1));
        }
    }

    const totalParadas = obtenerParadasLista().filter((p) => p.direccion?.trim() || esCoordValida(p)).length;
    const sufijoParadas = totalParadas > 0 ? ` · ${totalParadas} parada(s)` : "";
    const sufijoRetorno = incluyeRetorno ? " · Ida y vuelta" : "";

    const resumenPaso3 = document.getElementById("resumen-paso-3");
    if (resumenPaso3) {
        resumenPaso3.textContent = `Ruta calculada: ~${distKm.toFixed(1)} km${sufijoParadas}${sufijoRetorno} · Cali`;
    }
}

export function reiniciarEstadoMapaVerificacion() {
    ticketRenderMapa += 1;

    if (controladorOsrmActivo) {
        controladorOsrmActivo.abort();
        controladorOsrmActivo = null;
    }

    coordsInicialesGeo.ORIGEN = null;
    coordsInicialesGeo.DESTINO = null;
    confirmacionPuntos.ORIGEN = false;
    confirmacionPuntos.DESTINO = false;
    estadoGuardadoPin.ORIGEN = "";
    estadoGuardadoPin.DESTINO = "";
    estadoGuardadoParada.clear();
    estadoCliente.distanciaOsrmKm = null;
    estadoCliente.incluirRetorno = false;

    if (mapaVerificacion) {
        if (marcadorOrigen) {
            mapaVerificacion.removeLayer(marcadorOrigen);
            marcadorOrigen = null;
        }
        if (marcadorDestino) {
            mapaVerificacion.removeLayer(marcadorDestino);
            marcadorDestino = null;
        }
        for (const marker of marcadoresParadas.values()) {
            mapaVerificacion.removeLayer(marker);
        }
        marcadoresParadas.clear();
        if (polilineaTrayecto) {
            mapaVerificacion.removeLayer(polilineaTrayecto);
            polilineaTrayecto = null;
        }
        if (polilineaRetorno) {
            mapaVerificacion.removeLayer(polilineaRetorno);
            polilineaRetorno = null;
        }
        mapaVerificacion.setView(CALI_CENTRO, 13);
    }

    const labelEstado = document.getElementById("estado-mapa-verificacion");
    if (labelEstado) {
        labelEstado.textContent = "🗺️ Toca un pin para acercar al cruce o arrastra para ajustar";
        labelEstado.style.color = "#ffd166";
    }
}

// =========================================================================
// PERSISTENCIA EN FIREBASE / CACHÉ LOCAL
// =========================================================================

async function persistirAjustePinFirebase(tipoPunto, latFixed, lonFixed) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const logId = tipoPunto === "ORIGEN" ? "geo-log-origen" : "geo-log-destino";
    const inputEl = document.getElementById(inputId);
    const logEl = document.getElementById(logId);
    const direccion = inputEl?.value?.trim();

    if (!direccion) {
        estadoGuardadoPin[tipoPunto] = "⚠️ Falta texto de dirección";
        renderizarPanelConfirmacion();
        return false;
    }

    estadoGuardadoPin[tipoPunto] = "☁️ Guardando en Firebase...";
    renderizarPanelConfirmacion();

    const okFirebase = await registrarCoordenadaVerificada({
        direccion,
        estructura: obtenerEstructuraDesdeInput(inputEl) || {},
        lat: latFixed,
        lng: lonFixed,
        fuente: "PIN_CLIENTE"
    });

    if (okFirebase) {
        estadoGuardadoPin[tipoPunto] = "✅ Guardado en Firebase";
        if (logEl) {
            logEl.textContent = `✅ Pin ${tipoPunto === "ORIGEN" ? "A" : "B"} guardado en Firebase (${latFixed}, ${lonFixed})`;
            logEl.style.color = "var(--chlorophyll, #00ff88)";
        }
    } else {
        estadoGuardadoPin[tipoPunto] = "💾 Guardado local (sin red)";
        if (logEl) {
            logEl.textContent = `📍 Pin ${tipoPunto === "ORIGEN" ? "A" : "B"} ajustado en caché local (${latFixed}, ${lonFixed})`;
            logEl.style.color = "var(--solar-amber, #ffd166)";
        }
    }

    renderizarPanelConfirmacion();
    return okFirebase;
}

async function persistirAjusteParadaFirebase(parada, numero, latFixed, lonFixed) {
    if (!parada?.direccion) {
        estadoGuardadoParada.set(parada.id, "⚠️ Falta texto de dirección");
        renderizarPanelConfirmacion();
        return false;
    }

    estadoGuardadoParada.set(parada.id, "☁️ Guardando en Firebase...");
    renderizarPanelConfirmacion();

    const okFirebase = await registrarCoordenadaVerificada({
        direccion: parada.direccion,
        estructura: parada.estructura || {},
        lat: latFixed,
        lng: lonFixed,
        fuente: "PIN_PARADA_CLIENTE"
    });

    estadoGuardadoParada.set(
        parada.id,
        okFirebase ? "✅ Guardado en Firebase" : "💾 Guardado local (sin red)"
    );

    const logEl = document.getElementById(`geo-log-${parada.id}`);
    if (logEl) {
        logEl.textContent = okFirebase
            ? `✅ Pin P${numero} guardado en Firebase (${latFixed}, ${lonFixed})`
            : `📍 Pin P${numero} ajustado en caché local (${latFixed}, ${lonFixed})`;
        logEl.style.color = okFirebase
            ? "var(--chlorophyll, #00ff88)"
            : "var(--solar-amber, #ffd166)";
    }

    renderizarPanelConfirmacion();
    return okFirebase;
}

// =========================================================================
// CARGA DE LEAFLET Y CONTENEDOR DOM
// =========================================================================

async function asegurarLeafletCargado() {
    if (window.L) return true;
    if (promesaCargaLeaflet) return promesaCargaLeaflet;

    if (!document.getElementById("leaflet-css-cdn")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-cdn";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
    }

    promesaCargaLeaflet = new Promise((resolve) => {
        if (window.L) return resolve(true);
        const scriptExistente = document.getElementById("leaflet-js-cdn");
        const script = scriptExistente || document.createElement("script");
        script.id = "leaflet-js-cdn";
        script.addEventListener("load", () => resolve(Boolean(window.L)), { once: true });
        script.addEventListener("error", () => {
            promesaCargaLeaflet = null;
            resolve(false);
        }, { once: true });

        if (!scriptExistente) {
            script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
            document.head.appendChild(script);
        }
    });

    return promesaCargaLeaflet;
}

function asegurarContenedorMapaDOM() {
    const mapaPreRenderizado = document.getElementById("mapa-verificacion-cliente");
    if (mapaPreRenderizado) {
        return mapaPreRenderizado.parentElement || mapaPreRenderizado;
    }

    let wrapper = document.getElementById("bloque-mapa-verificacion-cliente");
    if (wrapper) return wrapper;

    const destinoInput = document.getElementById("comun-destino");
    if (!destinoInput) return null;

    const grupoPadre =
        destinoInput.closest(".form-group, .campo-grupo, div") || destinoInput.parentElement;
    wrapper = document.createElement("div");
    wrapper.id = "bloque-mapa-verificacion-cliente";
    wrapper.style.cssText =
        "margin: 12px 0; border: 1px solid rgba(255, 193, 7, 0.35); border-radius: 12px; overflow: hidden; background: #101614;";

    wrapper.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 12px; background:rgba(0,0,0,0.35); font-size:0.78rem;">
            <span id="estado-mapa-verificacion" style="color:#ffd166;">🗺️ Toca un pin para acercar al cruce o arrastra para ajustar</span>
            <button type="button" id="btn-forzar-geocoding-mapa" class="btn-pill-accion" style="padding:4px 8px; font-size:0.72rem;">
                🔄 Ubicar direcciones
            </button>
        </div>
        <div id="mapa-verificacion-cliente" style="width:100%; height:260px; z-index:1;"></div>
    `;

    grupoPadre.insertAdjacentElement("afterend", wrapper);

    document.getElementById("btn-forzar-geocoding-mapa")?.addEventListener("click", () => {
        sincronizarDireccionesConMapa(true);
    });

    return wrapper;
}

function crearPinIconoHTML(etiqueta, colorHex) {
    return window.L.divIcon({
        className: "pin-macondo-cliente",
        html: `<div style="background:${colorHex}; color:#0b0f0e; font-weight:800; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; border:2px solid #ffffff; box-shadow:0 2px 10px rgba(0,0,0,0.7); font-size:12px; cursor:grab;">${escaparHTML(etiqueta)}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

// =========================================================================
// CÁMARA Y ENFOQUE
// =========================================================================

function enfocarCruceEnMapa(tipoPunto, paradaId = null) {
    if (!mapaVerificacion) return;

    if (tipoPunto === "PARADA" && paradaId) {
        const parada = obtenerParadasLista().find((p) => p.id === paradaId);
        if (!parada || !esCoordValida(parada)) return;
        mapaVerificacion.flyTo([Number(parada.lat), Number(obtenerLon(parada))], ZOOM_CRUCE_EXACTO, {
            animate: true,
            duration: 0.6
        });
        marcadoresParadas.get(paradaId)?.openPopup();
        return;
    }

    const coords =
        tipoPunto === "ORIGEN" ? estadoCliente.coordsOrigen : estadoCliente.coordsDestino;
    if (!esCoordValida(coords)) return;

    mapaVerificacion.flyTo([Number(coords.lat), Number(obtenerLon(coords))], ZOOM_CRUCE_EXACTO, {
        animate: true,
        duration: 0.6
    });

    const marcador = tipoPunto === "ORIGEN" ? marcadorOrigen : marcadorDestino;
    if (marcador) marcador.openPopup();
}

function encuadrarTodosLosPines() {
    if (!mapaVerificacion) return;
    const bounds = [];

    if (esCoordValida(estadoCliente.coordsOrigen)) {
        bounds.push([Number(estadoCliente.coordsOrigen.lat), Number(obtenerLon(estadoCliente.coordsOrigen))]);
    }
    obtenerParadasLista().forEach((p) => {
        if (esCoordValida(p)) bounds.push([Number(p.lat), Number(obtenerLon(p))]);
    });
    if (esCoordValida(estadoCliente.coordsDestino)) {
        bounds.push([Number(estadoCliente.coordsDestino.lat), Number(obtenerLon(estadoCliente.coordsDestino))]);
    }

    if (bounds.length >= 2) {
        mapaVerificacion.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
    } else if (bounds.length === 1) {
        mapaVerificacion.setView(bounds[0], 16);
    }
}

// =========================================================================
// VALIDACIÓN INTEGRAL DE LA RUTA (A, PARADAS, B Y RETORNO)
// =========================================================================

export function validarRutaCompletaMapa() {
    const origenOk = esCoordValida(estadoCliente.coordsOrigen) && confirmacionPuntos.ORIGEN;
    const destinoOk = esCoordValida(estadoCliente.coordsDestino) && confirmacionPuntos.DESTINO;

    const paradasActivas = obtenerParadasLista().filter(
        (p) => (p.direccion && p.direccion.trim().length > 0) || esCoordValida(p)
    );
    const paradasPendientes = paradasActivas.filter(
        (p) => !esCoordValida(p) || !p.verificado
    );

    const retornoActivo = obtenerEstadoRetornoActivo();
    const valido = origenOk && destinoOk && paradasPendientes.length === 0;

    return {
        valido,
        origenOk,
        destinoOk,
        totalParadas: paradasActivas.length,
        paradasPendientes: paradasPendientes.length,
        retornoActivo
    };
}

function actualizarEstadoBotonConfirmar() {
    const btn = document.getElementById("btn-confirmar-pines-cotizar");
    if (!btn) return;
    const { valido } = validarRutaCompletaMapa();
    btn.disabled = !valido;
    btn.style.opacity = valido ? "1" : "0.55";
}

// =========================================================================
// PANEL DE CONFIRMACIÓN INFERIOR (A, P1..Pn, B Y RETORNO)
// =========================================================================

function renderizarPanelConfirmacion() {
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
    const paradas = obtenerParadasLista();
    const retornoActivo = obtenerEstadoRetornoActivo();

    const deltaA =
        esCoordValida(cA) && coordsInicialesGeo.ORIGEN
            ? calcularDistanciaMetros(coordsInicialesGeo.ORIGEN, cA)
            : 0;
    const deltaB =
        esCoordValida(cB) && coordsInicialesGeo.DESTINO
            ? calcularDistanciaMetros(coordsInicialesGeo.DESTINO, cB)
            : 0;

    const htmlParadas = paradas
        .map((p, idx) => {
            const num = idx + 1;
            const idSafe = escaparHTML(p.id);
            const dirParadaSafe = escaparHTML(p.direccion || "Sin dirección");
            const tieneCoord = esCoordValida(p);
            const estadoGuardado = escaparHTML(estadoGuardadoParada.get(p.id) || "");
            const metaContacto = [
                p.nombre ? `👤 ${escaparHTML(p.nombre)}` : "",
                p.telefono ? `📞 ${escaparHTML(p.telefono)}` : ""
            ]
                .filter(Boolean)
                .join(" · ");

            return `
            <label style="display:flex; align-items:flex-start; gap:8px; background:#0b1f29; border:1px solid ${p.verificado ? "#00ff88" : "rgba(56,189,248,0.45)"}; padding:8px 10px; border-radius:8px; cursor:pointer;">
                <input type="checkbox" class="chk-confirmar-parada" data-parada-id="${idSafe}" ${p.verificado ? "checked" : ""} ${!tieneCoord ? "disabled" : ""} style="margin-top:2px;" />
                <span style="flex:1;">
                    <strong style="color:#38bdf8;">Pin P${num} (Parada):</strong> ${dirParadaSafe}<br>
                    ${metaContacto ? `<small style="color:#cbd5e1;">${metaContacto}</small><br>` : ""}
                    <small style="color:#8faea2;">
                        ${tieneCoord ? `(${Number(p.lat).toFixed(6)}, ${Number(obtenerLon(p)).toFixed(6)}) · Ajuste: ${Number(p.ajusteMetros || 0)} m` : "Pendiente por ubicar"}
                        ${estadoGuardado ? ` · ${estadoGuardado}` : ""}
                    </small>
                </span>
            </label>`;
        })
        .join("");

    const htmlRetorno = retornoActivo
        ? `
        <div style="display:flex; align-items:center; gap:8px; background:#231d0d; border:1px dashed #ffd166; padding:7px 10px; border-radius:8px; color:#ffd166; font-size:0.76rem;">
            <span>↩️</span>
            <span><strong>Retorno al Inicio (Ida y vuelta):</strong> Regresa al <b>Pin A</b> (${dirASafe}) · Trazado en línea punteada amarilla.</span>
        </div>`
        : "";

    const botonesParadas = paradas
        .map((p, idx) => {
            const num = idx + 1;
            const idSafe = escaparHTML(p.id);
            const disabled = !esCoordValida(p) ? "disabled" : "";
            return `<button type="button" class="btn-zoom-cruce-parada" data-parada-id="${idSafe}" style="flex:1; min-width:82px; padding:6px 4px; border-radius:6px; border:1px solid #38bdf8; background:transparent; color:#38bdf8; font-size:0.74rem; cursor:pointer;" ${disabled}>🔍 Cruce P${num}</button>`;
        })
        .join("");

    const etiquetaVerRuta =
        paradas.length > 0 || retornoActivo ? "🗺️ Ver ruta completa" : "🗺️ Ver A ↔ B";

    contenedor.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:10px; font-size:0.78rem;">
            <label style="display:flex; align-items:flex-start; gap:8px; background:#0d231c; border:1px solid ${confirmacionPuntos.ORIGEN ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px; cursor:pointer;">
                <input type="checkbox" id="chk-confirmar-pin-a" ${confirmacionPuntos.ORIGEN ? "checked" : ""} ${!esCoordValida(cA) ? "disabled" : ""} style="margin-top:2px;" />
                <span style="flex:1;">
                    <strong style="color:#ffd166;">Pin A (Origen):</strong> ${dirASafe}<br>
                    <small style="color:#8faea2;">
                        ${esCoordValida(cA) ? `(${Number(cA.lat).toFixed(6)}, ${Number(obtenerLon(cA)).toFixed(6)}) · Ajuste: ${deltaA} m` : "Pendiente por ubicar"}
                        ${estadoGuardadoPin.ORIGEN ? ` · ${escaparHTML(estadoGuardadoPin.ORIGEN)}` : ""}
                    </small>
                </span>
            </label>

            ${htmlParadas}

            <label style="display:flex; align-items:flex-start; gap:8px; background:#0d231c; border:1px solid ${confirmacionPuntos.DESTINO ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px; cursor:pointer;">
                <input type="checkbox" id="chk-confirmar-pin-b" ${confirmacionPuntos.DESTINO ? "checked" : ""} ${!esCoordValida(cB) ? "disabled" : ""} style="margin-top:2px;" />
                <span style="flex:1;">
                    <strong style="color:#00ff88;">Pin B (Entrega):</strong> ${dirBSafe}<br>
                    <small style="color:#8faea2;">
                        ${esCoordValida(cB) ? `(${Number(cB.lat).toFixed(6)}, ${Number(obtenerLon(cB)).toFixed(6)}) · Ajuste: ${deltaB} m` : "Pendiente por ubicar"}
                        ${estadoGuardadoPin.DESTINO ? ` · ${escaparHTML(estadoGuardadoPin.DESTINO)}` : ""}
                    </small>
                </span>
            </label>

            ${htmlRetorno}

            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" id="btn-zoom-cruce-a" style="flex:1; min-width:82px; padding:6px 4px; border-radius:6px; border:1px solid #ffd166; background:transparent; color:#ffd166; font-size:0.74rem; cursor:pointer;" ${!esCoordValida(cA) ? "disabled" : ""}>🔍 Cruce A</button>
                ${botonesParadas}
                <button type="button" id="btn-zoom-cruce-b" style="flex:1; min-width:82px; padding:6px 4px; border-radius:6px; border:1px solid #00ff88; background:transparent; color:#00ff88; font-size:0.74rem; cursor:pointer;" ${!esCoordValida(cB) ? "disabled" : ""}>🔍 Cruce B</button>
                <button type="button" id="btn-ver-ruta-ab" style="flex:1; min-width:110px; padding:6px 4px; border-radius:6px; border:1px solid #4cc9f0; background:transparent; color:#4cc9f0; font-size:0.74rem; cursor:pointer;">${etiquetaVerRuta}</button>
            </div>
        </div>
    `;

    document.getElementById("chk-confirmar-pin-a")?.addEventListener("change", (e) => {
        confirmacionPuntos.ORIGEN = e.target.checked;
        actualizarEstadoBotonConfirmar();
        renderizarPanelConfirmacion();
    });
    document.getElementById("chk-confirmar-pin-b")?.addEventListener("change", (e) => {
        confirmacionPuntos.DESTINO = e.target.checked;
        actualizarEstadoBotonConfirmar();
        renderizarPanelConfirmacion();
    });

    contenedor.querySelectorAll(".chk-confirmar-parada").forEach((chk) => {
        chk.addEventListener("change", (e) => {
            const idx = paradas.findIndex((item) => item.id === chk.dataset.paradaId);
            if (idx === -1) return;
            const p = paradas[idx];
            p.verificado = e.target.checked;
            const marker = marcadoresParadas.get(p.id);
            if (marker && window.L) {
                marker.setIcon(crearPinIconoHTML(String(idx + 1), p.verificado ? "#00ff88" : "#38bdf8"));
            }
            actualizarEstadoBotonConfirmar();
            renderizarPanelConfirmacion();
        });
    });

    contenedor.querySelectorAll(".btn-zoom-cruce-parada").forEach((btn) => {
        btn.addEventListener("click", () => enfocarCruceEnMapa("PARADA", btn.dataset.paradaId));
    });

    document.getElementById("btn-zoom-cruce-a")?.addEventListener("click", () => enfocarCruceEnMapa("ORIGEN"));
    document.getElementById("btn-zoom-cruce-b")?.addEventListener("click", () => enfocarCruceEnMapa("DESTINO"));
    document.getElementById("btn-ver-ruta-ab")?.addEventListener("click", encuadrarTodosLosPines);

    actualizarEstadoBotonConfirmar();
}

// =========================================================================
// EVENTOS DE MARCADORES (A, B Y PARADAS)
// =========================================================================

function vincularEventosMarcador(marcador, tipoPunto) {
    marcador.on("click", () => {
        enfocarCruceEnMapa(tipoPunto);
    });

    marcador.on("dragend", async (e) => {
        const pos = e.target.getLatLng();
        const latFixed = Number(pos.lat.toFixed(6));
        const lonFixed = Number(pos.lng.toFixed(6));

        if (tipoPunto === "ORIGEN") {
            estadoCliente.coordsOrigen = { lat: latFixed, lon: lonFixed, lng: lonFixed };
            confirmacionPuntos.ORIGEN = true;
        } else {
            estadoCliente.coordsDestino = { lat: latFixed, lon: lonFixed, lng: lonFixed };
            confirmacionPuntos.DESTINO = true;
        }

        persistirAjustePinFirebase(tipoPunto, latFixed, lonFixed);
        await actualizarMapaVerificacionCliente({ mantenerZoom: true });
        if (typeof callbackTarifa === "function") callbackTarifa();
    });
}

function sincronizarPinesParadasEnMapa() {
    if (!mapaVerificacion || !window.L) return;

    const paradas = obtenerParadasLista();
    const idsActivos = new Set(paradas.map((p) => p.id));

    for (const [id, marker] of marcadoresParadas.entries()) {
        if (!idsActivos.has(id)) {
            mapaVerificacion.removeLayer(marker);
            marcadoresParadas.delete(id);
            estadoGuardadoParada.delete(id);
        }
    }

    paradas.forEach((parada, idx) => {
        const num = idx + 1;

        if (!esCoordValida(parada)) {
            if (marcadoresParadas.has(parada.id)) {
                mapaVerificacion.removeLayer(marcadoresParadas.get(parada.id));
                marcadoresParadas.delete(parada.id);
            }
            return;
        }

        const lat = Number(parada.lat);
        const lon = Number(obtenerLon(parada));
        const colorPin = parada.verificado ? "#00ff88" : "#38bdf8";
        const icono = crearPinIconoHTML(String(num), colorPin);
        const popupHTML = `
            <div style="font-size:0.8rem; min-width:170px;">
                <b>📍 Parada P${num}</b><br>
                ${escaparHTML(parada.direccion || "Sin dirección")}<br>
                ${parada.nombre ? `👤 ${escaparHTML(parada.nombre)}<br>` : ""}
                ${parada.telefono ? `📞 ${escaparHTML(parada.telefono)}<br>` : ""}
                ${parada.nota ? `<small>📝 ${escaparHTML(parada.nota)}</small><br>` : ""}
                <small style="color:#64748b;">Arrastra hasta la esquina exacta</small>
            </div>
        `;

        if (!marcadoresParadas.has(parada.id)) {
            const marker = window.L.marker([lat, lon], {
                draggable: true,
                icon: icono
            })
                .addTo(mapaVerificacion)
                .bindPopup(popupHTML);

            marker.on("click", () => enfocarCruceEnMapa("PARADA", parada.id));

            marker.on("dragend", async (e) => {
                const pos = e.target.getLatLng();
                const latFixed = Number(pos.lat.toFixed(6));
                const lonFixed = Number(pos.lng.toFixed(6));

                const baseLat = parada.latInicial ?? latFixed;
                const baseLon = parada.lonInicial ?? lonFixed;
                parada.lat = latFixed;
                parada.lon = lonFixed;
                parada.lng = lonFixed;
                parada.ajusteMetros = calcularDistanciaMetros(
                    { lat: baseLat, lon: baseLon },
                    { lat: latFixed, lon: lonFixed }
                );
                parada.verificado = true;

                persistirAjusteParadaFirebase(parada, num, latFixed, lonFixed);
                await actualizarMapaVerificacionCliente({ mantenerZoom: true });
                if (typeof callbackTarifa === "function") callbackTarifa();
            });

            marcadoresParadas.set(parada.id, marker);
        } else {
            const marker = marcadoresParadas.get(parada.id);
            marker.setLatLng([lat, lon]);
            marker.setIcon(icono);
            marker.setPopupContent(popupHTML);
        }
    });
}

// =========================================================================
// TRAZADO OSRM MULTIPUNTO (IDA + RETORNO OPCIONAL)
// =========================================================================

async function consultarTramoOSRM(listaCoords, signal) {
    if (!Array.isArray(listaCoords) || listaCoords.length < 2) {
        return { puntos: [], distanciaKm: 0 };
    }

    const puntosFallback = listaCoords.map((c) => [Number(c.lat), Number(obtenerLon(c))]);
    let distanciaFallbackKm = 0;
    for (let i = 0; i < listaCoords.length - 1; i++) {
        distanciaFallbackKm += calcularDistanciaHaversineKm(listaCoords[i], listaCoords[i + 1]);
    }

    try {
        const coordsQuery = listaCoords.map((c) => `${obtenerLon(c)},${c.lat}`).join(";");
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`;
        const resp = await fetch(url, { signal });
        if (resp.ok) {
            const json = await resp.json();
            const ruta0 = json.routes?.[0];
            const coordsGeo = ruta0?.geometry?.coordinates;
            const puntos =
                Array.isArray(coordsGeo) && coordsGeo.length > 1
                    ? coordsGeo.map(([lon, lat]) => [lat, lon])
                    : puntosFallback;
            const distanciaKm =
                Number.isFinite(Number(ruta0?.distance)) && ruta0.distance > 0
                    ? Number(ruta0.distance) / 1000
                    : distanciaFallbackKm;
            return { puntos, distanciaKm };
        }
    } catch (err) {
        if (err?.name === "AbortError") throw err;
    }

    return { puntos: puntosFallback, distanciaKm: distanciaFallbackKm };
}

async function trazarPolilineaOSRM(coordsIda, incluyeRetorno, ticketActual) {
    if (!mapaVerificacion || !window.L) return;

    if (controladorOsrmActivo) {
        controladorOsrmActivo.abort();
    }
    controladorOsrmActivo = new AbortController();

    try {
        const tramoIda = await consultarTramoOSRM(coordsIda, controladorOsrmActivo.signal);
        if (ticketActual !== ticketRenderMapa || !mapaVerificacion) return;

        let tramoRetorno = { puntos: [], distanciaKm: 0 };
        if (incluyeRetorno && coordsIda.length >= 2) {
            const ultimoPunto = coordsIda[coordsIda.length - 1];
            const puntoOrigen = coordsIda[0];
            tramoRetorno = await consultarTramoOSRM(
                [ultimoPunto, puntoOrigen],
                controladorOsrmActivo.signal
            );
        }

        if (ticketActual !== ticketRenderMapa || !mapaVerificacion) return;

        const distanciaTotalKm = Number(
            (tramoIda.distanciaKm + tramoRetorno.distanciaKm).toFixed(1)
        );
        sincronizarSelectorDistanciaDesdePines(distanciaTotalKm, incluyeRetorno);

        if (polilineaTrayecto) {
            mapaVerificacion.removeLayer(polilineaTrayecto);
            polilineaTrayecto = null;
        }
        if (polilineaRetorno) {
            mapaVerificacion.removeLayer(polilineaRetorno);
            polilineaRetorno = null;
        }

        if (tramoIda.puntos.length >= 2) {
            polilineaTrayecto = window.L.polyline(tramoIda.puntos, {
                color: "#00ff88",
                weight: 4,
                opacity: 0.88
            }).addTo(mapaVerificacion);
        }

        if (incluyeRetorno && tramoRetorno.puntos.length >= 2) {
            polilineaRetorno = window.L.polyline(tramoRetorno.puntos, {
                color: "#ffd166",
                weight: 3.5,
                dashArray: "8, 8",
                opacity: 0.88
            }).addTo(mapaVerificacion);
        }
    } catch (err) {
        if (err?.name === "AbortError") return;
    }
}

// =========================================================================
// RENDERIZADO PRINCIPAL DEL MAPA
// =========================================================================

export async function actualizarMapaVerificacionCliente({ mantenerZoom = false } = {}) {
    const ticketActual = ++ticketRenderMapa;
    const wrapper = asegurarContenedorMapaDOM();
    if (!wrapper) return;

    const leafletOk = await asegurarLeafletCargado();
    if (!leafletOk || ticketActual !== ticketRenderMapa) return;

    const canvas = document.getElementById("mapa-verificacion-cliente");
    if (!canvas) return;

    if (!mapaVerificacion) {
        mapaVerificacion = window.L.map(canvas, { zoomControl: true }).setView(CALI_CENTRO, 13);
        window.mapaVerificacionCliente = mapaVerificacion;

        window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: "&copy; OpenStreetMap contributors",
            maxZoom: 19
        }).addTo(mapaVerificacion);

        const tilePane = mapaVerificacion.getPane("tilePane");
        if (tilePane) {
            tilePane.style.filter = "invert(100%) hue-rotate(180deg) brightness(92%) contrast(90%)";
        }
    }

    const cOrig = estadoCliente.coordsOrigen;
    const cDest = estadoCliente.coordsDestino;

    // Pin A (Origen)
    if (esCoordValida(cOrig)) {
        const latO = Number(cOrig.lat);
        const lonO = Number(obtenerLon(cOrig));
        if (!coordsInicialesGeo.ORIGEN) {
            coordsInicialesGeo.ORIGEN = { lat: latO, lon: lonO };
        }
        if (!marcadorOrigen) {
            marcadorOrigen = window.L.marker([latO, lonO], {
                draggable: true,
                icon: crearPinIconoHTML("A", "#ffd166")
            })
                .addTo(mapaVerificacion)
                .bindPopup("📦 <b>Punto A · Recogida</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorOrigen, "ORIGEN");
        } else {
            marcadorOrigen.setLatLng([latO, lonO]);
        }
    } else if (marcadorOrigen) {
        mapaVerificacion.removeLayer(marcadorOrigen);
        marcadorOrigen = null;
    }

    // Pines intermedios (P1..Pn)
    sincronizarPinesParadasEnMapa();

    // Pin B (Entrega)
    if (esCoordValida(cDest)) {
        const latD = Number(cDest.lat);
        const lonD = Number(obtenerLon(cDest));
        if (!coordsInicialesGeo.DESTINO) {
            coordsInicialesGeo.DESTINO = { lat: latD, lon: lonD };
        }
        if (!marcadorDestino) {
            marcadorDestino = window.L.marker([latD, lonD], {
                draggable: true,
                icon: crearPinIconoHTML("B", "#00ff88")
            })
                .addTo(mapaVerificacion)
                .bindPopup("🏁 <b>Punto B · Entrega</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorDestino, "DESTINO");
        } else {
            marcadorDestino.setLatLng([latD, lonD]);
        }
    } else if (marcadorDestino) {
        mapaVerificacion.removeLayer(marcadorDestino);
        marcadorDestino = null;
    }

    // Construir secuencia ordenada: A -> P1 -> P2 -> ... -> B
    const secuenciaIda = [];
    if (esCoordValida(cOrig)) secuenciaIda.push({ lat: Number(cOrig.lat), lon: Number(obtenerLon(cOrig)) });
    obtenerParadasLista().forEach((p) => {
        if (esCoordValida(p)) secuenciaIda.push({ lat: Number(p.lat), lon: Number(obtenerLon(p)) });
    });
    if (esCoordValida(cDest)) secuenciaIda.push({ lat: Number(cDest.lat), lon: Number(obtenerLon(cDest)) });

    const incluyeRetorno = obtenerEstadoRetornoActivo();
    const labelEstado = document.getElementById("estado-mapa-verificacion");

    if (secuenciaIda.length >= 2) {
        await trazarPolilineaOSRM(secuenciaIda, incluyeRetorno, ticketActual);
        if (ticketActual !== ticketRenderMapa) return;
        if (labelEstado) {
            const numParadas = obtenerParadasLista().filter((p) => esCoordValida(p)).length;
            const txtRetorno = incluyeRetorno ? " + Retorno a A" : "";
            labelEstado.textContent = `✅ Ruta trazada (${numParadas} parada(s)${txtRetorno}) · Arrastra cualquier pin para ajustar`;
            labelEstado.style.color = "#00ff88";
        }
    } else {
        estadoCliente.distanciaOsrmKm = null;
        if (polilineaTrayecto) {
            mapaVerificacion.removeLayer(polilineaTrayecto);
            polilineaTrayecto = null;
        }
        if (polilineaRetorno) {
            mapaVerificacion.removeLayer(polilineaRetorno);
            polilineaRetorno = null;
        }
        if (labelEstado) {
            labelEstado.textContent = "🗺️ Toca un pin para acercar al cruce o arrastra para ajustar";
            labelEstado.style.color = "#ffd166";
        }
    }

    if (!mantenerZoom) encuadrarTodosLosPines();
    renderizarPanelConfirmacion();
    setTimeout(() => mapaVerificacion && mapaVerificacion.invalidateSize(), 150);
}

// =========================================================================
// SINCRONIZACIÓN DE DIRECCIONES (A, B Y PARADAS)
// =========================================================================

async function resolverTextoACoords(inputEl, textoDir, logEl) {
    const matchCoords = String(textoDir || "").match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
    if (matchCoords) {
        const lat = Number(parseFloat(matchCoords[1]).toFixed(6));
        const lon = Number(parseFloat(matchCoords[2]).toFixed(6));
        if (Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) {
            return { lat, lon, lng: lon };
        }
    }

    const estructura = inputEl ? obtenerEstructuraDesdeInput(inputEl) : null;
    const res = await geocodificarDireccionEstructuradaCali(estructura, textoDir);
    if (res) {
        if (logEl) {
            logEl.textContent = `🌿 Ubicado (${res.fuente}): ${res.queryUsada}`;
            logEl.style.color = "var(--chlorophyll, #00ff88)";
        }
        return { lat: res.lat, lon: res.lon, lng: res.lon };
    }
    return null;
}

export async function sincronizarParadasConMapa(forzar = false) {
    const paradas = obtenerParadasLista();
    for (const parada of paradas) {
        if (!parada.direccion?.trim()) continue;
        if (!forzar && esCoordValida(parada)) continue;

        const logEl = document.getElementById(`geo-log-${parada.id}`);
        if (logEl) {
            logEl.textContent = "🧭 Ubicando esquina exacta de la parada...";
            logEl.style.color = "var(--solar-amber, #ffd166)";
        }

        const res = await geocodificarDireccionEstructuradaCali(
            parada.estructura || null,
            parada.direccion
        );

        if (res) {
            parada.lat = Number(res.lat);
            parada.lon = Number(res.lon);
            parada.lng = Number(res.lon);
            parada.latInicial = parada.lat;
            parada.lonInicial = parada.lon;
            parada.ajusteMetros = 0;
            parada.verificado = false;
            estadoGuardadoParada.delete(parada.id);
            if (logEl) {
                logEl.textContent = `🌿 Ubicada (${res.fuente}): ${res.queryUsada}`;
                logEl.style.color = "var(--chlorophyll, #00ff88)";
            }
        } else if (logEl) {
            logEl.textContent = "⚠️ Cruce no hallado; ajusta manualmente el pin de la parada.";
            logEl.style.color = "var(--danger-coral, #ff6b6b)";
        }
    }
}

export async function sincronizarDireccionesConMapa(forzar = false) {
    const inputOrig = document.getElementById("comun-origen");
    const inputDest = document.getElementById("comun-destino");
    const dirOrigen = inputOrig?.value.trim() || "";
    const dirDestino = inputDest?.value.trim() || "";
    const logOrig = document.getElementById("geo-log-origen");
    const logDest = document.getElementById("geo-log-destino");

    if (!dirOrigen) {
        estadoCliente.coordsOrigen = null;
        coordsInicialesGeo.ORIGEN = null;
        confirmacionPuntos.ORIGEN = false;
        estadoGuardadoPin.ORIGEN = "";
    } else if (forzar || !esCoordValida(estadoCliente.coordsOrigen)) {
        if (forzar) estadoCliente.coordsOrigen = null;
        estadoGuardadoPin.ORIGEN = "";
        confirmacionPuntos.ORIGEN = false;
        if (logOrig) {
            logOrig.textContent = "🧭 Ubicando esquina exacta de recogida...";
            logOrig.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsOrig = await resolverTextoACoords(inputOrig, dirOrigen, logOrig);
        if (coordsOrig) {
            estadoCliente.coordsOrigen = coordsOrig;
            coordsInicialesGeo.ORIGEN = { ...coordsOrig };
        } else {
            coordsInicialesGeo.ORIGEN = null;
            if (logOrig) {
                logOrig.textContent = "⚠️ Cruce no hallado; arrastra el pin A manualmente en el mapa.";
                logOrig.style.color = "var(--danger-coral, #ff6b6b)";
            }
        }
    }

    if (!dirDestino) {
        estadoCliente.coordsDestino = null;
        coordsInicialesGeo.DESTINO = null;
        confirmacionPuntos.DESTINO = false;
        estadoGuardadoPin.DESTINO = "";
    } else if (forzar || !esCoordValida(estadoCliente.coordsDestino)) {
        if (forzar) estadoCliente.coordsDestino = null;
        estadoGuardadoPin.DESTINO = "";
        confirmacionPuntos.DESTINO = false;
        if (logDest) {
            logDest.textContent = "🧭 Ubicando esquina exacta de entrega...";
            logDest.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsDest = await resolverTextoACoords(inputDest, dirDestino, logDest);
        if (coordsDest) {
            estadoCliente.coordsDestino = coordsDest;
            coordsInicialesGeo.DESTINO = { ...coordsDest };
        } else {
            coordsInicialesGeo.DESTINO = null;
            if (logDest) {
                logDest.textContent = "⚠️ Cruce no hallado; arrastra el pin B manualmente en el mapa.";
                logDest.style.color = "var(--danger-coral, #ff6b6b)";
            }
        }
    }

    await sincronizarParadasConMapa(forzar);
    await actualizarMapaVerificacionCliente();
    if (typeof callbackTarifa === "function") callbackTarifa();
}

// =========================================================================
// CONECTORES DE UI: RETORNO E INVOCACIÓN DESDE + AÑADIR PARADA
// =========================================================================

export function vincularCheckboxRetornoMapa() {
    const chkRetorno = obtenerCheckboxRetornoDOM();
    if (!chkRetorno || chkRetorno.dataset.mapaRetornoBound === "1") return;
    chkRetorno.dataset.mapaRetornoBound = "1";

    estadoCliente.incluirRetorno = Boolean(chkRetorno.checked);

    chkRetorno.addEventListener("change", async () => {
        estadoCliente.incluirRetorno = Boolean(chkRetorno.checked);
        estadoCliente.distanciaOsrmKm = null;
        await actualizarMapaVerificacionCliente({ mantenerZoom: false });
        if (typeof callbackTarifa === "function") callbackTarifa();
    });
}

export function inicializarMapaVerificacionCliente(onCambioCoordenadas) {
    callbackTarifa = onCambioCoordenadas;
    asegurarContenedorMapaDOM();
    vincularCheckboxRetornoMapa();

    const inputOrig = document.getElementById("comun-origen");
    const inputDest = document.getElementById("comun-destino");

    if (inputOrig && inputOrig.dataset.mapaBound !== "1") {
        inputOrig.dataset.mapaBound = "1";
        inputOrig.addEventListener("change", () => {
            estadoCliente.coordsOrigen = null;
            estadoCliente.distanciaOsrmKm = null;
            sincronizarDireccionesConMapa(true);
        });
    }

    if (inputDest && inputDest.dataset.mapaBound !== "1") {
        inputDest.dataset.mapaBound = "1";
        inputDest.addEventListener("change", () => {
            estadoCliente.coordsDestino = null;
            estadoCliente.distanciaOsrmKm = null;
            sincronizarDireccionesConMapa(true);
        });
    }

    if (inputOrig?.value.trim() || inputDest?.value.trim() || obtenerParadasLista().length > 0) {
        sincronizarDireccionesConMapa(false);
    } else {
        actualizarMapaVerificacionCliente();
    }
}

if (typeof window !== "undefined") {
    window.actualizarMapaVerificacionCliente = actualizarMapaVerificacionCliente;
    window.sincronizarDireccionesConMapa = sincronizarDireccionesConMapa;
    window.validarRutaCompletaMapa = validarRutaCompletaMapa;
}