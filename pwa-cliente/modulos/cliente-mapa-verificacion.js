/**
 * PROTOCOLO MACONDO SOLAR - MAPA DE VERIFICACIÓN CIUDADANA Y AJUSTE TERRITORIAL
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-mapa-verificacion.js
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerEstructuraDesdeInput,
    geocodificarDireccionEstructuradaCali
} from "./cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "./cliente-geocode-db.js";
import { calcularDistanciaHaversineKm } from "./cliente-tarifas-gps.js";

const CALI_CENTRO = [3.4372, -76.5225];
const ZOOM_CRUCE_EXACTO = 18;

let mapaVerificacion = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let polilineaTrayecto = null;
let callbackTarifa = null;
let controladorOsrmActivo = null;
let ticketRenderMapa = 0;

const coordsInicialesGeo = { ORIGEN: null, DESTINO: null };
const confirmacionPuntos = { ORIGEN: false, DESTINO: false };
const estadoGuardadoPin = { ORIGEN: "", DESTINO: "" };

function calcularDistanciaMetros(a, b) {
    if (!a || !b) return 0;
    const R = 6371000;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLon = ((b.lon - a.lon) * Math.PI) / 180;
    const lat1 = (a.lat * Math.PI) / 180;
    const lat2 = (b.lat * Math.PI) / 180;
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

function sincronizarSelectorDistanciaDesdePines(distanciaKmReal) {
    const distKm = Number(distanciaKmReal);
    if (!Number.isFinite(distKm) || distKm <= 0) return;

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

    const resumenPaso3 = document.getElementById("resumen-paso-3");
    if (resumenPaso3) {
        resumenPaso3.textContent = `Ruta calculada: ~${distKm.toFixed(1)} km · Cali`;
    }
}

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

async function asegurarLeafletCargado() {
    if (window.L) return true;

    if (!document.getElementById("leaflet-css-cdn")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-cdn";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
    }

    return new Promise((resolve) => {
        if (window.L) return resolve(true);
        const script = document.createElement("script");
        script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
        script.onload = () => resolve(Boolean(window.L));
        script.onerror = () => resolve(false);
        document.head.appendChild(script);
    });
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

    const grupoPadre = destinoInput.closest(".form-group, .campo-grupo, div") || destinoInput.parentElement;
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
        <div id="mapa-verificacion-cliente" style="width:100%; height:230px; z-index:1;"></div>
    `;

    grupoPadre.insertAdjacentElement("afterend", wrapper);

    document.getElementById("btn-forzar-geocoding-mapa")?.addEventListener("click", () => {
        sincronizarDireccionesConMapa(true);
    });

    return wrapper;
}

function crearPinIconoHTML(letra, colorHex) {
    return window.L.divIcon({
        className: "pin-macondo-cliente",
        html: `<div style="background:${colorHex}; color:#0b0f0e; font-weight:800; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; border:2px solid #ffffff; box-shadow:0 2px 10px rgba(0,0,0,0.7); font-size:13px; cursor:grab;">${letra}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

function enfocarCruceEnMapa(tipoPunto) {
    const coords = tipoPunto === "ORIGEN" ? estadoCliente.coordsOrigen : estadoCliente.coordsDestino;
    if (!mapaVerificacion || !coords) return;

    mapaVerificacion.flyTo([coords.lat, coords.lon], ZOOM_CRUCE_EXACTO, {
        animate: true,
        duration: 0.6
    });

    const marcador = tipoPunto === "ORIGEN" ? marcadorOrigen : marcadorDestino;
    if (marcador) marcador.openPopup();
}

function encuadrarAmbosPines() {
    if (!mapaVerificacion) return;
    const bounds = [];
    if (estadoCliente.coordsOrigen) bounds.push([estadoCliente.coordsOrigen.lat, estadoCliente.coordsOrigen.lon]);
    if (estadoCliente.coordsDestino) bounds.push([estadoCliente.coordsDestino.lat, estadoCliente.coordsDestino.lon]);

    if (bounds.length === 2) {
        mapaVerificacion.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
    } else if (bounds.length === 1) {
        mapaVerificacion.setView(bounds[0], 16);
    }
}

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
    const cA = estadoCliente.coordsOrigen;
    const cB = estadoCliente.coordsDestino;

    const deltaA = cA && coordsInicialesGeo.ORIGEN ? calcularDistanciaMetros(coordsInicialesGeo.ORIGEN, cA) : 0;
    const deltaB = cB && coordsInicialesGeo.DESTINO ? calcularDistanciaMetros(coordsInicialesGeo.DESTINO, cB) : 0;

    contenedor.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:10px; font-size:0.78rem;">
            <label style="display:flex; align-items:flex-start; gap:8px; background:#0d231c; border:1px solid ${confirmacionPuntos.ORIGEN ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px; cursor:pointer;">
                <input type="checkbox" id="chk-confirmar-pin-a" ${confirmacionPuntos.ORIGEN ? "checked" : ""} ${!cA ? "disabled" : ""} style="margin-top:2px;" />
                <span style="flex:1;">
                    <strong style="color:#ffd166;">Pin A (Origen):</strong> ${dirA}<br>
                    <small style="color:#8faea2;">
                        ${cA ? `(${cA.lat}, ${cA.lon}) · Ajuste: ${deltaA} m` : "Pendiente por ubicar"}
                        ${estadoGuardadoPin.ORIGEN ? ` · ${estadoGuardadoPin.ORIGEN}` : ""}
                    </small>
                </span>
            </label>

            <label style="display:flex; align-items:flex-start; gap:8px; background:#0d231c; border:1px solid ${confirmacionPuntos.DESTINO ? "#00ff88" : "#24473a"}; padding:8px 10px; border-radius:8px; cursor:pointer;">
                <input type="checkbox" id="chk-confirmar-pin-b" ${confirmacionPuntos.DESTINO ? "checked" : ""} ${!cB ? "disabled" : ""} style="margin-top:2px;" />
                <span style="flex:1;">
                    <strong style="color:#00ff88;">Pin B (Entrega):</strong> ${dirB}<br>
                    <small style="color:#8faea2;">
                        ${cB ? `(${cB.lat}, ${cB.lon}) · Ajuste: ${deltaB} m` : "Pendiente por ubicar"}
                        ${estadoGuardadoPin.DESTINO ? ` · ${estadoGuardadoPin.DESTINO}` : ""}
                    </small>
                </span>
            </label>

            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" id="btn-zoom-cruce-a" style="flex:1; padding:6px 4px; border-radius:6px; border:1px solid #ffd166; background:transparent; color:#ffd166; font-size:0.74rem; cursor:pointer;" ${!cA ? "disabled" : ""}>🔍 Cruce A</button>
                <button type="button" id="btn-zoom-cruce-b" style="flex:1; padding:6px 4px; border-radius:6px; border:1px solid #00ff88; background:transparent; color:#00ff88; font-size:0.74rem; cursor:pointer;" ${!cB ? "disabled" : ""}>🔍 Cruce B</button>
                <button type="button" id="btn-ver-ruta-ab" style="flex:1; padding:6px 4px; border-radius:6px; border:1px solid #4cc9f0; background:transparent; color:#4cc9f0; font-size:0.74rem; cursor:pointer;">🗺️ Ver A ↔ B</button>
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
    document.getElementById("btn-zoom-cruce-a")?.addEventListener("click", () => enfocarCruceEnMapa("ORIGEN"));
    document.getElementById("btn-zoom-cruce-b")?.addEventListener("click", () => enfocarCruceEnMapa("DESTINO"));
    document.getElementById("btn-ver-ruta-ab")?.addEventListener("click", encuadrarAmbosPines);

    actualizarEstadoBotonConfirmar();
}

function actualizarEstadoBotonConfirmar() {
    const btn = document.getElementById("btn-confirmar-pines-cotizar");
    if (!btn) return;
    const listo = confirmacionPuntos.ORIGEN && confirmacionPuntos.DESTINO;
    btn.disabled = !listo;
    btn.style.opacity = listo ? "1" : "0.55";
}

function vincularEventosMarcador(marcador, tipoPunto) {
    marcador.on("click", () => {
        enfocarCruceEnMapa(tipoPunto);
    });

    marcador.on("dragend", (e) => {
        const pos = e.target.getLatLng();
        const latFixed = Number(pos.lat.toFixed(6));
        const lonFixed = Number(pos.lng.toFixed(6));

        if (tipoPunto === "ORIGEN") {
            estadoCliente.coordsOrigen = { lat: latFixed, lon: lonFixed };
            confirmacionPuntos.ORIGEN = true;
        } else {
            estadoCliente.coordsDestino = { lat: latFixed, lon: lonFixed };
            confirmacionPuntos.DESTINO = true;
        }

        persistirAjustePinFirebase(tipoPunto, latFixed, lonFixed);
        actualizarMapaVerificacionCliente({ mantenerZoom: true });
        if (typeof callbackTarifa === "function") callbackTarifa();
    });
}

async function trazarPolilineaOSRM(coordsA, coordsB, ticketActual) {
    if (!mapaVerificacion || !window.L) return;

    if (controladorOsrmActivo) {
        controladorOsrmActivo.abort();
    }
    controladorOsrmActivo = new AbortController();

    let puntosRuta = [
        [coordsA.lat, coordsA.lon],
        [coordsB.lat, coordsB.lon]
    ];
    let distanciaKm = calcularDistanciaHaversineKm(coordsA, coordsB);

    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsA.lon},${coordsA.lat};${coordsB.lon},${coordsB.lat}?overview=full&geometries=geojson`;
        const resp = await fetch(url, { signal: controladorOsrmActivo.signal });
        if (resp.ok) {
            const json = await resp.json();
            const ruta0 = json.routes?.[0];
            const coordsGeo = ruta0?.geometry?.coordinates;
            if (Array.isArray(coordsGeo) && coordsGeo.length > 1) {
                puntosRuta = coordsGeo.map(([lon, lat]) => [lat, lon]);
            }
            if (Number.isFinite(Number(ruta0?.distance)) && ruta0.distance > 0) {
                distanciaKm = Number((ruta0.distance / 1000).toFixed(1));
            }
        }
    } catch (err) {
        if (err?.name === "AbortError") return;
    }

    if (ticketActual !== ticketRenderMapa || !mapaVerificacion) return;

    sincronizarSelectorDistanciaDesdePines(distanciaKm);

    if (polilineaTrayecto) {
        mapaVerificacion.removeLayer(polilineaTrayecto);
        polilineaTrayecto = null;
    }

    polilineaTrayecto = window.L.polyline(puntosRuta, {
        color: "#00ff88",
        weight: 4,
        opacity: 0.85
    }).addTo(mapaVerificacion);
}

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

    if (cOrig && typeof cOrig.lat === "number" && typeof cOrig.lon === "number") {
        if (!coordsInicialesGeo.ORIGEN) coordsInicialesGeo.ORIGEN = { lat: cOrig.lat, lon: cOrig.lon };

        if (!marcadorOrigen) {
            marcadorOrigen = window.L.marker([cOrig.lat, cOrig.lon], {
                draggable: true,
                icon: crearPinIconoHTML("A", "#ffd166")
            })
                .addTo(mapaVerificacion)
                .bindPopup("📦 <b>Punto A · Recogida</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorOrigen, "ORIGEN");
        } else {
            marcadorOrigen.setLatLng([cOrig.lat, cOrig.lon]);
        }
    } else if (marcadorOrigen) {
        mapaVerificacion.removeLayer(marcadorOrigen);
        marcadorOrigen = null;
    }

    if (cDest && typeof cDest.lat === "number" && typeof cDest.lon === "number") {
        if (!coordsInicialesGeo.DESTINO) coordsInicialesGeo.DESTINO = { lat: cDest.lat, lon: cDest.lon };

        if (!marcadorDestino) {
            marcadorDestino = window.L.marker([cDest.lat, cDest.lon], {
                draggable: true,
                icon: crearPinIconoHTML("B", "#00ff88")
            })
                .addTo(mapaVerificacion)
                .bindPopup("🏁 <b>Punto B · Entrega</b><br>Arrastra hasta la esquina exacta");
            vincularEventosMarcador(marcadorDestino, "DESTINO");
        } else {
            marcadorDestino.setLatLng([cDest.lat, cDest.lon]);
        }
    } else if (marcadorDestino) {
        mapaVerificacion.removeLayer(marcadorDestino);
        marcadorDestino = null;
    }

    if (cOrig && cDest) {
        await trazarPolilineaOSRM(cOrig, cDest, ticketActual);
        const labelEstado = document.getElementById("estado-mapa-verificacion");
        if (labelEstado) {
            labelEstado.textContent = "✅ Ruta trazada · Toca un pin para zoom al cruce o arrastra para ajustar";
            labelEstado.style.color = "#00ff88";
        }
    } else if (polilineaTrayecto) {
        mapaVerificacion.removeLayer(polilineaTrayecto);
        polilineaTrayecto = null;
    }

    if (!mantenerZoom) encuadrarAmbosPines();
    renderizarPanelConfirmacion();
    setTimeout(() => mapaVerificacion && mapaVerificacion.invalidateSize(), 150);
}

export async function sincronizarDireccionesConMapa(forzar = false) {
    const inputOrig = document.getElementById("comun-origen");
    const inputDest = document.getElementById("comun-destino");
    const dirOrigen = inputOrig?.value.trim() || "";
    const dirDestino = inputDest?.value.trim() || "";
    const logOrig = document.getElementById("geo-log-origen");
    const logDest = document.getElementById("geo-log-destino");

    const resolverCampo = async (inputEl, textoDir, logEl) => {
        const matchCoords = textoDir.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
        if (matchCoords) {
            const lat = Number(parseFloat(matchCoords[1]).toFixed(6));
            const lon = Number(parseFloat(matchCoords[2]).toFixed(6));
            if (Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) {
                return { lat, lon };
            }
        }

        const estructura = obtenerEstructuraDesdeInput(inputEl);
        const res = await geocodificarDireccionEstructuradaCali(estructura, textoDir);
        if (res) {
            if (logEl) {
                logEl.textContent = `🌿 Ubicado (${res.fuente}): ${res.queryUsada}`;
                logEl.style.color = "var(--chlorophyll, #00ff88)";
            }
            return { lat: res.lat, lon: res.lon };
        }
        return null;
    };

    if (dirOrigen && (forzar || !estadoCliente.coordsOrigen)) {
        if (forzar) estadoCliente.coordsOrigen = null;
        estadoGuardadoPin.ORIGEN = "";
        confirmacionPuntos.ORIGEN = false;
        if (logOrig) {
            logOrig.textContent = "🧭 Ubicando esquina exacta de recogida...";
            logOrig.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsOrig = await resolverCampo(inputOrig, dirOrigen, logOrig);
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

    if (dirDestino && (forzar || !estadoCliente.coordsDestino)) {
        if (forzar) estadoCliente.coordsDestino = null;
        estadoGuardadoPin.DESTINO = "";
        confirmacionPuntos.DESTINO = false;
        if (logDest) {
            logDest.textContent = "🧭 Ubicando esquina exacta de entrega...";
            logDest.style.color = "var(--solar-amber, #ffd166)";
        }
        const coordsDest = await resolverCampo(inputDest, dirDestino, logDest);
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

    await actualizarMapaVerificacionCliente();
    if (typeof callbackTarifa === "function") callbackTarifa();
}

export function inicializarMapaVerificacionCliente(onCambioCoordenadas) {
    callbackTarifa = onCambioCoordenadas;
    asegurarContenedorMapaDOM();

    const inputOrig = document.getElementById("comun-origen");
    const inputDest = document.getElementById("comun-destino");

    if (inputOrig) {
        inputOrig.addEventListener("change", () => {
            estadoCliente.coordsOrigen = null;
            sincronizarDireccionesConMapa(true);
        });
    }

    if (inputDest) {
        inputDest.addEventListener("change", () => {
            estadoCliente.coordsDestino = null;
            sincronizarDireccionesConMapa(true);
        });
    }

    if (inputOrig?.value.trim()) {
        sincronizarDireccionesConMapa(false);
    } else {
        actualizarMapaVerificacionCliente();
    }
}