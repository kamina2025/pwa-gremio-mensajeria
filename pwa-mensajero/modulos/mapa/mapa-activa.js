/**
 * PROTOCOLO MACONDO - NAVEGACIÓN Y CONTROL DEL MAPA (LEAFLET + OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-activa.js
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./zonificacion/estandar-zonas.js";
import { geocodificarInversaGratis } from "./geocoding-service.js";
import { obtenerCoordenadasValidasParada } from "./utils/mapa-coordenadas.js";

let trazadoRutaPolyline = null;
const listenerClicRegistradoEnMapa = new WeakSet();

function obtenerMapaLeafletActivo() {
    if (typeof window === "undefined") return null;
    return (
        window.mapaVisorInstancia ||
        window.mapaMensajero ||
        window.mapaInstanciaGlobal ||
        window.mapaInstancia ||
        null
    );
}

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

export function toggleBuscadorMapaUI() {
    const input = document.getElementById("buscador-paradas-mapa") || document.getElementById("input-mapa-buscar-dir");
    if (input) {
        const estaOculto = input.style.display === "none" || getComputedStyle(input).display === "none";
        if (estaOculto) input.style.display = "block";
        input.focus();
    }
}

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
    const dirOSM = await geocodificarInversaGratis(lat, lng);
    return dirOSM || `Lat: ${lat.toFixed(5)}, Lng: ${lng.toFixed(5)}`;
}

export function registrarEventosClicMapa(callbackNuevaParada = null) {
    const mapaInstancia = obtenerMapaLeafletActivo();

    if (!mapaInstancia || typeof mapaInstancia.on !== "function") {
        console.warn("⚠️ [MAPA_EVENTOS]: Instancia Leaflet no detectada para vincular clics.");
        return;
    }

    if (listenerClicRegistradoEnMapa.has(mapaInstancia)) return;
    listenerClicRegistradoEnMapa.add(mapaInstancia);

    mapaInstancia.on("click", async (e) => {
        if (!obtenerModoSeleccionMapaActivo() || !e?.latlng) return;

        const lat = e.latlng.lat;
        const lng = e.latlng.lng;

        try {
            const nuevaDireccion = await resolverDireccionInversa(lat, lng);
            const destinatario =
                typeof window.prompt === "function"
                    ? window.prompt(`Dirección: ${nuevaDireccion}\nNombre del Destinatario:`, "Cliente Nuevo")
                    : "Cliente Nuevo";

            if (destinatario && destinatario.trim() !== "") {
                let zonaRaw = "GENERAL";
                try {
                    zonaRaw = localStorage.getItem("zona_activa_operacion") || "GENERAL";
                } catch (_) {}
                const zonaActiva = estandarizarZonaCanonica(zonaRaw);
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

export function actualizarTrazadoMapa(zonaFilter = null, listaParadas = []) {
    const mapaInstancia = obtenerMapaLeafletActivo();
    if (!mapaInstancia || typeof L === "undefined") return;

    const targetZona = zonaFilter ? estandarizarZonaCanonica(zonaFilter) : null;

    if (trazadoRutaPolyline) {
        trazadoRutaPolyline.remove();
        trazadoRutaPolyline = null;
    }

    if (!Array.isArray(listaParadas) || listaParadas.length === 0) return;

    const paradasProcesar = targetZona
        ? listaParadas.filter((p) => p && estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetZona)
        : listaParadas;

    const pathCoordinates = [];
    paradasProcesar.forEach((parada) => {
        const coords = obtenerCoordenadasValidasParada(parada);
        if (coords) {
            pathCoordinates.push([coords.lat, coords.lng]);
        }
    });

    if (pathCoordinates.length > 0) {
        trazadoRutaPolyline = L.polyline(pathCoordinates, {
            color: "#00e5ff",
            opacity: 0.85,
            weight: 4
        }).addTo(mapaInstancia);

        if (pathCoordinates.length > 1) {
            mapaInstancia.fitBounds(L.latLngBounds(pathCoordinates), { padding: [36, 36] });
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
        try {
            localStorage.setItem("zona_activa_operacion", estandarizarZonaCanonica(zonaParam));
        } catch (_) {}
    }
});