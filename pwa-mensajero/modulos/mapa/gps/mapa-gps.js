/**
 * PROTOCOLO MACONDO - SUBSISTEMA GPS, TELEMETRÍA Y SIMULADOR TÁCTICO
 * Ubicación: pwa-mensajero/modulos/mapa/gps/mapa-gps.js
 * Arquitectura: Telemetría GPS / Interpolación rAF / Auto-Rerouting / Local-First ($0.00 COP)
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
    if (!mapa || mapaConDragListener === mapa || typeof mapa.addListener !== "function") return;
    mapaConDragListener = mapa;
    mapa.addListener("dragstart", () => {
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

function crearNodoDOMIndicadorGps() {
    asegurarEstilosIndicadorGps();

    const contenedor = document.createElement("div");
    contenedor.className = "macondo-gps-pulse-wrapper";
    contenedor.style.cssText =
        "width:32px;height:32px;position:relative;display:flex;align-items:center;justify-content:center;z-index:1000000;";

    contenedor.innerHTML = `
        <div style="position: absolute; width: 100%; height: 100%; border-radius: 50%; background: rgba(0, 229, 255, 0.4); animation: macondoGpsPulse 2s infinite ease-out;"></div>
        <div style="width: 14px; height: 14px; border-radius: 50%; background: #00e5ff; border: 2px solid #ffffff; box-shadow: 0 0 10px #00e5ff;"></div>
    `;
    return contenedor;
}

export function hablarAlertaGps(texto) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(texto);
        utterance.lang = "es-CO";
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        window.speechSynthesis.speak(utterance);
        console.log(`🔊 [GUÍA_VOZ]: Locución emitida -> "${texto}"`);
    } catch (e) {
        console.warn("⚠️ [GUÍA_VOZ]: No se pudo reproducir la alerta por voz:", e);
    }
}

function animarMovimientoMarcadorGps(destinoLat, destinoLng) {
    if (!marcadorGpsMensajero || typeof google === "undefined" || !google.maps) return;

    let origLat;
    let origLng;

    if (marcadorGpsMensajero.esAvanzado) {
        const pos = marcadorGpsMensajero.position;
        if (!pos) {
            marcadorGpsMensajero.position = { lat: destinoLat, lng: destinoLng };
            return;
        }
        origLat = typeof pos.lat === "function" ? pos.lat() : pos.lat;
        origLng = typeof pos.lng === "function" ? pos.lng() : pos.lng;
    } else {
        const posOrigen = marcadorGpsMensajero.getPosition();
        if (!posOrigen) {
            marcadorGpsMensajero.setPosition(new google.maps.LatLng(destinoLat, destinoLng));
            return;
        }
        origLat = typeof posOrigen.lat === "function" ? posOrigen.lat() : posOrigen.lat;
        origLng = typeof posOrigen.lng === "function" ? posOrigen.lng() : posOrigen.lng;
    }

    if (Math.abs(origLat - destinoLat) < 0.000001 && Math.abs(origLng - destinoLng) < 0.000001) return;

    if (animacionGpsFrameId) cancelAnimationFrame(animacionGpsFrameId);

    const duracionMs = 450;
    const inicioTime = performance.now();

    function pasoAnimacion(currentTime) {
        const transcurrido = currentTime - inicioTime;
        const progreso = Math.min(transcurrido / duracionMs, 1);

        const actualLat = origLat + (destinoLat - origLat) * progreso;
        const actualLng = origLng + (destinoLng - origLng) * progreso;

        if (marcadorGpsMensajero) {
            if (marcadorGpsMensajero.esAvanzado) {
                marcadorGpsMensajero.position = { lat: actualLat, lng: actualLng };
            } else {
                marcadorGpsMensajero.setPosition(new google.maps.LatLng(actualLat, actualLng));
            }
        }

        if (progreso < 1) {
            animacionGpsFrameId = requestAnimationFrame(pasoAnimacion);
        } else {
            animacionGpsFrameId = null;
        }
    }

    animacionGpsFrameId = requestAnimationFrame(pasoAnimacion);
}

/**
 * Dibuja o actualiza la posición del marcador GPS del mensajero en tiempo real,
 * gestiona el seguimiento de cámara y dispara alertas de proximidad por voz.
 */
export function renderizarUbicacionGpsEnMapa(lat, lng, velocidad = 0, esEstimado = false) {
    const mapa = obtenerMapaGps();
    if (!mapa || typeof google === "undefined" || !google.maps) return;

    const posicion = { lat: Number(lat), lng: Number(lng) };
    if (!esCoordenadaValida(posicion.lat, posicion.lng)) return;

    vincularDeteccionArrastreUsuario(mapa);

    const velNum = Number(velocidad) || 0;
    window.posicionActualMensajero = posicion;
    window.velocidadActualMensajero = velNum;
    window.gpsEsEstimado = Boolean(esEstimado);

    if (!marcadorGpsMensajero && window.marcadorGpsMensajero) {
        marcadorGpsMensajero = window.marcadorGpsMensajero;
    }

    // Validar que el marcador pertenezca a la instancia activa de mapa
    if (marcadorGpsMensajero) {
        const mapaActualMarcador = marcadorGpsMensajero.esAvanzado
            ? marcadorGpsMensajero.map
            : (typeof marcadorGpsMensajero.getMap === "function" ? marcadorGpsMensajero.getMap() : null);

        if (mapaActualMarcador !== mapa) {
            if (marcadorGpsMensajero.esAvanzado) marcadorGpsMensajero.map = null;
            else if (typeof marcadorGpsMensajero.setMap === "function") marcadorGpsMensajero.setMap(null);
            marcadorGpsMensajero = null;
            window.marcadorGpsMensajero = null;
        }
    }

    if (marcadorGpsMensajero) {
        animarMovimientoMarcadorGps(posicion.lat, posicion.lng);
    } else {
        const tieneMapId = typeof mapa.get === "function" ? mapa.get("mapId") : mapa.mapId;

        if (google.maps.marker?.AdvancedMarkerElement && tieneMapId) {
            const nodoGps = crearNodoDOMIndicadorGps();
            marcadorGpsMensajero = new google.maps.marker.AdvancedMarkerElement({
                map: mapa,
                position: posicion,
                content: nodoGps,
                title: "Unidad en Movimiento (GPS)",
                zIndex: 1000000
            });
            marcadorGpsMensajero.esAvanzado = true;
        } else {
            marcadorGpsMensajero = new google.maps.Marker({
                position: new google.maps.LatLng(posicion.lat, posicion.lng),
                map: mapa,
                title: "Unidad en Movimiento (GPS)",
                icon: {
                    path: google.maps.SymbolPath ? google.maps.SymbolPath.CIRCLE : 0,
                    scale: 10,
                    fillColor: "#00e5ff",
                    fillOpacity: 1,
                    strokeColor: "#ffffff",
                    strokeWeight: 3
                },
                zIndex: 1000000
            });
            marcadorGpsMensajero.esAvanzado = false;
        }

        window.marcadorGpsMensajero = marcadorGpsMensajero;
        console.log(`📍 [MAPA_GPS]: Marcador GPS creado en [${posicion.lat.toFixed(5)}, ${posicion.lng.toFixed(5)}]`);
    }

    // Auto-centrado en modo simulador o en movimiento real (> 1 m/s) respetando arrastre manual
    if (Date.now() > pausaAutoCentradoHasta && (window.__TIMER_SIMULADOR_GPS__ || velNum > 1)) {
        mapa.panTo(posicion);
    }

    // Evaluar proximidad al objetivo de navegación activo (calcularDistanciaHaversine retorna km -> * 1000)
    const objetivo = window.paradaObjetivoNavegacion || window.paradaDestinoSeleccionada;
    if (objetivo) {
        const objetivoId = obtenerIdParadaNormalizado(objetivo);
        if (objetivoId !== ultimoObjetivoId) {
            ultimoObjetivoId = objetivoId;
            ultimaDistanciaNotificada = Infinity;
        }

        const coordsObj = obtenerCoordenadasValidasParada(objetivo);
        if (coordsObj) {
            const distMetros = calcularDistanciaHaversine(posicion.lat, posicion.lng, coordsObj.lat, coordsObj.lng) * 1000;

            if (distMetros <= 25 && ultimaDistanciaNotificada > 25) {
                hablarAlertaGps("Has llegado a la parada destino");
                ultimaDistanciaNotificada = distMetros;
                ultimoObjetivoId = null;
                window.paradaObjetivoNavegacion = null;
                limpiarRutaNavegacionGPS();

                if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("macondo:gps-llegada", {
                        detail: { parada: objetivo, distanciaMetros: Math.round(distMetros) }
                    }));
                }
                return;
            } else if (distMetros <= 120 && ultimaDistanciaNotificada > 120) {
                hablarAlertaGps("A 100 metros de la parada destino");
            }
            ultimaDistanciaNotificada = distMetros;

            // Auto-rerouting si se desvía más de 80m cada 15s en modo real
            if (!window.__TIMER_SIMULADOR_GPS__ && distMetros > 80 && Date.now() - ultimoRecalculoRutaTime > 15000) {
                ultimoRecalculoRutaTime = Date.now();
                trazarRutaNavegacionInternaGPS(objetivo, false);
            }
        }
    }

    const ahora = Date.now();
    if (!window.__TIMER_SIMULADOR_GPS__ && ahora - ultimoRecalculoRutaTime > 4000) {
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
        console.log("📍 [MAPA_GPS_FALLBACK]: Conservando última coordenada GPS real conocida.");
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

    console.log(`📍 [MAPA_GPS_FALLBACK]: Usando coordenada estimada [Lat: ${lat}, Lng: ${lng}]`);
    renderizarUbicacionGpsEnMapa(lat, lng, 0, true);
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
        console.log("⏹️ [SIMULADOR_GPS]: Simulación detenida manualmente.");
        return;
    }

    let puntosViales = window.rutaNavegacionPuntosActiva;

    if (!Array.isArray(puntosViales) || puntosViales.length === 0) {
        console.warn("⚠️ [SIMULADOR_GPS]: Activa primero 'Viajar GPS' sobre una parada.");
        if (typeof window.notificarMensajeroUI === "function") {
            window.notificarMensajeroUI(
                "⚠️ Selecciona una parada y presiona 'Viajar GPS' para simular el recorrido.",
                "advertencia"
            );
        }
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
            window.paradaObjetivoNavegacion = null;
            hablarAlertaGps("Has llegado a la parada destino");
            limpiarRutaNavegacionGPS();

            if (typeof window.notificarMensajeroUI === "function") {
                window.notificarMensajeroUI("🏁 [DEV_MODE]: Has llegado a la parada objetivo.", "éxito");
            }
            return;
        }

        const puntoVial = puntosViales[pasoActual];
        renderizarUbicacionGpsEnMapa(puntoVial.lat, puntoVial.lng, 8, false);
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
    if (!mapa || typeof google === "undefined" || !google.maps) {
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
            const { latitude, longitude, speed } = pos.coords;
            renderizarUbicacionGpsEnMapa(latitude, longitude, speed || 0, false);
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
                mapaInstancia.setCenter({ lat: coords.lat, lng: coords.lng });
                mapaInstancia.setZoom(estadoGuardado.zoom || 16);
            }
        }
    } else if (estadoGuardado.centro && esCoordenadaValida(estadoGuardado.centro.lat, estadoGuardado.centro.lng)) {
        mapaInstancia.setCenter(estadoGuardado.centro);
        mapaInstancia.setZoom(estadoGuardado.zoom || 15);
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
}