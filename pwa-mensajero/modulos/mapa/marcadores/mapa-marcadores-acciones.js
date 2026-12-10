/**
 * PROTOCOLO MACONDO - ACCIONES DE MARCADORES (DRAG & DROP, ELIMINACIÓN Y SYNC)
 * Ubicación: pwa-mensajero/modulos/mapa/marcadores/mapa-marcadores-acciones.js
 * Función: Drag & Drop, Eliminación y Sincronización Local-First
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
    const origin = window.location.origin;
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

export function compararIdsParada(idA, idB) {
    if (!idA || !idB) return false;
    const normA = String(idA).replace(/^[#PNT-]+/i, "").trim();
    const normB = String(idB).replace(/^[#PNT-]+/i, "").trim();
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
}

export function limpiarParadaDeBuffersRAM(idTarget) {
    const fuenteBase =
        window.__CACHE_PARADAS_MACONDO__ ||
        window.paradasMemoriaLocal ||
        window.paradasRutaActiva ||
        window.pedidosGlobales ||
        [];

    const filtrarArray = (arr) =>
        Array.isArray(arr)
            ? arr.filter((p) => p && !compararIdsParada(p.id || p.ssc || p.scc || p.idParada, idTarget))
            : [];

    const nuevoCache = filtrarArray(fuenteBase);
    window.__CACHE_PARADAS_MACONDO__ = [...nuevoCache];
    window.paradasMemoriaLocal = filtrarArray(window.paradasMemoriaLocal);
    window.paradasRutaActiva = filtrarArray(window.paradasRutaActiva);
    window.pedidosGlobales = filtrarArray(window.pedidosGlobales);

    if (window.paradaObjetivoNavegacion) {
        const idObj = window.paradaObjetivoNavegacion.id || window.paradaObjetivoNavegacion.ssc || "";
        if (compararIdsParada(idObj, idTarget) || nuevoCache.length === 0) {
            window.paradaObjetivoNavegacion = null;
            if (typeof window.limpiarRutaNavegacionGPS === "function") {
                window.limpiarRutaNavegacionGPS();
            }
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

function resolverDireccionInversaAsync(geocoder, lat, lng) {
    const instanciaGeocoder =
        geocoder ||
        (typeof google !== "undefined" && google.maps?.Geocoder ? new google.maps.Geocoder() : null);

    if (!instanciaGeocoder) return Promise.resolve(null);

    return new Promise((resolve) => {
        instanciaGeocoder.geocode({ location: { lat, lng } }, (results, status) => {
            if (status === "OK" && results && results[0]) {
                resolve(results[0].formatted_address);
            } else {
                resolve(null);
            }
        });
    });
}

function establecerArrastreMarcador(marker, habilitado) {
    if (!marker) return;
    if (marker.esAvanzado) {
        marker.gmpDraggable = Boolean(habilitado);
    } else if (typeof marker.setDraggable === "function") {
        marker.setDraggable(Boolean(habilitado));
    }
}

export function activarArrastreMarcador(marker, pedido, geocoder, callbackActualizacion) {
    if (!marker || !pedido) return;

    establecerArrastreMarcador(marker, true);
    notificarAccionUI("📍 Modo mover punto activo: arrastra el marcador en el mapa.", "info");

    let procesando = false;
    let googleListener = null;

    const limpiarEscuchas = () => {
        establecerArrastreMarcador(marker, false);
        if (marker.esAvanzado && typeof marker.removeEventListener === "function") {
            marker.removeEventListener("gmp-dragend", handlerDragEnd);
        }
        if (googleListener && typeof google !== "undefined" && google.maps?.event) {
            google.maps.event.removeListener(googleListener);
            googleListener = null;
        }
    };

    const handlerDragEnd = async (event) => {
        if (procesando) return;
        procesando = true;

        try {
            const latLngTarget = event?.detail?.latLng || event?.latLng || marker.position;
            if (!latLngTarget) return;

            const nuevaLat = typeof latLngTarget.lat === "function" ? latLngTarget.lat() : Number(latLngTarget.lat);
            const nuevaLng = typeof latLngTarget.lng === "function" ? latLngTarget.lng() : Number(latLngTarget.lng);

            if (!Number.isFinite(nuevaLat) || !Number.isFinite(nuevaLng)) return;

            pedido.lat = pedido.latitud = nuevaLat;
            pedido.lng = pedido.longitud = nuevaLng;
            pedido.updated_at = new Date().toISOString();

            const nuevaDireccion = await resolverDireccionInversaAsync(geocoder, nuevaLat, nuevaLng);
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

                let listadoActual =
                    window.__CACHE_PARADAS_MACONDO__ ||
                    window.paradasMemoriaLocal ||
                    window.paradasRutaActiva ||
                    [];

                if (typeof window.procesarNumeracionConsecutivaPorZona === "function") {
                    listadoActual = await window.procesarNumeracionConsecutivaPorZona(listadoActual);
                } else if (typeof guardarRutaZonificada === "function" && listadoActual.length > 0) {
                    await guardarRutaZonificada(listadoActual);
                }
            } catch (err) {
                console.warn("⚠️ [DRAG_END_PERSIST]: Error actualizando IndexedDB:", err);
            }

            const idLimpio = String(pedido.id || pedido.ssc || "").replace(/^[#PNT-]+/i, "").trim();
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
        } finally {
            limpiarEscuchas();
            procesando = false;
        }
    };

    if (marker.esAvanzado && typeof marker.addEventListener === "function") {
        marker.addEventListener("gmp-dragend", handlerDragEnd);
    } else if (typeof google !== "undefined" && google.maps?.event) {
        googleListener = google.maps.event.addListener(marker, "dragend", handlerDragEnd);
    }
}

export async function eliminarParadaProceso(marker, idParada, callbackActualizacion) {
    if (!confirm(`¿Eliminar la parada ${idParada} del mapa y registro local?`)) return;

    if (marker) {
        if (typeof google !== "undefined" && google.maps?.event) {
            google.maps.event.clearInstanceListeners(marker);
        }
        if (marker.esAvanzado) marker.map = null;
        else if (typeof marker.setMap === "function") marker.setMap(null);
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

    const idLimpio = String(idParada).replace(/^[#PNT-]+/i, "").trim();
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