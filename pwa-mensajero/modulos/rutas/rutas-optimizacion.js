/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE OPTIMIZACIÓN Y SECUENCIACIÓN EN CASCADA
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-optimizacion.js
 * Arquitectura: Cascada 100% OpenStreetMap $0.00 COP (Nivel 1: OSRM -> Nivel 2: Haversine Local Offline)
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
    const zonaIdSeguro = targetCanonico.replace(/[^a-zA-Z0-9_-]/g, "_");
    const selectInicio = document.getElementById(`select-inicio-${zonaIdSeguro}`);
    const selectFin = document.getElementById(`select-fin-${zonaIdSeguro}`);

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
// NIVEL 1: OSRM OPEN SOURCE ROUTING MACHINE ($0.00 COP)
// =========================================================================
async function optimizarNivel1OSRM(nodoInicio, intermedios, nodoFin) {
    console.log("🌐 [NIVEL_1_OSRM]: Intentando optimización de ruta vía OSRM ($0.00 COP)...");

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
// NIVEL 2: ALGORITMO GEODÉSICO LOCAL HAVERSINE (OFFLINE / $0.00 COP)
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
        console.warn(`⚠️ [OPTIMIZADOR_EN_CASCADA]: Falló Nivel 1 (OSRM), conmutando a Haversine offline: ${errOSRM.message}`);
        paradasOptimizadas = optimizarNivel2Haversine(nodoInicio, intermedios, nodoFin);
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