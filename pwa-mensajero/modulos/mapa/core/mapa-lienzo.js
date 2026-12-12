/**
 * PROTOCOLO MACONDO - CONTROL DE LIENZO, CÁMARA Y RESALTADO DE ZONAS
 * Ubicación: pwa-mensajero/modulos/mapa/core/mapa-lienzo.js
 * Arquitectura: Leaflet / Viewport Operations / Nominatim Free-First / Local-First
 */

import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";
import { guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../zonificacion/estandar-zonas.js";
import { calcularDistanciaHaversine } from "../zonificacion/geo-utils.js";
import { geocodificarDireccionGratis } from "../geocoding-service.js";

let temporizadorDebounceResize = null;
const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";

function sanitizarIdLienzo(rawId) {
    if (!rawId || rawId === "N/A" || rawId === "undefined" || rawId === "null") return "";
    return String(rawId)
        .replace(/^#/, "")
        .replace(/^PNT-?/i, "")
        .trim();
}

function obtenerMapaActivo() {
    return (
        window.mapaMensajero ||
        window.mapaInstanciaGlobal ||
        window.mapaInstancia ||
        window.mapaVisorInstancia ||
        null
    );
}

function asegurarEstilosAnimacionLienzo() {
    if (typeof document === "undefined" || document.getElementById("macondo-lienzo-anim-style")) return;
    const style = document.createElement("style");
    style.id = "macondo-lienzo-anim-style";
    style.textContent = `
        @keyframes macondoPinBounce {
            0%, 100% { transform: translateY(0) scale(1); }
            40% { transform: translateY(-10px) scale(1.12); }
            70% { transform: translateY(-4px) scale(1.05); }
        }
        .macondo-pin-highlight {
            animation: macondoPinBounce 0.65s ease-in-out 2;
            filter: drop-shadow(0 0 12px #00e5ff) !important;
        }
    `;
    document.head.appendChild(style);
}

/**
 * Redimensiona el lienzo Leaflet de forma segura tras cambios en el DOM o transiciones de vista.
 */
export function refrescarLienzoMapa() {
    const mapa = obtenerMapaActivo();
    if (!mapa || typeof mapa.invalidateSize !== "function") return;

    const contenedor = typeof mapa.getContainer === "function" ? mapa.getContainer() : null;
    if (!contenedor || contenedor.clientWidth === 0 || contenedor.clientHeight === 0) return;

    if (temporizadorDebounceResize) clearTimeout(temporizadorDebounceResize);

    temporizadorDebounceResize = setTimeout(() => {
        requestAnimationFrame(() => {
            if (contenedor.clientWidth > 0 && contenedor.clientHeight > 0) {
                mapa.invalidateSize({ pan: false });
                console.log("⚡ [MAPA_LIENZO]: Re-renderizado Post-Paint de lienzo Leaflet ejecutado.");
            }
        });
    }, 80);
}

/**
 * Enfoca una zona ajustando sus límites geográficos (FitBounds) en Leaflet.
 * @param {Array<Object>} paradasZona - Paradas pertenecientes a la zona
 */
export function enfocarZonaEnMapa(paradasZona) {
    const mapa = obtenerMapaActivo();
    if (!mapa || typeof L === "undefined" || !Array.isArray(paradasZona) || paradasZona.length === 0) return;

    const puntos = [];

    paradasZona.forEach((p) => {
        if (p) {
            const coords = obtenerCoordenadasValidasParada(p);
            if (coords) {
                puntos.push([coords.lat, coords.lng]);
            }
        }
    });

    if (puntos.length > 0) {
        if (puntos.length === 1) {
            mapa.setView(puntos[0], 16, { animate: true });
        } else {
            const bounds = L.latLngBounds(puntos);
            mapa.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
        }
        refrescarLienzoMapa();
    }
}

async function geocodificarParadaEnVivo(direccionTexto) {
    const query = direccionTexto.toLowerCase().includes("cali")
        ? direccionTexto
        : `${direccionTexto}, Cali, Colombia`;
    return await geocodificarDireccionGratis(query);
}

/**
 * Centra y acerca suavemente la cámara a una parada por objeto, ID o clave unívoca de zona.
 * @param {Object|string} paradaOrId - Objeto de la parada, ID o clave compuesta
 */
export async function enfocarParadaEnMapa(paradaOrId) {
    const mapa = obtenerMapaActivo();

    if (!mapa) {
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
        if (typeof mapa.flyTo === "function") {
            mapa.flyTo([coords.lat, coords.lng], 17, { duration: 0.6 });
        } else {
            mapa.setView([coords.lat, coords.lng], 17);
        }
        refrescarLienzoMapa();
        mostrarDetalleParadaEnLienzo(parada);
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

            if (typeof mapa.flyTo === "function") {
                mapa.flyTo([coordsResueltas.lat, coordsResueltas.lng], 17, { duration: 0.6 });
            } else {
                mapa.setView([coordsResueltas.lat, coordsResueltas.lng], 17);
            }
            refrescarLienzoMapa();
            mostrarDetalleParadaEnLienzo(parada);
        } else {
            console.error(`❌ [MAPA_LIENZO]: No se pudo geocodificar la dirección "${direccionTexto}".`);
        }
        return;
    }

    console.error("❌ [MAPA_LIENZO]: Parada con coordenadas e información de dirección inválidas:", parada);
}

function extraerMetadataMarcador(m) {
    const dp = m?.datosParada || {};
    const idRaw = dp.idParada || dp.sscParada || m.datasetId || m.id || "";
    const zonaRaw = dp.zona || m.zona || "";
    const consecRaw = dp.consecutivoZona || dp.secuencia || m.consecutivoZona || "";
    const grupoRaw = dp.grupoId || m.grupoId || zonaRaw;

    return {
        id: sanitizarIdLienzo(idRaw),
        zona: zonaRaw ? estandarizarZonaCanonica(zonaRaw) : "",
        consecutivo: consecRaw ? String(consecRaw) : "",
        grupo: String(grupoRaw || "")
            .trim()
            .toLowerCase()
    };
}

function animarMarcadorLeaflet(marker, zIndexVal = 1000) {
    if (!marker) return;
    asegurarEstilosAnimacionLienzo();

    if (typeof marker.setZIndexOffset === "function") {
        marker.setZIndexOffset(zIndexVal);
    }

    const el = typeof marker.getElement === "function" ? marker.getElement() : marker._icon;
    if (el) {
        el.classList.remove("macondo-pin-highlight");
        void el.offsetWidth;
        el.classList.add("macondo-pin-highlight");
        setTimeout(() => el.classList.remove("macondo-pin-highlight"), 1400);
    }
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
                typeof marcadorEncontrado.getLatLng === "function"
                    ? marcadorEncontrado.getLatLng()
                    : marcadorEncontrado.position;

            if (pos) {
                const latLngArr = Array.isArray(pos) ? pos : [pos.lat, pos.lng];
                if (typeof mapa.flyTo === "function") {
                    mapa.flyTo(latLngArr, 17, { duration: 0.6 });
                } else {
                    mapa.setView(latLngArr, 17);
                }
                animarMarcadorLeaflet(marcadorEncontrado, 2000);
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
                animarMarcadorLeaflet(marker, 1000);
                contadorResaltados++;
            } else if (typeof marker.setZIndexOffset === "function") {
                marker.setZIndexOffset(0);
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
    const coordsOrigen = obtenerCoordenadasValidasParada(parada);

    let htmlCercanas = "";

    if (coordsOrigen) {
        const paradasMismaZona = todasLasParadas
            .filter((p) => {
                const mismaZona = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zonaCanonica;
                const distintoId = sanitizarIdLienzo(p.id || p.ssc || p.scc) !== idParada;
                return mismaZona && distintoId && Boolean(obtenerCoordenadasValidasParada(p));
            })
            .map((p) => {
                const c = obtenerCoordenadasValidasParada(p);
                return {
                    parada: p,
                    distKm: calcularDistanciaHaversine(coordsOrigen.lat, coordsOrigen.lng, c.lat, c.lng)
                };
            })
            .sort((a, b) => a.distKm - b.distKm)
            .slice(0, 3);

        paradasMismaZona.forEach(({ parada: vecina, distKm }) => {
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

if (typeof window !== "undefined") {
    window.refrescarLienzoMapa = refrescarLienzoMapa;
    window.enfocarZonaEnMapa = enfocarZonaEnMapa;
    window.enfocarParadaEnMapa = enfocarParadaEnMapa;
    window.centrarMapaEnParadaPorClave = centrarMapaEnParadaPorClave;
    window.enfocarYResaltarGrupoSCC = enfocarYResaltarGrupoSCC;
    window.mostrarDetalleParadaEnLienzo = mostrarDetalleParadaEnLienzo;
}