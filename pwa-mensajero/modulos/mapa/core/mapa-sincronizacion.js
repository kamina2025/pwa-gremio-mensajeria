/**
 * PROTOCOLO MACONDO - SINCRONIZACIÓN LOCAL-FIRST Y ACTUALIZACIÓN DE ESTADO
 * Ubicación: pwa-mensajero/modulos/mapa/core/mapa-sincronizacion.js
 * Arquitectura: Leaflet + OSM / Nominatim Free-First / Local-First / Orden Persistente
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../zonificacion/estandar-zonas.js";
import { obtenerZonaPorCoordenadas } from "../zonificacion/geo-utils.js";
import { refrescarLienzoMapa } from "./mapa-lienzo.js";
import { obtenerCoordenadasValidasParada, esCoordenadaValida } from "../utils/mapa-coordenadas.js";
import { geocodificarDireccionGratis } from "../geocoding-service.js";
import { desplegarZonaMensajeroEnMapa } from "../mapa-mensajero-zonas.js";
import { trazarPolilineaRuta } from "../mapa-rutas.js";
import { renderizarMarcadoresInteractivos } from "../mapa-marcadores.js";

let promesaRecargaActiva = null;

function obtenerMapaSync() {
    return (
        window.mapaMensajero ||
        window.mapaInstanciaGlobal ||
        window.mapaInstancia ||
        window.mapaVisorInstancia ||
        null
    );
}

async function asegurarInstanciaMapaSync() {
    let mapa = obtenerMapaSync();
    if (mapa) return mapa;

    if (typeof L !== "undefined" && typeof L.map === "function") {
        const fnInit = window.inicializarMapaMensajero || window.inicializarMapaVisor || window.inicializarMapaMacondo;
        if (typeof fnInit === "function") {
            try {
                await fnInit();
                mapa = obtenerMapaSync();
            } catch (err) {
                console.warn("⚠️ [MAPA_SYNC]: Fallo al intentar auto-inicializar el visor de mapa:", err);
            }
        }
    }

    return mapa;
}

/**
 * Hidrata paradas sin coordenadas válidas priorizando geocodificación gratuita (Nominatim + Caché)
 * y persiste los resultados una única vez mediante guardarRutaZonificada().
 */
async function hidratarCoordenadasFaltantesGratis(paradas) {
    if (!Array.isArray(paradas) || paradas.length === 0) {
        return { paradas: [], huboCambios: false };
    }

    let huboCambios = false;
    const resultado = [];

    for (const parada of paradas) {
        if (!parada || typeof parada !== "object") {
            resultado.push(parada);
            continue;
        }

        const coordsExistentes = obtenerCoordenadasValidasParada(parada);
        if (coordsExistentes) {
            if (
                parada.lat !== coordsExistentes.lat ||
                parada.lng !== coordsExistentes.lng ||
                parada.latitud !== coordsExistentes.lat ||
                parada.longitud !== coordsExistentes.lng
            ) {
                huboCambios = true;
                resultado.push({
                    ...parada,
                    lat: coordsExistentes.lat,
                    lng: coordsExistentes.lng,
                    latitud: coordsExistentes.lat,
                    longitud: coordsExistentes.lng
                });
            } else {
                resultado.push(parada);
            }
            continue;
        }

        const direccionTexto = String(parada.direccion || parada.dir || "").trim();
        if (!direccionTexto) {
            resultado.push(parada);
            continue;
        }

        const coordsGratis = await geocodificarDireccionGratis(direccionTexto, "Cali, Colombia");
        if (coordsGratis) {
            huboCambios = true;
            let zonaActual = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));

            if (zonaActual === "GENERAL") {
                const featZona = obtenerZonaPorCoordenadas(coordsGratis.lat, coordsGratis.lng);
                if (featZona?.properties?.key) {
                    zonaActual = estandarizarZonaCanonica(featZona.properties.key);
                }
            }

            resultado.push({
                ...parada,
                lat: coordsGratis.lat,
                lng: coordsGratis.lng,
                latitud: coordsGratis.lat,
                longitud: coordsGratis.lng,
                zonaKey: zonaActual,
                zona: zonaActual,
                geocodificadoGratis: true
            });
        } else {
            resultado.push(parada);
        }
    }

    if (huboCambios && typeof guardarRutaZonificada === "function") {
        try {
            await guardarRutaZonificada(resultado);
        } catch (err) {
            console.warn("⚠️ [MAPA_SYNC]: No se pudo persistir hidratación de coordenadas en IndexedDB:", err);
        }
    }

    return { paradas: resultado, huboCambios };
}

async function ejecutarRecargaInterna() {
    console.group("🔄 [MAPA_SYNC]: Ejecutando sincronización y refresco Local-First del mapa...");
    try {
        const paradasDb = await obtenerParadasGuardadas();
        let paradasFrescas = Array.isArray(paradasDb)
            ? paradasDb
            : window.__CACHE_PARADAS_MACONDO__ ||
              window.paradasMemoriaLocal ||
              window.paradasRutaActiva ||
              window.pedidosGlobales ||
              [];

        const { paradas: paradasHidratadas } = await hidratarCoordenadasFaltantesGratis([...paradasFrescas]);
        paradasFrescas = paradasHidratadas.filter((p) => p && typeof p === "object");

        paradasFrescas.sort((a, b) => {
            const zonaA = estandarizarZonaCanonica(obtenerZonaParadaCanonica(a));
            const zonaB = estandarizarZonaCanonica(obtenerZonaParadaCanonica(b));
            if (zonaA !== zonaB) return zonaA.localeCompare(zonaB);

            const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || a.orden || 0, 10);
            const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || b.orden || 0, 10);
            return seqA - seqB;
        });

        window.__CACHE_PARADAS_MACONDO__ = [...paradasFrescas];
        window.paradasMemoriaLocal = [...paradasFrescas];
        window.paradasRutaActiva = [...paradasFrescas];
        window.pedidosGlobales = [...paradasFrescas];

        const idxPendiente = paradasFrescas.findIndex((p) => {
            const est = String(p?.estado || p?.status || "").toLowerCase();
            return est !== "entregado" && est !== "finalizado" && est !== "no-entregado";
        });
        const indiceActivoCalculado = idxPendiente !== -1 ? idxPendiente : 0;

        const mapa = await asegurarInstanciaMapaSync();
        let zonaGuardada = null;
        try {
            zonaGuardada = localStorage.getItem("zona_activa_operacion");
        } catch (_) {}
        const targetCanonico = zonaGuardada ? estandarizarZonaCanonica(zonaGuardada) : "TODAS";

        if (mapa && typeof L !== "undefined") {
            if (typeof mapa.invalidateSize === "function") {
                mapa.invalidateSize();
            }

            await actualizarPuntosEnMapa(paradasFrescas, indiceActivoCalculado, { yaHidratadas: true });

            const paradasDeZona =
                targetCanonico !== "TODAS"
                    ? paradasFrescas.filter(
                          (p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetCanonico
                      )
                    : paradasFrescas;
            const listaParaBounds = paradasDeZona.length > 0 ? paradasDeZona : paradasFrescas;

            const puntosValidos = [];
            listaParaBounds.forEach((p) => {
                const coords = obtenerCoordenadasValidasParada(p);
                if (coords) {
                    puntosValidos.push([coords.lat, coords.lng]);
                }
            });

            if (puntosValidos.length > 0) {
                if (puntosValidos.length === 1) {
                    mapa.setView(puntosValidos[0], 16);
                } else {
                    const bounds = L.latLngBounds(puntosValidos);
                    mapa.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
                }
            } else {
                const posActual = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero;
                if (posActual && esCoordenadaValida(posActual.lat, posActual.lng)) {
                    mapa.panTo([Number(posActual.lat), Number(posActual.lng)], { animate: true });
                }
            }
        } else {
            window.pendientesParaRenderizar = { listaPedidos: paradasFrescas, indiceActivo: indiceActivoCalculado };
        }

        if (typeof window.renderizarParadasZonificadasUI === "function") {
            await window.renderizarParadasZonificadasUI(paradasFrescas);
        }

        refrescarLienzoMapa();
        return true;
    } catch (error) {
        console.error("❌ [MAPA_SYNC]: Error crítico ejecutando recargarMapaCompleto:", error);
        throw error;
    } finally {
        console.groupEnd();
    }
}

export async function recargarMapaCompleto() {
    if (promesaRecargaActiva) {
        return promesaRecargaActiva;
    }

    promesaRecargaActiva = ejecutarRecargaInterna().finally(() => {
        promesaRecargaActiva = null;
    });

    return promesaRecargaActiva;
}

export async function actualizarPuntosEnMapa(listaPedidos, indiceActivo = 0, opciones = {}) {
    const mapa = await asegurarInstanciaMapaSync();
    if (!mapa || typeof L === "undefined") {
        window.pendientesParaRenderizar = { listaPedidos, indiceActivo };
        return;
    }

    const pedidosListos = opciones.yaHidratadas
        ? listaPedidos || []
        : (await hidratarCoordenadasFaltantesGratis(listaPedidos || [])).paradas;

    let zonaGuardada = null;
    try {
        zonaGuardada = localStorage.getItem("zona_activa_operacion");
    } catch (_) {}
    const targetCanonico = zonaGuardada ? estandarizarZonaCanonica(zonaGuardada) : "TODAS";
    const filtroRuta = targetCanonico === "TODAS" ? null : targetCanonico;

    if (typeof desplegarZonaMensajeroEnMapa === "function") {
        desplegarZonaMensajeroEnMapa(mapa, targetCanonico);
    }

    if (typeof trazarPolilineaRuta === "function") {
        await trazarPolilineaRuta(pedidosListos, filtroRuta, mapa);
    }

    if (typeof renderizarMarcadoresInteractivos === "function") {
        await renderizarMarcadoresInteractivos(pedidosListos, indiceActivo);
    }

    const posGps = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero;
    if (posGps && esCoordenadaValida(posGps.lat, posGps.lng)) {
        if (typeof window.dibujarAnillosRadarEnMapa === "function") {
            window.dibujarAnillosRadarEnMapa({ lat: Number(posGps.lat), lng: Number(posGps.lng) });
        }
    }
}

if (typeof window !== "undefined") {
    window.recargarMapaCompleto = recargarMapaCompleto;
    window.ejecutarRefrescoLocalMapa = recargarMapaCompleto;
    window.actualizarPuntosEnMapa = actualizarPuntosEnMapa;
}