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

const CALI_CENTRO = [3.4372, -76.5225];

let mapaVerificacion = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let polilineaTrayecto = null;
let callbackTarifa = null;
let controladorOsrmActivo = null;
let ticketRenderMapa = 0;

function persistirAjustePinLocal(tipoPunto, latFixed, lonFixed) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const inputEl = document.getElementById(inputId);
    const direccion = inputEl?.value?.trim();
    if (!direccion) return;

    registrarCoordenadaVerificada({
        direccion,
        estructura: obtenerEstructuraDesdeInput(inputEl) || {},
        lat: latFixed,
        lng: lonFixed,
        fuente: "PIN_CLIENTE"
    });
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
    // 1. Si solicitar.html ya incluye #mapa-verificacion-cliente (Paso 03), reutilizarlo sin duplicar IDs
    const mapaPreRenderizado = document.getElementById("mapa-verificacion-cliente");
    if (mapaPreRenderizado) {
        return mapaPreRenderizado.parentElement || mapaPreRenderizado;
    }

    // 2. Fallback dinámico si el parcial HTML aún no define el contenedor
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
            <span id="estado-mapa-verificacion" style="color:#ffd166;">🗺️ Verifica tus pines (arrastra si es necesario ajustar)</span>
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
        html: `<div style="background:${colorHex}; color:#0b0f0e; font-weight:800; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; border:2px solid #ffffff; box-shadow:0 2px 8px rgba(0,0,0,0.65); font-size:13px;">${letra}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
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

    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsA.lon},${coordsA.lat};${coordsB.lon},${coordsB.lat}?overview=full&geometries=geojson`;
        const resp = await fetch(url, { signal: controladorOsrmActivo.signal });
        if (resp.ok) {
            const json = await resp.json();
            const coordsGeo = json.routes?.[0]?.geometry?.coordinates;
            if (Array.isArray(coordsGeo) && coordsGeo.length > 1) {
                puntosRuta = coordsGeo.map(([lon, lat]) => [lat, lon]);
            }
        }
    } catch (err) {
        if (err?.name === "AbortError") return;
    }

    if (ticketActual !== ticketRenderMapa || !mapaVerificacion) return;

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

export async function actualizarMapaVerificacionCliente() {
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
    const bounds = [];

    if (cOrig && typeof cOrig.lat === "number" && typeof cOrig.lon === "number") {
        bounds.push([cOrig.lat, cOrig.lon]);
        if (!marcadorOrigen) {
            marcadorOrigen = window.L.marker([cOrig.lat, cOrig.lon], {
                draggable: true,
                icon: crearPinIconoHTML("A", "#ffd166")
            })
                .addTo(mapaVerificacion)
                .bindPopup("📦 Punto de Recogida (Arrastra para ajustar)");

            marcadorOrigen.on("dragend", (e) => {
                const pos = e.target.getLatLng();
                const latFixed = Number(pos.lat.toFixed(6));
                const lonFixed = Number(pos.lng.toFixed(6));

                estadoCliente.coordsOrigen = { lat: latFixed, lon: lonFixed };
                const logOrig = document.getElementById("geo-log-origen");
                if (logOrig) {
                    logOrig.textContent = `📍 Pin recogida ajustado (${latFixed}, ${lonFixed})`;
                    logOrig.style.color = "var(--chlorophyll)";
                }

                persistirAjustePinLocal("ORIGEN", latFixed, lonFixed);
                actualizarMapaVerificacionCliente();
                if (typeof callbackTarifa === "function") callbackTarifa();
            });
        } else {
            marcadorOrigen.setLatLng([cOrig.lat, cOrig.lon]);
        }
    } else if (marcadorOrigen) {
        mapaVerificacion.removeLayer(marcadorOrigen);
        marcadorOrigen = null;
    }

    if (cDest && typeof cDest.lat === "number" && typeof cDest.lon === "number") {
        bounds.push([cDest.lat, cDest.lon]);
        if (!marcadorDestino) {
            marcadorDestino = window.L.marker([cDest.lat, cDest.lon], {
                draggable: true,
                icon: crearPinIconoHTML("B", "#00ff88")
            })
                .addTo(mapaVerificacion)
                .bindPopup("🏁 Punto de Entrega (Arrastra para ajustar)");

            marcadorDestino.on("dragend", (e) => {
                const pos = e.target.getLatLng();
                const latFixed = Number(pos.lat.toFixed(6));
                const lonFixed = Number(pos.lng.toFixed(6));

                estadoCliente.coordsDestino = { lat: latFixed, lon: lonFixed };
                const logDest = document.getElementById("geo-log-destino");
                if (logDest) {
                    logDest.textContent = `📍 Pin entrega ajustado (${latFixed}, ${lonFixed})`;
                    logDest.style.color = "var(--chlorophyll)";
                }

                persistirAjustePinLocal("DESTINO", latFixed, lonFixed);
                actualizarMapaVerificacionCliente();
                if (typeof callbackTarifa === "function") callbackTarifa();
            });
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
            labelEstado.textContent = "✅ Ruta trazada · Arrastra pin A o B si deseas afinar la esquina";
            labelEstado.style.color = "#00ff88";
        }
    } else if (polilineaTrayecto) {
        mapaVerificacion.removeLayer(polilineaTrayecto);
        polilineaTrayecto = null;
    }

    if (bounds.length === 2) {
        mapaVerificacion.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
    } else if (bounds.length === 1) {
        mapaVerificacion.setView(bounds[0], 16);
    }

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
                logEl.style.color = "var(--chlorophyll)";
            }
            return { lat: res.lat, lon: res.lon };
        }
        return null;
    };

    if (dirOrigen && (forzar || !estadoCliente.coordsOrigen)) {
        if (forzar) estadoCliente.coordsOrigen = null;
        if (logOrig) {
            logOrig.textContent = "🧭 Ubicando esquina exacta de recogida...";
            logOrig.style.color = "var(--solar-amber)";
        }
        const coordsOrig = await resolverCampo(inputOrig, dirOrigen, logOrig);
        if (coordsOrig) {
            estadoCliente.coordsOrigen = coordsOrig;
        } else if (logOrig) {
            logOrig.textContent = "⚠️ Cruce no hallado; arrastra el pin A manualmente en el mapa.";
            logOrig.style.color = "var(--danger-coral)";
        }
    }

    if (dirDestino && (forzar || !estadoCliente.coordsDestino)) {
        if (forzar) estadoCliente.coordsDestino = null;
        if (logDest) {
            logDest.textContent = "🧭 Ubicando esquina exacta de entrega...";
            logDest.style.color = "var(--solar-amber)";
        }
        const coordsDest = await resolverCampo(inputDest, dirDestino, logDest);
        if (coordsDest) {
            estadoCliente.coordsDestino = coordsDest;
        } else if (logDest) {
            logDest.textContent = "⚠️ Cruce no hallado; arrastra el pin B manualmente en el mapa.";
            logDest.style.color = "var(--danger-coral)";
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