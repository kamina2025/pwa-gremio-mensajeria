/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE OPTIMIZACIÓN Y SECUENCIACIÓN EN CASCADA
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-optimizacion.js
 * Arquitectura: Cascada $0.00 COP (Nivel 1: OSRM -> Nivel 2: Haversine Local -> Nivel 3: Google Maps)
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import {
    obtenerIdUnicoParada,
    recalcularSecuenciasGlobales,
    garantizarPrecedenciaContratos
} from "./rutas-normalizador.js";

function calcularDistanciaHaversine(lat1, lon1, lat2, lon2) {
    const R = 6371e3;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function obtenerCoordenadasValidas(p) {
    const lat = parseFloat(p?.lat ?? p?.latitud ?? p?.coordenadas?.lat);
    const lng = parseFloat(p?.lng ?? p?.longitud ?? p?.coordenadas?.lng);
    if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
        return { lat, lng };
    }
    return null;
}

function ordenarPorSecuenciaActual(paradas) {
    return [...paradas].sort((a, b) => {
        const seqA = parseInt(a.consecutivoZona ?? a.secuenciaZona ?? a.secuencia ?? 0, 10);
        const seqB = parseInt(b.consecutivoZona ?? b.secuenciaZona ?? b.secuencia ?? 0, 10);
        return seqA - seqB;
    });
}

function prepararEstructuraInicioFin(paradasZona, targetCanonico) {
    const ordenadas = ordenarPorSecuenciaActual(paradasZona);
    const selectInicio = document.getElementById(`select-inicio-${targetCanonico}`);
    const selectFin = document.getElementById(`select-fin-${targetCanonico}`);

    const idInicio = selectInicio?.value || "";
    const idFin = selectFin?.value || "";

    let nodoInicio = null;
    let nodoFin = null;
    const intermedios = [];

    ordenadas.forEach((p) => {
        const pid = obtenerIdUnicoParada(p);
        if (idInicio && pid === idInicio && !nodoInicio) {
            nodoInicio = { ...p, esInicioZona: true, esFinZona: false };
        } else if (idFin && pid === idFin && pid !== idInicio && !nodoFin) {
            nodoFin = { ...p, esInicioZona: false, esFinZona: true };
        } else {
            intermedios.push({ ...p, esInicioZona: false, esFinZona: false });
        }
    });

    if (!nodoInicio && intermedios.length > 0) {
        nodoInicio = intermedios.shift();
    }

    return { nodoInicio, intermedios, nodoFin };
}

async function aplicarYPersistirNuevoOrden(paradasZonaOrdenadas, todasLasParadas) {
    const paradasConPrecedencia = garantizarPrecedenciaContratos(paradasZonaOrdenadas);
    const mapaNuevosOrdenes = new Map();

    paradasConPrecedencia.forEach((paradaOriginal, idx) => {
        const parada = structuredClone(paradaOriginal);
        parada.consecutivoZona = idx + 1;
        parada.secuenciaZona = idx + 1;
        parada.updated_at = new Date().toISOString();
        mapaNuevosOrdenes.set(obtenerIdUnicoParada(parada), parada);
    });

    const paradasOtrasZonas = todasLasParadas
        .filter((p) => !mapaNuevosOrdenes.has(obtenerIdUnicoParada(p)))
        .map((p) => structuredClone(p));

    const listaGlobalActualizada = recalcularSecuenciasGlobales([
        ...paradasOtrasZonas,
        ...Array.from(mapaNuevosOrdenes.values())
    ]);

    await guardarRutaZonificada(listaGlobalActualizada);

    try {
        localStorage.setItem("ruta_zonificada", JSON.stringify(listaGlobalActualizada));
    } catch (e) {
        console.warn("⚠️ [LOCAL_FIRST_PERSIST]: Error al guardar en localStorage:", e);
    }

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaGlobalActualizada);
    window.paradasMemoriaLocal = structuredClone(listaGlobalActualizada);
    window.paradasRutaActiva = structuredClone(listaGlobalActualizada);
    window.pedidosGlobales = structuredClone(listaGlobalActualizada);

    if (typeof window.renderizarParadasZonificadasUI === "function") {
        await window.renderizarParadasZonificadasUI(listaGlobalActualizada);
    }
    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI(listaGlobalActualizada);
    }

    console.log(`💾 [LOCAL_FIRST_PERSIST]: ${listaGlobalActualizada.length} paradas guardadas atómicamente en IndexedDB, localStorage y RAM.`);
    return listaGlobalActualizada;
}

// =========================================================================
// NIVEL 1: OSRM OPEN SOURCE ROUTING MACHINE ($0.00 USD)
// =========================================================================
async function optimizarNivel1OSRM(nodoInicio, intermedios, nodoFin) {
    console.log("🌐 [NIVEL_1_OSRM]: Intentando optimización de ruta vía OSRM ($0 USD)...");

    const secuenciaMapeo = [];
    if (nodoInicio) secuenciaMapeo.push(nodoInicio);
    intermedios.forEach((p) => secuenciaMapeo.push(p));
    if (nodoFin) secuenciaMapeo.push(nodoFin);

    const conCoords = [];
    const sinCoords = [];

    secuenciaMapeo.forEach((p) => {
        const c = obtenerCoordenadasValidas(p);
        if (c) conCoords.push({ parada: p, coords: c });
        else sinCoords.push(p);
    });

    if (conCoords.length < 2) {
        return [...secuenciaMapeo];
    }

    const coordString = conCoords.map((item) => `${item.coords.lng},${item.coords.lat}`).join(";");
    const sourceParam = nodoInicio && obtenerCoordenadasValidas(nodoInicio) ? "first" : "any";
    const destParam = nodoFin && obtenerCoordenadasValidas(nodoFin) ? "last" : "any";
    const roundtripParam = destParam === "last" ? "false" : "true";

    const urlOSRM = `https://router.project-osrm.org/trip/v1/driving/${coordString}?source=${sourceParam}&destination=${destParam}&roundtrip=${roundtripParam}`;

    const controlador = new AbortController();
    const timeoutId = setTimeout(() => controlador.abort(), 5000);

    try {
        const resp = await fetch(urlOSRM, { signal: controlador.signal });
        clearTimeout(timeoutId);

        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();

        if (data.code !== "Ok" || !Array.isArray(data.waypoints)) {
            throw new Error(data.message || "Respuesta OSRM inválida");
        }

        const reordenadas = new Array(conCoords.length);
        data.waypoints.forEach((wp, idxEntrada) => {
            const posOptimizada = typeof wp.waypoint_index === "number" ? wp.waypoint_index : idxEntrada;
            reordenadas[posOptimizada] = conCoords[idxEntrada].parada;
        });

        const resultadoLimpio = reordenadas.filter(Boolean);
        console.log("✅ [NIVEL_1_OSRM]: Ruta optimizada con éxito vía OSRM.");
        return [...resultadoLimpio, ...sinCoords];
    } catch (err) {
        clearTimeout(timeoutId);
        throw err;
    }
}

// =========================================================================
// NIVEL 2: ALGORITMO GEODÉSICO LOCAL HAVERSINE (OFFLINE / $0.00 USD)
// =========================================================================
function optimizarNivel2Haversine(nodoInicio, intermedios, nodoFin) {
    console.log("📐 [NIVEL_2_HAVERSINE]: Ejecutando reordenamiento local geodésico...");
    const resultado = [];
    const pendientes = [...intermedios];
    const sinCoords = [];

    let actual = nodoInicio;
    if (actual) {
        resultado.push(actual);
    }

    while (pendientes.length > 0) {
        const coordsActual = obtenerCoordenadasValidas(actual);
        if (!coordsActual) {
            resultado.push(...pendientes);
            break;
        }

        let mejorIdx = -1;
        let menorDistancia = Infinity;

        for (let i = 0; i < pendientes.length; i++) {
            const cCand = obtenerCoordenadasValidas(pendientes[i]);
            if (!cCand) continue;
            const d = calcularDistanciaHaversine(coordsActual.lat, coordsActual.lng, cCand.lat, cCand.lng);
            if (d < menorDistancia) {
                menorDistancia = d;
                mejorIdx = i;
            }
        }

        if (mejorIdx === -1) {
            sinCoords.push(...pendientes);
            break;
        }

        actual = pendientes.splice(mejorIdx, 1)[0];
        resultado.push(actual);
    }

    resultado.push(...sinCoords);
    if (nodoFin) {
        resultado.push(nodoFin);
    }

    console.log("✅ [NIVEL_2_HAVERSINE]: Ruta optimizada localmente por Haversine.");
    return resultado;
}

// =========================================================================
// NIVEL 3: GOOGLE MAPS DIRECTIONS API (RESPALDO OPCIONAL)
// =========================================================================
async function optimizarNivel3GoogleMaps(nodoInicio, intermedios, nodoFin) {
    if (typeof google === "undefined" || !google.maps || !google.maps.DirectionsService) {
        throw new Error("SDK de Google Maps Directions no disponible");
    }

    const origenCoords = obtenerCoordenadasValidas(nodoInicio);
    const destinoBase = nodoFin || intermedios[intermedios.length - 1];
    const destinoCoords = obtenerCoordenadasValidas(destinoBase);

    if (!origenCoords || !destinoCoords) {
        throw new Error("Faltan coordenadas para Nivel 3 Google Maps");
    }

    const waypointsIntermedios = nodoFin ? intermedios : intermedios.slice(0, -1);
    const waypointsValidos = [];
    const indicesValidos = [];

    waypointsIntermedios.forEach((p, idx) => {
        const c = obtenerCoordenadasValidas(p);
        if (c) {
            waypointsValidos.push({ location: new google.maps.LatLng(c.lat, c.lng), stopover: true });
            indicesValidos.push(idx);
        }
    });

    const directionsService = new google.maps.DirectionsService();
    const result = await new Promise((resolve, reject) => {
        directionsService.route(
            {
                origin: new google.maps.LatLng(origenCoords.lat, origenCoords.lng),
                destination: new google.maps.LatLng(destinoCoords.lat, destinoCoords.lng),
                waypoints: waypointsValidos,
                optimizeWaypoints: true,
                travelMode: google.maps.TravelMode.DRIVING
            },
            (res, status) => {
                if (status === "OK" && res?.routes?.[0]) resolve(res);
                else reject(new Error(`Google Directions status: ${status}`));
            }
        );
    });

    const ordenGoogle = result.routes[0].waypoint_order || [];
    const reordenados = ordenGoogle.map((i) => waypointsIntermedios[indicesValidos[i]]).filter(Boolean);
    const usados = new Set(reordenados.map((p) => obtenerIdUnicoParada(p)));
    const restantes = waypointsIntermedios.filter((p) => !usados.has(obtenerIdUnicoParada(p)));

    const salida = [];
    if (nodoInicio) salida.push(nodoInicio);
    salida.push(...reordenados, ...restantes);
    if (destinoBase) salida.push(destinoBase);

    return salida;
}

// =========================================================================
// CONTROLADORES PÚBLICOS DE INVERSIÓN Y OPTIMIZACIÓN EN CASCADA
// =========================================================================

export async function invertirSecuenciaRutaZona(zonaNombre) {
    const targetCanonico = estandarizarZonaCanonica(zonaNombre);
    console.log(`🔄 [INVERSOR_RUTA]: Invirtiendo sentido de ruta para Zona '${targetCanonico}'`);

    const todasLasParadas =
        (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    const paradasZona = todasLasParadas.filter((p) => obtenerZonaParadaCanonica(p) === targetCanonico);

    if (paradasZona.length < 2) return todasLasParadas;

    const invertidas = ordenarPorSecuenciaActual(paradasZona).reverse();
    const resultado = await aplicarYPersistirNuevoOrden(invertidas, todasLasParadas);

    if (typeof window.calcularRutaAisladaPorZona === "function") {
        await window.calcularRutaAisladaPorZona(targetCanonico, true);
    }

    console.log(`✅ [INVERSOR_RUTA]: Secuencia invertida para ${invertidas.length} paradas.`);
    return resultado;
}

export async function optimizarRutaPorProximidadZona(zonaNombre) {
    const targetCanonico = estandarizarZonaCanonica(zonaNombre);
    console.log(`⚡ [OPTIMIZADOR_EN_CASCADA]: Ejecutando para Zona '${targetCanonico}'`);

    const todasLasParadas =
        (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    const paradasZona = todasLasParadas.filter((p) => obtenerZonaParadaCanonica(p) === targetCanonico);

    if (paradasZona.length < 2) return todasLasParadas;

    const { nodoInicio, intermedios, nodoFin } = prepararEstructuraInicioFin(paradasZona, targetCanonico);
    let paradasOptimizadas = null;

    try {
        paradasOptimizadas = await optimizarNivel1OSRM(nodoInicio, intermedios, nodoFin);
    } catch (errOSRM) {
        console.warn(`⚠️ [OPTIMIZADOR_EN_CASCADA]: Falló Nivel 1 (OSRM): ${errOSRM.message}`);
        try {
            paradasOptimizadas = optimizarNivel2Haversine(nodoInicio, intermedios, nodoFin);
        } catch (errHaversine) {
            console.warn(`⚠️ [OPTIMIZADOR_EN_CASCADA]: Falló Nivel 2 (Haversine): ${errHaversine.message}`);
            paradasOptimizadas = await optimizarNivel3GoogleMaps(nodoInicio, intermedios, nodoFin);
        }
    }

    const resultadoGlobal = await aplicarYPersistirNuevoOrden(paradasOptimizadas, todasLasParadas);

    if (typeof window.calcularRutaAisladaPorZona === "function") {
        await window.calcularRutaAisladaPorZona(targetCanonico, true);
    }

    console.log("✅ [OPTIMIZADOR_EN_CASCADA]: Ruta optimizada, agrupada y sincronizada exitosamente.");
    return resultadoGlobal;
}

if (typeof window !== "undefined") {
    window.optimizarRutaPorProximidadZona = optimizarRutaPorProximidadZona;
    window.invertirSecuenciaRutaZona = invertirSecuenciaRutaZona;
}