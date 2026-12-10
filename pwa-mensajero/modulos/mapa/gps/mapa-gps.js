/**
 * PROTOCOLO MACONDO - SUBSISTEMA GPS, TELEMETRÍA Y SIMULADOR TÁCTICO
 * Ubicación: pwa-mensajero/modulos/mapa/gps/mapa-gps.js
 * Arquitectura: Telemetría GPS / Interpolación rAF / Auto-Rerouting / Local-First ($0.00 COP)
 */

import { trazarRutaNavegacionInternaGPS, dibujarTrazadosSecuenciales, limpiarRutaNavegacionGPS } from "../mapa-rutas.js";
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
    return window.mapaMensajero || window.mapaInstancia || window.mapaVisorInstancia || window.mapaInstanciaGlobal || null;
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

/**
 * Crea un elemento DOM HTML animado para representar la ubicación GPS del mensajero en AdvancedMarkerElement.
 * @returns {HTMLElement}
 */
function crearNodoDOMIndicadorGps() {
    asegurarEstilosIndicadorGps();

    const contenedor = document.createElement("div");
    contenedor.className = "macondo-gps-pulse-wrapper";
    contenedor.style.width = "32px";
    contenedor.style.height = "32px";
    contenedor.style.position = "relative";
    contenedor.style.display = "flex";
    contenedor.style.alignItems = "center";
    contenedor.style.justifyContent = "center";
    contenedor.style.zIndex = "1000000";

    contenedor.innerHTML = `
        <div style="position: absolute; width: 100%; height: 100%; border-radius: 50%; background: rgba(0, 229, 255, 0.4); animation: macondoGpsPulse 2s infinite ease-out;"></div>
        <div style="width: 14px; height: 14px; border-radius: 50%; background: #00e5ff; border: 2px solid #ffffff; box-shadow: 0 0 10px #00e5ff;"></div>
    `;
    return contenedor;
}

/**
 * Emite una alerta auditiva mediante la SpeechSynthesis API.
 * @param {string} texto - Mensaje a reproducir por voz
 */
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

/**
 * Anima el marcador GPS suavemente entre dos coordenadas mediante interpolación lineal (rAF).
 * @param {number} destinoLat
 * @param {number} destinoLng
 */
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
 * Dibuja o actualiza la posición del marcador GPS del mensajero en tiempo real.
 * @param {number} lat
 * @param {number} lng
 * @param {number} [velocidad=0] - Velocidad actual en m/s
 * @param {boolean} [esEstimado=false] - Indica si proviene de fallback
 */
export function renderizarUbicacionGpsEnMapa(lat, lng, velocidad = 0, esEstimado = false) {
    const mapa = obtenerMapaGps();
    if (!mapa || typeof google === "undefined" || !google.maps) {
        console.warn("⚠️ [MAPA_GPS]: Objeto mapa o Google SDK no disponible.");
        return;
    }

    if (!esCoordenadaValida(lat, lng)) return;

    vincularDeteccionArrastreUsuario(mapa);

    const posActual = { lat, lng };
    window.posicionActualMensajero = posActual;
    window.gpsEsEstimado = esEstimado;

    if (marcadorGpsMensajero) {
        const mapaActualMarcador = marcadorGpsMensajero.esAvanzado
            ? marcadorGpsMensajero.map
            : (typeof marcadorGpsMensajero.getMap === "function" ? marcadorGpsMensajero.getMap() : null);

        if (mapaActualMarcador !== mapa) {
            if (marcadorGpsMensajero.esAvanzado) marcadorGpsMensajero.map = null;
            else if (typeof marcadorGpsMensajero.setMap === "function") marcadorGpsMensajero.setMap(null);
            marcadorGpsMensajero = null;
        }
    }

    if (!marcadorGpsMensajero) {
        const tieneMapId = mapa && (typeof mapa.get === "function" ? mapa.get("mapId") : mapa.mapId);

        if (typeof google.maps.marker !== "undefined" && typeof google.maps.marker.AdvancedMarkerElement === "function" && tieneMapId) {
            const nodoGps = crearNodoDOMIndicadorGps();
            marcadorGpsMensajero = new google.maps.marker.AdvancedMarkerElement({
                map: mapa,
                position: { lat, lng },
                content: nodoGps,
                title: "Mi Ubicación Táctica (GPS)",
                zIndex: 1000000
            });
            marcadorGpsMensajero.esAvanzado = true;
            console.log(`📍 [MAPA_GPS]: Marcador GPS (AdvancedMarkerElement) creado en [${lat.toFixed(5)}, ${lng.toFixed(5)}]`);
        } else {
            const iconoGpsSvg = {
                path: google.maps.SymbolPath ? google.maps.SymbolPath.CIRCLE : 0,
                scale: 10,
                fillColor: "#00e5ff",
                fillOpacity: 1,
                strokeColor: "#ffffff",
                strokeWeight: 3
            };

            marcadorGpsMensajero = new google.maps.Marker({
                position: new google.maps.LatLng(lat, lng),
                map: mapa,
                title: "Mi Ubicación Táctica (GPS)",
                icon: iconoGpsSvg,
                zIndex: 1000000
            });
            marcadorGpsMensajero.esAvanzado = false;
            console.log(`📍 [MAPA_GPS]: Marcador GPS (Legacy) creado en [${lat.toFixed(5)}, ${lng.toFixed(5)}]`);
        }
    } else {
        animarMovimientoMarcadorGps(lat, lng);
    }

    if (velocidad > 1 && Date.now() > pausaAutoCentradoHasta && typeof mapa.panTo === "function") {
        mapa.panTo(posActual);
    }

    const objetivo = window.paradaObjetivoNavegacion || window.paradaDestinoSeleccionada;
    const objetivoIdActual = obtenerIdParadaNormalizado(objetivo);

    if (objetivoIdActual !== ultimoObjetivoId) {
        ultimoObjetivoId = objetivoIdActual;
        ultimaDistanciaNotificada = Infinity;
    }

    if (objetivo) {
        const destCoords = obtenerCoordenadasValidasParada(objetivo);
        if (destCoords) {
            const distMetros = calcularDistanciaHaversine(lat, lng, destCoords.lat, destCoords.lng) * 1000;

            if (distMetros <= 15 && ultimaDistanciaNotificada > 15) {
                hablarAlertaGps("Has llegado a la parada destino");
                ultimaDistanciaNotificada = distMetros;
                ultimoObjetivoId = null;
                limpiarRutaNavegacionGPS();

                if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("macondo:gps-llegada", {
                        detail: { parada: objetivo, distanciaMetros: Math.round(distMetros) }
                    }));
                }
                return;
            } else if (distMetros <= 100 && ultimaDistanciaNotificada > 100) {
                hablarAlertaGps("A 100 metros de la parada destino");
                ultimaDistanciaNotificada = distMetros;
            }
        }
    }

    const ahora = Date.now();
    if (ahora - ultimoRecalculoRutaTime > 3000) {
        ultimoRecalculoRutaTime = ahora;

        if (window.paradaObjetivoNavegacion && typeof trazarRutaNavegacionInternaGPS === "function") {
            trazarRutaNavegacionInternaGPS(window.paradaObjetivoNavegacion, false);
        } else {
            const grupos = window.gruposParadasRutaActiva || [];
            if (typeof dibujarTrazadosSecuenciales === "function" && Array.isArray(grupos) && grupos.length > 0) {
                dibujarTrazadosSecuenciales(mapa, posActual, grupos, objetivo);
            }
        }
    }
}

/**
 * Coordenada estimada de fallback cerca del primer punto de la ruta activa o Cali.
 * Solo aplica si no existe ya una posición GPS real válida en sesión.
 */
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

/**
 * Genera micro-pasos interpolados localmente entre nodos de coordenadas para simular fluidez sin API comercial.
 * @param {Array<{lat: number, lng: number}>} puntosBase
 * @param {number} [pasosPorTramo=15]
 * @returns {Array<{lat: number, lng: number}>}
 */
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

/**
 * SIMULADOR TÁCTICO DE GEOLOCALIZACIÓN NAVEGABLE POR VÍAS REALES (LOCAL-FIRST $0.00 COP)
 * @param {number} [intervaloMs=800] - Tiempo en milisegundos entre cada paso
 */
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
            window.notificarMensajeroUI("⚠️ Selecciona una parada y presiona 'Viajar GPS' para simular el recorrido.", "advertencia");
        }
        return;
    }

    if (puntosViales.length < 10) {
        console.log("🎮 [SIMULADOR_GPS]: Generando micro-pasos de telemetría local ($0.00 COP)...");
        puntosViales = interpolarPuntosTelemetria(puntosViales, 20);
    }

    console.log(`🎮 [SIMULADOR_GPS]: Iniciando recorrido simulado por (${puntosViales.length} puntos)...`);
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

            console.log("🏁 [SIMULADOR_GPS]: Recorrido completado. Limpiando traza residual de la polilínea...");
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

/**
 * Renderiza el botón flotante de simulación en localhost / 127.0.0.1
 */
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

/**
 * Detiene el seguimiento GPS activo y libera recursos de animación.
 */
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

/**
 * Inicializa la lectura continua de coordenadas del dispositivo.
 */
export function inicializarSeguimientoGPS() {
    if (timerReintentoInit) {
        clearTimeout(timerReintentoInit);
        timerReintentoInit = null;
    }

    const mapa = obtenerMapaGps();
    if (!mapa || typeof google === "undefined" || !google.maps) {
        console.warn("⚠️ [MAPA_GPS]: Mapa no listo. Reintentando activación de GPS en 1s...");
        timerReintentoInit = setTimeout(inicializarSeguimientoGPS, 1000);
        return;
    }

    if (!("geolocation" in navigator)) {
        console.warn("⚠️ [MAPA_GPS]: Geolocalización no soportada. Activando ubicación estimada de fallback.");
        activarFallbackUbicacionGPS();
        return;
    }

    if (watcherGpsId !== null) {
        navigator.geolocation.clearWatch(watcherGpsId);
    }

    console.log("🛰️ [MAPA_GPS]: Activando sensor de posición continua (watchPosition)...");

    watcherGpsId = navigator.geolocation.watchPosition(
        (pos) => {
            if (window.__TIMER_SIMULADOR_GPS__) return;
            const { latitude, longitude, speed } = pos.coords;
            renderizarUbicacionGpsEnMapa(latitude, longitude, speed || 0, false);
        },
        (error) => {
            console.warn(`⚠️ [MAPA_GPS]: Error capturando señal GPS (${error.code}): ${error.message}`);
            activarFallbackUbicacionGPS();
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
}

/**
 * Recupera el último estado de navegación guardado localmente y autoenfoca la cámara del mapa.
 * @param {google.maps.Map} mapaInstancia
 * @param {Array<Object>} todasLasParadas
 */
export async function restaurarEnfoqueNavegacion(mapaInstancia, todasLasParadas = []) {
    const estadoGuardado = await obtenerUltimoEstadoNavegacion();
    if (!estadoGuardado || !mapaInstancia) return;

    console.log("📂 [MAPA_GPS]: Restaurando encuadre de navegación previo...", estadoGuardado);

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
                console.log(`🎯 [MAPA_GPS]: Cámara autoenfocada en última parada: ${estadoGuardado.paradaId}`);
            }
        }
    } else if (estadoGuardado.centro && esCoordenadaValida(estadoGuardado.centro.lat, estadoGuardado.centro.lng)) {
        mapaInstancia.setCenter(estadoGuardado.centro);
        mapaInstancia.setZoom(estadoGuardado.zoom || 15);
    }
}

// BINDINGS GLOBALES EN WINDOW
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