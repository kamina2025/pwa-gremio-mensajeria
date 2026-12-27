/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR DEL MAPA DE VERIFICACIÓN CIUDADANA
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-mapa-verificacion.js
 * Soporta: Origen (A) -> Paradas intermedias (P1..Pn) -> Destino (B) -> Retorno opcional (A)
 * Incluye HUD flotante en el lienzo para confirmar y revisar pines con menos clics.
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerEstructuraDesdeInput,
    geocodificarDireccionEstructuradaCali
} from "./cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "./cliente-geocode-db.js";
import { escaparHTML } from "./cliente-dom-utils.js";
import { SolarpunkMap } from "./solarpunk-map-icons.js";
import {
    CALI_CENTRO,
    ZOOM_CRUCE_EXACTO,
    estadoMapaVerif,
    obtenerLon,
    esCoordValida,
    calcularDistanciaMetros,
    obtenerParadasLista,
    obtenerCheckboxRetornoDOM,
    obtenerEstadoRetornoActivo,
    validarRutaCompletaMapa,
    limpiarRegistrosEstadoMapa
} from "./mapa-verificacion/mapa-verif-estado.js";
import {
    asegurarLeafletCargado,
    abortarConsultaOsrmActiva,
    trazarRutaOsrmEnMapa
} from "./mapa-verificacion/mapa-verif-osrm.js";
import { renderizarPanelConfirmacion } from "./mapa-verificacion/mapa-verif-panel.js";

export { validarRutaCompletaMapa };

let mapaVerificacion = null;
let marcadorOrigen = null;
let marcadorDestino = null;
const marcadoresParadas = new Map();
let capasRuta = { trayecto: null, retorno: null };
let callbackTarifa = null;
let ticketRenderMapa = 0;

function removerCapaSegura(capa) {
    if (!mapaVerificacion || !capa) return;
    if (Array.isArray(capa)) {
        capa.forEach(removerCapaSegura);
        return;
    }
    try {
        if (typeof mapaVerificacion.removeLayer === "function") {
            mapaVerificacion.removeLayer(capa);
        } else if (typeof capa.remove === "function") {
            capa.remove();
        }
    } catch {
        // Capa ya removida
    }
}

function limpiarObjetoCapas(capas) {
    if (!mapaVerificacion || !capas) return;
    Object.values(capas).forEach(removerCapaSegura);
}

function limpiarCapasRuta(capas = capasRuta) {
    if (!mapaVerificacion) return;
    limpiarObjetoCapas(capas);

    // Barrido defensivo: elimina cualquier L.Polyline huérfana (ej. capas dobles de ruta animada)
    if (window.L && typeof mapaVerificacion.eachLayer === "function") {
        const aEliminar = [];
        mapaVerificacion.eachLayer((layer) => {
            const esPolilinea =
                layer instanceof window.L.Polyline && !(layer instanceof window.L.Polygon);
            if (esPolilinea) {
                aEliminar.push(layer);
            }
        });
        aEliminar.forEach(removerCapaSegura);
    }

    if (capas === capasRuta) {
        capasRuta = { trayecto: null, retorno: null };
    }
}

function obtenerIconoParada(num, verificado) {
    if (SolarpunkMap && typeof SolarpunkMap.iconoParada === "function") {
        return SolarpunkMap.iconoParada(num);
    }
    return window.L.divIcon({
        className: "pin-macondo-cliente",
        html: `<div style="background:${verificado ? "#00ff88" : "#38bdf8"}; color:#0b0f0e; font-weight:800; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; border:2px solid #ffffff; box-shadow:0 2px 10px rgba(0,0,0,0.7); font-size:12px; cursor:grab;">${escaparHTML(String(num))}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

// =========================================================================
// HUD FLOTANTE DENTRO DEL MAPA (REDUCE SCROLL Y FATIGA DE CLICS)
// =========================================================================

function asegurarHudFlotanteMapa() {
    const canvas = document.getElementById("mapa-verificacion-cliente");
    if (!canvas) return null;

    if (getComputedStyle(canvas).position === "static") {
        canvas.style.position = "relative";
    }

    let hud = document.getElementById("hud-flotante-mapa-solarpunk");
    if (hud) return hud;

    hud = document.createElement("div");
    hud.id = "hud-flotante-mapa-solarpunk";
    hud.className = "hud-mapa-solarpunk";
    hud.innerHTML = `
        <button type="button" id="hud-btn-encuadrar" class="hud-chip-btn" title="Ver toda la ruta">
            🗺️
        </button>
        <button type="button" id="hud-btn-siguiente" class="hud-chip-btn hud-chip-warn" style="display:none;">
            🎯 Siguiente
        </button>
        <button type="button" id="hud-btn-confirmar-todo" class="hud-chip-btn hud-chip-primary">
            ✓ Confirmar todo
        </button>
    `;

    if (window.L?.DomEvent) {
        window.L.DomEvent.disableClickPropagation(hud);
        window.L.DomEvent.disableScrollPropagation(hud);
    }

    canvas.appendChild(hud);

    hud.querySelector("#hud-btn-encuadrar")?.addEventListener("click", () => {
        encuadrarTodosLosPines();
    });

    hud.querySelector("#hud-btn-siguiente")?.addEventListener("click", () => {
        enfocarSiguientePinPendiente();
    });

    hud.querySelector("#hud-btn-confirmar-todo")?.addEventListener("click", () => {
        confirmarTodosLosPinesEnUnClic();
    });

    return hud;
}

function obtenerPendientesVerificacion() {
    const pendientes = [];
    if (esCoordValida(estadoCliente.coordsOrigen) && !estadoMapaVerif.confirmacionPuntos.ORIGEN) {
        pendientes.push({ tipo: "ORIGEN", id: null, label: "Pin A" });
    }
    obtenerParadasLista().forEach((p, idx) => {
        if (esCoordValida(p) && !p.verificado) {
            pendientes.push({ tipo: "PARADA", id: p.id, label: `P${idx + 1}` });
        }
    });
    if (esCoordValida(estadoCliente.coordsDestino) && !estadoMapaVerif.confirmacionPuntos.DESTINO) {
        pendientes.push({ tipo: "DESTINO", id: null, label: "Pin B" });
    }
    return pendientes;
}

function enfocarSiguientePinPendiente() {
    const pendientes = obtenerPendientesVerificacion();
    if (pendientes.length === 0) {
        encuadrarTodosLosPines();
        return;
    }
    const sig = pendientes[0];
    enfocarCruceEnMapa(sig.tipo, sig.id);
}

function confirmarTodosLosPinesEnUnClic() {
    if (esCoordValida(estadoCliente.coordsOrigen)) {
        estadoMapaVerif.confirmacionPuntos.ORIGEN = true;
    }
    if (esCoordValida(estadoCliente.coordsDestino)) {
        estadoMapaVerif.confirmacionPuntos.DESTINO = true;
    }
    obtenerParadasLista().forEach((p, idx) => {
        if (esCoordValida(p)) {
            p.verificado = true;
            const marker = marcadoresParadas.get(p.id);
            if (marker && window.L) {
                marker.setIcon(obtenerIconoParada(idx + 1, true));
            }
        }
    });

    encuadrarTodosLosPines();
    invocarRenderPanel();
}

function actualizarHudFlotanteMapa() {
    const hud = asegurarHudFlotanteMapa();
    if (!hud) return;

    const totalValidos =
        (esCoordValida(estadoCliente.coordsOrigen) ? 1 : 0) +
        (esCoordValida(estadoCliente.coordsDestino) ? 1 : 0) +
        obtenerParadasLista().filter((p) => esCoordValida(p)).length;

    const pendientes = obtenerPendientesVerificacion();
    const btnSig = hud.querySelector("#hud-btn-siguiente");
    const btnTodo = hud.querySelector("#hud-btn-confirmar-todo");

    if (totalValidos === 0) {
        hud.style.display = "none";
        return;
    }
    hud.style.display = "flex";

    if (btnSig) {
        if (pendientes.length > 0) {
            btnSig.style.display = "inline-flex";
            btnSig.textContent = `🎯 Revisar ${pendientes[0].label}`;
        } else {
            btnSig.style.display = "none";
        }
    }

    if (btnTodo) {
        if (pendientes.length === 0) {
            btnTodo.textContent = `✅ Ruta lista (${totalValidos}/${totalValidos})`;
            btnTodo.classList.add("is-confirmado");
        } else {
            btnTodo.textContent = `✓ Confirmar (${pendientes.length} pend.)`;
            btnTodo.classList.remove("is-confirmado");
        }
    }
}

// =========================================================================
// PANEL INFERIOR Y CONTENEDOR DOM
// =========================================================================

function invocarRenderPanel() {
    renderizarPanelConfirmacion({
        onEnfocarCruce: enfocarCruceEnMapa,
        onEncuadrarTodos: encuadrarTodosLosPines,
        onToggleParada: (paradaId, verificado) => {
            const paradas = obtenerParadasLista();
            const idx = paradas.findIndex((item) => item.id === paradaId);
            if (idx === -1) return;
            const p = paradas[idx];
            p.verificado = verificado;
            const marker = marcadoresParadas.get(p.id);
            if (marker && window.L) {
                marker.setIcon(obtenerIconoParada(idx + 1, p.verificado));
            }
            actualizarHudFlotanteMapa();
        }
    });
    actualizarHudFlotanteMapa();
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

// =========================================================================
// CÁMARA Y PERSISTENCIA EN FIREBASE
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

async function persistirAjustePinFirebase(tipoPunto, latFixed, lonFixed) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const logId = tipoPunto === "ORIGEN" ? "geo-log-origen" : "geo-log-destino";
    const inputEl = document.getElementById(inputId);
    const logEl = document.getElementById(logId);
    const direccion = inputEl?.value?.trim();

    if (!direccion) {
        estadoMapaVerif.estadoGuardadoPin[tipoPunto] = "⚠️ Falta texto de dirección";
        invocarRenderPanel();
        return false;
    }

    estadoMapaVerif.estadoGuardadoPin[tipoPunto] = "☁️ Guardando en Firebase...";
    invocarRenderPanel();

    const okFirebase = await registrarCoordenadaVerificada({
        direccion,
        estructura: obtenerEstructuraDesdeInput(inputEl) || {},
        lat: latFixed,
        lng: lonFixed,
        fuente: "PIN_CLIENTE"
    });

    estadoMapaVerif.estadoGuardadoPin[tipoPunto] = okFirebase
        ? "✅ Guardado en Firebase"
        : "💾 Guardado local (sin red)";

    if (logEl) {
        logEl.textContent = okFirebase
            ? `✅ Pin ${tipoPunto === "ORIGEN" ? "A" : "B"} guardado en Firebase (${latFixed}, ${lonFixed})`
            : `📍 Pin ${tipoPunto === "ORIGEN" ? "A" : "B"} ajustado en caché local (${latFixed}, ${lonFixed})`;
        logEl.style.color = okFirebase
            ? "var(--chlorophyll, #00ff88)"
            : "var(--solar-amber, #ffd166)";
    }

    invocarRenderPanel();
    return okFirebase;
}

async function persistirAjusteParadaFirebase(parada, numero, latFixed, lonFixed) {
    if (!parada?.direccion) {
        estadoMapaVerif.estadoGuardadoParada.set(parada.id, "⚠️ Falta texto de dirección");
        invocarRenderPanel();
        return false;
    }

    estadoMapaVerif.estadoGuardadoParada.set(parada.id, "☁️ Guardando en Firebase...");
    invocarRenderPanel();

    const okFirebase = await registrarCoordenadaVerificada({
        direccion: parada.direccion,
        estructura: parada.estructura || {},
        lat: latFixed,
        lng: lonFixed,
        fuente: "PIN_PARADA_CLIENTE"
    });

    estadoMapaVerif.estadoGuardadoParada.set(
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

    invocarRenderPanel();
    return okFirebase;
}

// =========================================================================
// EVENTOS DE MARCADORES (A, B Y PARADAS)
// =========================================================================

function vincularEventosMarcador(marcador, tipoPunto) {
    marcador.on("click", () => enfocarCruceEnMapa(tipoPunto));

    marcador.on("dragend", async (e) => {
        const pos = e.target.getLatLng();
        const latFixed = Number(pos.lat.toFixed(6));
        const lonFixed = Number(pos.lng.toFixed(6));

        if (tipoPunto === "ORIGEN") {
            estadoCliente.coordsOrigen = { lat: latFixed, lon: lonFixed, lng: lonFixed };
            estadoMapaVerif.confirmacionPuntos.ORIGEN = true;
        } else {
            estadoCliente.coordsDestino = { lat: latFixed, lon: lonFixed, lng: lonFixed };
            estadoMapaVerif.confirmacionPuntos.DESTINO = true;
        }

        estadoCliente.distanciaOsrmKm = null;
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
            estadoMapaVerif.estadoGuardadoParada.delete(id);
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
        const icono = obtenerIconoParada(num, Boolean(parada.verificado));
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
            const marker = window.L.marker([lat, lon], { draggable: true, icon: icono })
                .addTo(mapaVerificacion)
                .bindTooltip(`Parada P${num} · Arrastra para ajustar`, {
                    direction: "top",
                    className: "tooltip-solarpunk"
                })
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

                estadoCliente.distanciaOsrmKm = null;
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
// REINICIO Y RENDERIZADO PRINCIPAL
// =========================================================================

export function reiniciarEstadoMapaVerificacion() {
    ticketRenderMapa += 1;
    abortarConsultaOsrmActiva();
    limpiarRegistrosEstadoMapa();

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
        limpiarCapasRuta();
        mapaVerificacion.setView(CALI_CENTRO, 13);
    }

    const labelEstado = document.getElementById("estado-mapa-verificacion");
    if (labelEstado) {
        labelEstado.textContent = "🗺️ Toca un pin para acercar al cruce o arrastra para ajustar";
        labelEstado.style.color = "#ffd166";
    }

    actualizarHudFlotanteMapa();
}

export async function actualizarMapaVerificacionCliente({ mantenerZoom = false } = {}) {
    const ticketActual = ++ticketRenderMapa;
    abortarConsultaOsrmActiva();

    const wrapper = asegurarContenedorMapaDOM();
    if (!wrapper) return;

    const leafletOk = await asegurarLeafletCargado();
    if (!leafletOk || ticketActual !== ticketRenderMapa) return;

    const canvas = document.getElementById("mapa-verificacion-cliente");
    if (!canvas) return;

    canvas.classList.add("mapa-solarpunk-oscuro");

    if (!mapaVerificacion) {
        mapaVerificacion = window.L.map(canvas, { zoomControl: true }).setView(CALI_CENTRO, 13);
        window.mapaVerificacionCliente = mapaVerificacion;

        window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: "&copy; OpenStreetMap contributors",
            maxZoom: 19
        }).addTo(mapaVerificacion);
    }

    // Limpia inmediatamente cualquier polilínea previa/huérfana antes de recalcular
    limpiarCapasRuta();

    const cOrig = estadoCliente.coordsOrigen;
    const cDest = estadoCliente.coordsDestino;

    // Pin A (Origen - Flor Solar)
    if (esCoordValida(cOrig)) {
        const latO = Number(cOrig.lat);
        const lonO = Number(obtenerLon(cOrig));
        if (!estadoMapaVerif.coordsInicialesGeo.ORIGEN) {
            estadoMapaVerif.coordsInicialesGeo.ORIGEN = { lat: latO, lon: lonO };
        }
        if (!marcadorOrigen) {
            marcadorOrigen = window.L.marker([latO, lonO], {
                draggable: true,
                icon: SolarpunkMap.iconoOrigenA()
            })
                .addTo(mapaVerificacion)
                .bindTooltip("Origen (A) · Arrastra para ajustar", {
                    direction: "top",
                    className: "tooltip-solarpunk"
                })
                .bindPopup("🌻 <b>Punto A · Recogida</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorOrigen, "ORIGEN");
        } else {
            marcadorOrigen.setLatLng([latO, lonO]);
        }
    } else if (marcadorOrigen) {
        mapaVerificacion.removeLayer(marcadorOrigen);
        marcadorOrigen = null;
    }

    // Pines intermedios (P1..Pn - Capullos numerados)
    sincronizarPinesParadasEnMapa();

    // Pin B (Entrega - Copa Frondosa)
    if (esCoordValida(cDest)) {
        const latD = Number(cDest.lat);
        const lonD = Number(obtenerLon(cDest));
        if (!estadoMapaVerif.coordsInicialesGeo.DESTINO) {
            estadoMapaVerif.coordsInicialesGeo.DESTINO = { lat: latD, lon: lonD };
        }
        if (!marcadorDestino) {
            marcadorDestino = window.L.marker([latD, lonD], {
                draggable: true,
                icon: SolarpunkMap.iconoDestinoB()
            })
                .addTo(mapaVerificacion)
                .bindTooltip("Entrega (B) · Arrastra para ajustar", {
                    direction: "top",
                    className: "tooltip-solarpunk"
                })
                .bindPopup("🌿 <b>Punto B · Entrega</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorDestino, "DESTINO");
        } else {
            marcadorDestino.setLatLng([latD, lonD]);
        }
    } else if (marcadorDestino) {
        mapaVerificacion.removeLayer(marcadorDestino);
        marcadorDestino = null;
    }

    // Fuente única de verdad: OSRM usa exactamente los mismos pines válidos que están dibujados
    const secuenciaIda = [];
    if (esCoordValida(cOrig)) {
        secuenciaIda.push({ lat: Number(cOrig.lat), lon: Number(obtenerLon(cOrig)) });
    }
    const paradasValidas = obtenerParadasLista().filter((p) => esCoordValida(p));
    paradasValidas.forEach((p) => {
        secuenciaIda.push({ lat: Number(p.lat), lon: Number(obtenerLon(p)) });
    });
    if (esCoordValida(cDest)) {
        secuenciaIda.push({ lat: Number(cDest.lat), lon: Number(obtenerLon(cDest)) });
    }

    const incluyeRetorno = obtenerEstadoRetornoActivo();
    const labelEstado = document.getElementById("estado-mapa-verificacion");

    if (secuenciaIda.length >= 2) {
        const nuevasCapas = await trazarRutaOsrmEnMapa({
            mapa: mapaVerificacion,
            coordsIda: secuenciaIda,
            incluyeRetorno,
            esTicketVigente: () => ticketActual === ticketRenderMapa && Boolean(mapaVerificacion),
            capasPrevias: { trayecto: null, retorno: null }
        });

        // Si mientras respondía OSRM se disparó otro render, descarta SOLO esas capas
        if (ticketActual !== ticketRenderMapa) {
            limpiarObjetoCapas(nuevasCapas);
            return;
        }

        capasRuta = nuevasCapas || { trayecto: null, retorno: null };

        if (labelEstado) {
            const numParadas = paradasValidas.length;
            const txtRetorno = incluyeRetorno ? " + Retorno a A" : "";
            labelEstado.textContent = `✅ Ruta trazada (${numParadas} parada(s)${txtRetorno}) · Arrastra cualquier pin para ajustar`;
            labelEstado.style.color = "#00ff88";
        }
    } else {
        estadoCliente.distanciaOsrmKm = null;
        limpiarCapasRuta();
        if (labelEstado) {
            labelEstado.textContent = "🗺️ Toca un pin para acercar al cruce o arrastra para ajustar";
            labelEstado.style.color = "#ffd166";
        }
    }

    if (!mantenerZoom) encuadrarTodosLosPines();
    invocarRenderPanel();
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

        if (!obtenerParadasLista().some((p) => p.id === parada.id)) continue;

        if (res) {
            parada.lat = Number(res.lat);
            parada.lon = Number(res.lon);
            parada.lng = Number(res.lon);
            parada.latInicial = parada.lat;
            parada.lonInicial = parada.lon;
            parada.ajusteMetros = 0;
            parada.verificado = false;
            estadoMapaVerif.estadoGuardadoParada.delete(parada.id);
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
        estadoMapaVerif.coordsInicialesGeo.ORIGEN = null;
        estadoMapaVerif.confirmacionPuntos.ORIGEN = false;
        estadoMapaVerif.estadoGuardadoPin.ORIGEN = "";
    } else if (forzar || !esCoordValida(estadoCliente.coordsOrigen)) {
        if (forzar) estadoCliente.coordsOrigen = null;
        estadoMapaVerif.estadoGuardadoPin.ORIGEN = "";
        estadoMapaVerif.confirmacionPuntos.ORIGEN = false;
        if (logOrig) {
            logOrig.textContent = "🧭 Ubicando esquina exacta de recogida...";
            logOrig.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsOrig = await resolverTextoACoords(inputOrig, dirOrigen, logOrig);
        if (coordsOrig) {
            estadoCliente.coordsOrigen = coordsOrig;
            estadoMapaVerif.coordsInicialesGeo.ORIGEN = { ...coordsOrig };
        } else {
            estadoMapaVerif.coordsInicialesGeo.ORIGEN = null;
            if (logOrig) {
                logOrig.textContent = "⚠️ Cruce no hallado; arrastra el pin A manualmente en el mapa.";
                logOrig.style.color = "var(--danger-coral, #ff6b6b)";
            }
        }
    }

    if (!dirDestino) {
        estadoCliente.coordsDestino = null;
        estadoMapaVerif.coordsInicialesGeo.DESTINO = null;
        estadoMapaVerif.confirmacionPuntos.DESTINO = false;
        estadoMapaVerif.estadoGuardadoPin.DESTINO = "";
    } else if (forzar || !esCoordValida(estadoCliente.coordsDestino)) {
        if (forzar) estadoCliente.coordsDestino = null;
        estadoMapaVerif.estadoGuardadoPin.DESTINO = "";
        estadoMapaVerif.confirmacionPuntos.DESTINO = false;
        if (logDest) {
            logDest.textContent = "🧭 Ubicando esquina exacta de entrega...";
            logDest.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsDest = await resolverTextoACoords(inputDest, dirDestino, logDest);
        if (coordsDest) {
            estadoCliente.coordsDestino = coordsDest;
            estadoMapaVerif.coordsInicialesGeo.DESTINO = { ...coordsDest };
        } else {
            estadoMapaVerif.coordsInicialesGeo.DESTINO = null;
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