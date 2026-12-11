/**
 * PROTOCOLO MACONDO - SINCRONIZACIÓN LOCAL-FIRST Y ACTUALIZACIÓN DE ESTADO
 * Ubicación: pwa-mensajero/modulos/mapa/core/mapa-sincronizacion.js
 * Arquitectura: Google Maps SDK / Nominatim Free-First / Local-First / Orden Persistente
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../zonificacion/estandar-zonas.js";
import { obtenerZonaPorCoordenadas } from "../zonificacion/geo-utils.js";
import { refrescarLienzoMapa } from "./mapa-lienzo.js";
import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";
import { geocodificarDireccionGratis } from "../geocoding-service.js";
import { desplegarZonaMensajeroEnMapa } from "../mapa-mensajero-zonas.js";
import { trazarPolilineaRuta } from "../mapa-rutas.js";
import { renderizarMarcadoresInteractivos } from "../mapa-marcadores.js";

let promesaRecargaActiva = null;

function obtenerMapaSync() {
    return window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia || window.mapaVisorInstancia || null;
}

async function asegurarInstanciaMapaSync() {
    let mapa = obtenerMapaSync();
    if (mapa) return mapa;

    if (typeof google !== "undefined" && google.maps) {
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
            if (parada.lat !== coordsExistentes.lat || parada.lng !== coordsExistentes.lng) {
                huboCambios = true;
                resultado.push({ ...parada, lat: coordsExistentes.lat, lng: coordsExistentes.lng });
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
        let paradasFrescas = (await obtenerParadasGuardadas()) || [];
        if (!Array.isArray(paradasFrescas) || paradasFrescas.length === 0) {
            paradasFrescas =
                window.__CACHE_PARADAS_MACONDO__ ||
                window.paradasMemoriaLocal ||
                window.paradasRutaActiva ||
                window.pedidosGlobales ||
                [];
        }

        const { paradas: paradasHidratadas } = await hidratarCoordenadasFaltantesGratis([...paradasFrescas]);
        paradasFrescas = paradasHidratadas;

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

        // Calcular dinámicamente la primera parada pendiente en lugar de forzar índice 0
        const idxPendiente = paradasFrescas.findIndex((p) => {
            const est = String(p?.estado || p?.status || "").toLowerCase();
            return est !== "entregado" && est !== "finalizado" && est !== "no-entregado";
        });
        const indiceActivoCalculado = idxPendiente !== -1 ? idxPendiente : 0;

        const mapa = await asegurarInstanciaMapaSync();
        const zonaGuardada = localStorage.getItem("zona_activa_operacion");
        const targetCanonico = zonaGuardada ? estandarizarZonaCanonica(zonaGuardada) : "TODAS";

        if (mapa && typeof google !== "undefined" && google.maps) {
            google.maps.event.trigger(mapa, "resize");

            await actualizarPuntosEnMapa(paradasFrescas, indiceActivoCalculado, { yaHidratadas: true });

            const paradasDeZona = targetCanonico !== "TODAS"
                ? paradasFrescas.filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico)
                : paradasFrescas;
            const listaParaBounds = paradasDeZona.length > 0 ? paradasDeZona : paradasFrescas;

            const bounds = new google.maps.LatLngBounds();
            let puntosValidos = 0;

            listaParaBounds.forEach((p) => {
                const coords = obtenerCoordenadasValidasParada(p);
                if (coords) {
                    bounds.extend(new google.maps.LatLng(coords.lat, coords.lng));
                    puntosValidos++;
                }
            });

            if (puntosValidos > 0) {
                if (puntosValidos === 1) {
                    mapa.setCenter(bounds.getCenter());
                    mapa.setZoom(16);
                } else {
                    mapa.fitBounds(bounds);
                    google.maps.event.addListenerOnce(mapa, "idle", () => {
                        if (mapa.getZoom() > 16) mapa.setZoom(16);
                    });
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
    if (!mapa || typeof google === "undefined" || !google.maps) {
        window.pendientesParaRenderizar = { listaPedidos, indiceActivo };
        return;
    }

    const pedidosListos = opciones.yaHidratadas
        ? (listaPedidos || [])
        : (await hidratarCoordenadasFaltantesGratis(listaPedidos || [])).paradas;

    const zonaGuardada = localStorage.getItem("zona_activa_operacion");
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
}

if (typeof window !== "undefined") {
    window.recargarMapaCompleto = recargarMapaCompleto;
    window.ejecutarRefrescoLocalMapa = recargarMapaCompleto;
    window.actualizarPuntosEnMapa = actualizarPuntosEnMapa;
}