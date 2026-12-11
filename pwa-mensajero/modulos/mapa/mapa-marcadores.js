/**
 * PROTOCOLO MACONDO - ORQUESTADOR PRINCIPAL DE MARCADORES
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-marcadores.js
 * Arquitectura: Modularizada / AdvancedMarkerElement / Orbital UI
 */

import { crearIconoParadaCyberpunkSVG } from "./mapa-iconos.js";
import { obtenerClaseMenuRadialOverlay } from "./marcadores/mapa-overlay-orbital.js";
import { abrirModalGestionParada as abrirModalGestionParadaImpl } from "./marcadores/mapa-modal-parada.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { obtenerCoordenadasValidasParada } from "./utils/mapa-coordenadas.js";
import { crearMarcadorEnPosicion, convertirAElementoNodoDOM } from "./marcadores/mapa-marcadores-fabrica.js";
import {
    activarArrastreMarcador,
    eliminarParadaProceso,
    compararIdsParada
} from "./marcadores/mapa-marcadores-acciones.js";

export const MACONDO_MAP_ID = "a43606b6027853016f1d7f2f";
const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";
const ZOOM_MAXIMO_ENFOQUE = 16;

window.marcadoresRutaMensajero = window.marcadoresRutaMensajero || [];
window.__MAPA_MARCADORES_LISTA__ = window.marcadoresRutaMensajero;
window.overlayMenuActivo = null;

let timerHoverInfoWindow = null;
let promesaRenderMarcadores = null;
let renderAbortController = null;
let geocoderInstanciaCache = null;

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function notificarMarcadorUI(msg, tipo = "info") {
    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso(msg, tipo);
    } else {
        console.log(`📢 [MARCADORES_${tipo.toUpperCase()}]: ${msg}`);
    }
}

export function cerrarOverlayActivo() {
    if (window.overlayMenuActivo && typeof window.overlayMenuActivo.cerrar === "function") {
        window.overlayMenuActivo.cerrar();
    }
}

function limpiarMarcadoresPrevios() {
    clearTimeout(timerHoverInfoWindow);
    timerHoverInfoWindow = null;

    if (renderAbortController) {
        renderAbortController.abort();
        renderAbortController = null;
    }

    if (Array.isArray(window.marcadoresRutaMensajero)) {
        window.marcadoresRutaMensajero.forEach((m) => {
            if (!m) return;
            if (typeof google !== "undefined" && google.maps?.event) {
                google.maps.event.clearInstanceListeners(m);
            }
            if (m.esAvanzado) {
                m.map = null;
            } else if (typeof m.setMap === "function") {
                m.setMap(null);
            }
        });
    }

    window.marcadoresRutaMensajero = [];
    window.__MAPA_MARCADORES_LISTA__ = window.marcadoresRutaMensajero;
}

function extraerLatLngNumerico(posObj) {
    if (!posObj) return null;
    const rawLat = typeof posObj.lat === "function" ? posObj.lat() : posObj.lat;
    const rawLng = typeof posObj.lng === "function" ? posObj.lng() : posObj.lng;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
    return { lat, lng };
}

function obtenerGeocoderLazy() {
    if (geocoderInstanciaCache) return geocoderInstanciaCache;
    if (typeof google !== "undefined" && typeof google.maps?.Geocoder === "function") {
        geocoderInstanciaCache = new google.maps.Geocoder();
    }
    return geocoderInstanciaCache;
}

window.iniciarLlamadaAndroid = function (numeroTelefono) {
    if (!numeroTelefono || numeroTelefono === "N/A") {
        notificarMarcadorUI("⚠️ Sin número de teléfono válido.", "warning");
        return;
    }
    window.location.href = `tel:${String(numeroTelefono).replace(/[^\d+]/g, "")}`;
};

export function iniciarViajeNavegacionGPS(parada) {
    if (!parada) return;
    if (typeof window.trazarRutaNavegacionInternaGPS === "function") {
        window.trazarRutaNavegacionInternaGPS(parada);
    } else {
        const coords = obtenerCoordenadasValidasParada(parada);
        if (coords) {
            window.open(
                `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}&travelmode=driving`,
                "_blank"
            );
        }
    }
}

export function manejarAccionOrbitalViajar(paradaSeleccionada) {
    iniciarViajeNavegacionGPS(paradaSeleccionada);
}

export function mutarMarcadorPorId(idParada, nuevoEstado, causal = "") {
    if (!Array.isArray(window.marcadoresRutaMensajero)) return;
    const marker = window.marcadoresRutaMensajero.find(
        (m) =>
            compararIdsParada(m?.datosParada?.idParada, idParada) ||
            compararIdsParada(m?.datosParada?.sscParada, idParada)
    );

    if (marker) {
        const sec = marker.datosParada?.consecutivoZona || marker.datosParada?.secuencia || 1;
        const nuevoIcono = crearIconoParadaCyberpunkSVG({ estado: nuevoEstado, secuencia: sec, causal });

        if (marker.esAvanzado) {
            marker.content = convertirAElementoNodoDOM(nuevoIcono);
        } else if (typeof marker.setIcon === "function") {
            marker.setIcon(nuevoIcono);
        }
        console.log(`⚡ [MUTACION_PIN]: Marcador #${idParada} mutado a estado: ${nuevoEstado}`);
    }
}

export function abrirModalGestionParada(pedido, indice) {
    abrirModalGestionParadaImpl(pedido, indice, mutarMarcadorPorId);
}

export async function renderizarMarcadoresInteractivos(listaPedidos, indiceActivo, callbackActualizacion) {
    const ejecutar = async () => {
        limpiarMarcadoresPrevios();

        if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) return;

        const mapa = window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia;
        if (!mapa || typeof google === "undefined" || !google.maps) {
            console.warn("⚠️ Instancia de Google Maps no lista.");
            return;
        }

        if (typeof google.maps.importLibrary === "function") {
            await google.maps.importLibrary("marker").catch(() => {});
        }

        renderAbortController = new AbortController();
        const { signal } = renderAbortController;

        const bounds = new google.maps.LatLngBounds();
        const marcadoresTemporales = [];

        const ejecutarPostActualizacion = (datosActualizados) => {
            if (typeof callbackActualizacion === "function") {
                callbackActualizacion(datosActualizados);
            }
            const listaActual = Array.isArray(datosActualizados)
                ? datosActualizados
                : window.__CACHE_PARADAS_MACONDO__ || listaPedidos;

            if (typeof window.trazarPolilineaRuta === "function") {
                window.trazarPolilineaRuta(listaActual, null, mapa);
            }
        };

        for (let idx = 0; idx < listaPedidos.length; idx++) {
            const pedido = listaPedidos[idx];
            if (!pedido) continue;

            const coords = obtenerCoordenadasValidasParada(pedido);
            if (!coords) continue;

            const latLngPos = new google.maps.LatLng(coords.lat, coords.lng);
            let estado = pedido.estado ? String(pedido.estado).toLowerCase() : "asignado";
            if (idx === indiceActivo && estado !== "entregado" && estado !== "no-entregado") {
                estado = "en-camino";
            }

            const zona = estandarizarZonaCanonica(obtenerZonaParadaCanonica(pedido));
            const sec = pedido.consecutivoZona || pedido.secuenciaZona || idx + 1;
            const idParada = String(pedido.id || pedido.ssc || `#PNT-${idx + 1}`).trim();
            const nombre = pedido.destinatario || pedido.cliente || "Cliente";

            const zonaSegura = escaparHTML(zona);
            const nombreSeguro = escaparHTML(nombre);
            const dirSegura = escaparHTML(pedido.direccion || pedido.dir || "N/A");
            const telSeguro = escaparHTML(pedido.telefono || pedido.tel || "N/A");
            const estadoSeguro = escaparHTML(estado);

            bounds.extend(latLngPos);

            const marker = crearMarcadorEnPosicion({
                mapaInstancia: mapa,
                posicion: latLngPos,
                contenidoIcono: crearIconoParadaCyberpunkSVG({ estado, secuencia: sec, causal: pedido.causal || "" }),
                titulo: `[${zona} - STOP #${sec}] ${nombre}`
            });

            marker.datosParada = {
                idParada,
                sscParada: pedido.ssc || idParada,
                secuencia: sec,
                consecutivoZona: sec,
                zona
            };

            const templateInfo = `
                <div style="background: #0d1117; color: #fff; padding: 10px; border: 1px solid #00e5ff; font-family: 'Fira Code', monospace; font-size: 0.78rem; border-radius: 6px; pointer-events: none;">
                    <div style="color: #00e5ff; font-weight: bold; border-bottom: 1px solid #2d3748; padding-bottom: 2px;">[<span style="color:#ff3366">${zonaSegura}</span> - STOP #${sec}] ${nombreSeguro}</div>
                    <div><span style="color: #8af7b3;">📍 DIR:</span> ${dirSegura}</div>
                    <div><span style="color: #8af7b3;">📞 TEL:</span> ${telSeguro}</div>
                    <div><span style="color: #ffb300;">⚡ ESTADO:</span> <strong style="text-transform: uppercase;">${estadoSeguro}</strong></div>
                </div>`;

            const clickHandler = (e) => {
                if (marker.gmpDraggable) return;
                if (e?.domEvent) e.domEvent.stopPropagation();
                if (e?.stopPropagation) e.stopPropagation();
                if (window.infoWindowMensajero) window.infoWindowMensajero.close();

                try {
                    localStorage.setItem(KEY_ULTIMA_PARADA, idParada);
                } catch (_) {}
                cerrarOverlayActivo();

                const MenuClass = obtenerClaseMenuRadialOverlay();
                if (MenuClass) {
                    const posRaw = marker.position || (marker.getPosition ? marker.getPosition() : latLngPos);
                    const coordsCopy = extraerLatLngNumerico(posRaw) || extraerLatLngNumerico(latLngPos);

                    window.overlayMenuActivo = new MenuClass(posRaw, {
                        onEdit: () => window.cargarEdicionDesdePin(pedido),
                        onSequence: () => {
                            if (typeof window.reordenarParadaManual === "function") {
                                window.reordenarParadaManual(idParada, -1, zona);
                            } else if (typeof window.moverParadaManual === "function") {
                                window.moverParadaManual(idParada, -1, zona);
                            }
                        },
                        onMove: () =>
                            activarArrastreMarcador(marker, pedido, obtenerGeocoderLazy(), ejecutarPostActualizacion),
                        onCall: () => window.iniciarLlamadaAndroid(pedido.telefono || pedido.tel),
                        onDelete: () => eliminarParadaProceso(marker, idParada, ejecutarPostActualizacion),
                        onCopyGPS: () => {
                            if (coordsCopy && navigator.clipboard) {
                                const textoCoords = `${coordsCopy.lat.toFixed(6)}, ${coordsCopy.lng.toFixed(6)}`;
                                navigator.clipboard
                                    .writeText(textoCoords)
                                    .then(() =>
                                        notificarMarcadorUI(`📋 Coordenadas copiadas: ${textoCoords}`, "success")
                                    )
                                    .catch(() => {});
                            }
                        },
                        onReport: () => abrirModalGestionParada(pedido, sec),
                        onExternalNav: () => iniciarViajeNavegacionGPS(pedido)
                    });
                    window.overlayMenuActivo.setMap(mapa);
                }
            };

            const showInfo = () => {
                if (marker.gmpDraggable) return;
                clearTimeout(timerHoverInfoWindow);
                timerHoverInfoWindow = setTimeout(() => {
                    if (window.infoWindowMensajero) {
                        window.infoWindowMensajero.setContent(templateInfo);
                        if (marker.esAvanzado) window.infoWindowMensajero.open({ map: mapa, anchor: marker });
                        else window.infoWindowMensajero.open(mapa, marker);
                    }
                }, 120);
            };

            const hideInfo = () => {
                clearTimeout(timerHoverInfoWindow);
                timerHoverInfoWindow = setTimeout(() => window.infoWindowMensajero?.close(), 150);
            };

            if (marker.esAvanzado && marker.content) {
                marker.content.addEventListener("click", clickHandler, { signal });
                marker.content.addEventListener(
                    "pointerdown",
                    (e) => {
                        if (!marker.gmpDraggable) e.stopPropagation();
                    },
                    { signal }
                );
                marker.content.addEventListener("mouseenter", showInfo, { signal });
                marker.content.addEventListener("mouseleave", hideInfo, { signal });
            } else if (marker.addListener) {
                marker.addListener("click", clickHandler);
                marker.addListener("mouseover", showInfo);
                marker.addListener("mouseout", hideInfo);
            }

            marcadoresTemporales.push(marker);
        }

        window.marcadoresRutaMensajero = marcadoresTemporales;
        window.__MAPA_MARCADORES_LISTA__ = marcadoresTemporales;

        if (window.marcadoresRutaMensajero.length > 0 && !bounds.isEmpty()) {
            mapa.fitBounds(bounds);
            google.maps.event.addListenerOnce(mapa, "idle", () => {
                if (mapa.getZoom() > ZOOM_MAXIMO_ENFOQUE) {
                    mapa.setZoom(ZOOM_MAXIMO_ENFOQUE);
                }
            });
        }
    };

    promesaRenderMarcadores = (promesaRenderMarcadores || Promise.resolve()).catch(() => {}).then(ejecutar);

    return promesaRenderMarcadores;
}

window.cargarEdicionDesdePin = function (paradaOrId) {
    const targetId =
        typeof paradaOrId === "object" && paradaOrId !== null
            ? String(paradaOrId.id || paradaOrId.ssc || "").trim()
            : String(paradaOrId || "").trim();
    const zonaTarget =
        typeof paradaOrId === "object" && paradaOrId !== null
            ? estandarizarZonaCanonica(obtenerZonaParadaCanonica(paradaOrId))
            : null;

    if (typeof window["alternarVistaPestaña"] === "function") {
        window["alternarVistaPestaña"]("pestana-ruta-activa");
    } else if (typeof window.navegarA === "function") {
        window.navegarA("vistas/ruta/ruta-activa.html");
    }

    setTimeout(() => {
        if (typeof window.editarParadaManual === "function" && targetId) {
            window.editarParadaManual(targetId, zonaTarget);
        } else if (typeof window.mostrarModalGestionParadaUI === "function") {
            window.mostrarModalGestionParadaUI(paradaOrId);
        } else if (typeof window.abrirModalEditarParada === "function") {
            window.abrirModalEditarParada(paradaOrId);
        } else if (typeof window.prepararEdicionParadaUI === "function") {
            window.prepararEdicionParadaUI(targetId);
        }
    }, 150);
};

if (typeof window !== "undefined") {
    window.MACONDO_MAP_ID = MACONDO_MAP_ID;
    window.renderizarMarcadoresInteractivos = renderizarMarcadoresInteractivos;
    window.mutarMarcadorPorId = mutarMarcadorPorId;
    window.abrirModalGestionParada = abrirModalGestionParada;
    window.cerrarOverlayActivo = cerrarOverlayActivo;
    window.iniciarViajeNavegacionGPS = iniciarViajeNavegacionGPS;
    window.manejarAccionOrbitalViajar = manejarAccionOrbitalViajar;
}