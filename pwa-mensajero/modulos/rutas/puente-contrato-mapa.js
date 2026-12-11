/**
 * PROTOCOLO MACONDO - PUENTE TELEMÁTICO CONTRATO POOL -> PEDIDO ACTUAL / RUTA ACTIVA / MAPA
 * Ubicación: pwa-mensajero/modulos/rutas/puente-contrato-mapa.js
 * Arquitectura: 100% OSRM + AdvancedMarkerElement (Zero Deprecation Warnings)
 */

import {
    obtenerParadasGuardadas,
    guardarRutaZonificada
} from "../mensajero-persistencia.js";
import { geocodificarDireccionGratis } from "../mapa/geocoding-service.js";
import { obtenerZonaPorCoordenadas } from "../mapa/zonificacion/geo-utils.js";
import { estandarizarZonaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import { normalizarYOrdenarColeccionParadas } from "./rutas-normalizador.js";

function escaparTextoHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function contextualizarDireccionCali(direccion) {
    const dir = String(direccion || "").trim();
    if (!dir) return "Cali, Valle del Cauca, Colombia";
    const lower = dir.toLowerCase();
    if (lower.includes("cali") || lower.includes("miranda") || lower.includes("colombia")) {
        return dir;
    }
    return `${dir}, Cali, Valle del Cauca, Colombia`;
}

/**
 * Geocodifica una dirección usando el servicio gratuito unificado (Nominatim / Photon)
 * con respaldo en Google Maps Geocoder si está disponible.
 */
async function resolverCoordenadasDireccion(direccion) {
    const query = contextualizarDireccionCali(direccion);

    try {
        const resGratis = await geocodificarDireccionGratis(query, "Cali, Valle del Cauca, Colombia");
        if (resGratis && Number(resGratis.lat) && Number(resGratis.lng)) {
            return { lat: Number(resGratis.lat), lng: Number(resGratis.lng) };
        }
    } catch (e) {
        console.warn("⚠️ [PUENTE_MAPA]: Falló geocodificación gratuita:", query, e);
    }

    if (typeof google !== "undefined" && google.maps && google.maps.Geocoder) {
        try {
            const geocoder = new google.maps.Geocoder();
            return await new Promise((resolve) => {
                geocoder.geocode({ address: query }, (results, status) => {
                    if (status === "OK" && results?.[0]) {
                        resolve({
                            lat: results[0].geometry.location.lat(),
                            lng: results[0].geometry.location.lng()
                        });
                    } else {
                        resolve(null);
                    }
                });
            });
        } catch {
            return null;
        }
    }

    return null;
}

/**
 * Hidrata coordenadas y clasifica la zona canónica en Cali de las paradas de contratos activos
 */
export async function hidratarCoordenadasRutaActiva() {
    const paradas = await obtenerParadasGuardadas();
    if (!Array.isArray(paradas) || paradas.length === 0) return [];

    let huboCambios = false;

    for (const parada of paradas) {
        const latValida = Number(parada.lat);
        const lngValida = Number(parada.lng);

        if (!latValida || !lngValida || latValida === 0 || lngValida === 0) {
            const coords = await resolverCoordenadasDireccion(parada.direccion);
            if (coords && coords.lat && coords.lng) {
                parada.lat = coords.lat;
                parada.lng = coords.lng;
                parada.coordenadas = coords;
                huboCambios = true;
            }
        }

        if (Number(parada.lat) && Number(parada.lng) && (!parada.zona || parada.zona === "GENERAL")) {
            const featZona = obtenerZonaPorCoordenadas(Number(parada.lat), Number(parada.lng));
            if (featZona?.properties?.key) {
                parada.zona = estandarizarZonaCanonica(featZona.properties.key);
                huboCambios = true;
            }
        }
    }

    const paradasFinales = huboCambios ? normalizarYOrdenarColeccionParadas(paradas) : paradas;

    if (huboCambios) {
        await guardarRutaZonificada(paradasFinales);
        window.__CACHE_PARADAS_MACONDO__ = structuredClone(paradasFinales);
        window.paradasRutaActiva = structuredClone(paradasFinales);
    }

    actualizarTarjetaCoordenadasUI(paradasFinales);
    return paradasFinales;
}

/**
 * Actualiza el panel visual de coordenadas Inicio -> Final en Pedido Actual
 */
export function actualizarTarjetaCoordenadasUI(paradas = []) {
    const panelCoords = document.getElementById("visor-coordenadas-contrato");
    if (!panelCoords) return;

    const inicio = paradas.find((p) => String(p.tipoParada).toUpperCase() === "RECOGIDA") || paradas[0];
    const fin = [...paradas].reverse().find((p) => String(p.tipoParada).toUpperCase() === "ENTREGA") || paradas[paradas.length - 1];

    if (!inicio || !fin) {
        panelCoords.innerHTML = `<span style="color:#aaa;">[SIN_VECTORES] Tome un contrato en Pool para cargar coordenadas.</span>`;
        return;
    }

    const fmtCoord = (p) =>
        Number(p.lat) && Number(p.lng)
            ? `${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}`
            : "Resolviendo GPS...";

    const dirInicio = escaparTextoHTML(inicio.direccion);
    const dirFin = escaparTextoHTML(fin.direccion);
    const zonaInicio = escaparTextoHTML(inicio.zona || "GENERAL");
    const zonaFin = escaparTextoHTML(fin.zona || "GENERAL");

    panelCoords.innerHTML = `
        <div style="font-family: monospace; font-size: 0.78rem; line-height: 1.5;">
            <div>🟢 <strong>INICIO (Recogida - ${zonaInicio}):</strong> ${dirInicio}</div>
            <div style="color: var(--neon-blue, #00e5ff); margin-left: 18px;">GPS: [${fmtCoord(inicio)}]</div>
            <div style="margin-top: 4px;">🏁 <strong>FINAL (Entrega - ${zonaFin}):</strong> ${dirFin}</div>
            <div style="color: var(--crypto-secure, #00ff66); margin-left: 18px;">GPS: [${fmtCoord(fin)}]</div>
        </div>
    `;
}

/**
 * Proyecta las paradas en el lienzo táctico usando el ID real del contenedor de mapa
 */
export async function enfocarRecorridoContratoEnMapa() {
    const paradas = await hidratarCoordenadasRutaActiva();
    if (!paradas.length) return;

    const mapaContainer = document.getElementById("mapa-fullscreen-container");
    if (mapaContainer && mapaContainer.offsetParent === null) {
        if (typeof window.alternarVistaPestaña === "function") {
            window.alternarVistaPestaña("mapa-fullscreen-container", true);
        }
    }

    setTimeout(async () => {
        const indiceActivo = Math.max(
            0,
            paradas.findIndex((p) => p.estado !== "FINALIZADO" && p.estado !== "NOVEDAD")
        );

        if (typeof window.renderizarMarcadoresInteractivos === "function") {
            await window.renderizarMarcadoresInteractivos(paradas, indiceActivo);
        }

        if (typeof window.trazarPolilineaRuta === "function") {
            await window.trazarPolilineaRuta(paradas);
        }

        const paradaObjetivo = paradas[indiceActivo] || paradas[0];
        if (paradaObjetivo && typeof window.trazarRutaNavegacionInternaGPS === "function") {
            await window.trazarRutaNavegacionInternaGPS(paradaObjetivo, true);
        }

        if (typeof window.refrescarLienzoMapa === "function") {
            window.refrescarLienzoMapa();
        }
    }, 180);
}

if (typeof window !== "undefined") {
    window.hidratarCoordenadasRutaActiva = hidratarCoordenadasRutaActiva;
    window.actualizarTarjetaCoordenadasUI = actualizarTarjetaCoordenadasUI;
    window.enfocarRecorridoContratoEnMapa = enfocarRecorridoContratoEnMapa;
}