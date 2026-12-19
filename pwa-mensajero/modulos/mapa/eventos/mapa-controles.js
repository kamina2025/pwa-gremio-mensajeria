/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE CONTROLES FLOTANTES, TEMAS Y ENFOQUE (LEAFLET + OSM)
 * Ubicación: pwa-mensajero/modulos/mapa/eventos/mapa-controles.js
 * Arquitectura: Event-Driven / Canvas Controls / Local-First / $0.00 COP
 */

import { recargarMapaCompleto } from "../core/mapa-sincronizacion.js";
import { dibujarTrazadosSecuenciales } from "../mapa-rutas.js";
import { guardarUltimoEstadoNavegacion } from "../../db/indexed-store.js";
import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";

const KEY_PERSISTENCIA_LOCK = "map_interaction_locked";
const KEY_PERSISTENCIA_TEMA = "macondo_mapa_theme_mode";
const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";

function obtenerInstanciaMapaActiva() {
    return (
        window.mapaVisorInstancia ||
        window.mapaMensajero ||
        window.mapaInstancia ||
        window.mapaInstanciaGlobal ||
        null
    );
}

function obtenerContenedorMapa(mapa) {
    if (mapa && typeof mapa.getContainer === "function") {
        return mapa.getContainer();
    }
    return (
        document.getElementById("mapa-mensajero-view") ||
        document.getElementById("mapa-fullscreen-container") ||
        document.getElementById("map")
    );
}

/**
 * Asigna manualmente una parada como destino activo y autoenfoca la cámara.
 * @param {Object} parada - Objeto de la parada seleccionada
 * @param {L.Map} [mapaInstancia=null]
 */
export function seleccionarParadaDestino(parada, mapaInstancia = null) {
    if (!parada) return;

    const mapa = mapaInstancia || obtenerInstanciaMapaActiva();
    window.paradaDestinoSeleccionada = parada;
    window.paradaObjetivoNavegacion = parada;

    const coords = obtenerCoordenadasValidasParada(parada);
    const idParada = parada.id || parada.ssc || "";

    console.log(`📍 [MAPA_CONTROLES]: Parada seleccionada como destino: ${idParada}`);

    if (idParada) {
        try {
            localStorage.setItem(KEY_ULTIMA_PARADA, String(idParada));
        } catch (_) {}
    }

    if (mapa && coords) {
        mapa.panTo([coords.lat, coords.lng], { animate: true });

        const payloadEstado = {
            paradaId: idParada,
            centro: { lat: coords.lat, lng: coords.lng },
            zoom: typeof mapa.getZoom === "function" ? mapa.getZoom() : 16
        };

        if (typeof guardarUltimoEstadoNavegacion === "function") {
            guardarUltimoEstadoNavegacion(payloadEstado);
        } else {
            try {
                localStorage.setItem("macondo_ultimo_estado_mapa", JSON.stringify(payloadEstado));
            } catch (err) {
                console.warn("⚠ [MAPA_CONTROLES]: Error en fallback localStorage:", err);
            }
        }

        const posGps = window.posicionActualMensajero || null;
        const grupos = window.gruposParadasRutaActiva || [];

        if (typeof dibujarTrazadosSecuenciales === "function" && Array.isArray(grupos) && grupos.length > 0) {
            dibujarTrazadosSecuenciales(mapa, posGps, grupos, parada);
        }
    }
}

/**
 * Enfoca la cámara sobre la última parada del grupo activo o en caché local.
 */
export function enfocarUltimaParadaDelGrupo() {
    const mapa = obtenerInstanciaMapaActiva();
    if (!mapa) return;

    const grupos = window.gruposParadasRutaActiva || [];
    let ultimaParada = null;

    if (Array.isArray(grupos) && grupos.length > 0) {
        const grupoActivo =
            grupos.find((g) => Array.isArray(g) && g.some((p) => !p.completada && !p.entregado)) || grupos[0];
        if (Array.isArray(grupoActivo) && grupoActivo.length > 0) {
            ultimaParada = grupoActivo[grupoActivo.length - 1];
        }
    }

    if (!ultimaParada) {
        const paradasCache =
            window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || [];
        if (Array.isArray(paradasCache) && paradasCache.length > 0) {
            let idUltima = null;
            try {
                idUltima = localStorage.getItem(KEY_ULTIMA_PARADA);
            } catch (_) {}

            if (idUltima) {
                ultimaParada = paradasCache.find((p) => String(p.id || p.ssc || "") === String(idUltima)) || null;
            }
            if (!ultimaParada) {
                ultimaParada = paradasCache[paradasCache.length - 1];
            }
        }
    }

    if (!ultimaParada) {
        console.warn("⚠️ [MAPA_CONTROLES]: No hay paradas activas para enfocar.");
        return;
    }

    const coords = obtenerCoordenadasValidasParada(ultimaParada);
    if (coords) {
        mapa.setView([coords.lat, coords.lng], 16, { animate: true });
        console.log(`🎯 [MAPA_CONTROLES]: Enfocada parada objetivo: ${ultimaParada.id || ultimaParada.ssc}`);

        const payloadEstado = {
            paradaId: ultimaParada.id || ultimaParada.ssc,
            centro: { lat: coords.lat, lng: coords.lng },
            zoom: 16
        };

        if (typeof guardarUltimoEstadoNavegacion === "function") {
            guardarUltimoEstadoNavegacion(payloadEstado);
        }
    }
}

export const mapaControles = {
    mapaInstancia: null,

    inicializar(mapa = null) {
        this.mapaInstancia = mapa || obtenerInstanciaMapaActiva();
        console.log("🎮 [MAPA_CONTROLES]: Inicializando controlador de eventos laterales (Leaflet/OSM)...");

        this.registrarEventListeners();
        this.restaurarEstadoBloqueo();
        this.restaurarTemaMapa();
    },

    registrarEventListeners() {
        const asignarClickIdempotente = (idSelector, handler) => {
            const el = document.getElementById(idSelector) || document.querySelector(`.${idSelector}`);
            if (el) {
                el.onclick = handler;
            }
        };

        asignarClickIdempotente("btn-zoom-in", (e) => {
            e.preventDefault();
            this.ejecutarZoom(1);
        });

        asignarClickIdempotente("btn-zoom-out", (e) => {
            e.preventDefault();
            this.ejecutarZoom(-1);
        });

        asignarClickIdempotente("btn-recenter-gps", (e) => {
            e.preventDefault();
            const pos = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero;
            const mapa = this.mapaInstancia || obtenerInstanciaMapaActiva();
            if (pos && mapa && Number.isFinite(Number(pos.lat)) && Number.isFinite(Number(pos.lng))) {
                mapa.setView([Number(pos.lat), Number(pos.lng)], 17, { animate: true });
                console.log("🛰️ [MAPA_CONTROLES]: Recentrando cámara en posición GPS actual:", pos);
            }
        });

        asignarClickIdempotente("btn-enfocar-ultima-parada", (e) => {
            e.preventDefault();
            enfocarUltimaParadaDelGrupo();
        });

        const btnRefresh = document.getElementById("btn-refresh-map") || document.getElementById("btn-refrescar-mapa");
        if (btnRefresh) {
            btnRefresh.onclick = async (e) => {
                e.preventDefault();
                console.log("🔄 [MAPA_CONTROLES]: Solicitud de recarga manual activada por el usuario.");

                if (btnRefresh.classList.contains("spinning")) return;

                btnRefresh.classList.add("spinning");
                btnRefresh.disabled = true;

                try {
                    if (typeof recargarMapaCompleto === "function") {
                        await recargarMapaCompleto();
                    } else if (typeof window.recargarMapaCompleto === "function") {
                        await window.recargarMapaCompleto();
                    }
                    console.log("✅ [MAPA_CONTROLES]: Sincronización Local-First del mapa completada.");
                } catch (err) {
                    console.error("❌ [MAPA_CONTROLES]: Error crítico durante la recarga del mapa:", err);
                } finally {
                    setTimeout(() => {
                        btnRefresh.classList.remove("spinning");
                        btnRefresh.disabled = false;
                    }, 400);
                }
            };
        }

        asignarClickIdempotente("btn-toggle-lock", (e) => {
            e.preventDefault();
            this.alternarBloqueoMapa();
        });

        asignarClickIdempotente("btn-toggle-tema-mapa", (e) => {
            e.preventDefault();
            this.alternarTemaMapa();
        });
    },

    alternarTemaMapa(temaForzado = null) {
        const mapa = this.mapaInstancia || obtenerInstanciaMapaActiva();
        const iconTema = document.getElementById("icon-tema-state");

        let nuevoTema = temaForzado;
        if (!nuevoTema) {
            const esNocheActual = iconTema
                ? iconTema.textContent.trim() === "🌙"
                : !document.body.classList.contains("mapa-tema-dia");
            nuevoTema = esNocheActual ? "DIA" : "NOCHE";
        }

        nuevoTema = String(nuevoTema).toUpperCase() === "DIA" ? "DIA" : "NOCHE";

        if (iconTema) {
            iconTema.textContent = nuevoTema === "DIA" ? "☀️" : "🌙";
        }

        document.body.classList.toggle("mapa-tema-dia", nuevoTema === "DIA");

        const contenedorMapa = obtenerContenedorMapa(mapa);
        if (contenedorMapa) {
            contenedorMapa.classList.toggle("macondo-osm-dark", nuevoTema === "NOCHE");
            contenedorMapa.style.backgroundColor = nuevoTema === "DIA" ? "#f8fafc" : "#0c080f";
        }

        try {
            localStorage.setItem(KEY_PERSISTENCIA_TEMA, nuevoTema.toLowerCase());
        } catch (err) {
            console.warn("⚠️ [MAPA_CONTROLES]: Error guardando preferencia de tema:", err);
        }
    },

    restaurarTemaMapa() {
        try {
            const guardado = localStorage.getItem(KEY_PERSISTENCIA_TEMA);
            const temaInicial = guardado === "dia" ? "DIA" : "NOCHE";
            this.alternarTemaMapa(temaInicial);
        } catch (err) {
            console.warn("⚠️ [MAPA_CONTROLES]: Error al recuperar preferencia de tema:", err);
            this.alternarTemaMapa("NOCHE");
        }
    },

    ejecutarZoom(delta) {
        const mapa = this.mapaInstancia || obtenerInstanciaMapaActiva();
        if (!mapa || typeof mapa.getZoom !== "function") return;

        const minZoom = typeof mapa.getMinZoom === "function" ? mapa.getMinZoom() : 3;
        const maxZoom = typeof mapa.getMaxZoom === "function" ? mapa.getMaxZoom() : 19;
        const currentZoom = mapa.getZoom();
        const nextZoom = Math.max(minZoom, Math.min(maxZoom, currentZoom + delta));
        mapa.setZoom(nextZoom);
    },

    alternarBloqueoMapa(estadoForzado = null) {
        const mapa = this.mapaInstancia || obtenerInstanciaMapaActiva();
        const btnToggleLock = document.getElementById("btn-toggle-lock");
        const iconLockState = document.getElementById("icon-lock-state");

        const estaBloqueado = btnToggleLock ? btnToggleLock.getAttribute("data-locked") === "true" : false;
        const nuevoEstado = estadoForzado !== null ? Boolean(estadoForzado) : !estaBloqueado;

        if (btnToggleLock) {
            btnToggleLock.setAttribute("data-locked", nuevoEstado ? "true" : "false");
        }

        if (iconLockState) {
            iconLockState.textContent = nuevoEstado ? "🔒" : "🔓";
        }

        if (mapa) {
            const handlers = [
                mapa.dragging,
                mapa.scrollWheelZoom,
                mapa.doubleClickZoom,
                mapa.touchZoom,
                mapa.boxZoom,
                mapa.keyboard
            ];
            handlers.forEach((h) => {
                if (!h) return;
                if (nuevoEstado && typeof h.disable === "function") h.disable();
                if (!nuevoEstado && typeof h.enable === "function") h.enable();
            });
        }

        console.log(
            `🔒 [MAPA_CONTROLES]: Estado de interacción del mapa conmutado a -> ${nuevoEstado ? "BLOQUEADO" : "DESBLOQUEADO"}`
        );

        try {
            localStorage.setItem(KEY_PERSISTENCIA_LOCK, JSON.stringify(nuevoEstado));
        } catch (err) {
            console.warn("⚠️ [MAPA_CONTROLES]: Error en persistencia de bloqueo:", err);
        }
    },

    restaurarEstadoBloqueo() {
        try {
            const estadoGuardado = localStorage.getItem(KEY_PERSISTENCIA_LOCK);
            if (estadoGuardado !== null) {
                const estaBloqueado = JSON.parse(estadoGuardado);
                this.alternarBloqueoMapa(Boolean(estaBloqueado));
            }
        } catch (err) {
            console.warn("⚠️ [MAPA_CONTROLES]: Error al recuperar estado de bloqueo:", err);
        }
    }
};

if (typeof window !== "undefined") {
    window.mapaControles = mapaControles;
    window.MapaControles = mapaControles;
    window.seleccionarParadaDestino = seleccionarParadaDestino;
    window.enfocarUltimaParadaDelGrupo = enfocarUltimaParadaDelGrupo;
}