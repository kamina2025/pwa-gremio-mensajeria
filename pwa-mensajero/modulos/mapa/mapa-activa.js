/**
 * PROTOCOLO MACONDO - NAVEGACIÓN Y CONTROL DEL MAPA
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-activa.js
 * Optimizado para PWA Local-First, Geocodificación asíncrona y Sincronización de Memoria
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { geocodificarInversaGratis } from "./geocoding-service.js";

let trazadoRutaPolyline = null;
let marcadoresMapa = [];
let listenerClicRegistradoEnMapa = new WeakSet();

function notificarMapaUI(mensaje, tipo = "info") {
    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso(mensaje, tipo);
    } else {
        console.log(`📢 [MAPA_UI_${tipo.toUpperCase()}]: ${mensaje}`);
    }
}

export function obtenerModoSeleccionMapaActivo() {
    return Boolean(window.__MODO_CREAR_PARADA_MAPA__);
}

/**
 * 1. Alterna la visibilidad del cuadro de búsqueda del mapa
 */
export function toggleBuscadorMapaUI() {
    const input = document.getElementById("buscador-paradas-mapa") || document.getElementById("input-mapa-buscar-dir");
    if (input) {
        const estaOculto = input.style.display === "none" || getComputedStyle(input).display === "none";
        if (estaOculto) input.style.display = "block";
        input.focus();
    }
}

/**
 * 2. Activa o desactiva el modo interactivo para crear paradas haciendo clic sobre el mapa
 */
export function activarModoSeleccionMapaUI(forzarEstado = null) {
    window.__MODO_CREAR_PARADA_MAPA__ =
        typeof forzarEstado === "boolean" ? forzarEstado : !Boolean(window.__MODO_CREAR_PARADA_MAPA__);

    const activo = window.__MODO_CREAR_PARADA_MAPA__;
    const btn = document.getElementById("btn-modo-crear-parada");
    if (btn) {
        btn.style.background = activo ? "var(--neon-green, #39ff14)" : "";
        btn.style.color = activo ? "#0d1117" : "";
        btn.style.boxShadow = activo ? "0 0 12px var(--neon-green, #39ff14)" : "";
    }

    if (activo) {
        notificarMapaUI("📍 Toca un punto en el mapa para agregar una nueva parada", "info");
    }
    return activo;
}

async function resolverDireccionInversa(lat, lng) {
    if (typeof google !== "undefined" && google.maps && google.maps.Geocoder) {
        try {
            const geocoder = new google.maps.Geocoder();
            const dirGoogle = await new Promise((resolve, reject) => {
                geocoder.geocode({ location: { lat, lng } }, (results, status) => {
                    if (status === "OK" && results && results[0]) {
                        resolve(results[0].formatted_address);
                    } else {
                        reject(status);
                    }
                });
            });
            if (dirGoogle) return dirGoogle;
        } catch (err) {
            console.warn("⚠️ [MAPA_ACTIVA]: Google Geocoder falló, usando respaldo Nominatim ($0 USD):", err);
        }
    }

    const dirOSM = await geocodificarInversaGratis(lat, lng);
    return dirOSM || `Lat: ${lat.toFixed(5)}, Lng: ${lng.toFixed(5)}`;
}

/**
 * 3. Registra el listener de clics geográficos sobre el mapa para agregar paradas dinámicas
 */
export function registrarEventosClicMapa(callbackNuevaParada = null) {
    const mapaInstancia = window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia;

    if (!mapaInstancia) {
        console.warn("⚠️ [MAPA_EVENTOS]: Instancia de mapa no detectada para vincular clics.");
        return;
    }

    if (listenerClicRegistradoEnMapa.has(mapaInstancia)) return;
    listenerClicRegistradoEnMapa.add(mapaInstancia);

    mapaInstancia.addListener("click", async (e) => {
        if (!obtenerModoSeleccionMapaActivo()) return;

        const lat = e.latLng.lat();
        const lng = e.latLng.lng();

        try {
            const nuevaDireccion = await resolverDireccionInversa(lat, lng);
            const destinatario =
                typeof window.prompt === "function"
                    ? window.prompt(`Dirección: ${nuevaDireccion}\nNombre del Destinatario:`, "Cliente Nuevo")
                    : "Cliente Nuevo";

            if (destinatario && destinatario.trim() !== "") {
                const zonaActiva = estandarizarZonaCanonica(localStorage.getItem("zona_activa_operacion") || "GENERAL");
                const nuevaParada = {
                    id: "PARADA_" + Date.now(),
                    ssc: "NEW-" + Math.floor(1000 + Math.random() * 9000),
                    destinatario: destinatario.trim(),
                    direccion: nuevaDireccion,
                    lat,
                    lng,
                    estado: "asignado",
                    zona: zonaActiva,
                    created_at: new Date().toISOString()
                };

                if (typeof callbackNuevaParada === "function") {
                    await callbackNuevaParada(nuevaParada);
                } else if (typeof window.agregarParadaLocal === "function") {
                    await window.agregarParadaLocal(nuevaParada);
                } else {
                    const paradasActuales = await obtenerParadasGuardadas();
                    paradasActuales.push(nuevaParada);
                    await guardarRutaZonificada(paradasActuales);

                    window.__CACHE_PARADAS_MACONDO__ = [...paradasActuales];
                    window.paradasMemoriaLocal = [...paradasActuales];
                    window.paradasRutaActiva = [...paradasActuales];
                    window.pedidosGlobales = [...paradasActuales];
                }

                if (typeof window.actualizarPuntosEnMapa === "function") {
                    const paradasActualizadas = window.__CACHE_PARADAS_MACONDO__ || (await obtenerParadasGuardadas());
                    window.actualizarPuntosEnMapa(paradasActualizadas, 0);
                }

                notificarMapaUI(`✅ Parada agregada: ${nuevaParada.destinatario}`, "success");
            }
        } catch (error) {
            console.error("❌ [MAPA_EVENTOS]: Fallo al crear parada en mapa:", error);
            notificarMapaUI("❌ No se pudo registrar la parada en ese punto", "error");
        } finally {
            activarModoSeleccionMapaUI(false);
        }
    });
}

/**
 * 4. Dibujar / Actualizar Trazado de Ruta y Marcadores sobre el mapa
 */
export function actualizarTrazadoMapa(zonaFilter = null, listaParadas = []) {
    const mapaInstancia = window.mapaMensajero || window.mapaInstanciaGlobal || window.mapaInstancia;
    if (!mapaInstancia || typeof google === "undefined" || !google.maps) return;

    const targetZona = zonaFilter ? estandarizarZonaCanonica(zonaFilter) : null;

    marcadoresMapa.forEach((marker) => {
        if (marker && typeof marker.setMap === "function") marker.setMap(null);
    });
    marcadoresMapa = [];

    if (trazadoRutaPolyline && typeof trazadoRutaPolyline.setMap === "function") {
        trazadoRutaPolyline.setMap(null);
        trazadoRutaPolyline = null;
    }

    if (!Array.isArray(listaParadas) || listaParadas.length === 0) return;

    const paradasProcesar = targetZona
        ? listaParadas.filter((p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetZona)
        : listaParadas;
    const pathCoordinates = [];
    const bounds = new google.maps.LatLngBounds();

    paradasProcesar.forEach((parada) => {
        const lat = parseFloat(parada.lat ?? parada.latitud);
        const lng = parseFloat(parada.lng ?? parada.longitud);

        if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
            const pos = { lat, lng };
            pathCoordinates.push(pos);
            bounds.extend(pos);
        }
    });

    if (pathCoordinates.length > 0) {
        if (!window.__DIRECTIONS_RENDERER__) {
            trazadoRutaPolyline = new google.maps.Polyline({
                path: pathCoordinates,
                geodesic: true,
                strokeColor: "#00e5ff",
                strokeOpacity: 0.85,
                strokeWeight: 4
            });
            trazadoRutaPolyline.setMap(mapaInstancia);
        }

        if (!bounds.isEmpty()) {
            mapaInstancia.fitBounds(bounds);
        }
    }
}

window.addEventListener("rutasReordenadas", (event) => {
    const { zonaId, nuevaSecuencia } = event.detail || {};
    const paradasLocales =
        window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || [];
    actualizarTrazadoMapa(zonaId, nuevaSecuencia || paradasLocales);
});

window.toggleBuscadorMapaUI = toggleBuscadorMapaUI;
window.activarModoSeleccionMapaUI = activarModoSeleccionMapaUI;
window.actualizarTrazadoMapa = actualizarTrazadoMapa;
window.registrarEventosClicMapa = registrarEventosClicMapa;

document.addEventListener("DOMContentLoaded", () => {
    const urlParams = new URLSearchParams(window.location.search);
    const zonaParam = urlParams.get("zona");
    if (zonaParam) {
        const zonaLimpia = estandarizarZonaCanonica(zonaParam);
        localStorage.setItem("zona_activa_operacion", zonaLimpia);
    }
});
