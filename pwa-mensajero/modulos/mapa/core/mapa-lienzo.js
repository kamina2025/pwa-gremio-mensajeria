/**
 * PROTOCOLO MACONDO - CONTROL DE LIENZO, CÁMARA Y RESALTADO DE ZONAS
 * Ubicación: pwa-mensajero/modulos/mapa/core/mapa-lienzo.js
 * Arquitectura: Google Maps SDK / Viewport Operations / Geocoding Fallback / Local-First
 */

import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";
import { guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../zonificacion/estandar-zonas.js";
import { calcularDistanciaHaversine } from "../zonificacion/geo-utils.js";
import { geocodificarDireccionGratis } from "../geocoding-service.js";

let temporizadorDebounceResize = null;
const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";

/**
 * Sanitiza identificadores removiendo prefijos HTML, signos de numeral o 'PNT-'.
 * @param {string|number} rawId
 * @returns {string}
 */
function sanitizarIdLienzo(rawId) {
    if (!rawId || rawId === "N/A" || rawId === "undefined" || rawId === "null") return "";
    return String(rawId)
        .replace(/^#/, "")
        .replace(/^PNT-?/i, "")
        .trim();
}

function obtenerMapaActivo() {
    return (
        window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia || window.mapaVisorInstancia || null
    );
}

/**
 * Redimensiona el lienzo del mapa de forma segura tras cambios en el DOM o transiciones de vista.
 */
export function refrescarLienzoMapa() {
    const mapa = obtenerMapaActivo();
    if (!mapa || typeof google === "undefined" || !google.maps) return;

    const contenedor = mapa.getDiv();
    if (!contenedor || contenedor.clientWidth === 0 || contenedor.clientHeight === 0) return;

    if (temporizadorDebounceResize) clearTimeout(temporizadorDebounceResize);

    temporizadorDebounceResize = setTimeout(() => {
        requestAnimationFrame(() => {
            if (contenedor.clientWidth > 0 && contenedor.clientHeight > 0) {
                const centroActual = mapa.getCenter();
                google.maps.event.trigger(mapa, "resize");
                if (centroActual) {
                    mapa.setCenter(centroActual);
                }
                console.log("⚡ [MAPA_LIENZO]: Re-renderizado Post-Paint de lienzo ejecutado con éxito.");
            }
        });
    }, 80);
}

/**
 * Enfoca una zona ajustando sus límites geográficos (FitBounds).
 * @param {Array<Object>} paradasZona - Paradas pertenecientes a la zona
 */
export function enfocarZonaEnMapa(paradasZona) {
    const mapa = obtenerMapaActivo();
    if (
        !mapa ||
        typeof google === "undefined" ||
        !google.maps ||
        !Array.isArray(paradasZona) ||
        paradasZona.length === 0
    )
        return;

    const bounds = new google.maps.LatLngBounds();
    let puntosValidos = 0;

    paradasZona.forEach((p) => {
        if (p) {
            const coords = obtenerCoordenadasValidasParada(p);
            if (coords) {
                bounds.extend(new google.maps.LatLng(coords.lat, coords.lng));
                puntosValidos++;
            }
        }
    });

    if (puntosValidos > 0) {
        if (puntosValidos === 1) {
            mapa.setCenter(bounds.getCenter());
            mapa.setZoom(16);
        } else {
            mapa.fitBounds(bounds);
        }
        refrescarLienzoMapa();
    }
}

async function geocodificarParadaEnVivo(direccionTexto) {
    const query = direccionTexto.toLowerCase().includes("cali") ? direccionTexto : `${direccionTexto}, Cali, Colombia`;

    // 1. Intentar primero con caché local / Nominatim ($0 USD)
    const coordsOSM = await geocodificarDireccionGratis(query);
    if (coordsOSM) return coordsOSM;

    // 2. Fallback a Google Maps Geocoder
    if (typeof google !== "undefined" && google.maps && google.maps.Geocoder) {
        const geocoder = new google.maps.Geocoder();
        return await new Promise((resolve) => {
            geocoder.geocode({ address: query }, (results, status) => {
                if (status === "OK" && results && results[0]) {
                    const loc = results[0].geometry.location;
                    resolve({ lat: loc.lat(), lng: loc.lng() });
                } else {
                    resolve(null);
                }
            });
        });
    }

    return null;
}

/**
 * Centra y acerca suavemente la cámara a una parada por objeto, ID o clave unívoca de zona.
 * @param {Object|string} paradaOrId - Objeto de la parada, ID o clave compuesta
 */
export async function enfocarParadaEnMapa(paradaOrId) {
    const mapa = obtenerMapaActivo();

    if (!mapa || typeof google === "undefined" || !google.maps) {
        console.warn("⚠️ [MAPA_LIENZO]: Instancia del mapa no disponible para enfocar la parada.", paradaOrId);
        return;
    }

    let parada = null;
    let zonaEsperada = null;

    const paradas =
        window.__CACHE_PARADAS_MACONDO__ ||
        window.paradasMemoriaLocal ||
        window.paradasRutaActiva ||
        window.pedidosGlobales ||
        [];

    if (typeof paradaOrId === "object" && paradaOrId !== null) {
        if (paradaOrId.idParada || paradaOrId.claveUnica || paradaOrId.id || paradaOrId.ssc || paradaOrId.scc) {
            const idTarget = sanitizarIdLienzo(
                paradaOrId.idParada || paradaOrId.id || paradaOrId.ssc || paradaOrId.scc
            );
            zonaEsperada = paradaOrId.zona ? estandarizarZonaCanonica(paradaOrId.zona) : null;
            const consecTarget = parseInt(paradaOrId.consecutivoZona || paradaOrId.secuenciaZona || 0, 10);

            parada = paradas.find((p) => {
                const pId = sanitizarIdLienzo(p.id || p.ssc || p.scc || p.idParada);
                const pSsc = sanitizarIdLienzo(p.ssc);
                const pScc = sanitizarIdLienzo(p.scc);
                const pConsec = parseInt(p.consecutivoZona || p.secuenciaZona || p.secuencia || 0, 10);
                const pZona = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p));

                const matchId = idTarget && (pId === idTarget || pSsc === idTarget || pScc === idTarget);
                const matchConsec =
                    consecTarget > 0 && pConsec === consecTarget && (!zonaEsperada || pZona === zonaEsperada);

                if (zonaEsperada && matchId) {
                    return pZona === zonaEsperada || pZona === "GENERAL";
                }
                return matchId || matchConsec;
            });

            if (!parada && (paradaOrId.direccion || paradaOrId.lat || paradaOrId.latitud)) {
                parada = paradaOrId;
            }
        } else {
            parada = paradaOrId;
        }
    } else if (paradaOrId) {
        const idTarget = sanitizarIdLienzo(paradaOrId);
        parada = paradas.find((p) => {
            const pId = sanitizarIdLienzo(p.id || p.ssc || p.scc || p.idParada);
            const pSsc = sanitizarIdLienzo(p.ssc);
            const pScc = sanitizarIdLienzo(p.scc);
            return pId === idTarget || pSsc === idTarget || pScc === idTarget;
        });
    }

    if (!parada) {
        console.warn("⚠️ [MAPA_LIENZO]: Referencia de parada no hallada en memoria local.");
        return;
    }

    const idTargetLocal = sanitizarIdLienzo(parada.id || parada.ssc || parada.scc);
    if (idTargetLocal) {
        try {
            localStorage.setItem(KEY_ULTIMA_PARADA, idTargetLocal);
        } catch (err) {
            console.warn("⚠️ Error guardando ID de última parada:", err);
        }
    }

    const coords = obtenerCoordenadasValidasParada(parada);

    if (coords) {
        console.log(`🎯 [MAPA_LIENZO]: Enfocando posición en mapa -> [Lat: ${coords.lat}, Lng: ${coords.lng}]`);
        const centroObjetivo = new google.maps.LatLng(coords.lat, coords.lng);
        mapa.panTo(centroObjetivo);
        mapa.setZoom(17);
        refrescarLienzoMapa();

        if (typeof window.mostrarDetalleParadaEnLienzo === "function") {
            window.mostrarDetalleParadaEnLienzo(parada);
        }
        return;
    }

    const direccionTexto = parada?.direccion || parada?.dir;
    if (direccionTexto) {
        console.warn(
            `⚠️ [MAPA_LIENZO]: Parada sin coordenadas directas. Geocodificando dirección en vivo: "${direccionTexto}"`
        );
        const coordsResueltas = await geocodificarParadaEnVivo(direccionTexto);

        if (coordsResueltas) {
            parada.lat = coordsResueltas.lat;
            parada.lng = coordsResueltas.lng;
            parada.latitud = coordsResueltas.lat;
            parada.longitud = coordsResueltas.lng;

            const coleccionActual =
                window.paradasRutaActiva || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
            if (Array.isArray(coleccionActual) && coleccionActual.length > 0) {
                const idx = coleccionActual.findIndex(
                    (item) => sanitizarIdLienzo(item.id || item.ssc) === idTargetLocal
                );
                if (idx !== -1) {
                    coleccionActual[idx] = { ...coleccionActual[idx], ...parada };
                }

                try {
                    await guardarRutaZonificada(coleccionActual);
                    window.__CACHE_PARADAS_MACONDO__ = [...coleccionActual];
                    window.paradasMemoriaLocal = [...coleccionActual];
                    window.paradasRutaActiva = [...coleccionActual];
                    window.pedidosGlobales = [...coleccionActual];

                    if (typeof window.actualizarPuntosEnMapa === "function") {
                        await window.actualizarPuntosEnMapa(coleccionActual, 0, { yaHidratadas: true });
                    }
                } catch (err) {
                    console.warn("⚠️ [MAPA_LIENZO]: No se pudo auto-guardar la coordenada en IndexedDB:", err);
                }
            }

            mapa.panTo(new google.maps.LatLng(coordsResueltas.lat, coordsResueltas.lng));
            mapa.setZoom(17);
            refrescarLienzoMapa();

            if (typeof window.mostrarDetalleParadaEnLienzo === "function") {
                window.mostrarDetalleParadaEnLienzo(parada);
            }
        } else {
            console.error(`❌ [MAPA_LIENZO]: No se pudo geocodificar la dirección "${direccionTexto}".`);
        }
        return;
    }

    console.error("❌ [MAPA_LIENZO]: Parada con coordenadas e información de dirección inválidas:", parada);
}

function extraerMetadataMarcador(m) {
    const dp = m?.datosParada || {};
    const idRaw =
        dp.idParada ||
        dp.sscParada ||
        m.datasetId ||
        m.id ||
        (typeof m.get === "function" ? m.get("idParada") || m.get("sscParada") : "");
    const zonaRaw = dp.zona || m.zona || (typeof m.get === "function" ? m.get("zona") : "");
    const consecRaw =
        dp.consecutivoZona ||
        dp.secuencia ||
        m.consecutivoZona ||
        (typeof m.get === "function" ? m.get("consecutivoZona") || m.get("secuencia") : "");
    const grupoRaw = dp.grupoId || m.grupoId || (typeof m.get === "function" ? m.get("grupoId") : "") || zonaRaw;

    return {
        id: sanitizarIdLienzo(idRaw),
        zona: zonaRaw ? estandarizarZonaCanonica(zonaRaw) : "",
        consecutivo: consecRaw ? String(consecRaw) : "",
        grupo: String(grupoRaw || "")
            .trim()
            .toLowerCase()
    };
}

/**
 * Centra el mapa de forma explícita utilizando una clave unívoca compuesta de parada.
 * @param {Object} payload - Objeto con { idParada, zona, consecutivoZona, claveUnica }
 */
export function centrarMapaEnParadaPorClave(payload) {
    if (!payload) return;

    const idParada = sanitizarIdLienzo(payload.idParada || payload.id || payload.ssc || payload.scc);
    const zonaTarget = payload.zona ? estandarizarZonaCanonica(payload.zona) : null;
    const consecutivoTarget = payload.consecutivoZona || payload.secuenciaZona;

    const mapa = obtenerMapaActivo();
    const coleccionMarcadores = window.marcadoresRutaMensajero || window.__MAPA_MARCADORES_LISTA__ || [];

    if (Array.isArray(coleccionMarcadores) && coleccionMarcadores.length > 0) {
        const marcadorEncontrado = coleccionMarcadores.find((m) => {
            if (!m) return false;
            const meta = extraerMetadataMarcador(m);

            const idCoincide = idParada && meta.id === idParada;
            const consecutivoCoincide = consecutivoTarget && meta.consecutivo === String(consecutivoTarget);
            const zonaCoincide = !zonaTarget || !meta.zona || meta.zona === zonaTarget;

            return (idCoincide || consecutivoCoincide) && zonaCoincide;
        });

        if (marcadorEncontrado && mapa) {
            const pos =
                typeof marcadorEncontrado.getPosition === "function"
                    ? marcadorEncontrado.getPosition()
                    : marcadorEncontrado.position;

            if (pos) {
                mapa.panTo(pos);
                mapa.setZoom(17);

                if (marcadorEncontrado.esAvanzado) {
                    marcadorEncontrado.zIndex = 2000;
                    if (marcadorEncontrado.content && typeof marcadorEncontrado.content.click === "function") {
                        marcadorEncontrado.content.click();
                    }
                } else {
                    if (typeof marcadorEncontrado.setAnimation === "function" && google?.maps?.Animation) {
                        marcadorEncontrado.setAnimation(google.maps.Animation.BOUNCE);
                        setTimeout(() => marcadorEncontrado.setAnimation(null), 1400);
                    }
                    if (google?.maps?.event?.trigger) {
                        google.maps.event.trigger(marcadorEncontrado, "click");
                    }
                }
            }
        }
    }

    enfocarParadaEnMapa(payload);
}

/**
 * Centra la cámara en la parada seleccionada y resalta los marcadores pertenecientes a la misma zona o grupo.
 * @param {Object} parada - Objeto de la parada a resaltar
 */
export function enfocarYResaltarGrupoSCC(parada) {
    if (!parada) return;

    enfocarParadaEnMapa(parada);

    const zonaCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));
    const grupoBuscado = String(parada.grupoId || parada.grupo || parada.cluster || zonaCanonica)
        .trim()
        .toLowerCase();

    let contadorResaltados = 0;
    const coleccionMarcadores = window.marcadoresRutaMensajero || window.__MAPA_MARCADORES_LISTA__ || [];

    if (Array.isArray(coleccionMarcadores)) {
        coleccionMarcadores.forEach((marker) => {
            if (!marker) return;
            const meta = extraerMetadataMarcador(marker);
            const coincide =
                (meta.grupo && meta.grupo === grupoBuscado) ||
                (meta.zona && estandarizarZonaCanonica(meta.zona) === zonaCanonica);

            if (coincide) {
                if (marker.esAvanzado) {
                    marker.zIndex = 1000;
                    if (marker.content) {
                        marker.content.style.transform = "scale(1.15)";
                        setTimeout(() => {
                            if (marker.content) marker.content.style.transform = "";
                        }, 1200);
                    }
                } else {
                    if (typeof marker.setZIndex === "function") marker.setZIndex(1000);
                    if (typeof marker.setAnimation === "function" && google?.maps?.Animation) {
                        marker.setAnimation(google.maps.Animation.BOUNCE);
                        setTimeout(() => marker.setAnimation(null), 1200);
                    }
                }
                contadorResaltados++;
            } else {
                if (marker.esAvanzado) marker.zIndex = 1;
                else if (typeof marker.setZIndex === "function") marker.setZIndex(1);
            }
        });
    }

    console.log(`⚡ [MAPA_LIENZO]: Resaltados ${contadorResaltados} marcadores del clúster/zona [${zonaCanonica}]`);
}

function escaparHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * Renderiza la tarjeta flotante con la información detallada de la parada y sus vecinas en zona.
 * @param {Object} parada - Objeto de la parada a presentar
 */
export function mostrarDetalleParadaEnLienzo(parada) {
    const contenedorTarjeta =
        document.getElementById("tarjeta-detalle-parada-mapa") || document.getElementById("tarjeta-detalle-parada");
    if (!contenedorTarjeta || !parada) return;

    const zonaCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));
    const consecutivo = parada.consecutivoZona || parada.secuenciaZona || 1;
    const idParada = sanitizarIdLienzo(parada.id || parada.ssc || parada.scc);

    const todasLasParadas = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    const latA = parseFloat(parada.lat ?? parada.latitud);
    const lngA = parseFloat(parada.lng ?? parada.longitud);

    let htmlCercanas = "";

    if (!isNaN(latA) && !isNaN(lngA) && latA !== 0 && lngA !== 0) {
        const paradasMismaZona = todasLasParadas.filter((p) => {
            const mismaZona = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zonaCanonica;
            const distintoId = sanitizarIdLienzo(p.id || p.ssc || p.scc) !== idParada;
            const latP = parseFloat(p.lat ?? p.latitud);
            const lngP = parseFloat(p.lng ?? p.longitud);
            return mismaZona && distintoId && !isNaN(latP) && !isNaN(lngP) && latP !== 0 && lngP !== 0;
        });

        paradasMismaZona.sort((a, b) => {
            const distA = calcularDistanciaHaversine(
                latA,
                lngA,
                parseFloat(a.lat ?? a.latitud),
                parseFloat(a.lng ?? a.longitud)
            );
            const distB = calcularDistanciaHaversine(
                latA,
                lngA,
                parseFloat(b.lat ?? b.latitud),
                parseFloat(b.lng ?? b.longitud)
            );
            return distA - distB;
        });

        const tresCercanas = paradasMismaZona.slice(0, 3);

        tresCercanas.forEach((vecina) => {
            const distKm = calcularDistanciaHaversine(
                latA,
                lngA,
                parseFloat(vecina.lat ?? vecina.latitud),
                parseFloat(vecina.lng ?? vecina.longitud)
            );
            const distMetros = Math.round(distKm * 1000);
            const vecinaStopNum = parseInt(vecina.consecutivoZona || vecina.secuenciaZona || 0, 10);
            const vecinaStopLabel = vecinaStopNum > 0 ? vecinaStopNum : "?";
            const vecinaId = escaparHtml(sanitizarIdLienzo(vecina.id || vecina.ssc || vecina.scc));
            const vecinaNombre = escaparHtml(vecina.destinatario || vecina.cliente || "Cliente");

            htmlCercanas += `
                <div class="item-vecina-cercana" data-vecina-id="${vecinaId}" data-vecina-zona="${escaparHtml(zonaCanonica)}" data-vecina-stop="${vecinaStopNum}" style="cursor:pointer; padding:4px 0; border-bottom:1px solid #1a202c;">
                    <span style="color:#00e5ff; font-weight:bold;">#Stop ${vecinaStopLabel} (${distMetros} m)</span> - 
                    <span style="color:#e2e8f0;">${vecinaNombre}</span>
                </div>
            `;
        });
    }

    const elemSec = document.getElementById("card-stop-secuencia");
    const elemGrupo = document.getElementById("card-stop-grupo");
    const elemSCC = document.getElementById("card-stop-scc");
    const elemEst = document.getElementById("card-stop-estado");
    const elemDest = document.getElementById("card-stop-destinatario");
    const elemDir = document.getElementById("card-stop-direccion");
    const elemTel = document.getElementById("card-stop-telefono");
    const contenedorCercanas = document.getElementById("contenedor-paradas-cercanas");

    if (elemSec) elemSec.textContent = `#STOP ${consecutivo}`;
    if (elemGrupo) elemGrupo.textContent = zonaCanonica;
    if (elemSCC) elemSCC.textContent = `SCC: ${parada.ssc || parada.scc || idParada}`;
    if (elemEst) elemEst.textContent = (parada.estado || "ASIGNADO").toUpperCase();
    if (elemDest) elemDest.textContent = parada.destinatario || parada.cliente || "Cliente";
    if (elemDir) elemDir.textContent = `📍 ${parada.direccion || parada.dir || "Sin Dirección"}`;
    if (elemTel) elemTel.textContent = `📞 ${parada.telefono || parada.tel || "Sin Teléfono"}`;

    if (contenedorCercanas) {
        contenedorCercanas.innerHTML =
            htmlCercanas || `<span style="color:#718096; font-size:0.75rem;">Sin paradas cercanas en esta zona</span>`;
        contenedorCercanas.querySelectorAll(".item-vecina-cercana").forEach((el) => {
            el.addEventListener("click", () => {
                centrarMapaEnParadaPorClave({
                    idParada: el.dataset.vecinaId,
                    zona: el.dataset.vecinaZona,
                    consecutivoZona: parseInt(el.dataset.vecinaStop || "0", 10)
                });
            });
        });
    }

    contenedorTarjeta.style.display = "block";
}

// BINDINGS GLOBALES EN WINDOW
if (typeof window !== "undefined") {
    window.refrescarLienzoMapa = refrescarLienzoMapa;
    window.enfocarZonaEnMapa = enfocarZonaEnMapa;
    window.enfocarParadaEnMapa = enfocarParadaEnMapa;
    window.centrarMapaEnParadaPorClave = centrarMapaEnParadaPorClave;
    window.enfocarYResaltarGrupoSCC = enfocarYResaltarGrupoSCC;
    window.mostrarDetalleParadaEnLienzo = mostrarDetalleParadaEnLienzo;
}
