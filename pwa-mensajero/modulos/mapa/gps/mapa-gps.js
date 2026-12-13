/**
 * PROTOCOLO MACONDO - SUBSISTEMA GPS, TELEMETRÍA, GEOCERCAS Y SIMULADOR TÁCTICO
 * Ubicación: pwa-mensajero/modulos/mapa/gps/mapa-gps.js
 * Arquitectura: Leaflet / Telemetría GPS / Interpolación rAF / Geocercas Operativas ($0.00 COP)
 */

import {
    trazarRutaNavegacionInternaGPS,
    dibujarTrazadosSecuenciales,
    limpiarRutaNavegacionGPS
} from "../mapa-rutas.js";
import { obtenerCoordenadasValidasParada, esCoordenadaValida } from "../utils/mapa-coordenadas.js";
import { calcularDistanciaHaversine } from "../zonificacion/geo-utils.js";
import { obtenerUltimoEstadoNavegacion } from "../../db/indexed-store.js";

let watcherGpsId = null;
let timerReintentoInit = null;
let marcadorGpsMensajero = null;
let animacionGpsFrameId = null;
let ultimoRecalculoRutaTime = 0;
let ultimaDistanciaNotificada = Infinity;
let ultimoObjetivoId = null;
let mapaConDragListener = null;
let pausaAutoCentradoHasta = 0;

function obtenerMapaGps() {
    return (
        window.mapaMensajero || window.mapaInstancia || window.mapaVisorInstancia || window.mapaInstanciaGlobal || null
    );
}

function obtenerIdParadaNormalizado(parada) {
    if (!parada) return "";
    return String(parada.id || parada.ssc || parada.scc || parada.idParada || "").trim();
}

function vincularDeteccionArrastreUsuario(mapa) {
    if (!mapa || mapaConDragListener === mapa || typeof mapa.on !== "function") return;
    mapaConDragListener = mapa;
    mapa.on("dragstart", () => {
        pausaAutoCentradoHasta = Date.now() + 8000;
    });
}

function asegurarEstilosIndicadorGps() {
    if (typeof document === "undefined" || document.getElementById("macondo-gps-pulse-style")) return;
    const style = document.createElement("style");
    style.id = "macondo-gps-pulse-style";
    style.textContent = `
        @keyframes macondoGpsPulse {
            0% { transform: scale(0.5); opacity: 1; }
            100% { transform: scale(2.2); opacity: 0; }
        }
    `;
    document.head.appendChild(style);
}

function crearHTMLIndicadorGps() {
    asegurarEstilosIndicadorGps();
    return `
        <div class="macondo-gps-pulse-wrapper" style="width:32px;height:32px;position:relative;display:flex;align-items:center;justify-content:center;">
            <div style="position:absolute;width:100%;height:100%;border-radius:50%;background:rgba(0,229,255,0.4);animation:macondoGpsPulse 2s infinite ease-out;"></div>
            <div style="width:14px;height:14px;border-radius:50%;background:#00e5ff;border:2px solid #ffffff;box-shadow:0 0 10px #00e5ff;"></div>
        </div>
    `;
}

let ultimaLocucionTexto = "";
let ultimaLocucionTimestamp = 0;

export function hablarAlertaGps(texto) {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !texto) return;

    const ahora = Date.now();
    if (texto === ultimaLocucionTexto && ahora - ultimaLocucionTimestamp < 5000) {
        return;
    }
    ultimaLocucionTexto = texto;
    ultimaLocucionTimestamp = ahora;

    try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(texto);
        utterance.lang = "es-CO";
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        window.speechSynthesis.speak(utterance);
    } catch (e) {
        console.warn("⚠️ [GUÍA_VOZ]: No se pudo reproducir la alerta por voz:", e);
    }
}

/**
 * Evalúa si el mensajero cumple la geocerca física respecto a una parada.
 * @returns {{ cumple: boolean, distanciaMetros: number|null, esEstimado: boolean, coordsMensajero: object|null, motivo: string }}
 */
export function verificarProximidadParadaGPS(paradaObjetivo, radioMaximoMetros = 100) {
    const pos = window.posicionActualMensajero;
    const esEstimado = Boolean(window.gpsEsEstimado);

    if (!pos || !esCoordenadaValida(pos.lat, pos.lng)) {
        return {
            cumple: false,
            distanciaMetros: null,
            esEstimado: true,
            coordsMensajero: null,
            motivo: "Sin señal GPS activa del dispositivo."
        };
    }

    const coordsObj = obtenerCoordenadasValidasParada(paradaObjetivo);
    if (!coordsObj) {
        return {
            cumple: !esEstimado,
            distanciaMetros: null,
            esEstimado,
            coordsMensajero: {
                lat: Number(Number(pos.lat).toFixed(6)),
                lng: Number(Number(pos.lng).toFixed(6)),
                precision: window.precisionActualMensajero || null
            },
            motivo: esEstimado
                ? "Coordenada GPS estimada (no verificada por satélite)."
                : "Parada sin vector geodésico; GPS del mensajero verificado."
        };
    }

    const distanciaMetros = Math.round(
        calcularDistanciaHaversine(pos.lat, pos.lng, coordsObj.lat, coordsObj.lng) * 1000
    );

    if (esEstimado) {
        return {
            cumple: false,
            distanciaMetros,
            esEstimado: true,
            coordsMensajero: {
                lat: Number(Number(pos.lat).toFixed(6)),
                lng: Number(Number(pos.lng).toFixed(6)),
                esEstimado: true
            },
            motivo: `Ubicación estimada (${distanciaMetros}m). Activa el GPS real o usa justificación de campo.`
        };
    }

    const cumple = distanciaMetros <= radioMaximoMetros;
    return {
        cumple,
        distanciaMetros,
        esEstimado: false,
        coordsMensajero: {
            lat: Number(Number(pos.lat).toFixed(6)),
            lng: Number(Number(pos.lng).toFixed(6)),
            precision: window.precisionActualMensajero || null,
            timestamp: new Date().toISOString()
        },
        motivo: cumple
            ? `Dentro de geocerca (${distanciaMetros}m <= ${radioMaximoMetros}m).`
            : `Fuera de geocerca: estás a ${distanciaMetros}m del punto (máximo permitido: ${radioMaximoMetros}m).`
    };
}

function animarMovimientoMarcadorGps(destinoLat, destinoLng) {
    if (!marcadorGpsMensajero || typeof marcadorGpsMensajero.getLatLng !== "function") return;

    const posOrigen = marcadorGpsMensajero.getLatLng();
    if (!posOrigen) {
        marcadorGpsMensajero.setLatLng([destinoLat, destinoLng]);
        return;
    }

    const origLat = Number(posOrigen.lat);
    const origLng = Number(posOrigen.lng);

    if (Math.abs(origLat - destinoLat) < 0.000001 && Math.abs(origLng - destinoLng) < 0.000001) return;

    if (animacionGpsFrameId) cancelAnimationFrame(animacionGpsFrameId);

    const duracionMs = 450;
    const inicioTime = performance.now();

    function pasoAnimacion(currentTime) {
        const transcurrido = currentTime - inicioTime;
        const progreso = Math.min(transcurrido / duracionMs, 1);

        const actualLat = origLat + (destinoLat - origLat) * progreso;
        const actualLng = origLng + (destinoLng - origLng) * progreso;

        if (marcadorGpsMensajero && typeof marcadorGpsMensajero.setLatLng === "function") {
            marcadorGpsMensajero.setLatLng([actualLat, actualLng]);
        }

        if (progreso < 1) {
            animacionGpsFrameId = requestAnimationFrame(pasoAnimacion);
        } else {
            animacionGpsFrameId = null;
        }
    }

    animacionGpsFrameId = requestAnimationFrame(pasoAnimacion);
}

export async function renderizarUbicacionGpsEnMapa(lat, lng, velocidad = 0, esEstimado = false, precision = null) {
    const mapa = obtenerMapaGps();
    const posicion = { lat: Number(lat), lng: Number(lng) };
    if (!esCoordenadaValida(posicion.lat, posicion.lng)) return;

    const velNum = Number(velocidad) || 0;
    window.posicionActualMensajero = posicion;
    window.velocidadActualMensajero = velNum;
    window.gpsEsEstimado = Boolean(esEstimado);
    if (Number.isFinite(Number(precision))) {
        window.precisionActualMensajero = Math.round(Number(precision));
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(
            new CustomEvent("macondo:gps-telemetria", {
                detail: { posicion, velocidad: velNum, esEstimado: Boolean(esEstimado), precision: window.precisionActualMensajero }
            })
        );
    }

    if (!mapa || typeof L === "undefined") return;

    vincularDeteccionArrastreUsuario(mapa);

    if (!marcadorGpsMensajero && window.marcadorGpsMensajero) {
        marcadorGpsMensajero = window.marcadorGpsMensajero;
    }

    if (marcadorGpsMensajero) {
        const perteneceAMapa = typeof mapa.hasLayer === "function" ? mapa.hasLayer(marcadorGpsMensajero) : true;
        if (!perteneceAMapa) {
            if (typeof marcadorGpsMensajero.remove === "function") marcadorGpsMensajero.remove();
            marcadorGpsMensajero = null;
            window.marcadorGpsMensajero = null;
        }
    }

    if (marcadorGpsMensajero) {
        animarMovimientoMarcadorGps(posicion.lat, posicion.lng);
    } else {
        const iconoGps = L.divIcon({
            className: "macondo-div-icon",
            html: crearHTMLIndicadorGps(),
            iconSize: [32, 32],
            iconAnchor: [16, 16]
        });

        marcadorGpsMensajero = L.marker([posicion.lat, posicion.lng], {
            icon: iconoGps,
            title: "Unidad en Movimiento (GPS)",
            zIndexOffset: 1000000
        }).addTo(mapa);

        window.marcadorGpsMensajero = marcadorGpsMensajero;
    }

    if (Date.now() > pausaAutoCentradoHasta && (window.__TIMER_SIMULADOR_GPS__ || velNum > 1)) {
        mapa.panTo([posicion.lat, posicion.lng], { animate: true });
    }

    const objetivo = window.paradaObjetivoNavegacion || window.paradaDestinoSeleccionada;
    if (objetivo) {
        const objetivoId = obtenerIdParadaNormalizado(objetivo);
        if (objetivoId !== ultimoObjetivoId) {
            ultimoObjetivoId = objetivoId;
            ultimaDistanciaNotificada = Infinity;
        }

        const coordsObj = obtenerCoordenadasValidasParada(objetivo);
        if (coordsObj) {
            const distMetros =
                calcularDistanciaHaversine(posicion.lat, posicion.lng, coordsObj.lat, coordsObj.lng) * 1000;

            if (distMetros <= 25 && ultimaDistanciaNotificada > 25) {
                hablarAlertaGps("Has llegado a la parada destino");
                ultimaDistanciaNotificada = distMetros;
                ultimoObjetivoId = null;
                window.paradaObjetivoNavegacion = null;
                window.paradaDestinoSeleccionada = null;
                limpiarRutaNavegacionGPS();

                window.dispatchEvent(
                    new CustomEvent("macondo:gps-llegada", {
                        detail: { parada: objetivo, distanciaMetros: Math.round(distMetros) }
                    })
                );
                return;
            } else if (distMetros <= 120 && ultimaDistanciaNotificada > 120) {
                hablarAlertaGps("A 100 metros de la parada destino");
            }
            ultimaDistanciaNotificada = distMetros;

            if (!window.__TIMER_SIMULADOR_GPS__ && distMetros > 80 && Date.now() - ultimoRecalculoRutaTime > 15000) {
                ultimoRecalculoRutaTime = Date.now();
                trazarRutaNavegacionInternaGPS(objetivo, false);
            }
        }
    }

    const ahora = Date.now();
    if (!window.__TIMER_SIMULADOR_GPS__ && !window.paradaObjetivoNavegacion && ahora - ultimoRecalculoRutaTime > 4000) {
        ultimoRecalculoRutaTime = ahora;
        const grupos = window.gruposParadasRutaActiva || [];
        if (typeof dibujarTrazadosSecuenciales === "function" && Array.isArray(grupos) && grupos.length > 0) {
            dibujarTrazadosSecuenciales(mapa, posicion, grupos, objetivo);
        }
    }
}

function activarFallbackUbicacionGPS() {
    if (
        window.posicionActualMensajero &&
        esCoordenadaValida(window.posicionActualMensajero.lat, window.posicionActualMensajero.lng) &&
        !window.gpsEsEstimado
    ) {
        return;
    }

    const paradas = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    let lat = 3.442708;
    let lng = -76.493357;

    if (Array.isArray(paradas) && paradas.length > 0) {
        const coords = obtenerCoordenadasValidasParada(paradas[0]);
        if (coords) {
            lat = coords.lat + 0.0015;
            lng = coords.lng - 0.0015;
        }
    }

    renderizarUbicacionGpsEnMapa(lat, lng, 0, true, 999);
}

function interpolarPuntosTelemetria(puntosBase, pasosPorTramo = 15) {
    if (!Array.isArray(puntosBase) || puntosBase.length < 2) return puntosBase || [];

    const rutaInterpolada = [];
    for (let i = 0; i < puntosBase.length - 1; i++) {
        const p1 = puntosBase[i];
        const p2 = puntosBase[i + 1];

        for (let paso = 0; paso < pasosPorTramo; paso++) {
            const t = paso / pasosPorTramo;
            const latInterp = p1.lat + (p2.lat - p1.lat) * t;
            const lngInterp = p1.lng + (p2.lng - p1.lng) * t;
            rutaInterpolada.push({ lat: latInterp, lng: lngInterp });
        }
    }
    rutaInterpolada.push(puntosBase[puntosBase.length - 1]);
    return rutaInterpolada;
}

export function detenerSimulacionGPS() {
    if (window.__TIMER_SIMULADOR_GPS__) {
        clearInterval(window.__TIMER_SIMULADOR_GPS__);
        window.__TIMER_SIMULADOR_GPS__ = null;
    }
    const btnSim = document.getElementById("btn-simular-gps-dev");
    if (btnSim) {
        btnSim.textContent = "🎮 SIMULAR VIAJE";
        btnSim.style.borderColor = "#00e5ff";
        btnSim.style.color = "#00e5ff";
    }
}

export function simularMovimientoGPS(intervaloMs = 800) {
    if (window.__TIMER_SIMULADOR_GPS__) {
        detenerSimulacionGPS();
        return;
    }

    let puntosViales = window.rutaNavegacionPuntosActiva;

    if (!Array.isArray(puntosViales) || puntosViales.length === 0) {
        window.notificarMensajeroUI?.(
            "⚠️ Selecciona una parada y presiona 'Viajar GPS' para simular el recorrido.",
            "advertencia"
        );
        return;
    }

    if (puntosViales.length < 10) {
        puntosViales = interpolarPuntosTelemetria(puntosViales, 20);
    }

    let pasoActual = 0;
    const btnSim = document.getElementById("btn-simular-gps-dev");
    if (btnSim) {
        btnSim.textContent = "⏹️ DETENER SIMULACIÓN";
        btnSim.style.borderColor = "#ff007f";
        btnSim.style.color = "#ff007f";
    }

    window.__TIMER_SIMULADOR_GPS__ = setInterval(() => {
        if (pasoActual >= puntosViales.length) {
            detenerSimulacionGPS();
            const destinoFinal = puntosViales[puntosViales.length - 1];
            if (destinoFinal) {
                renderizarUbicacionGpsEnMapa(destinoFinal.lat, destinoFinal.lng, 0, false, 8);
            }
            window.paradaObjetivoNavegacion = null;
            hablarAlertaGps("Has llegado a la parada destino");
            limpiarRutaNavegacionGPS();
            window.notificarMensajeroUI?.("🏁 [DEV_MODE]: Has llegado a la parada objetivo.", "éxito");
            return;
        }

        const puntoVial = puntosViales[pasoActual];
        renderizarUbicacionGpsEnMapa(puntoVial.lat, puntoVial.lng, 8, false, 10);
        pasoActual++;
    }, intervaloMs);
}

export function renderizarBotonDevSimulacion() {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const esLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (!esLocal || document.getElementById("btn-simular-gps-dev")) return;

    const btn = document.createElement("button");
    btn.id = "btn-simular-gps-dev";
    btn.type = "button";
    btn.textContent = "🎮 SIMULAR VIAJE";
    btn.style.cssText =
        "position: fixed; top: 75px; right: 15px; z-index: 99999; background: #0d1117; border: 1.5px solid #00e5ff; color: #00e5ff; padding: 8px 12px; border-radius: 8px; font-family: 'Fira Code', monospace; font-size: 0.75rem; font-weight: bold; box-shadow: 0 0 10px rgba(0, 229, 255, 0.3); cursor: pointer;";
    btn.addEventListener("click", () => simularMovimientoGPS(800));

    document.body.appendChild(btn);
}

export function detenerSeguimientoGPS() {
    if (timerReintentoInit) {
        clearTimeout(timerReintentoInit);
        timerReintentoInit = null;
    }
    if (watcherGpsId !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watcherGpsId);
        watcherGpsId = null;
    }
    if (animacionGpsFrameId) {
        cancelAnimationFrame(animacionGpsFrameId);
        animacionGpsFrameId = null;
    }
    detenerSimulacionGPS();
}

export function inicializarSeguimientoGPS() {
    if (timerReintentoInit) {
        clearTimeout(timerReintentoInit);
        timerReintentoInit = null;
    }

    const mapa = obtenerMapaGps();
    if (!mapa || typeof L === "undefined") {
        timerReintentoInit = setTimeout(inicializarSeguimientoGPS, 1000);
        return;
    }

    if (!("geolocation" in navigator)) {
        activarFallbackUbicacionGPS();
        return;
    }

    if (watcherGpsId !== null) {
        navigator.geolocation.clearWatch(watcherGpsId);
    }

    watcherGpsId = navigator.geolocation.watchPosition(
        (pos) => {
            if (window.__TIMER_SIMULADOR_GPS__) return;
            const { latitude, longitude, speed, accuracy } = pos.coords;
            renderizarUbicacionGpsEnMapa(latitude, longitude, speed || 0, false, accuracy);
        },
        () => {
            activarFallbackUbicacionGPS();
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
}

export async function restaurarEnfoqueNavegacion(mapaInstancia, todasLasParadas = []) {
    const estadoGuardado = await obtenerUltimoEstadoNavegacion();
    if (!estadoGuardado || !mapaInstancia) return;

    if (estadoGuardado.paradaId) {
        const targetId = String(estadoGuardado.paradaId).trim();
        const paradaEncontrada = todasLasParadas.find((p) => {
            const ids = [p.id, p.ssc, p.scc, p.idParada].filter(Boolean).map((v) => String(v).trim());
            return ids.includes(targetId);
        });

        if (paradaEncontrada) {
            window.paradaDestinoSeleccionada = paradaEncontrada;
            window.paradaObjetivoNavegacion = paradaEncontrada;
            const coords = obtenerCoordenadasValidasParada(paradaEncontrada);

            if (coords) {
                mapaInstancia.setView([coords.lat, coords.lng], estadoGuardado.zoom || 16);
            }
        }
    } else if (estadoGuardado.centro && esCoordenadaValida(estadoGuardado.centro.lat, estadoGuardado.centro.lng)) {
        mapaInstancia.setView([estadoGuardado.centro.lat, estadoGuardado.centro.lng], estadoGuardado.zoom || 15);
    }
}

if (typeof window !== "undefined") {
    window.inicializarSeguimientoGPS = inicializarSeguimientoGPS;
    window.iniciarSeguimientoGps = inicializarSeguimientoGPS;
    window.detenerSeguimientoGPS = detenerSeguimientoGPS;
    window.renderizarUbicacionGpsEnMapa = renderizarUbicacionGpsEnMapa;
    window.restaurarEnfoqueNavegacion = restaurarEnfoqueNavegacion;
    window.hablarAlertaGps = hablarAlertaGps;
    window.simularMovimientoGPS = simularMovimientoGPS;
    window.detenerSimulacionGPS = detenerSimulacionGPS;
    window.renderizarBotonDevSimulacion = renderizarBotonDevSimulacion;
    window.verificarProximidadParadaGPS = verificarProximidadParadaGPS;
}