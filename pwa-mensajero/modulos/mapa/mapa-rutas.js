/**
 * PROTOCOLO MACONDO - SUBSISTEMA MAPA: TRAZADO, MINIRUTAS Y NAVEGACIÓN GPS (LEAFLET + OSRM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-rutas.js
 * Arquitectura: Leaflet / OSRM Routing Client / Local-First / $0.00 COP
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

const polilineasCache = {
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
    window.paradaObjetivoNavegacion = window.paradaObjetivoNavegacion || null;
    window.rutaNavegacionPuntosActiva = window.rutaNavegacionPuntosActiva || [];
    window.__POLILINEAS_CLUSTERS__ = window.__POLILINEAS_CLUSTERS__ || [];
}

function obtenerInstanciaMapaActiva(mapaExplicito = null) {
    if (mapaExplicito) return mapaExplicito;
    if (typeof window === "undefined") return null;
    return (
        window.mapaVisorInstancia ||
        window.mapaMensajero ||
        window.mapaInstanciaGlobal ||
        window.mapaInstancia ||
        null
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
        if (!polyline || !polyline._map) {
            animacionPasoId = null;
            return;
        }

        const deltaMs = ahora - ultimoTimestamp;
        if (deltaMs >= 33) {
            ultimoTimestamp = ahora;
            offsetBarberPoleActual = (offsetBarberPoleActual - deltaMs * 0.04) % 48;
            if (polyline._path) {
                polyline._path.style.strokeDashoffset = `${offsetBarberPoleActual.toFixed(1)}px`;
            }
        }

        animacionPasoId = requestAnimationFrame(pasoAnimacion);
    }

    animacionPasoId = requestAnimationFrame(pasoAnimacion);
}

function extraerCoordenadaValida(punto) {
    if (!punto) return null;
    if (Array.isArray(punto) && punto.length >= 2) {
        return esCoordenadaValida(punto[0], punto[1]) ? { lat: Number(punto[0]), lng: Number(punto[1]) } : null;
    }
    const candidato = punto.ubicacion ? punto.ubicacion : punto.centroide ? punto.centroide : punto;
    return obtenerCoordenadasValidasParada(candidato);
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
        lat += result & 1 ? ~(result >> 1) : result >> 1;

        shift = 0;
        result = 0;
        do {
            byte = str.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lng += result & 1 ? ~(result >> 1) : result >> 1;

        coordinates.push({ lat: lat / factor, lng: lng / factor });
    }
    return coordinates;
}

async function obtenerPuntosRutaCalle(origen, destino) {
    if (!origen || !destino) return [];

    if (Math.abs(origen.lat - destino.lat) < 0.00005 && Math.abs(origen.lng - destino.lng) < 0.00005) {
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
        const url = `https://router.project-osrm.org/route/v1/driving/${origen.lng},${origen.lat};${destino.lng},${destino.lat}?overview=full&geometries=polyline`;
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

function removerCapaLeaflet(capa) {
    if (capa && typeof capa.remove === "function") {
        capa.remove();
    }
}

export function limpiarRutaNavegacionGPS() {
    if (osrmAbortController) {
        osrmAbortController.abort();
        osrmAbortController = null;
    }
    detenerAnimacionBarberPole();
    window.paradaObjetivoNavegacion = null;
    window.rutaNavegacionPuntosActiva = [];

    removerCapaLeaflet(polylineVialNavegacion);
    polylineVialNavegacion = null;

    const btnLimpiar = document.getElementById("btn-limpiar-navegacion-pwa");
    if (btnLimpiar) btnLimpiar.remove();
}

export function limpiarRutaTrazada() {
    removerCapaLeaflet(polilineasCache.tramoActivo);
    polilineasCache.tramoActivo = null;

    polilineasCache.tramosFaltantes.forEach(removerCapaLeaflet);
    polilineasCache.tramosFaltantes = [];

    polilineasCache.tramosIntergrupales.forEach(removerCapaLeaflet);
    polilineasCache.tramosIntergrupales = [];

    if (Array.isArray(coleccionPolilineasActivas)) {
        coleccionPolilineasActivas.forEach(removerCapaLeaflet);
        coleccionPolilineasActivas = [];
    }

    if (typeof window !== "undefined" && Array.isArray(window.__POLILINEAS_CLUSTERS__)) {
        window.__POLILINEAS_CLUSTERS__.forEach(removerCapaLeaflet);
        window.__POLILINEAS_CLUSTERS__ = [];
    }

    const paradasActivas = window.__CACHE_PARADAS_MACONDO__ || window.paradasRutaActiva || [];
    if (!Array.isArray(paradasActivas) || paradasActivas.length === 0) {
        ultimaListaGruposCache = null;
        ultimoHashPendientes = "";
    }
}

export async function dibujarTrazadosSecuenciales(mapaInstancia, posUbicacionMensajero, listaGruposParadas = []) {
    const mapa = obtenerInstanciaMapaActiva(mapaInstancia);
    if (!mapa || typeof L === "undefined") return;

    if (Array.isArray(listaGruposParadas) && listaGruposParadas.length > 0) {
        ultimaMapaInstancia = mapa;
        ultimaListaGruposCache = listaGruposParadas;
        ultimoHashPendientes = generarHashDesdeGrupos(listaGruposParadas);
    } else {
        ultimaListaGruposCache = null;
        ultimoHashPendientes = "";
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
            anclaOrigen = coordsMensajero;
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
                anclaOrigen = extraerCoordenadaValida(ultimaCompletada);
            }
        }

        if (anclaOrigen) {
            const coordPrimerNodo = extraerCoordenadaValida(nodosPendientesLineales[0].parada);
            if (coordPrimerNodo) {
                const diffLat = Math.abs(anclaOrigen.lat - coordPrimerNodo.lat);
                const diffLng = Math.abs(anclaOrigen.lng - coordPrimerNodo.lng);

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

        const coordA = extraerCoordenadaValida(nodoOrigen.parada);
        const coordB = extraerCoordenadaValida(nodoDestino.parada);

        if (coordA && coordB) {
            const esMismoGrupo = nodoOrigen.grupoIndex === nodoDestino.grupoIndex;
            const colorTramo = esMismoGrupo ? "#ffb300" : COLOR_CONECTOR_INTERGRUPAL;

            const polyTramo = L.polyline(
                [
                    [coordA.lat, coordA.lng],
                    [coordB.lat, coordB.lng]
                ],
                {
                    color: colorTramo,
                    opacity: esMismoGrupo ? 0.65 : 0.75,
                    weight: 4,
                    dashArray: "10, 8"
                }
            ).addTo(mapa);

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
        ultimaListaGruposCache = null;
        ultimoHashPendientes = "";
        limpiarRutaTrazada();
        return;
    }
    if (!mapaTarget || typeof L === "undefined") return;

    const targetCanonico = zonaFoco && zonaFoco !== "TODAS" ? estandarizarZonaCanonica(zonaFoco) : null;
    ultimaZonaFocoCache = targetCanonico;

    const paradasFiltradas = targetCanonico
        ? listaPedidos.filter((p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetCanonico)
        : listaPedidos;

    if (paradasFiltradas.length < 1) {
        ultimaListaGruposCache = null;
        ultimoHashPendientes = "";
        limpiarRutaTrazada();
        return;
    }

    const listaGruposOrdenados = agruparParadasPorCluster(paradasFiltradas);
    const posMensajero = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero || null;

    await dibujarTrazadosSecuenciales(mapaTarget, posMensajero, listaGruposOrdenados);
}

export async function trazarRutaNavegacionInternaGPS(paradaDestino = null, centrarVista = true) {
    const mapa = obtenerInstanciaMapaActiva();
    if (!mapa || typeof L === "undefined") return;

    const objetivo = paradaDestino || window.paradaObjetivoNavegacion;
    if (!objetivo) return;

    const destCoord = extraerCoordenadaValida(objetivo);
    if (!destCoord) return;

    window.paradaObjetivoNavegacion = objetivo;

    const origenCoords = obtenerCoordenadasValidasParada(
        window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero
    );

    if (!origenCoords) {
        const fijarYReintentar = (lat, lng, esEstimado, precision) => {
            if (!window.paradaObjetivoNavegacion) return;
            if (typeof window.renderizarUbicacionGpsEnMapa === "function") {
                window.renderizarUbicacionGpsEnMapa(lat, lng, 0, esEstimado, precision);
            } else {
                window.posicionActualMensajero = { lat, lng, esEstimado, timestamp: Date.now() };
            }
            trazarRutaNavegacionInternaGPS(objetivo, centrarVista);
        };

        if (typeof navigator !== "undefined" && "geolocation" in navigator) {
            navigator.geolocation.getCurrentPosition(
                (pos) => fijarYReintentar(pos.coords.latitude, pos.coords.longitude, false, pos.coords.accuracy),
                () => fijarYReintentar(3.442708, -76.493357, true, 999),
                { enableHighAccuracy: true, timeout: 6000 }
            );
        } else {
            fijarYReintentar(3.442708, -76.493357, true, 999);
        }
        return;
    }

    limpiarRutaTrazada();

    const pathVial = await obtenerPuntosRutaCalle(origenCoords, destCoord);
    if (!pathVial || !window.paradaObjetivoNavegacion) return;

    if (pathVial.length > 0) {
        window.rutaNavegacionPuntosActiva = pathVial.map((pt) => ({ lat: pt.lat, lng: pt.lng }));
        const latLngsLeaflet = pathVial.map((pt) => [pt.lat, pt.lng]);

        removerCapaLeaflet(polylineVialNavegacion);

        polylineVialNavegacion = L.polyline(latLngsLeaflet, {
            color: "#00e5ff",
            opacity: 0.92,
            weight: 6,
            dashArray: "14, 10"
        }).addTo(mapa);

        iniciarAnimacionBarberPole(polylineVialNavegacion);

        if (centrarVista) {
            mapa.fitBounds(L.latLngBounds(latLngsLeaflet), { padding: [45, 45] });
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

        // Si la caché global existe pero quedó en 0 paradas, purgar trazos residuales
        if (Array.isArray(cacheGlobal) && cacheGlobal.length === 0) {
            if (ultimaListaGruposCache || ultimoHashPendientes) {
                ultimaListaGruposCache = null;
                ultimoHashPendientes = "";
                limpiarRutaTrazada();
            }
            return;
        }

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
                const posActual = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero || null;
                await dibujarTrazadosSecuenciales(mapaActivo, posActual, gruposEvaluar);
            }

            navegadorActivoPrevio = estaNavegando;
        } finally {
            watchdogEjecutando = false;
        }
    }, 1500);

    window.dibujarTrazadosSecuenciales = dibujarTrazadosSecuenciales;
    window.limpiarPolilineasRuta = limpiarRutaTrazada;
    window.trazarPolilineaRuta = trazarPolilineaRuta;
    window.trazarRutaPorZonaAislada = trazarPolilineaRuta;
    window.trazarRutaNavegacionInternaGPS = trazarRutaNavegacionInternaGPS;
    window.limpiarRutaNavegacionGPS = limpiarRutaNavegacionGPS;
    window.limpiarRutaTrazada = limpiarRutaTrazada;
    window.limpiarPolilineasMapa = limpiarRutaTrazada;
}