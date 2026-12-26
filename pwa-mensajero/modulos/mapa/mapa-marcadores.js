/**
 * PROTOCOLO MACONDO - ORQUESTADOR PRINCIPAL DE MARCADORES (LEAFLET + OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-marcadores.js
 * Soporta fusión visual de pin dual (01↺05) cuando el retorno coincide con el origen.
 */

import { crearIconoParadaCyberpunkSVG } from "./mapa-iconos.js";
import { obtenerClaseMenuRadialOverlay } from "./marcadores/mapa-overlay-orbital.js";
import { abrirModalGestionParada as abrirModalGestionParadaImpl } from "./marcadores/mapa-modal-parada.js";
import { abrirModalSugerirUbicacion } from "./marcadores/sugerir-ubicacion-pedido.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { obtenerCoordenadasValidasParada } from "./utils/mapa-coordenadas.js";
import { geocodificarInversaGratis } from "./geocoding-service.js";
import {
    activarArrastreMarcador,
    eliminarParadaProceso,
    compararIdsParada
} from "./marcadores/mapa-marcadores-acciones.js";

const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";
const ZOOM_MAXIMO_ENFOQUE = 16;
const UMBRAL_SOLAPAMIENTO_METROS = 25;

window.marcadoresRutaMensajero = window.marcadoresRutaMensajero || [];
window.__MAPA_MARCADORES_LISTA__ = window.marcadoresRutaMensajero;
window.overlayMenuActivo = null;

let promesaRenderMarcadores = null;

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function distanciaMetros(a, b) {
    if (!a || !b) return Infinity;
    const R = 6371000;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const lat1 = (a.lat * Math.PI) / 180;
    const lat2 = (b.lat * Math.PI) / 180;
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

function notificarMarcadorUI(msg, tipo = "info") {
    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso(msg, tipo);
    } else {
        console.log(`📢 [MARCADORES_${tipo.toUpperCase()}]: ${msg}`);
    }
}

function construirLeafletDivIcon(iconoConfig) {
    return L.divIcon({
        className: "macondo-div-icon",
        html: iconoConfig.html,
        iconSize: iconoConfig.iconSize || [54, 72],
        iconAnchor: iconoConfig.iconAnchor || [27, 64],
        popupAnchor: iconoConfig.popupAnchor || [0, -64]
    });
}

export function cerrarOverlayActivo() {
    if (window.overlayMenuActivo && typeof window.overlayMenuActivo.cerrar === "function") {
        window.overlayMenuActivo.cerrar();
    }
}

function limpiarMarcadoresPrevios() {
    if (Array.isArray(window.marcadoresRutaMensajero)) {
        window.marcadoresRutaMensajero.forEach((m) => {
            if (!m) return;
            if (typeof m.off === "function") m.off();
            if (typeof m.remove === "function") m.remove();
        });
    }

    window.marcadoresRutaMensajero = [];
    window.__MAPA_MARCADORES_LISTA__ = window.marcadoresRutaMensajero;
}

window.iniciarLlamadaAndroid = function (numeroTelefono) {
    if (!numeroTelefono || numeroTelefono === "N/A") {
        notificarMarcadorUI("⚠️ Sin número de teléfono válido.", "warning");
        return;
    }
    window.location.href = `tel:${String(numeroTelefono).replace(/[^\d+]/g, "")}`;
};

export function abrirNavegacionExterna(parada, proveedor = null) {
    const coords = obtenerCoordenadasValidasParada(parada);
    if (!coords) {
        notificarMarcadorUI("⚠️ Esta parada no tiene coordenadas válidas para navegar.", "warning");
        return;
    }

    const { lat, lng } = coords;
    const esMovil = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

    const abrirApp = (app) => {
        if (app === "geo") {
            if (esMovil) {
                window.location.href = `geo:${lat},${lng}?q=${lat},${lng}`;
                return;
            }
            notificarMarcadorUI("ℹ️ Protocolo geo: exclusivo de móvil. Abriendo OpenStreetMap...", "info");
            app = "osm";
        }
        const url =
            app === "waze"
                ? `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`
                : `https://www.openstreetmap.org/directions?from=&to=${lat}%2C${lng}#map=16/${lat}/${lng}`;
        window.open(url, "_blank", "noopener,noreferrer");
    };

    if (proveedor === "waze" || proveedor === "osm" || proveedor === "geo") {
        abrirApp(proveedor);
        return;
    }

    const previo = document.getElementById("macondo-selector-nav-externa");
    if (previo) previo.remove();

    const botonGeoMovil = esMovil
        ? `<button id="btn-nav-ext-geo" type="button" style="width:100%;background:#111827;border:1px solid #a855f7;color:#d8b4fe;padding:8px;border-radius:6px;font-size:0.75rem;margin-bottom:8px;cursor:pointer;">Abrir app GPS del dispositivo (geo:)</button>`
        : "";

    const modal = document.createElement("div");
    modal.id = "macondo-selector-nav-externa";
    modal.style.cssText =
        "position:fixed;inset:0;background:rgba(8,12,20,0.82);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;font-family:'Fira Code',monospace;";
    modal.innerHTML = `
        <div style="background:#0d1117;border:1.5px solid #00e5ff;border-radius:10px;padding:18px;max-width:320px;width:100%;color:#fff;box-shadow:0 0 24px rgba(0,229,255,0.35);">
            <div style="color:#00e5ff;font-weight:bold;font-size:0.9rem;margin-bottom:6px;">🧭 NAVEGACIÓN EXTERNA</div>
            <div style="color:#cbd5e1;font-size:0.78rem;margin-bottom:14px;">Selecciona la app GPS para ir a <strong>${escaparHTML(parada.destinatario || parada.direccion || "Destino")}</strong>:</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
                <button id="btn-nav-ext-osm" type="button" style="background:#111827;border:1.5px solid #00ff66;color:#00ff66;padding:10px;border-radius:8px;font-weight:bold;cursor:pointer;">OpenStreetMap</button>
                <button id="btn-nav-ext-waze" type="button" style="background:#111827;border:1.5px solid #38bdf8;color:#38bdf8;padding:10px;border-radius:8px;font-weight:bold;cursor:pointer;">Waze</button>
            </div>
            ${botonGeoMovil}
            <button id="btn-nav-ext-interna" type="button" style="width:100%;background:#1e293b;border:1px solid #ffb300;color:#ffb300;padding:8px;border-radius:6px;font-size:0.75rem;margin-bottom:8px;cursor:pointer;">Trazar en mapa táctico OSM</button>
            <button id="btn-nav-ext-cerrar" type="button" style="width:100%;background:transparent;border:none;color:#94a3b8;padding:6px;font-size:0.75rem;cursor:pointer;">Cancelar</button>
        </div>
    `;

    document.body.appendChild(modal);

    modal.querySelector("#btn-nav-ext-osm").onclick = () => { modal.remove(); abrirApp("osm"); };
    modal.querySelector("#btn-nav-ext-waze").onclick = () => { modal.remove(); abrirApp("waze"); };
    const btnGeo = modal.querySelector("#btn-nav-ext-geo");
    if (btnGeo) btnGeo.onclick = () => { modal.remove(); abrirApp("geo"); };
    modal.querySelector("#btn-nav-ext-interna").onclick = () => {
        modal.remove();
        if (typeof window.trazarRutaNavegacionInternaGPS === "function") {
            window.trazarRutaNavegacionInternaGPS(parada);
        }
    };
    modal.querySelector("#btn-nav-ext-cerrar").onclick = () => modal.remove();
    modal.onclick = (ev) => { if (ev.target === modal) modal.remove(); };
}

export function iniciarViajeNavegacionGPS(parada) {
    if (!parada) return;
    if (typeof window.trazarRutaNavegacionInternaGPS === "function") {
        window.trazarRutaNavegacionInternaGPS(parada);
    }
    abrirNavegacionExterna(parada);
}

export function manejarAccionOrbitalViajar(paradaSeleccionada) {
    abrirNavegacionExterna(paradaSeleccionada);
}

export function mutarMarcadorPorId(idParada, nuevoEstado, causal = "") {
    if (!Array.isArray(window.marcadoresRutaMensajero) || typeof L === "undefined") return;
    const marker = window.marcadoresRutaMensajero.find(
        (m) =>
            compararIdsParada(m?.datosParada?.idParada, idParada) ||
            compararIdsParada(m?.datosParada?.sscParada, idParada) ||
            compararIdsParada(m?.datosParada?.idRetornoFusionado, idParada)
    );

    if (marker && typeof marker.setIcon === "function") {
        const sec = marker.datosParada?.consecutivoZona || marker.datosParada?.secuencia || 1;
        marker.datosParada.estado = nuevoEstado;
        const nuevoIcono = crearIconoParadaCyberpunkSVG({
            estado: nuevoEstado,
            secuencia: sec,
            causal,
            esRetornoDual: Boolean(marker.datosParada?.esRetornoDual),
            etiqueta: marker.datosParada?.etiqueta || null
        });
        marker.setIcon(construirLeafletDivIcon(nuevoIcono));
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

        const mapa =
            window.mapaVisorInstancia ||
            window.mapaMensajero ||
            window.mapaInstanciaGlobal ||
            window.mapaInstancia;
        if (!mapa || typeof L === "undefined") {
            console.warn("⚠️ Instancia de Leaflet/OSM no lista.");
            return;
        }

        // Detectar si el último punto coincide con el primero (Ida y Vuelta) para evitar solapamiento
        const indicesFusionadosOmitir = new Set();
        const fusionOrigenRetorno = new Map(); // idxOrigen -> { idxRetorno, paradaRetorno, seqRetorno }

        if (listaPedidos.length >= 2) {
            const firstIdx = listaPedidos.findIndex((p) => Boolean(obtenerCoordenadasValidasParada(p)));
            let lastIdx = -1;
            for (let i = listaPedidos.length - 1; i > firstIdx; i--) {
                if (obtenerCoordenadasValidasParada(listaPedidos[i])) {
                    lastIdx = i;
                    break;
                }
            }
            if (firstIdx !== -1 && lastIdx > firstIdx) {
                const cFirst = obtenerCoordenadasValidasParada(listaPedidos[firstIdx]);
                const cLast = obtenerCoordenadasValidasParada(listaPedidos[lastIdx]);
                const dMetros = distanciaMetros(cFirst, cLast);
                const tipoLast = String(listaPedidos[lastIdx]?.tipoParada || "").toUpperCase();
                if (dMetros <= UMBRAL_SOLAPAMIENTO_METROS || tipoLast === "RETORNO") {
                    const seqRet =
                        listaPedidos[lastIdx].consecutivoZona ||
                        listaPedidos[lastIdx].secuenciaZona ||
                        lastIdx + 1;
                    indicesFusionadosOmitir.add(lastIdx);
                    fusionOrigenRetorno.set(firstIdx, {
                        idxRetorno: lastIdx,
                        paradaRetorno: listaPedidos[lastIdx],
                        seqRetorno: seqRet
                    });
                }
            }
        }

        const puntosBounds = [];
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
            if (indicesFusionadosOmitir.has(idx)) continue;

            const pedido = listaPedidos[idx];
            if (!pedido) continue;

            const coords = obtenerCoordenadasValidasParada(pedido);
            if (!coords) continue;

            const infoFusion = fusionOrigenRetorno.get(idx) || null;
            const esRetornoDual = Boolean(infoFusion);
            const esIndiceActivo =
                idx === indiceActivo || (infoFusion && infoFusion.idxRetorno === indiceActivo);

            let estado = pedido.estado ? String(pedido.estado).toLowerCase() : "asignado";
            if (infoFusion && infoFusion.idxRetorno === indiceActivo) {
                estado = String(infoFusion.paradaRetorno.estado || "en-camino").toLowerCase();
            } else if (esIndiceActivo && estado !== "entregado" && estado !== "no-entregado") {
                estado = "en-camino";
            }

            const zona = estandarizarZonaCanonica(obtenerZonaParadaCanonica(pedido));
            const sec = pedido.consecutivoZona || pedido.secuenciaZona || idx + 1;
            const etiquetaDual = esRetornoDual
                ? `${String(sec).padStart(2, "0")}↺${String(infoFusion.seqRetorno).padStart(2, "0")}`
                : null;
            const idParada = String(pedido.id || pedido.ssc || `#PNT-${idx + 1}`).trim();
            const nombre = pedido.destinatario || pedido.cliente || "Cliente";

            const zonaSegura = escaparHTML(zona);
            const nombreSeguro = escaparHTML(nombre);
            const dirSegura = escaparHTML(pedido.direccion || pedido.dir || "N/A");
            const telSeguro = escaparHTML(pedido.telefono || pedido.tel || "N/A");
            const estadoSeguro = escaparHTML(estado);

            puntosBounds.push([coords.lat, coords.lng]);

            const iconoCfg = crearIconoParadaCyberpunkSVG({
                estado,
                secuencia: sec,
                causal: pedido.causal || "",
                esRetornoDual,
                etiqueta: etiquetaDual
            });

            const zIndexOffset = esIndiceActivo ? 1000 : esRetornoDual ? 800 : 200;
            const marker = L.marker([coords.lat, coords.lng], {
                icon: construirLeafletDivIcon(iconoCfg),
                title: esRetornoDual
                    ? `[${zona} - ${etiquetaDual}] Inicio y Retorno · ${nombre}`
                    : `[${zona} - STOP #${sec}] ${nombre}`,
                draggable: false,
                zIndexOffset
            }).addTo(mapa);

            marker.datosParada = {
                idParada,
                sscParada: pedido.ssc || idParada,
                idRetornoFusionado: infoFusion
                    ? String(infoFusion.paradaRetorno.id || infoFusion.paradaRetorno.ssc || "").trim()
                    : null,
                esRetornoDual,
                etiqueta: etiquetaDual,
                secuencia: sec,
                consecutivoZona: sec,
                zona,
                estado
            };

            const cabeceraTooltip = esRetornoDual
                ? `[<span style="color:#ffd166">${etiquetaDual}</span>] INICIO Y RETORNO · ${nombreSeguro}`
                : `[<span style="color:#ff3366">${zonaSegura}</span> - STOP #${sec}] ${nombreSeguro}`;

            const templateInfo = `
                <div style="background: #0d1117; color: #fff; padding: 10px; font-family: 'Fira Code', monospace; font-size: 0.78rem; border-radius: 6px; pointer-events: none;">
                    <div style="color: #00e5ff; font-weight: bold; border-bottom: 1px solid #2d3748; padding-bottom: 2px;">${cabeceraTooltip}</div>
                    <div><span style="color: #8af7b3;">📍 DIR:</span> ${dirSegura}</div>
                    <div><span style="color: #8af7b3;">📞 TEL:</span> ${telSeguro}</div>
                    ${esRetornoDual ? `<div style="color: #ffd166;">↺ Mismo punto para recogida inicial y cierre</div>` : ""}
                    <div><span style="color: #ffb300;">⚡ ESTADO:</span> <strong style="text-transform: uppercase;">${estadoSeguro}</strong></div>
                </div>`;

            marker.bindTooltip(templateInfo, {
                direction: "top",
                offset: [0, -62],
                className: "macondo-tooltip-cyber",
                opacity: 1
            });

            marker.on("click", (e) => {
                if (marker.dragging && marker.dragging.enabled()) return;
                if (e?.originalEvent) e.originalEvent.stopPropagation();
                marker.closeTooltip();

                try { localStorage.setItem(KEY_ULTIMA_PARADA, idParada); } catch (_) {}
                cerrarOverlayActivo();

                const MenuClass = obtenerClaseMenuRadialOverlay();
                if (MenuClass) {
                    const posActual = marker.getLatLng();
                    const paradaOperativa =
                        infoFusion && infoFusion.idxRetorno === indiceActivo
                            ? infoFusion.paradaRetorno
                            : pedido;

                    window.overlayMenuActivo = new MenuClass(
                        posActual,
                        {
                            onEdit: () => window.cargarEdicionDesdePin(paradaOperativa),
                            onSequence: () => {
                                if (typeof window.reordenarParadaManual === "function") {
                                    window.reordenarParadaManual(idParada, -1, zona);
                                } else if (typeof window.moverParadaManual === "function") {
                                    window.moverParadaManual(idParada, -1, zona);
                                }
                            },
                            onMove: () =>
                                activarArrastreMarcador(
                                    marker,
                                    paradaOperativa,
                                    geocodificarInversaGratis,
                                    (datosActualizados, coordsNuevas) => {
                                        ejecutarPostActualizacion(datosActualizados);
                                        const ll = coordsNuevas || marker.getLatLng();
                                        const paradaRef =
                                            datosActualizados && !Array.isArray(datosActualizados)
                                                ? datosActualizados
                                                : paradaOperativa;
                                        if (ll && Number.isFinite(ll.lat) && Number.isFinite(ll.lng)) {
                                            abrirModalSugerirUbicacion(paradaRef, {
                                                lat: Number(ll.lat),
                                                lng: Number(ll.lng)
                                            });
                                        }
                                    }
                                ),
                            onSuggestLocation: (paradaSel, posSel) => {
                                const ll = marker.getLatLng() || posSel || posActual;
                                abrirModalSugerirUbicacion(paradaSel || paradaOperativa, ll);
                            },
                            onCall: () => window.iniciarLlamadaAndroid(paradaOperativa.telefono || paradaOperativa.tel),
                            onDelete: () => eliminarParadaProceso(marker, idParada, ejecutarPostActualizacion),
                            onCopyGPS: () => {
                                const ll = marker.getLatLng();
                                if (ll && navigator.clipboard) {
                                    const textoCoords = `${ll.lat.toFixed(6)}, ${ll.lng.toFixed(6)}`;
                                    navigator.clipboard
                                        .writeText(textoCoords)
                                        .then(() =>
                                            notificarMarcadorUI(`📋 Coordenadas copiadas: ${textoCoords}`, "success")
                                        )
                                        .catch(() => {});
                                }
                            },
                            onReport: () => abrirModalGestionParada(paradaOperativa, sec),
                            onExternalNav: () => abrirNavegacionExterna(paradaOperativa)
                        },
                        { parada: paradaOperativa, modo: "pedido" }
                    );

                    if (typeof window.overlayMenuActivo.addTo === "function") {
                        window.overlayMenuActivo.addTo(mapa);
                    } else if (typeof window.overlayMenuActivo.setMap === "function") {
                        window.overlayMenuActivo.setMap(mapa);
                    }
                }
            });

            marcadoresTemporales.push(marker);
        }

        window.marcadoresRutaMensajero = marcadoresTemporales;
        window.__MAPA_MARCADORES_LISTA__ = marcadoresTemporales;

        // Trazar siempre las polilíneas de la ruta inmediatamente después de pintar pines
        if (typeof window.trazarPolilineaRuta === "function") {
            window.trazarPolilineaRuta(listaPedidos, null, mapa);
        }

        if (puntosBounds.length > 0) {
            mapa.fitBounds(L.latLngBounds(puntosBounds), {
                padding: [44, 44],
                maxZoom: ZOOM_MAXIMO_ENFOQUE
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
    window.renderizarMarcadoresInteractivos = renderizarMarcadoresInteractivos;
    window.mutarMarcadorPorId = mutarMarcadorPorId;
    window.abrirModalGestionParada = abrirModalGestionParada;
    window.cerrarOverlayActivo = cerrarOverlayActivo;
    window.iniciarViajeNavegacionGPS = iniciarViajeNavegacionGPS;
    window.manejarAccionOrbitalViajar = manejarAccionOrbitalViajar;
    window.abrirNavegacionExterna = abrirNavegacionExterna;
}