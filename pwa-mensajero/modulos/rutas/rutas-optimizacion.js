/**
 * PROTOCOLO MACONDO - OPTIMIZADOR DE RUTAS POR PROXIMIDAD Y REORDENAMIENTO
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-optimizacion.js
 * Arquitectura: Local-First / CASCADA DE OPTIMIZACIÓN EN 3 NIVELES:
 *   Nivel 1: OSRM (Open Source Routing Machine) API [Gratis / Red Vial $0 USD]
 *   Nivel 2: Haversine Local (Nearest Neighbor / Geodésico Offline $0 USD]
 *   Nivel 3: Google Maps Directions API [Última Opción de Respaldo Comercial]
 */

import { obtenerIdUnicoParada, recalcularSecuenciasGlobales } from "./rutas-normalizador.js";
import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import { calcularDistanciaHaversine } from "../mapa/zonificacion/geo-utils.js";

function obtenerCoordenadasValidas(p) {
    if (!p) return null;

    const latVal = p.lat ?? p.latitud ?? p.coordenadas?.lat ?? p.centroide?.lat;
    const lngVal = p.lng ?? p.longitud ?? p.coordenadas?.lng ?? p.centroide?.lng;

    const lat = parseFloat(latVal);
    const lng = parseFloat(lngVal);

    if (isNaN(lat) || isNaN(lng) || lat === 0 || lng === 0) return null;
    return { lat, lng };
}

function reordenarPorProximidadNearestNeighbor(paradas, inicioFix = null, finFix = null) {
    if (!paradas || paradas.length <= 1) return paradas;

    let pend = paradas.map((p) => structuredClone(p));
    const resultado = [];

    let inicio = null;
    if (inicioFix) {
        const idIni = obtenerIdUnicoParada(inicioFix);
        const idx = pend.findIndex((p) => obtenerIdUnicoParada(p) === idIni);
        if (idx !== -1) inicio = pend.splice(idx, 1)[0];
    }

    let fin = null;
    if (finFix) {
        const idFin = obtenerIdUnicoParada(finFix);
        const idx = pend.findIndex((p) => obtenerIdUnicoParada(p) === idFin);
        if (idx !== -1) fin = pend.splice(idx, 1)[0];
    }

    if (!inicio && pend.length > 0) {
        inicio = pend.shift();
    }

    if (inicio) resultado.push(inicio);

    let actual = inicio;
    while (pend.length > 0) {
        const coordsActual = obtenerCoordenadasValidas(actual);
        let mejorIdx = 0;

        if (coordsActual) {
            let menorDistancia = Infinity;
            for (let i = 0; i < pend.length; i++) {
                const coordsCand = obtenerCoordenadasValidas(pend[i]);
                if (coordsCand) {
                    const dist = calcularDistanciaHaversine(coordsActual.lat, coordsActual.lng, coordsCand.lat, coordsCand.lng);
                    if (dist < menorDistancia) {
                        menorDistancia = dist;
                        mejorIdx = i;
                    }
                }
            }
        }

        actual = pend.splice(mejorIdx, 1)[0];
        if (actual) resultado.push(actual);
    }

    if (fin) resultado.push(fin);

    return resultado;
}

export async function aplicarYPersistirNuevoOrden(paradasZonaOrdenadas, todasLasParadas) {
    const mapaNuevosOrdenes = new Map();
    paradasZonaOrdenadas.forEach((paradaOriginal, idx) => {
        const parada = structuredClone(paradaOriginal);
        parada.consecutivoZona = idx + 1;
        parada.secuenciaZona = idx + 1;
        parada.updated_at = new Date().toISOString();
        mapaNuevosOrdenes.set(obtenerIdUnicoParada(parada), parada);
    });

    const zonaObjetivo = paradasZonaOrdenadas[0]
        ? estandarizarZonaCanonica(obtenerZonaParadaCanonica(paradasZonaOrdenadas[0]))
        : null;

    const otrasZonas = todasLasParadas
        .filter((p) => !mapaNuevosOrdenes.has(obtenerIdUnicoParada(p)))
        .map((p) => structuredClone(p));

    const combinadas = zonaObjetivo
        ? [...otrasZonas, ...Array.from(mapaNuevosOrdenes.values())]
        : Array.from(mapaNuevosOrdenes.values());

    const listaGlobalActualizada = recalcularSecuenciasGlobales(combinadas);

    await guardarRutaZonificada(listaGlobalActualizada);
    try {
        localStorage.setItem("ruta_zonificada", JSON.stringify(listaGlobalActualizada));
    } catch (e) {
        console.warn("⚠️ [OPTIMIZACION_PERSISTENCE]: No se pudo escribir en localStorage:", e);
    }

    if (typeof window !== "undefined") {
        window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaGlobalActualizada);
        window.paradasMemoriaLocal = structuredClone(listaGlobalActualizada);
        window.paradasRutaActiva = structuredClone(listaGlobalActualizada);
        window.pedidosGlobales = structuredClone(listaGlobalActualizada);
    }

    if (typeof window.actualizarPuntosEnMapa === "function") {
        window.actualizarPuntosEnMapa(listaGlobalActualizada, 0);
    }

    if (typeof window.renderizarParadasZonificadasUI === "function") {
        await window.renderizarParadasZonificadasUI(listaGlobalActualizada);
    }

    console.log(`💾 [LOCAL_FIRST_PERSIST]: ${listaGlobalActualizada.length} paradas guardadas atómicamente en IndexedDB, localStorage y RAM.`);
    return listaGlobalActualizada;
}

async function optimizarConOSRM(paradasZona, paradaInicioFix, paradaFinFix) {
    console.log("🌐 [NIVEL_1_OSRM]: Intentando optimización de ruta vía OSRM ($0 USD)...");

    const paradasConCoords = paradasZona.filter((p) => obtenerCoordenadasValidas(p) !== null);
    const paradasSinCoords = paradasZona.filter((p) => obtenerCoordenadasValidas(p) === null).map((p) => structuredClone(p));

    if (paradasConCoords.length < 2) {
        throw new Error("Puntos con coordenadas válidas insuficientes para OSRM.");
    }

    let intermedias = paradasConCoords.map((p) => structuredClone(p));
    let origen = paradaInicioFix && obtenerCoordenadasValidas(paradaInicioFix) ? structuredClone(paradaInicioFix) : null;
    let destino = paradaFinFix && obtenerCoordenadasValidas(paradaFinFix) ? structuredClone(paradaFinFix) : null;

    if (origen) {
        const idOrg = obtenerIdUnicoParada(origen);
        intermedias = intermedias.filter((p) => obtenerIdUnicoParada(p) !== idOrg);
    } else {
        origen = intermedias.shift();
    }

    if (destino) {
        const idDst = obtenerIdUnicoParada(destino);
        intermedias = intermedias.filter((p) => obtenerIdUnicoParada(p) !== idDst);
    } else if (intermedias.length > 0) {
        destino = intermedias.pop();
    } else {
        destino = origen;
    }

    const tieneDestinoFijo = Boolean(paradaFinFix && obtenerIdUnicoParada(origen) !== obtenerIdUnicoParada(destino));
    const secuenciaMapeo = [origen, ...intermedias];
    if (obtenerIdUnicoParada(origen) !== obtenerIdUnicoParada(destino)) {
        secuenciaMapeo.push(destino);
    }

    const coordsString = secuenciaMapeo
        .map((p) => {
            const c = obtenerCoordenadasValidas(p);
            return `${c.lng},${c.lat}`;
        })
        .join(";");

    const osrmUrl = `https://router.project-osrm.org/trip/v1/driving/${coordsString}?source=first&destination=${tieneDestinoFijo ? "last" : "any"}&roundtrip=false`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const resp = await fetch(osrmUrl, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!resp.ok) throw new Error(`OSRM HTTP error status ${resp.status}`);
    const data = await resp.json();

    if (data.code === "Ok" && Array.isArray(data.waypoints) && data.waypoints.length === secuenciaMapeo.length) {
        // En OSRM /trip/v1/, waypoints[inputIdx].waypoint_index indica la posición destino en el viaje optimizado
        const resultado = new Array(secuenciaMapeo.length);
        data.waypoints.forEach((wp, inputIdx) => {
            resultado[wp.waypoint_index] = structuredClone(secuenciaMapeo[inputIdx]);
        });

        console.log("✅ [NIVEL_1_OSRM]: Ruta optimizada con éxito vía OSRM.");
        return [...resultado.filter(Boolean), ...paradasSinCoords];
    }

    throw new Error("Respuesta OSRM no válida.");
}

function optimizarConHaversineLocal(paradasZona, paradaInicioFix, paradaFinFix) {
    console.log("📐 [NIVEL_2_HAVERSINE]: Ejecutando reordenamiento local geodésico...");
    const resultado = reordenarPorProximidadNearestNeighbor(paradasZona, paradaInicioFix, paradaFinFix);
    console.log("✅ [NIVEL_2_HAVERSINE]: Ruta optimizada localmente por Haversine.");
    return resultado;
}

async function optimizarConGoogleMaps(paradasZona, paradaInicioFix, paradaFinFix) {
    console.log("💳 [NIVEL_3_GOOGLE]: Solicitando optimización vía Google Maps Directions API...");

    const gMapsListo = typeof google !== "undefined" && google?.maps?.DirectionsService;
    if (!gMapsListo) {
        throw new Error("SDK de Google Maps no cargado en el navegador.");
    }

    let origen = paradaInicioFix ? structuredClone(paradaInicioFix) : null;
    let destino = paradaFinFix ? structuredClone(paradaFinFix) : null;
    let intermedias = paradasZona.map((p) => structuredClone(p));

    if (origen) {
        const idOrg = obtenerIdUnicoParada(origen);
        intermedias = intermedias.filter((p) => obtenerIdUnicoParada(p) !== idOrg);
    } else {
        origen = intermedias.shift();
    }

    if (destino) {
        const idDst = obtenerIdUnicoParada(destino);
        intermedias = intermedias.filter((p) => obtenerIdUnicoParada(p) !== idDst);
    } else if (intermedias.length > 0) {
        destino = intermedias.pop();
    } else {
        destino = origen;
    }

    const coordsOrigen = obtenerCoordenadasValidas(origen);
    const coordsDestino = obtenerCoordenadasValidas(destino);

    if (!coordsOrigen || !coordsDestino) {
        throw new Error("Coordenadas inválidas en Origen o Destino para Google Maps.");
    }

    const waypointsGoogle = intermedias
        .map((p) => {
            const coords = obtenerCoordenadasValidas(p);
            if (!coords) return null;
            return {
                location: new google.maps.LatLng(coords.lat, coords.lng),
                stopover: true
            };
        })
        .filter(Boolean);

    const directionsService = new google.maps.DirectionsService();
    const request = {
        origin: new google.maps.LatLng(coordsOrigen.lat, coordsOrigen.lng),
        destination: new google.maps.LatLng(coordsDestino.lat, coordsDestino.lng),
        waypoints: waypointsGoogle,
        optimizeWaypoints: true,
        travelMode: google.maps.TravelMode.DRIVING
    };

    const directionsResult = await new Promise((resolve, reject) => {
        directionsService.route(request, (result, status) => {
            if (status === google.maps.DirectionsStatus.OK || status === "OK") resolve(result);
            else reject(status);
        });
    });

    if (directionsResult?.routes?.[0]) {
        const ordenIndices = directionsResult.routes[0].waypoint_order || [];
        const secuenciaOptimizada = [structuredClone(origen)];

        ordenIndices.forEach((idx) => {
            if (intermedias[idx]) secuenciaOptimizada.push(structuredClone(intermedias[idx]));
        });

        if (obtenerIdUnicoParada(origen) !== obtenerIdUnicoParada(destino)) {
            secuenciaOptimizada.push(structuredClone(destino));
        }

        console.log("✅ [NIVEL_3_GOOGLE]: Ruta optimizada con éxito vía Google Maps.");
        return secuenciaOptimizada;
    }

    throw new Error("Google Maps no devolvió rutas válidas.");
}

export async function invertirSecuenciaRutaZona(zonaKeyInput) {
    if (!zonaKeyInput) return [];

    const targetCanonico = estandarizarZonaCanonica(zonaKeyInput);
    console.group(`🔄 [INVERSOR_RUTA]: Invirtiendo sentido de ruta para Zona '${targetCanonico}'`);

    let todasLasParadas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];

    if (!todasLasParadas || todasLasParadas.length === 0) {
        console.warn("⚠️ [INVERSOR_RUTA]: No se encontraron paradas en la base local.");
        console.groupEnd();
        return [];
    }

    const paradasZona = todasLasParadas.filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico);

    if (paradasZona.length <= 1) {
        console.warn("ℹ [INVERSOR_RUTA]: Insuficientes paradas en la zona para realizar inversión.");
        console.groupEnd();
        return todasLasParadas;
    }

    paradasZona.sort((a, b) => parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || 0, 10) - parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || 0, 10));
    paradasZona.reverse();

    const resultadoInvertido = await aplicarYPersistirNuevoOrden(paradasZona, todasLasParadas);

    console.log(`✅ [INVERSOR_RUTA]: Secuencia invertida para ${paradasZona.length} paradas.`);
    console.groupEnd();
    return resultadoInvertido;
}

export async function optimizarRutaPorProximidadZona(zonaKeyInput, paradaInicioFix = null, paradaFinFix = null) {
    if (!zonaKeyInput) return [];

    const targetCanonico = estandarizarZonaCanonica(zonaKeyInput);
    console.group(`⚡ [OPTIMIZADOR_EN_CASCADA]: Ejecutando para Zona '${targetCanonico}'`);

    let todasLasParadas = await obtenerParadasGuardadas();
    if (!todasLasParadas || todasLasParadas.length === 0) {
        todasLasParadas = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || window.pedidosGlobales || [];
    }

    const paradasZona = todasLasParadas.filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico);

    if (paradasZona.length <= 1) {
        console.warn("ℹ️ [OPTIMIZADOR_EN_CASCADA]: Insuficientes paradas en la zona para optimizar.");
        console.groupEnd();
        return paradasZona;
    }

    // Leer selectores fijados de inicio/fin en la UI de acordeones si no se pasaron por parámetro
    if (!paradaInicioFix) {
        const selIni = document.getElementById(`select-inicio-${targetCanonico}`);
        if (selIni?.value) {
            paradaInicioFix = paradasZona.find((p) => obtenerIdUnicoParada(p) === selIni.value) || null;
        }
    }
    if (!paradaFinFix) {
        const selFin = document.getElementById(`select-fin-${targetCanonico}`);
        if (selFin?.value) {
            paradaFinFix = paradasZona.find((p) => obtenerIdUnicoParada(p) === selFin.value) || null;
        }
    }

    let paradasZonaEnrutadas = null;

    try {
        paradasZonaEnrutadas = await optimizarConOSRM(paradasZona, paradaInicioFix, paradaFinFix);
    } catch (errorOSRM) {
        console.warn("⚠️ [OPTIMIZADOR_EN_CASCADA]: Falló Nivel 1 (OSRM):", errorOSRM.message);

        try {
            paradasZonaEnrutadas = optimizarConHaversineLocal(paradasZona, paradaInicioFix, paradaFinFix);
        } catch (errorHaversine) {
            console.warn("⚠️ [OPTIMIZADOR_EN_CASCADA]: Falló Nivel 2 (Haversine Local):", errorHaversine.message);

            try {
                paradasZonaEnrutadas = await optimizarConGoogleMaps(paradasZona, paradaInicioFix, paradaFinFix);
            } catch (errorGoogle) {
                console.error("❌ [OPTIMIZADOR_EN_CASCADA]: Fallaron los 3 niveles de optimización. Se conserva orden actual:", errorGoogle.message);
                paradasZonaEnrutadas = paradasZona;
            }
        }
    }

    const resultadoFinal = await aplicarYPersistirNuevoOrden(paradasZonaEnrutadas, todasLasParadas);

    console.log("✅ [OPTIMIZADOR_EN_CASCADA]: Ruta optimizada, agrupada y sincronizada exitosamente.");
    console.groupEnd();

    return resultadoFinal;
}

if (typeof window !== "undefined") {
    window.aplicarYPersistirNuevoOrden = aplicarYPersistirNuevoOrden;
    window.optimizarRutaPorProximidadZona = optimizarRutaPorProximidadZona;
    window.optimizarProximidadZona = optimizarRutaPorProximidadZona;
    window.optimizarRutaPorProximidad = optimizarRutaPorProximidadZona;
    window.invertirSecuenciaRutaZona = invertirSecuenciaRutaZona;
}