/**
 * PROTOCOLO MACONDO - SUBSISTEMA MAPA: SERVICIO DE TRAZADO, MINIRUTAS Y NAVEGACIÓN GPS INTRAMURAL
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-rutas.js
 * Arquitectura: Google Maps JavaScript API / OSRM Routing Client / Local-First / $0.00 COP
 */

import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { obtenerCoordenadasValidasParada, esCoordenadaValida } from "./utils/mapa-coordenadas.js";

const COLOR_CONECTOR_INTERGRUPAL = "#d2a8ff";
const OSRM_TIMEOUT_MS = 4500;
const ESTADOS_CERRADOS = new Set([
    "completado",
    "entregado",
    "no-entregado",
    "no entregado",
    "fallido",
    "novedad",
    "finalizado",
    "cancelado"
]);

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
let ultimaZonaFocoCache = null;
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

function obtenerInstanciaMapaActiva(mapaExplicito = null) {
    if (mapaExplicito) return mapaExplicito;
    if (typeof window === "undefined") return null;
    return (
        window.mapaVisorInstancia ||
        window.mapaMensajero ||
        window.mapaInstanciaGlobal ||
        window.mapaInstancia ||
        (window.renderRutasMensajero && typeof window.renderRutasMensajero.getMap === "function"
            ? window.renderRutasMensajero.getMap()
            : null)
    );
}

const esParadaPendiente = (p) => {
    if (!p) return false;
    if (p.completada === true || p.completada === "true" || p.completada === 1 || p.completada === "1") {
        return false;
    }

    const estadoActual = String(p.estado || p.status || "").toLowerCase().trim();
    return !ESTADOS_CERRADOS.has(estadoActual);
};

function agruparParadasPorCluster(listaParadas = []) {
    const clustersMap = new Map();
    listaParadas.forEach((parada, idx) => {
        if (!parada) return;
        const grupoKey = parada.grupoId || `GRUPO-${String(Math.ceil((idx + 1) / 4)).padStart(2, "0")}`;
        if (!clustersMap.has(grupoKey)) clustersMap.set(grupoKey, []);
        clustersMap.get(grupoKey).push(parada);
    });

    return Array.from(clustersMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([, paradas]) =>
            paradas.sort((a, b) => {
                const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || a.orden || 0, 10);
                const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || b.orden || 0, 10);
                return seqA - seqB;
            })
        );
}

function generarHashDesdeGrupos(listaGrupos) {
    if (!Array.isArray(listaGrupos) || listaGrupos.length === 0) return "";
    const pendientes = [];
    listaGrupos.forEach((grupo) => {
        pendientes.push(...(grupo || []).filter(esParadaPendiente));
    });
    return pendientes
        .map((p, index) => {
            const idStr = String(p.id || p.scc || p.ssc || p.direccion || "").trim();
            const seq = p.consecutivoZona || p.secuenciaZona || p.secuencia || p.orden || index;
            const coords = obtenerCoordenadasValidasParada(p);
            const coordKey = coords ? `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}` : "nocoord";
            return `${idStr}_${seq}_${p.estado || "pending"}_${coordKey}`;
        })
        .join("|");
}

function detenerAnimacionBarberPole() {
    if (animacionPasoId) {
        cancelAnimationFrame(animacionPasoId);
        animacionPasoId = null;
    }
}

function iniciarAnimacionBarberPole(polyline) {
    detenerAnimacionBarberPole();
    let ultimoTimestamp = performance.now();

    function pasoAnimacion(ahora) {
        if (!polyline || typeof polyline.getMap !== "function" || !polyline.getMap()) {
            animacionPasoId = null;
            return;
        }

        const deltaMs = ahora - ultimoTimestamp;
        if (deltaMs >= 33) {
            ultimoTimestamp = ahora;
            offsetBarberPoleActual = (offsetBarberPoleActual + (deltaMs * 0.018)) % 100;

            const icons = polyline.get("icons");
            if (icons && icons[0]) {
                icons[0].offset = `${offsetBarberPoleActual.toFixed(1)}%`;
                polyline.set("icons", icons);
            }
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
    let index = 0;
    let lat = 0;
    let lng = 0;
    const coordinates = [];
    let shift = 0;
    let result = 0;
    let byte = null;
    const factor = Math.pow(10, precision);

    while (index < str.length) {
        byte = null;
        shift = 0;
        result = 0;
        do {
            byte = str.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lat += (result & 1) ? ~(result >> 1) : (result >> 1);

        shift = 0;
        result = 0;
        do {
            byte = str.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lng += (result & 1) ? ~(result >> 1) : (result >> 1);

        if (typeof google !== "undefined" && google.maps) {
            coordinates.push(new google.maps.LatLng(lat / factor, lng / factor));
        }
    }
    return coordinates;
}
async function obtenerPuntosRutaCalle(origen, destino) {
    if (!origen || !destino) return [];

    const latA = origen.lat();
    const lngA = origen.lng();
    const latB = destino.lat();
    const lngB = destino.lng();

    if (Math.abs(latA - latB) < 0.00005 && Math.abs(lngA - lngB) < 0.00005) {
        return [origen, destino];
    }

    if (osrmAbortController) {
        osrmAbortController.abort();
    }
    const controllerActual = new AbortController();
    osrmAbortController = controllerActual;

    let timeoutDisparado = false;
    const timerId = setTimeout(() => {
        timeoutDisparado = true;
        controllerActual.abort();
    }, OSRM_TIMEOUT_MS);

    try {
        const url = `https://router.project-osrm.org/route/v1/driving/${lngA},${latA};${lngB},${latB}?overview=full&geometries=polyline`;
        const resp = await fetch(url, { signal: controllerActual.signal });
        if (!resp.ok) throw new Error(`HTTP Error OSRM: ${resp.status}`);

        const data = await resp.json();
        if (data.routes && data.routes.length > 0 && data.routes[0].geometry) {
            const puntosViales = decodificarPolylineOSRM(data.routes[0].geometry);
            if (puntosViales.length > 0) return puntosViales;
        }
    } catch (err) {
        if (err.name === "AbortError" && !timeoutDisparado) {
            return null;
        }
        console.warn("⚠️ [MAPA_RUTAS_OSRM]: Fallback vectorial directo local:", err.message || err);
    } finally {
        clearTimeout(timerId);
        if (osrmAbortController === controllerActual) {
            osrmAbortController = null;
        }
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
    const mapa = obtenerInstanciaMapaActiva(mapaInstancia);
    if (!mapa || typeof google === "undefined" || !google.maps) return;

    if (Array.isArray(listaGruposParadas) && listaGruposParadas.length > 0) {
        ultimaMapaInstancia = mapa;
        ultimaListaGruposCache = listaGruposParadas;
        ultimoHashPendientes = generarHashDesdeGrupos(listaGruposParadas);
    } else {
        limpiarRutaTrazada();
        return;
    }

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
                map: mapa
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
    const mapaTarget = obtenerInstanciaMapaActiva(mapaInstancia);

    if (!listaPedidos || !Array.isArray(listaPedidos) || listaPedidos.length < 1) {
        ultimaZonaFocoCache = null;
        limpiarRutaTrazada();
        return;
    }
    if (!mapaTarget || typeof google === "undefined" || !google.maps) return;

    const targetCanonico = zonaFoco && zonaFoco !== "TODAS" ? estandarizarZonaCanonica(zonaFoco) : null;
    ultimaZonaFocoCache = targetCanonico;

    const paradasFiltradas = targetCanonico
        ? listaPedidos.filter((p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetCanonico)
        : listaPedidos;

    if (paradasFiltradas.length < 1) {
        limpiarRutaTrazada();
        return;
    }

    const listaGruposOrdenados = agruparParadasPorCluster(paradasFiltradas);
    const posMensajero = window.posicionActualMensajero || null;
    const paradaTarget = window.paradaObjetivoNavegacion || paradasFiltradas.find(esParadaPendiente) || paradasFiltradas[0];

    await dibujarTrazadosSecuenciales(mapaTarget, posMensajero, listaGruposOrdenados, paradaTarget);
}

export async function trazarRutaNavegacionInternaGPS(paradaDestino = null, centrarVista = true) {
    const mapa = obtenerInstanciaMapaActiva();
    if (!mapa || typeof google === "undefined" || !google.maps) return;

    const objetivo = paradaDestino || window.paradaObjetivoNavegacion;
    if (!objetivo) return;

    const destLatLng = extraerLatLngValido(objetivo);
    if (!destLatLng) return;

    const origenCoords = obtenerCoordenadasValidasParada(window.posicionActualMensajero);
    if (!origenCoords) {
        if (typeof navigator !== "undefined" && "geolocation" in navigator) {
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
        } else {
            window.posicionActualMensajero = { lat: 3.4516467, lng: -76.5319854 };
            return trazarRutaNavegacionInternaGPS(objetivo, centrarVista);
        }
        return;
    }

    window.paradaObjetivoNavegacion = objetivo;
    limpiarRutaTrazada();

    const origenLatLng = new google.maps.LatLng(origenCoords.lat, origenCoords.lng);
    const pathVial = await obtenerPuntosRutaCalle(origenLatLng, destLatLng);

    if (!pathVial || !window.paradaObjetivoNavegacion) return;

    if (pathVial.length > 0) {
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
    if (window.__WATCHDOG_MAPA_RUTAS__) {
        clearInterval(window.__WATCHDOG_MAPA_RUTAS__);
    }

    window.__WATCHDOG_MAPA_RUTAS__ = setInterval(async () => {
        const mapaActivo = obtenerInstanciaMapaActiva(ultimaMapaInstancia);
        if (document.hidden || watchdogEjecutando || !mapaActivo) return;

        const cacheGlobal = window.__CACHE_PARADAS_MACONDO__ || window.paradasRutaActiva;
        let gruposEvaluar = ultimaListaGruposCache;

        if (Array.isArray(cacheGlobal) && cacheGlobal.length > 0) {
            const filtradas = ultimaZonaFocoCache
                ? cacheGlobal.filter((p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === ultimaZonaFocoCache)
                : cacheGlobal;
            gruposEvaluar = agruparParadasPorCluster(filtradas);
        }

        if (!gruposEvaluar || gruposEvaluar.length === 0) return;

        watchdogEjecutando = true;
        try {
            const estaNavegando = Boolean(window.paradaObjetivoNavegacion || polylineVialNavegacion);
            const hashActual = generarHashDesdeGrupos(gruposEvaluar);

            if ((navegadorActivoPrevio && !estaNavegando) || (!estaNavegando && hashActual !== ultimoHashPendientes)) {
                ultimoHashPendientes = hashActual;
                await dibujarTrazadosSecuenciales(mapaActivo, window.posicionActualMensajero || null, gruposEvaluar);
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