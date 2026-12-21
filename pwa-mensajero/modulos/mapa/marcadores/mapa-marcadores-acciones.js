/**
 * PROTOCOLO MACONDO - ACCIONES DE MARCADORES (DRAG & DROP, ELIMINACIÓN Y SYNC)
 * Ubicación: pwa-mensajero/modulos/mapa/marcadores/mapa-marcadores-acciones.js
 * Arquitectura: 100% OpenStreetMap (Leaflet + Nominatim Reverse) / Local-First
 */

import { IndexedStore } from "../../db/indexed-store.js";
import { actualizarParadaEnPlanillaLocal } from "../../procesamiento-datos/planillas-db.js";
import { guardarRutaZonificada } from "../../mensajero-persistencia.js";

const dbStore = new IndexedStore();
const KEY_COLA_OFFLINE = "macondo_cola_offline_pwa";

function esEntornoEstatico() {
    if (typeof window === "undefined") return false;
    return window.location.hostname.includes("github.io") || window.location.protocol === "file:";
}

function obtenerEndpointAPI() {
    if (typeof window !== "undefined" && window.API_ENDPOINT) return window.API_ENDPOINT;
    const origin = window.location.origin && window.location.origin !== "null" ? window.location.origin : "";
    return window.location.pathname.includes("/pwa-gremio-mensajeria/")
        ? `${origin}/pwa-gremio-mensajeria/api.php`
        : `${origin}/api.php`;
}

function notificarAccionUI(mensaje, tipo = "info") {
    if (typeof window !== "undefined" && typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso(mensaje, tipo);
    } else {
        console.log(`📢 [MARCADORES_ACCIONES_${tipo.toUpperCase()}]: ${mensaje}`);
    }
}

function limpiarPrefijoId(rawId) {
    return String(rawId || "").replace(/^(?:#?PNT-|#)/i, "").trim();
}

export function compararIdsParada(idA, idB) {
    if (!idA || !idB) return false;
    const normA = limpiarPrefijoId(idA);
    const normB = limpiarPrefijoId(idB);
    return normA === normB || String(idA).trim() === String(idB).trim();
}

async function registrarOperacionPendienteDefensivo(accion, payload) {
    try {
        if (typeof dbStore.registrarOperacionPendiente === "function") {
            await dbStore.registrarOperacionPendiente(accion, payload);
            console.log(`💾 [OFFLINE]: '${accion}' persistida en IndexedDB.`);
        } else {
            const colaExistente = JSON.parse(localStorage.getItem(KEY_COLA_OFFLINE) || "[]");
            colaExistente.push({ accion, payload, timestamp: new Date().toISOString() });
            localStorage.setItem(KEY_COLA_OFFLINE, JSON.stringify(colaExistente));
        }
    } catch (err) {
        console.warn("⚠️ [OFFLINE]: Error guardando operación local:", err);
    }
}

function sincronizarParadaActualizadaEnRAM(pedido) {
    const idTarget = pedido.id || pedido.ssc || pedido.scc || pedido.idParada;
    const actualizar = (arr) => {
        if (!Array.isArray(arr)) return;
        const idx = arr.findIndex((p) => p && compararIdsParada(p.id || p.ssc || p.scc || p.idParada, idTarget));
        if (idx !== -1) arr[idx] = { ...arr[idx], ...pedido };
    };

    actualizar(window.__CACHE_PARADAS_MACONDO__);
    actualizar(window.paradasMemoriaLocal);
    actualizar(window.paradasRutaActiva);
    actualizar(window.pedidosGlobales);

    if (Array.isArray(window.gruposParadasRutaActiva)) {
        window.gruposParadasRutaActiva.forEach((grupo) => actualizar(grupo));
    }
}

function obtenerBufferParadasActivo() {
    const candidatos = [
        window.__CACHE_PARADAS_MACONDO__,
        window.paradasMemoriaLocal,
        window.paradasRutaActiva,
        window.pedidosGlobales
    ];
    return candidatos.find((arr) => Array.isArray(arr) && arr.length > 0) || [];
}

export function limpiarParadaDeBuffersRAM(idTarget) {
    const fuenteBase = obtenerBufferParadasActivo();

    const filtrarArray = (arr) =>
        Array.isArray(arr)
            ? arr.filter((p) => p && !compararIdsParada(p.id || p.ssc || p.scc || p.idParada, idTarget))
            : [];

    const nuevoCache = filtrarArray(fuenteBase);
    window.__CACHE_PARADAS_MACONDO__ = [...nuevoCache];
    window.paradasMemoriaLocal = filtrarArray(window.paradasMemoriaLocal);
    window.paradasRutaActiva = filtrarArray(window.paradasRutaActiva);
    window.pedidosGlobales = filtrarArray(window.pedidosGlobales);

    if (Array.isArray(window.gruposParadasRutaActiva)) {
        window.gruposParadasRutaActiva = window.gruposParadasRutaActiva
            .map((grupo) => filtrarArray(grupo))
            .filter((grupo) => grupo.length > 0);
    }

    const limpiarDestinoSiCoincide = (ref) => {
        if (!ref) return null;
        const idObj = ref.id || ref.ssc || ref.scc || ref.idParada || "";
        return compararIdsParada(idObj, idTarget) || nuevoCache.length === 0 ? null : ref;
    };

    const habiaObjetivo = Boolean(window.paradaObjetivoNavegacion || window.paradaDestinoSeleccionada);
    window.paradaObjetivoNavegacion = limpiarDestinoSiCoincide(window.paradaObjetivoNavegacion);
    window.paradaDestinoSeleccionada = limpiarDestinoSiCoincide(window.paradaDestinoSeleccionada);

    if (habiaObjetivo && !window.paradaObjetivoNavegacion && !window.paradaDestinoSeleccionada) {
        if (typeof window.limpiarRutaNavegacionGPS === "function") {
            window.limpiarRutaNavegacionGPS();
        }
    }

    if (nuevoCache.length === 0 && typeof window.limpiarRutaTrazada === "function") {
        window.limpiarRutaTrazada();
    }

    if (typeof guardarRutaZonificada === "function") {
        guardarRutaZonificada(nuevoCache).catch(() => {});
    }
    return nuevoCache;
}

/**
 * Geocodificación inversa gratuita usando OpenStreetMap Nominatim ($0.00 COP)
 */
async function resolverDireccionInversaOSM(lat, lng, fnServicioInverso = null) {
    if (typeof fnServicioInverso === "function") {
        try {
            const dirServicio = await fnServicioInverso(lat, lng);
            if (dirServicio) return dirServicio;
        } catch {
            // Continúa con consulta directa a Nominatim
        }
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;

    try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
        const res = await fetch(url, {
            headers: { "Accept-Language": "es-CO,es;q=0.9" },
            signal: controller ? controller.signal : undefined
        });
        if (!res.ok) return null;
        const data = await res.json();
        return data?.display_name || null;
    } catch {
        return null;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

function establecerArrastreMarcadorLeaflet(marker, habilitado) {
    if (!marker) return;
    if (marker.dragging) {
        if (habilitado && typeof marker.dragging.enable === "function") {
            marker.dragging.enable();
        } else if (!habilitado && typeof marker.dragging.disable === "function") {
            marker.dragging.disable();
        }
    }
    if (marker.options) {
        marker.options.draggable = Boolean(habilitado);
    }
}

export function activarArrastreMarcador(marker, pedido, fnGeocodificarInversa, callbackActualizacion) {
    if (!marker || !pedido) return;

    if (typeof marker.off === "function") {
        marker.off("dragend");
    }

    establecerArrastreMarcadorLeaflet(marker, true);
    notificarAccionUI("📍 Modo mover punto activo: arrastra el marcador en el mapa.", "info");

    let procesando = false;

    const limpiarEscuchas = () => {
        establecerArrastreMarcadorLeaflet(marker, false);
        if (typeof marker.off === "function") {
            marker.off("dragend", handlerDragEnd);
        }
    };

    const handlerDragEnd = async (event) => {
        if (procesando) return;
        procesando = true;

        try {
            const targetMarker = event?.target || marker;
            const latLngTarget =
                typeof targetMarker.getLatLng === "function"
                    ? targetMarker.getLatLng()
                    : event?.latlng;

            if (!latLngTarget) return;

            const nuevaLat = Number(latLngTarget.lat);
            const nuevaLng = Number(latLngTarget.lng);

            if (!Number.isFinite(nuevaLat) || !Number.isFinite(nuevaLng) || nuevaLat === 0 || nuevaLng === 0) return;

            pedido.lat = pedido.latitud = nuevaLat;
            pedido.lng = pedido.longitud = nuevaLng;
            pedido.updated_at = new Date().toISOString();

            const nuevaDireccion = await resolverDireccionInversaOSM(nuevaLat, nuevaLng, fnGeocodificarInversa);
            if (nuevaDireccion) {
                pedido.direccion = pedido.dir = nuevaDireccion;
            }

            sincronizarParadaActualizadaEnRAM(pedido);

            try {
                if (typeof dbStore.actualizarParada === "function") {
                    await dbStore.actualizarParada(pedido, "paradas_rutas");
                }
                if (typeof actualizarParadaEnPlanillaLocal === "function") {
                    await actualizarParadaEnPlanillaLocal(pedido);
                }

                let listadoActual = obtenerBufferParadasActivo();

                if (typeof window.procesarNumeracionConsecutivaPorZona === "function") {
                    listadoActual = await window.procesarNumeracionConsecutivaPorZona(listadoActual);
                } else if (typeof guardarRutaZonificada === "function" && listadoActual.length > 0) {
                    await guardarRutaZonificada(listadoActual);
                }
            } catch (err) {
                console.warn("⚠️ [DRAG_END_PERSIST]: Error actualizando IndexedDB:", err);
            }

            const idLimpio = limpiarPrefijoId(pedido.id || pedido.ssc || "");
            const payload = {
                action: "actualizar_parada",
                id: pedido.id || idLimpio,
                ssc: pedido.ssc || idLimpio,
                lat: nuevaLat,
                lng: nuevaLng,
                direccion: pedido.direccion
            };

            if (esEntornoEstatico()) {
                await registrarOperacionPendienteDefensivo("actualizar_parada", payload);
            } else {
                try {
                    const res = await fetch(`${obtenerEndpointAPI()}?action=actualizar_parada`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload)
                    });
                    if (!res.ok) {
                        await registrarOperacionPendienteDefensivo("actualizar_parada", payload);
                    }
                } catch {
                    await registrarOperacionPendienteDefensivo("actualizar_parada", payload);
                }
            }

            notificarAccionUI(`✅ Coordenadas actualizadas (${nuevaLat.toFixed(6)}, ${nuevaLng.toFixed(6)})`, "success");

            if (typeof callbackActualizacion === "function") {
                callbackActualizacion(pedido);
            }

            // Abrir modal para sugerir la nueva ubicación y esperar aprobación del cliente
            if (typeof window.abrirModalSugerirUbicacion === "function" && !pedido.__omitirModalSugerencia) {
                window.abrirModalSugerirUbicacion(pedido, { lat: nuevaLat, lng: nuevaLng });
            }
        } finally {
            limpiarEscuchas();
            procesando = false;
        }
    };

    if (typeof marker.on === "function") {
        marker.on("dragend", handlerDragEnd);
    }
}

export async function eliminarParadaProceso(marker, idParada, callbackActualizacion) {
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
        if (!window.confirm(`¿Eliminar la parada ${idParada} del mapa y registro local?`)) return;
    }

    if (marker) {
        if (typeof marker.off === "function") marker.off();
        if (typeof marker.remove === "function") marker.remove();
    }

    if (Array.isArray(window.marcadoresRutaMensajero)) {
        window.marcadoresRutaMensajero = window.marcadoresRutaMensajero.filter((m) => m !== marker);
    }
    if (Array.isArray(window.__MAPA_MARCADORES_LISTA__)) {
        window.__MAPA_MARCADORES_LISTA__ = window.__MAPA_MARCADORES_LISTA__.filter((m) => m !== marker);
    }

    let paradasActualizadas = limpiarParadaDeBuffersRAM(idParada);
    if (typeof window.procesarNumeracionConsecutivaPorZona === "function") {
        paradasActualizadas = await window.procesarNumeracionConsecutivaPorZona(paradasActualizadas);
    }

    try {
        if (typeof dbStore.eliminarParada === "function") {
            await dbStore.eliminarParada(idParada, "paradas_rutas");
            await dbStore.eliminarParada(idParada, "rutas_zonificadas").catch(() => {});
        }
    } catch (e) {
        console.warn("⚠️ [DELETE_PERSIST]: Error eliminando registro en IndexedDB:", e);
    }

    const idLimpio = limpiarPrefijoId(idParada);
    const payload = { action: "eliminar_parada", id: idLimpio || idParada };

    if (esEntornoEstatico()) {
        await registrarOperacionPendienteDefensivo("eliminar_parada", payload);
    } else {
        try {
            const res = await fetch(`${obtenerEndpointAPI()}?action=eliminar_parada&id=${encodeURIComponent(payload.id)}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                await registrarOperacionPendienteDefensivo("eliminar_parada", payload);
            }
        } catch {
            await registrarOperacionPendienteDefensivo("eliminar_parada", payload);
        }
    }

    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI(paradasActualizadas);
    }
    if (typeof callbackActualizacion === "function") {
        callbackActualizacion(paradasActualizadas);
    }
}