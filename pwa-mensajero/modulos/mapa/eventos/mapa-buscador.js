/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE BÚSQUEDA MULTIMODAL Y ENFOQUE POR ZONA
 * Ubicación: pwa-mensajero/modulos/mapa/eventos/mapa-buscador.js
 * Arquitectura: Multimodal / Local-First Query / Nominatim Free-First / Haversine
 */

import { crearIconoParadaRadarSVG } from "../mapa-iconos.js";
import { calcularDistanciaHaversine } from "../zonificacion/geo-utils.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../zonificacion/estandar-zonas.js";
import { enfocarParadaEnMapa } from "../core/mapa-lienzo.js";
import { obtenerParadasGuardadas } from "../../mensajero-persistencia.js";
import { geocodificarDireccionGratis } from "../geocoding-service.js";
import { obtenerCoordenadasValidasParada, esCoordenadaValida } from "../utils/mapa-coordenadas.js";

const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";
const KEY_CACHE_GEOCODE = "macondo_geocode_cache_v1";
let debounceTimerBuscador = null;
let marcadorBusquedaTemp = null;

function normalizarTextoBusqueda(texto) {
    if (!texto) return "";
    return texto
        .toString()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .replace(/\s+/g, " ");
}

function escaparHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function obtenerIdUnicoParada(p) {
    if (!p) return "";
    return String(p.id || p.scc || p.ssc || p.idParada || p.id_parada || "").trim();
}

function clasificarIntencionBusqueda(query) {
    const qNorm = normalizarTextoBusqueda(query);
    const patronStopExplicito = /^(?:#\s*|stop\s+)(\d+)$/i;
    const matchStop = qNorm.match(patronStopExplicito);

    if (matchStop) {
        return {
            tipo: "STOP",
            valorLimpio: qNorm,
            numeroStop: parseInt(matchStop[1], 10)
        };
    }

    return {
        tipo: "MULTIMODAL",
        valorLimpio: qNorm,
        numeroStop: isNaN(qNorm) || qNorm === "" ? null : parseInt(qNorm, 10)
    };
}

function limpiarMarcadorTemporal() {
    if (!marcadorBusquedaTemp) return;
    if ("map" in marcadorBusquedaTemp) {
        marcadorBusquedaTemp.map = null;
    } else if (typeof marcadorBusquedaTemp.setMap === "function") {
        marcadorBusquedaTemp.setMap(null);
    }
    marcadorBusquedaTemp = null;
}

function guardarFallbackEnCacheLocal(direccionOriginal, coords) {
    if (!direccionOriginal || !coords || !esCoordenadaValida(coords.lat, coords.lng)) return;
    try {
        const dirLimpia = direccionOriginal.trim().replace(/#/g, " ").replace(/\s+/g, " ").toLowerCase();
        const key = dirLimpia.includes("cali") ? `${dirLimpia}, colombia` : `${dirLimpia}, cali, colombia`;
        const cache = JSON.parse(localStorage.getItem(KEY_CACHE_GEOCODE)) || {};
        cache[key] = { lat: coords.lat, lng: coords.lng };
        localStorage.setItem(KEY_CACHE_GEOCODE, JSON.stringify(cache));
    } catch (e) {
        // Ignorar errores de cuota de storage
    }
}

export const mapaBuscador = {
    inicializar() {
        console.log("🔍 [MAPA_BUSCADOR]: Inicializando Buscador Multimodal SCC con prioridad Nominatim ($0.00 COP).");

        const inputBuscador = document.getElementById("buscador-paradas-mapa") || document.getElementById("input-filtrar-paradas");
        const listaSugerencias = document.getElementById("sugerencias-paradas-mapa") || document.getElementById("sugerencias-busqueda-mapa") || document.querySelector(".cyber-sugerencias-lista");
        const btnLimpiar = document.getElementById("btn-limpiar-busqueda") || document.querySelector(".cyber-btn-clear");
        const btnCerrarCard = document.getElementById("btn-cerrar-tarjeta");
        const btnEnfocarUltimaParada = document.getElementById("btn-enfocar-ultimo-grupo") || document.getElementById("btn-enfocar-ultima-parada");

        if (btnEnfocarUltimaParada) {
            btnEnfocarUltimaParada.onclick = async (e) => {
                if (e) e.preventDefault();
                console.log("🎯 [MAPA_BUSCADOR]: Solicitud de enfoque rápido sobre la última parada...");

                const paradas = await this.obtenerColeccionParadas();
                if (!Array.isArray(paradas) || paradas.length === 0) return;

                const idUltimaGuardada = localStorage.getItem(KEY_ULTIMA_PARADA);
                let paradaObjetivo = null;

                if (idUltimaGuardada) {
                    paradaObjetivo = paradas.find((p) => obtenerIdUnicoParada(p) === String(idUltimaGuardada).trim());
                }

                if (!paradaObjetivo) {
                    paradaObjetivo = paradas[paradas.length - 1];
                }

                if (paradaObjetivo) {
                    this.seleccionarParadaBuscada(paradaObjetivo);
                }
            };
        }

        if (!inputBuscador) return;

        inputBuscador.oninput = (e) => {
            const query = e.target.value;
            if (btnLimpiar) btnLimpiar.style.display = query.trim().length > 0 ? "block" : "none";

            clearTimeout(debounceTimerBuscador);

            if (query.trim().length === 0) {
                if (listaSugerencias) {
                    listaSugerencias.style.display = "none";
                    listaSugerencias.innerHTML = "";
                }
                return;
            }

            debounceTimerBuscador = setTimeout(() => {
                this.ejecutarFiltradoParadas(query);
            }, 150);
        };

        inputBuscador.onkeypress = (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                clearTimeout(debounceTimerBuscador);
                const query = inputBuscador.value.trim();
                if (query.length > 0) {
                    this.ejecutarFiltradoParadas(query);
                }
            }
        };

        if (btnLimpiar) {
            btnLimpiar.onclick = () => {
                inputBuscador.value = "";
                btnLimpiar.style.display = "none";
                if (listaSugerencias) {
                    listaSugerencias.style.display = "none";
                    listaSugerencias.innerHTML = "";
                }
                limpiarMarcadorTemporal();
                inputBuscador.focus();
            };
        }

        if (btnCerrarCard) {
            btnCerrarCard.onclick = () => {
                const card = document.getElementById("tarjeta-detalle-parada") || document.getElementById("tarjeta-detalle-parada-mapa");
                if (card) card.style.display = "none";
            };
        }
    },

    async obtenerColeccionParadas() {
        let paradas = await obtenerParadasGuardadas();
        if (!Array.isArray(paradas) || paradas.length === 0) {
            paradas = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || window.pedidosGlobales || [];
        }

        const copia = [...paradas];
        copia.sort((a, b) => {
            const zonaA = estandarizarZonaCanonica(obtenerZonaParadaCanonica(a));
            const zonaB = estandarizarZonaCanonica(obtenerZonaParadaCanonica(b));
            if (zonaA !== zonaB) return zonaA.localeCompare(zonaB);

            const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.orden || 0, 10);
            const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.orden || 0, 10);
            return seqA - seqB;
        });

        return copia;
    },

    async ejecutarFiltradoParadas(query) {
        const paradas = await this.obtenerColeccionParadas();
        const intencion = clasificarIntencionBusqueda(query);
        const qNorm = intencion.valorLimpio;
        let resultados = [];

        if (intencion.tipo === "STOP") {
            resultados = paradas
                .filter((p, idx) => {
                    const sec = parseInt(p.consecutivoZona || p.secuenciaZona || p.orden || (idx + 1), 10);
                    return sec === intencion.numeroStop;
                })
                .map((p) => ({ ...p, _categoriaBusqueda: "STOP" }));
        } else {
            resultados = paradas
                .filter((p, idx) => {
                    const sccVal = normalizarTextoBusqueda(p.scc || p.ssc || p.id_scc || p.codigo_scc || "");
                    const clienteVal = normalizarTextoBusqueda(p.destinatario || p.cliente || p.nombre_cliente || p.nombre || "");
                    const dirVal = normalizarTextoBusqueda(p.direccion || p.dir || "");
                    const secVal = String(p.consecutivoZona || p.secuenciaZona || p.orden || (idx + 1));

                    const coincideSCC = sccVal.length > 0 && sccVal.includes(qNorm);
                    const coincideStop = secVal === qNorm;
                    const coincideTexto = clienteVal.includes(qNorm) || dirVal.includes(qNorm);

                    return coincideSCC || coincideStop || coincideTexto;
                })
                .map((p, idx) => {
                    const sccVal = normalizarTextoBusqueda(p.scc || p.ssc || p.id_scc || p.codigo_scc || "");
                    const secVal = String(p.consecutivoZona || p.secuenciaZona || p.orden || (idx + 1));
                    let categoria = "GENERAL";
                    if (sccVal.length > 0 && sccVal.includes(qNorm)) categoria = "SCC";
                    else if (secVal === qNorm) categoria = "STOP";
                    return { ...p, _categoriaBusqueda: categoria };
                });
        }

        this.renderizarSugerencias(resultados, query);
    },

    renderizarSugerencias(coincidencias, queryOriginal) {
        const listaSugerencias = document.getElementById("sugerencias-paradas-mapa") || document.getElementById("sugerencias-busqueda-mapa") || document.querySelector(".cyber-sugerencias-lista");
        if (!listaSugerencias) return;

        let html = "";

        if (coincidencias.length > 0) {
            html += coincidencias
                .map((p, idx) => {
                    const zonaLabel = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p));
                    const sec = p.consecutivoZona || p.secuenciaZona || p.orden || (idx + 1);
                    const uid = obtenerIdUnicoParada(p);
                    const scc = escaparHtml(p.scc || p.ssc || uid || "N/A");
                    const cliente = escaparHtml(p.destinatario || p.cliente || "Cliente N/A");
                    const direccionTexto = escaparHtml(p.direccion || p.dir || "Sin dirección");

                    let badgeHTML = `
                        <span class="badge-zona-cyberpunk">${escaparHtml(zonaLabel)}</span>
                        <span class="badge-stop-cyberpunk">STOP #${escaparHtml(sec)}</span>
                    `;

                    if (p._categoriaBusqueda === "SCC") {
                        badgeHTML += `<span class="cyber-sug-badge badge-scc" style="background:#00e5ff; color:#000;">SCC</span>`;
                    }

                    return `
                        <li class="cyber-sugerencia-item" data-type="parada" data-index="${idx}" data-id="${escaparHtml(uid)}" data-zona="${escaparHtml(zonaLabel)}" data-consecutivo="${escaparHtml(sec)}">
                            <div class="header-card-busqueda">
                                ${badgeHTML}
                            </div>
                            <div class="cyber-sug-info">
                                <strong>SCC: ${scc} — ${cliente}</strong>
                                <small>📍 ${direccionTexto}</small>
                            </div>
                        </li>
                    `;
                })
                .join("");
        }

        const querySegura = escaparHtml(queryOriginal);
        html += `
            <li class="cyber-sugerencia-item" data-type="geocode" data-query="${querySegura}">
                <span class="cyber-sug-badge badge-geo" style="background:#39ff14; color:#000;">📍 GEO OSM</span>
                <div class="cyber-sug-info">
                    <strong>Buscar en mapa: "${querySegura}"</strong>
                    <small>Geocodificación gratuita (Nominatim / Caché Local)</small>
                </div>
            </li>
        `;

        listaSugerencias.innerHTML = html;
        listaSugerencias.style.display = "block";

        listaSugerencias.querySelectorAll(".cyber-sugerencia-item").forEach((item) => {
            item.onclick = (e) => {
                if (e) e.preventDefault();
                const type = item.getAttribute("data-type");
                if (type === "parada") {
                    const idx = parseInt(item.getAttribute("data-index") || "-1", 10);
                    const id = item.getAttribute("data-id");
                    const zona = item.getAttribute("data-zona");

                    const seleccionada = (idx >= 0 && coincidencias[idx])
                        ? coincidencias[idx]
                        : coincidencias.find((p) => obtenerIdUnicoParada(p) === id && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zona);

                    if (seleccionada) {
                        this.seleccionarParadaBuscada(seleccionada);
                    }
                } else if (type === "geocode") {
                    this.ejecutarGeocodificacionDireccion(queryOriginal);
                }
                listaSugerencias.style.display = "none";
            };
        });
    },

    seleccionarParadaBuscada(parada) {
        const uid = obtenerIdUnicoParada(parada);
        const zonaLabel = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));
        const consecutivo = parada.consecutivoZona || parada.secuenciaZona || 1;
        const claveUnica = `${uid}_${zonaLabel}_${consecutivo}`;

        if (uid) {
            try {
                localStorage.setItem(KEY_ULTIMA_PARADA, uid);
            } catch (err) {
                console.warn("⚠️ Error guardando última parada cliqueada:", err);
            }
        }

        if (typeof window.centrarMapaEnParadaPorClave === "function") {
            window.centrarMapaEnParadaPorClave({
                idParada: uid,
                zona: zonaLabel,
                consecutivoZona: consecutivo,
                claveUnica
            });
        } else if (typeof enfocarParadaEnMapa === "function") {
            enfocarParadaEnMapa(parada);
        }

        if (typeof window.mostrarDetalleParadaEnLienzo === "function") {
            window.mostrarDetalleParadaEnLienzo(parada);
        } else {
            this.mostrarTarjetaDetalle(parada);
            this.calcularYRenderizarParadasCercanas(parada);
        }
    },

    async ejecutarGeocodificacionDireccion(direccion) {
        if (!direccion || typeof direccion !== "string") return;

        // 1. PRIORIDAD ABSOLUTA: Caché local + OpenStreetMap Nominatim ($0.00 COP)
        let coords = await geocodificarDireccionGratis(direccion, "Cali, Colombia");
        let dirFormateada = direccion.trim();

        // 2. RESPALDO SECUNDARIO: Google Maps Geocoder solo si OSM no encontró coincidencia
        if (!coords && typeof google !== "undefined" && google.maps && google.maps.Geocoder) {
            console.log("🔄 [BUSCADOR_GEO]: Sin acierto en Nominatim, recurriendo a fallback Google Geocoder...");
            const queryGoogle = dirFormateada.toLowerCase().includes("cali")
                ? dirFormateada
                : `${dirFormateada}, Cali, Colombia`;

            const geocoder = new google.maps.Geocoder();
            const resGoogle = await new Promise((resolve) => {
                geocoder.geocode({ address: queryGoogle }, (results, status) => {
                    if (status === "OK" && results && results[0]) {
                        const loc = results[0].geometry.location;
                        resolve({
                            lat: loc.lat(),
                            lng: loc.lng(),
                            formatted: results[0].formatted_address
                        });
                    } else {
                        resolve(null);
                    }
                });
            });

            if (resGoogle && esCoordenadaValida(resGoogle.lat, resGoogle.lng)) {
                coords = { lat: resGoogle.lat, lng: resGoogle.lng };
                dirFormateada = resGoogle.formatted || dirFormateada;
                guardarFallbackEnCacheLocal(direccion, coords);
            }
        }

        if (!coords || !esCoordenadaValida(coords.lat, coords.lng)) {
            console.error("❌ [GEOCODE_ERROR]: No se pudo localizar la dirección:", direccion);
            if (typeof window.notificarMensajeroUI === "function") {
                window.notificarMensajeroUI("⚠️ No se encontraron coordenadas para esa dirección.", "advertencia");
            }
            return;
        }

        const mapa = window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia || window.mapaVisorInstancia;
        if (!mapa || typeof google === "undefined" || !google.maps) {
            console.warn("⚠️ [BUSQUEDA_MAPA_WARN]: Coordenadas resueltas, pero lienzo de mapa aún no listo:", coords);
            return;
        }

        const ubicacionActual = new google.maps.LatLng(coords.lat, coords.lng);
        mapa.setCenter(ubicacionActual);
        mapa.setZoom(16);

        limpiarMarcadorTemporal();

        const tieneMapId = typeof mapa.get === "function" ? mapa.get("mapId") : mapa.mapId;
        if (google.maps.marker?.AdvancedMarkerElement && tieneMapId) {
            const pin = document.createElement("div");
            pin.style.cssText = "width:22px;height:22px;border-radius:50%;background:#ff007f;border:2px solid #fff;box-shadow:0 0 10px #ff007f;";
            marcadorBusquedaTemp = new google.maps.marker.AdvancedMarkerElement({
                position: coords,
                map: mapa,
                gmpDraggable: true,
                content: pin,
                title: `📍 ${dirFormateada}`
            });
        } else {
            marcadorBusquedaTemp = new google.maps.Marker({
                position: ubicacionActual,
                map: mapa,
                draggable: true,
                icon: crearIconoParadaRadarSVG("#ff007f", "#ffffff"),
                title: `📍 ${dirFormateada}`
            });
        }
    },

    mostrarTarjetaDetalle(parada) {
        const card = document.getElementById("tarjeta-detalle-parada") || document.getElementById("tarjeta-detalle-parada-mapa");
        if (!card) return;

        const zonaLabel = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));
        const sec = parada.consecutivoZona || parada.secuenciaZona || parada.orden || 1;
        const nombreCliente = parada.destinatario || parada.cliente || parada.nombre_cliente || parada.nombre || "Cliente N/A";

        const elemSec = document.getElementById("card-stop-secuencia");
        const elemGrupo = document.getElementById("card-stop-grupo");
        const elemSCC = document.getElementById("card-stop-scc");
        const elemEst = document.getElementById("card-stop-estado");
        const elemDest = document.getElementById("card-stop-destinatario");
        const elemDir = document.getElementById("card-stop-direccion");
        const elemTel = document.getElementById("card-stop-telefono");

        if (elemSec) elemSec.textContent = `#STOP ${sec}`;
        if (elemGrupo) elemGrupo.textContent = zonaLabel;
        if (elemSCC) elemSCC.textContent = `SCC: ${parada.scc || parada.ssc || "N/A"}`;
        if (elemEst) elemEst.textContent = (parada.estado || "ASIGNADO").toUpperCase();
        if (elemDest) elemDest.textContent = nombreCliente;
        if (elemDir) elemDir.textContent = `📍 ${parada.direccion || parada.dir || "N/A"}`;
        if (elemTel) elemTel.textContent = `📞 ${parada.telefono || parada.tel || "N/A"}`;

        card.style.display = "block";
    },

    async calcularYRenderizarParadasCercanas(paradaOrigen) {
        const contenedor = document.getElementById("contenedor-paradas-cercanas");
        if (!contenedor) return;

        const paradas = await this.obtenerColeccionParadas();
        const coordsOrigen = obtenerCoordenadasValidasParada(paradaOrigen);

        if (!coordsOrigen) {
            contenedor.innerHTML = `<span class="cyber-cercana-empty">Coordenadas no válidas</span>`;
            return;
        }

        const idOrigen = obtenerIdUnicoParada(paradaOrigen);
        const zonaOrigen = estandarizarZonaCanonica(obtenerZonaParadaCanonica(paradaOrigen));

        const conDistancias = paradas
            .filter((p) => obtenerIdUnicoParada(p) !== idOrigen && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zonaOrigen)
            .map((p) => {
                const coordsDestino = obtenerCoordenadasValidasParada(p);
                if (!coordsDestino) {
                    return { ...p, distanciaMetros: Infinity };
                }
                const distKm = calcularDistanciaHaversine(coordsOrigen.lat, coordsOrigen.lng, coordsDestino.lat, coordsDestino.lng);
                return { ...p, distanciaMetros: distKm * 1000 };
            })
            .filter((p) => Number.isFinite(p.distanciaMetros))
            .sort((a, b) => a.distanciaMetros - b.distanciaMetros)
            .slice(0, 3);

        if (conDistancias.length === 0) {
            contenedor.innerHTML = `<span class="cyber-cercana-empty">Sin paradas cercanas en esta zona</span>`;
            return;
        }

        contenedor.innerHTML = conDistancias
            .map((p) => {
                const distTexto = p.distanciaMetros >= 1000
                    ? `${(p.distanciaMetros / 1000).toFixed(2)} km`
                    : `${Math.round(p.distanciaMetros)} m`;
                const sec = p.consecutivoZona || p.secuenciaZona || p.orden || "?";
                const uid = obtenerIdUnicoParada(p);
                const nombreCliente = escaparHtml(p.destinatario || p.cliente || p.nombre_cliente || p.nombre || "Cliente");

                return `
                    <button type="button" class="btn-parada-cercana" data-id="${escaparHtml(uid)}" data-zona="${escaparHtml(zonaOrigen)}" data-consecutivo="${escaparHtml(sec)}">
                        <span>#Stop ${escaparHtml(sec)} (${distTexto})</span>
                        <small>${nombreCliente}</small>
                    </button>
                `;
            })
            .join("");

        contenedor.querySelectorAll(".btn-parada-cercana").forEach((btn) => {
            btn.onclick = (e) => {
                if (e) e.preventDefault();
                const id = btn.getAttribute("data-id");
                const zona = btn.getAttribute("data-zona");
                const destino = paradas.find((p) => obtenerIdUnicoParada(p) === id && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zona);
                if (destino) {
                    this.seleccionarParadaBuscada(destino);
                }
            };
        });
    }
};

if (typeof window !== "undefined") {
    window.mapaBuscador = mapaBuscador;
}