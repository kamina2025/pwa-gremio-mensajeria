/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE CONTROLES FLOTANTES, TEMAS Y ENFOQUE
 * Ubicación: pwa-mensajero/modulos/mapa/eventos/mapa-controles.js
 * Arquitectura: Event-Driven / Canvas Controls / Local-First
 */

import { recargarMapaCompleto } from "../core/mapa-sincronizacion.js";
import { dibujarTrazadosSecuenciales } from "../mapa-rutas.js";
import { guardarUltimoEstadoNavegacion } from "../../db/indexed-store.js";
import { obtenerCoordenadasValidasParada } from "../utils/mapa-coordenadas.js";

const KEY_PERSISTENCIA_LOCK = "map_interaction_locked";
const KEY_PERSISTENCIA_TEMA = "macondo_mapa_theme_mode";
const KEY_ULTIMA_PARADA = "macondo_ultima_parada_id";

const ESTILO_MAPA_NOCHE = [
    { elementType: "geometry", stylers: [{ color: "#0d1117" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#0d1117" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#8b949e" }] },
    { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#c9d1d9" }] },
    { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#00e5ff" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#0d1f2d" }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: "#21262d" }] },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#30363d" }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#161b22" }] },
    { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#ffb300" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#030308" }] },
    { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#58a6ff" }] }
];

const ESTILO_MAPA_DIA = [];

function obtenerInstanciaMapaActiva() {
    return (
        window.mapaMensajero ||
        window.mapaInstancia ||
        window.mapaVisorInstancia ||
        window.mapaInstanciaGlobal ||
        null
    );
}

/**
 * Asigna manualmente una parada como destino activo y autoenfoca la cámara.
 * @param {Object} parada - Objeto de la parada seleccionada
 * @param {google.maps.Map} [mapaInstancia=null]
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
        mapa.panTo({ lat: coords.lat, lng: coords.lng });

        const payloadEstado = {
            paradaId: idParada,
            centro: { lat: coords.lat, lng: coords.lng },
            zoom: mapa.getZoom ? mapa.getZoom() : 16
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
        const grupoActivo = grupos.find((g) => Array.isArray(g) && g.some((p) => !p.completada && !p.entregado)) || grupos[0];
        if (Array.isArray(grupoActivo) && grupoActivo.length > 0) {
            ultimaParada = grupoActivo[grupoActivo.length - 1];
        }
    }

    if (!ultimaParada) {
        const paradasCache = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || [];
        if (Array.isArray(paradasCache) && paradasCache.length > 0) {
            const idUltima = localStorage.getItem(KEY_ULTIMA_PARADA);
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
        mapa.panTo({ lat: coords.lat, lng: coords.lng });
        mapa.setZoom(16);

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
        console.log("🎮 [MAPA_CONTROLES]: Inicializando controlador de eventos laterales...");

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
            const pos = window.posicionActualMensajero;
            const mapa = this.mapaInstancia || obtenerInstanciaMapaActiva();
            if (pos && mapa) {
                mapa.panTo(pos);
                mapa.setZoom(17);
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

        if (nuevoTema === "DIA") {
            document.body.classList.add("mapa-tema-dia");
        } else {
            document.body.classList.remove("mapa-tema-dia");
        }

        const contenedorMapa = mapa && typeof mapa.getDiv === "function"
            ? mapa.getDiv()
            : document.getElementById("mapa-fullscreen-container");

        const tieneMapId = mapa && (typeof mapa.get === "function" ? mapa.get("mapId") : mapa.mapId);

       if (tieneMapId && contenedorMapa) {
            const aplicarFiltroTiles = (intentos = 0) => {
                const capaTiles = contenedorMapa.querySelector(".gm-style > div:first-child > div:first-child");
                if (capaTiles) {
                    capaTiles.style.filter = nuevoTema === "DIA"
                        ? "none"
                        : "invert(100%) hue-rotate(180deg) contrast(1.15) brightness(0.92)";
                } else if (intentos < 10) {
                    setTimeout(() => aplicarFiltroTiles(intentos + 1), 200);
                }
            };
            aplicarFiltroTiles();
            contenedorMapa.style.backgroundColor = nuevoTema === "DIA" ? "#ffffff" : "#0c080f";
        } else if (mapa && typeof mapa.setOptions === "function") {
            mapa.setOptions({
                styles: nuevoTema === "DIA" ? ESTILO_MAPA_DIA : ESTILO_MAPA_NOCHE
            });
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

        const currentZoom = mapa.getZoom();
        const nextZoom = Math.max(3, Math.min(21, currentZoom + delta));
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

        if (mapa && typeof mapa.setOptions === "function") {
            mapa.setOptions({
                draggable: !nuevoEstado,
                scrollwheel: !nuevoEstado,
                disableDoubleClickZoom: nuevoEstado
            });
        }

        console.log(`🔒 [MAPA_CONTROLES]: Estado de interacción del mapa conmutado a -> ${nuevoEstado ? "BLOQUEADO" : "DESBLOQUEADO"}`);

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