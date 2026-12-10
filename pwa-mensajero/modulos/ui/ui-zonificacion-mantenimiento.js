/**
 * PROTOCOLO MACONDO - MÓDULO DE OPERACIONES TÁCTICAS, ZONIFICACIÓN Y EDICIÓN DE PARADAS
 * Ubicación: pwa-mensajero/modulos/ui/ui-zonificacion-mantenimiento.js
 * Arquitectura: Async Local-First / Sincronización Quad-RAM / Resistencia Offline / Geocodificación Defensiva
 */

import { clasificarParadasPorZona } from "../mapa/zonificacion/mensajero-zonificacion.js";
import { guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica } from "../mapa/zonificacion/estandar-zonas.js";

const TAMANO_CLUSTER = 4;

function obtenerCoordenadasValidas(p) {
    if (!p) return null;
    const latVal = p.lat !== undefined ? p.lat : p.latitud !== undefined ? p.latitud : p.coordenadas?.lat;
    const lngVal = p.lng !== undefined ? p.lng : p.longitud !== undefined ? p.longitud : p.coordenadas?.lng;
    const lat = parseFloat(latVal);
    const lng = parseFloat(lngVal);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
    return { lat, lng };
}

function clonarListaSegura(paradas) {
    if (!Array.isArray(paradas)) return [];
    return paradas.map((p) => (p && typeof p === "object" ? { ...p } : p));
}

function sincronizarMemoriaGlobalRAM(paradas) {
    if (typeof window === "undefined" || !Array.isArray(paradas)) return;
    window.__CACHE_PARADAS_MACONDO__ = clonarListaSegura(paradas);
    window.paradasMemoriaLocal = clonarListaSegura(paradas);
    window.paradasRutaActiva = clonarListaSegura(paradas);
    window.pedidosGlobales = clonarListaSegura(paradas);
}

/**
 * Clasifica paradas por polígonos GeoJSON de Cali, estandariza claves de zona y unifica persistencia Local-First.
 */
export async function ejecutarZonificacionAutomaticaUI(paradasMemoriaLocal, renderCallback) {
    console.group("🎨 [ZONIFICAR_UI]: Iniciando clasificación espacial...");

    const txtTotal = document.getElementById("txt-total-paradas");
    if (txtTotal) txtTotal.innerText = "ZONIFICANDO...";

    try {
        const fuente =
            Array.isArray(paradasMemoriaLocal) && paradasMemoriaLocal.length > 0
                ? paradasMemoriaLocal
                : window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.pedidosGlobales || [];

        const lista = clonarListaSegura(fuente);

        if (lista.length === 0) {
            console.warn("⚠️ [ZONIFICAR_UI]: No hay paradas disponibles en memoria activa.");
            if (txtTotal) txtTotal.innerText = "0 PARADAS";
            return [];
        }

        const gMapsListo = typeof google !== "undefined" && google?.maps?.Geocoder;
        const geocoder = gMapsListo && navigator.onLine ? new google.maps.Geocoder() : null;

        for (let i = 0; i < lista.length; i++) {
            const p = lista[i];
            const coordsExistentes = obtenerCoordenadasValidas(p);

            if (!coordsExistentes && p.direccion) {
                let coordsResueltas = null;

                if (typeof window.geocodificarDireccionGratis === "function") {
                    try {
                        coordsResueltas = await window.geocodificarDireccionGratis(p.direccion, "Cali, Colombia");
                    } catch (errOsm) {
                        console.warn(`⚠️ [ZONIFICAR_UI]: Error en fallback OSM para parada #${i + 1}:`, errOsm);
                    }
                }

                if (!coordsResueltas && geocoder) {
                    const dirCompleta = p.direccion.toLowerCase().includes("cali")
                        ? p.direccion
                        : `${p.direccion}, Cali, Valle del Cauca, Colombia`;

                    try {
                        coordsResueltas = await new Promise((resolve) => {
                            geocoder.geocode({ address: dirCompleta }, (results, status) => {
                                if (status === "OK" && results && results[0]) {
                                    resolve({
                                        lat: results[0].geometry.location.lat(),
                                        lng: results[0].geometry.location.lng()
                                    });
                                } else {
                                    resolve(null);
                                }
                            });
                        });
                    } catch (err) {
                        console.warn(`⚠️ [ZONIFICAR_UI]: Error en geocodificación Google Maps para parada #${i + 1}:`, err);
                    }
                }

                if (coordsResueltas) {
                    p.lat = p.latitud = coordsResueltas.lat;
                    p.lng = p.longitud = coordsResueltas.lng;
                } else {
                    console.warn(`⚠️ [ZONIFICAR_UI]: No se pudo geocodificar parada #${i + 1}. Asignando punto predeterminado.`);
                    p.lat = p.latitud = p.lat || 3.4516;
                    p.lng = p.longitud = p.lng || -76.5320;
                }
            }
        }

        const paradasProcesadas = clasificarParadasPorZona(lista);
        const contadoresPorZona = new Map();

        paradasProcesadas.forEach((p) => {
            const zonaRaw = p.zonaKey || p.nombreZona || p.zona || p.zonaNombre;
            const claveCanonica = estandarizarZonaCanonica(zonaRaw);
            const consecutivo = (contadoresPorZona.get(claveCanonica) || 0) + 1;
            contadoresPorZona.set(claveCanonica, consecutivo);

            p.zona = claveCanonica;
            p.zonaKey = claveCanonica.toLowerCase();
            p.nombreZona = `ZONA ${claveCanonica}`;
            p.zonaNombre = `ZONA ${claveCanonica}`;
            p.colorZona = p.colorZona || p.color || "#FFE600";
            p.secuencia = consecutivo;
            p.secuenciaZona = consecutivo;
            p.consecutivoZona = consecutivo;
            p.orden = consecutivo;
            p.grupoId = `GRUPO-${Math.ceil(consecutivo / TAMANO_CLUSTER).toString().padStart(2, "0")}`;
            p.updated_at = new Date().toISOString();
        });

        await guardarRutaZonificada(paradasProcesadas);
        try {
            localStorage.setItem("ruta_zonificada", JSON.stringify(paradasProcesadas));
        } catch (errLs) {
            console.warn("⚠️ [ZONIFICAR_UI]: No se pudo actualizar localStorage de respaldo:", errLs);
        }

        sincronizarMemoriaGlobalRAM(paradasProcesadas);

        if (txtTotal) {
            txtTotal.innerText = `${paradasProcesadas.length} PARADAS`;
        }

        if (typeof window.actualizarPuntosEnMapa === "function") {
            window.actualizarPuntosEnMapa(paradasProcesadas, 0);
        }

        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI(paradasProcesadas);
        }

        if (typeof renderCallback === "function") {
            await renderCallback(paradasProcesadas);
        }

        return paradasProcesadas;
    } catch (errorGlobal) {
        console.error("❌ [ZONIFICAR_UI]: Error crítico durante la zonificación automática:", errorGlobal);
        if (txtTotal) txtTotal.innerText = "ERROR ZONIFICAR";
        return [];
    } finally {
        console.groupEnd();
    }
}

/**
 * Mueve manualmente la secuencia de una parada y sincroniza almacenamiento Local-First.
 */
export async function moverParadaSecuenciaUI(paradasMemoriaLocal, idParada, delta, renderCallback) {
    console.group(`⚡ [REORDENAMIENTO_UI]: Moviendo parada #${idParada} (delta: ${delta})`);

    try {
        const fuente =
            Array.isArray(paradasMemoriaLocal) && paradasMemoriaLocal.length > 0
                ? paradasMemoriaLocal
                : window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.pedidosGlobales || [];

        const listaParadas = clonarListaSegura(fuente);
        const cleanTargetId = String(idParada || "").replace(/^[#PNT-]+/i, "").trim();

        const index = listaParadas.findIndex((p) => {
            if (!p) return false;
            const currentId = String(p.id || p.ssc || p.scc || p.idParada || "").replace(/^[#PNT-]+/i, "").trim();
            return currentId === cleanTargetId;
        });

        if (index === -1) {
            console.warn("⚠️ [REORDENAMIENTO_UI]: Parada no encontrada.");
            return;
        }

        const newIndex = index + delta;
        if (newIndex < 0 || newIndex >= listaParadas.length) {
            console.warn("⚠️ [REORDENAMIENTO_UI]: Índice de destino fuera de rango.");
            return;
        }

        const temp = listaParadas[index];
        listaParadas[index] = listaParadas[newIndex];
        listaParadas[newIndex] = temp;

        const contadoresZona = new Map();
        for (let i = 0; i < listaParadas.length; i++) {
            const zonaCanonica = estandarizarZonaCanonica(listaParadas[i].zona || listaParadas[i].zonaKey);
            const seq = (contadoresZona.get(zonaCanonica) || 0) + 1;
            contadoresZona.set(zonaCanonica, seq);

            listaParadas[i].consecutivoZona = seq;
            listaParadas[i].secuenciaZona = seq;
            listaParadas[i].secuencia = seq;
            listaParadas[i].orden = seq;
            listaParadas[i].grupoId = `GRUPO-${Math.ceil(seq / TAMANO_CLUSTER).toString().padStart(2, "0")}`;
            listaParadas[i].updated_at = new Date().toISOString();
        }

        await guardarRutaZonificada(listaParadas);
        try {
            localStorage.setItem("ruta_zonificada", JSON.stringify(listaParadas));
        } catch (errLs) {
            console.warn("⚠️ [REORDENAMIENTO_UI]: Error guardando respaldo localStorage:", errLs);
        }

        sincronizarMemoriaGlobalRAM(listaParadas);

        if (typeof window.actualizarPuntosEnMapa === "function") {
            window.actualizarPuntosEnMapa(listaParadas, 0);
        }

        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI(listaParadas);
        }

        if (typeof renderCallback === "function") {
            await renderCallback(listaParadas);
        }
    } catch (error) {
        console.error("❌ [REORDENAMIENTO_UI]: Error al mover la secuencia de la parada:", error);
    } finally {
        console.groupEnd();
    }
}

if (typeof window !== "undefined") {
    window.ejecutarZonificacionAutomaticaUI = ejecutarZonificacionAutomaticaUI;
    window.moverParadaSecuenciaUI = moverParadaSecuenciaUI;
}