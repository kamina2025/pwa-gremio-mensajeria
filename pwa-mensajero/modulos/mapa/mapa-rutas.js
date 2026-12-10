/**
 * PROTOCOLO MACONDO - SUBSISTEMA MAPA: SERVICIO DE TRAZADO, MINIRUTAS Y NAVEGACIÓN GPS INTRAMURAL
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-rutas.js
 * Arquitectura: Google Maps JavaScript API / OSRM Routing Client / Local-First / $0.00 COP
 */

import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { obtenerCoordenadasValidasParada, esCoordenadaValida } from "./utils/mapa-coordenadas.js";

const COLOR_CONECTOR_INTERGRUPAL = "#d2a8ff";
const OSRM_TIMEOUT_MS = 4500;

let coleccionPolilineasActivas = [];
let polylineVialNavegacion = null;
let animacionPasoId = null;
let offsetBarberPoleActual = 0;
let osrmAbortController = null;

let polilineasCache = {
    tramoActivo: null,
    tramosFaltantes: [],
    tramosIntergrupales: []
};

let ultimaMapaInstancia = null;
let ultimaListaGruposCache = null;
let ultimoHashPendientes = "";
let navegadorActivoPrevio = false;
let watchdogEjecutando = false;

if (typeof window !== "undefined") {
    window.directionsRendererPWA = window.directionsRendererPWA || null;
    window.directionsServicePWA = window.directionsServicePWA || null;
    window.paradaObjetivoNavegacion = window.paradaObjetivoNavegacion || null;
    window.rutaNavegacionPuntosActiva = window.rutaNavegacionPuntosActiva || [];

    if (!window.__POLILINEAS_CLUSTERS__) {
        window.__POLILINEAS_CLUSTERS__ = [];
    }
}

const esParadaPendiente = (p) => {
    if (!p) return false;
    if (p.completada === true || p.completada === "true" || p.completada === 1 || p.completada === "1") return false;

    const estadoActual = String(p.estado || "").toLowerCase().trim();
    const estadosCerrados = ["completado", "entregado", "no-entregado", "fallido", "novedad", "finalizado"];

    return !estadosCerrados.includes(estadoActual);
};

function generarHashPendientesActual() {
    if (!ultimaListaGruposCache) return "";
    const pendientes = [];
    ultimaListaGruposCache.forEach((grupo) => {
        pendientes.push(...(grupo || []).filter(esParadaPendiente));
    });
    return pendientes.map((p, index) => {
        const idStr = String(p.id || p.scc || p.ssc || p.direccion || "").trim();
        const seq = p.consecutivoZona || p.secuenciaZona || p.orden || index;
        return `${idStr}_${seq}_${p.estado || "pending"}`;
    }).join("|");
}

function detenerAnimacionBarberPole() {
    if (animacionPasoId) {
        cancelAnimationFrame(animacionPasoId);
        animacionPasoId = null;
    }
}

function iniciarAnimacionBarberPole(polyline) {
    detenerAnimacionBarberPole();

    function pasoAnimacion() {
        if (!polyline || typeof polyline.getMap !== "function" || !polyline.getMap()) {
            animacionPasoId = null;
            return;
        }
        offsetBarberPoleActual = (offsetBarberPoleActual + 0.3) % 100;

        const icons = polyline.get("icons");
        if (icons && icons[0]) {
            icons[0].offset = `${offsetBarberPoleActual}%`;
            polyline.set("icons", icons);
        }
        animacionPasoId = requestAnimationFrame(pasoAnimacion);
    }
    animacionPasoId = requestAnimationFrame(pasoAnimacion);
}

function extraerLatLngValido(punto) {
    if (!punto || typeof google === "undefined" || !google.maps) return null;
    if (punto instanceof google.maps.LatLng) {
        return esCoordenadaValida(punto.lat(), punto.lng()) ? punto : null;
    }

    const candidato = punto.ubicacion ? punto.ubicacion : (punto.centroide ? punto.centroide : punto);
    const coords = obtenerCoordenadasValidasParada(candidato);
    if (!coords) return null;

    return new google.maps.LatLng(coords.lat, coords.lng);
}

function decodificarPolylineOSRM(str, precision = 5) {
    let index = 0, lat = 0, lng = 0, coordinates = [], shift = 0, result = 0, byte = null;
    const factor = Math.pow(10, precision);

    while (index < str.length) {
        byte = null; shift = 0; result = 0;
        do {
            byte = str.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lat += ((result & 1) ? ~(result >> 1) : (result >> 1));

        shift = 0; result = 0;
        do {
            byte = str.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lng += ((result & 1) ? ~(result >> 1) : (result >> 1));

        if (typeof google !== "undefined" && google.maps) {
            coordinates.push(new google.maps.LatLng(lat / factor, lng / factor));
        }
    }
    return coordinates;
}

async function obtenerPuntosRutaCalle(origen, destino) {
    if (!origen || !destino) return [];

    if (osrmAbortController) {
        osrmAbortController.abort();
    }
    osrmAbortController = new AbortController();
    const timerId = setTimeout(() => osrmAbortController?.abort(), OSRM_TIMEOUT_MS);

    const latA = origen.lat();
    const lngA = origen.lng();
    const latB = destino.lat();
    const lngB = destino.lng();

    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${lngA},${latA};${lngB},${latB}?overview=full&geometries=polyline`;
        const resp = await fetch(url, { signal: osrmAbortController.signal });
        if (!resp.ok) throw new Error(`HTTP Error OSRM: ${resp.status}`);

        const data = await resp.json();
        if (data.routes && data.routes.length > 0 && data.routes[0].geometry) {
            const puntosViales = decodificarPolylineOSRM(data.routes[0].geometry);
            if (puntosViales.length > 0) return puntosViales;
        }
    } catch (err) {
        if (err.name !== "AbortError") {
            console.warn("⚠️ [MAPA_RUTAS_OSRM]: Error consultando OSRM. Recurriendo a fallback vectorial directo local:", err);
        }
    } finally {
        clearTimeout(timerId);
    }

    return [origen, destino];
}

export function limpiarRutaNavegacionGPS() {
    if (osrmAbortController) {
        osrmAbortController.abort();
        osrmAbortController = null;
    }
    detenerAnimacionBarberPole();
    window.paradaObjetivoNavegacion = null;
    window.rutaNavegacionPuntosActiva = [];

    if (polylineVialNavegacion) {
        if (typeof polylineVialNavegacion.setMap === "function") polylineVialNavegacion.setMap(null);
        polylineVialNavegacion = null;
    }

    const btnLimpiar = document.getElementById("btn-limpiar-navegacion-pwa");
    if (btnLimpiar) btnLimpiar.remove();
}

export function limpiarRutaTrazada() {
    if (polilineasCache.tramoActivo) {
        if (typeof polilineasCache.tramoActivo.setMap === "function") polilineasCache.tramoActivo.setMap(null);
        polilineasCache.tramoActivo = null;
    }

    polilineasCache.tramosFaltantes.forEach((p) => {
        if (p && typeof p.setMap === "function") p.setMap(null);
    });
    polilineasCache.tramosFaltantes = [];

    polilineasCache.tramosIntergrupales.forEach((p) => {
        if (p && typeof p.setMap === "function") p.setMap(null);
    });
    polilineasCache.tramosIntergrupales = [];

    if (Array.isArray(coleccionPolilineasActivas)) {
        coleccionPolilineasActivas.forEach((poly) => {
            if (poly && typeof poly.setMap === "function") poly.setMap(null);
        });
        coleccionPolilineasActivas = [];
    }

    if (typeof window !== "undefined" && Array.isArray(window.__POLILINEAS_CLUSTERS__)) {
        window.__POLILINEAS_CLUSTERS__.forEach((poly) => {
            if (poly && typeof poly.setMap === "function") poly.setMap(null);
        });
        window.__POLILINEAS_CLUSTERS__ = [];
    }

    const paradasActivas = window.__CACHE_PARADAS_MACONDO__ || window.paradasRutaActiva || [];
    if (!Array.isArray(paradasActivas) || paradasActivas.length === 0) {
        ultimaListaGruposCache = null;
        ultimoHashPendientes = "";
    }
}

export async function dibujarTrazadosSecuenciales(mapaInstancia, posUbicacionMensajero, listaGruposParadas = [], paradaSeleccionada = null) {
    if (!mapaInstancia || typeof google === "undefined" || !google.maps) return;

    if (listaGruposParadas && listaGruposParadas.length > 0) {
        ultimaMapaInstancia = mapaInstancia;
        ultimaListaGruposCache = listaGruposParadas;
        ultimoHashPendientes = generarHashPendientesActual();
    } else {
        limpiarRutaTrazada();
        return;
    }

    // Si hay navegación punto a punto activa, no superponer trazados secuenciales de grupo
    if (window.paradaObjetivoNavegacion && polylineVialNavegacion) {
        return;
    }

    limpiarRutaTrazada();

    const nodosPendientesLineales = [];

    for (let gIdx = 0; gIdx < listaGruposParadas.length; gIdx++) {
        const paradasPendientesEnGrupo = (listaGruposParadas[gIdx] || []).filter(esParadaPendiente);
        paradasPendientesEnGrupo.forEach((parada) => {
            nodosPendientesLineales.push({ parada, grupoIndex: gIdx });
        });
    }

    if (nodosPendientesLineales.length > 0) {
        let anclaOrigen = null;
        const indexGrupoAncla = nodosPendientesLineales[0].grupoIndex;
        const coordsMensajero = obtenerCoordenadasValidasParada(posUbicacionMensajero);

        if (coordsMensajero) {
            anclaOrigen = new google.maps.LatLng(coordsMensajero.lat, coordsMensajero.lng);
        } else {
            let ultimaCompletada = null;
            for (let gIdx = listaGruposParadas.length - 1; gIdx >= 0; gIdx--) {
                const grupo = listaGruposParadas[gIdx] || [];
                for (let i = grupo.length - 1; i >= 0; i--) {
                    if (!esParadaPendiente(grupo[i])) {
                        ultimaCompletada = grupo[i];
                        break;
                    }
                }
                if (ultimaCompletada) break;
            }
            if (ultimaCompletada) {
                anclaOrigen = extraerLatLngValido(ultimaCompletada);
            }
        }

        if (anclaOrigen) {
            const latLngPrimerNodo = extraerLatLngValido(nodosPendientesLineales[0].parada);
            if (latLngPrimerNodo) {
                const diffLat = Math.abs(anclaOrigen.lat() - latLngPrimerNodo.lat());
                const diffLng = Math.abs(anclaOrigen.lng() - latLngPrimerNodo.lng());

                if (diffLat > 0.0001 || diffLng > 0.0001) {
                    nodosPendientesLineales.unshift({
                        parada: anclaOrigen,
                        grupoIndex: indexGrupoAncla
                    });
                }
            }
        }
    }

    for (let i = 0; i < nodosPendientesLineales.length - 1; i++) {
        const nodoOrigen = nodosPendientesLineales[i];
        const nodoDestino = nodosPendientesLineales[i + 1];

        const latLngA = extraerLatLngValido(nodoOrigen.parada);
        const latLngB = extraerLatLngValido(nodoDestino.parada);

        if (latLngA && latLngB) {
            const esMismoGrupo = nodoOrigen.grupoIndex === nodoDestino.grupoIndex;
            const colorTramo = esMismoGrupo ? "#ffb300" : COLOR_CONECTOR_INTERGRUPAL;
            const opacidadTramo = esMismoGrupo ? 0.35 : 0.45;

            const simboloBarberPoleEstatico = {
                path: "M -3,-6 L 3,6",
                strokeColor: colorTramo,
                strokeOpacity: 0.8,
                strokeWeight: 3,
                scale: 1.4
            };

            const polyTramo = new google.maps.Polyline({
                path: [latLngA, latLngB],
                geodesic: true,
                strokeColor: colorTramo,
                strokeOpacity: opacidadTramo,
                strokeWeight: 5,
                icons: [{
                    icon: simboloBarberPoleEstatico,
                    offset: "0",
                    repeat: "12px"
                }],
                zIndex: esMismoGrupo ? 900 : 950,
                map: mapaInstancia
            });

            if (esMismoGrupo) {
                polilineasCache.tramosFaltantes.push(polyTramo);
            } else {
                polilineasCache.tramosIntergrupales.push(polyTramo);
            }
        }
    }
}

export async function trazarPolilineaRuta(listaPedidos, zonaFoco = null, mapaInstancia = null) {
    const mapaTarget = mapaInstancia || (typeof window !== "undefined" && (window.mapaVisorInstancia || window.mapaMensajero || window.mapaInstanciaGlobal || (window.renderRutasMensajero && window.renderRutasMensajero.getMap())));

    if (!listaPedidos || !Array.isArray(listaPedidos) || listaPedidos.length < 1) {
        limpiarRutaTrazada();
        return;
    }
    if (!mapaTarget || typeof google === "undefined" || !google.maps) return;

    const targetCanonico = zonaFoco ? estandarizarZonaCanonica(zonaFoco) : null;
    const paradasFiltradas = targetCanonico ? listaPedidos.filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico) : listaPedidos;

    if (paradasFiltradas.length < 2) {
        limpiarRutaTrazada();
        return;
    }

    const clustersMap = new Map();
    paradasFiltradas.forEach((parada, idx) => {
        const grupoKey = parada.grupoId || `GRUPO-${String(Math.ceil((idx + 1) / 4)).padStart(2, "0")}`;
        if (!clustersMap.has(grupoKey)) clustersMap.set(grupoKey, []);
        clustersMap.get(grupoKey).push(parada);
    });

    const listaGruposOrdenados = Array.from(clustersMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([_, paradas]) => {
            return paradas.sort((a, b) => {
                const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || a.orden || 0, 10);
                const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || b.orden || 0, 10);
                return seqA - seqB;
            });
        });

    const posMensajero = window.posicionActualMensajero || null;
    const paradaTarget = window.paradaObjetivoNavegacion || paradasFiltradas.find(esParadaPendiente) || paradasFiltradas[0];

    await dibujarTrazadosSecuenciales(mapaTarget, posMensajero, listaGruposOrdenados, paradaTarget);
}

export async function trazarRutaNavegacionInternaGPS(paradaDestino = null, centrarVista = true) {
    const mapa = window.mapaMensajero || window.mapaInstancia || window.mapaInstanciaGlobal;
    if (!mapa || typeof google === "undefined" || !google.maps) return;

    const objetivo = paradaDestino || window.paradaObjetivoNavegacion;
    if (!objetivo) return;

    const destLatLng = extraerLatLngValido(objetivo);
    if (!destLatLng) return;

    const origenCoords = obtenerCoordenadasValidasParada(window.posicionActualMensajero);
    if (!origenCoords) {
        if ("geolocation" in navigator) {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    window.posicionActualMensajero = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                    trazarRutaNavegacionInternaGPS(objetivo, centrarVista);
                },
                () => {
                    window.posicionActualMensajero = { lat: 3.4516467, lng: -76.5319854 };
                    trazarRutaNavegacionInternaGPS(objetivo, centrarVista);
                },
                { enableHighAccuracy: true, timeout: 6000 }
            );
        }
        return;
    }

    window.paradaObjetivoNavegacion = objetivo;
    limpiarRutaTrazada();

    const origenLatLng = new google.maps.LatLng(origenCoords.lat, origenCoords.lng);
    const pathVial = await obtenerPuntosRutaCalle(origenLatLng, destLatLng);

    // Verificar que el objetivo no haya sido cancelado mientras se esperaba OSRM
    if (!window.paradaObjetivoNavegacion) return;

    if (pathVial && pathVial.length > 0) {
        window.rutaNavegacionPuntosActiva = pathVial.map((pt) => ({ lat: pt.lat(), lng: pt.lng() }));

        if (polylineVialNavegacion) polylineVialNavegacion.setMap(null);

        const simboloBarberPoleAnimado = {
            path: "M -3,-6 L 3,6",
            strokeColor: "#00e5ff",
            strokeOpacity: 1,
            strokeWeight: 4,
            scale: 1.5
        };

        polylineVialNavegacion = new google.maps.Polyline({
            path: pathVial,
            geodesic: true,
            strokeColor: "#00e5ff",
            strokeOpacity: 0.9,
            strokeWeight: 7,
            icons: [{ icon: simboloBarberPoleAnimado, offset: "0%", repeat: "12px" }],
            zIndex: 99999,
            map: mapa
        });

        iniciarAnimacionBarberPole(polylineVialNavegacion);

        if (centrarVista) {
            const bounds = new google.maps.LatLngBounds();
            pathVial.forEach((pt) => bounds.extend(pt));
            mapa.fitBounds(bounds);
        }
    }
}

if (typeof window !== "undefined") {
    setInterval(async () => {
        if (document.hidden || watchdogEjecutando || !ultimaMapaInstancia || !ultimaListaGruposCache) return;

        watchdogEjecutando = true;
        try {
            const estaNavegando = !!window.paradaObjetivoNavegacion || !!polylineVialNavegacion;
            const hashActual = generarHashPendientesActual();

            if (navegadorActivoPrevio && !estaNavegando) {
                ultimoHashPendientes = hashActual;
                await dibujarTrazadosSecuenciales(ultimaMapaInstancia, window.posicionActualMensajero || null, ultimaListaGruposCache);
            } else if (!estaNavegando && hashActual !== ultimoHashPendientes) {
                ultimoHashPendientes = hashActual;
                await dibujarTrazadosSecuenciales(ultimaMapaInstancia, window.posicionActualMensajero || null, ultimaListaGruposCache);
            }

            navegadorActivoPrevio = estaNavegando;
        } finally {
            watchdogEjecutando = false;
        }
    }, 1500);
}

export async function trazarRutaPorZonaAislada(paradasZona, zonaFoco = null) {
    return trazarPolilineaRuta(paradasZona, zonaFoco);
}

if (typeof window !== "undefined") {
    window.dibujarTrazadosSecuenciales = dibujarTrazadosSecuenciales;
    window.limpiarPolilineasRuta = limpiarRutaTrazada;
    window.trazarPolilineaRuta = trazarPolilineaRuta;
    window.trazarRutaPorZonaAislada = trazarRutaPorZonaAislada;
    window.trazarRutaNavegacionInternaGPS = trazarRutaNavegacionInternaGPS;
    window.limpiarRutaNavegacionGPS = limpiarRutaNavegacionGPS;
    window.limpiarRutaTrazada = limpiarRutaTrazada;
    window.limpiarPolilineasMapa = limpiarRutaTrazada;
}