/**
 * PROTOCOLO MACONDO - CONTROLADOR PRINCIPAL DEL MAPA TÁCTICO (OPENSTREETMAP + LEAFLET)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-visor.js
 * Arquitectura: Leaflet / OpenStreetMap / Local-First / $0.00 COP
 */

import { desplegarZonaMensajeroEnMapa } from "./mapa-mensajero-zonas.js";
import {
    registrarEventosClicMapa,
    ejecutarBusquedaDireccion,
    toggleBuscadorMapaUI,
    activarModoSeleccionMapaUI,
    mapaEventos
} from "./mapa-eventos.js";
import { obtenerCoordenadasValidasParada } from "./utils/mapa-coordenadas.js";
import { recargarMapaCompleto, actualizarPuntosEnMapa } from "./core/mapa-sincronizacion.js";
import {
    refrescarLienzoMapa,
    enfocarZonaEnMapa,
    enfocarParadaEnMapa,
    enfocarYResaltarGrupoSCC
} from "./core/mapa-lienzo.js";
import {
    inicializarSeguimientoGPS,
    renderizarBotonDevSimulacion
} from "./gps/mapa-gps.js";

if (typeof window !== "undefined") {
    window.mapaMensajero = window.mapaMensajero || null;
    window.mapaInstancia = window.mapaInstancia || null;
    window.mapaInstanciaGlobal = window.mapaInstanciaGlobal || null;
    window.mapaVisorInstancia = window.mapaVisorInstancia || null;
    window.marcadoresRutaMensajero = window.marcadoresRutaMensajero || [];
    window.pendientesParaRenderizar = window.pendientesParaRenderizar || null;
}

const contenedoresObservadosResize = new WeakSet();
let observadorResizeContenedor = null;
let temporizadorReintentoVisibilidad = null;

const PROVEEDORES_TILES_GRATIS = [
    {
        nombre: "OpenStreetMap",
        url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        subdomains: "abc",
        attribution: "&copy; OpenStreetMap"
    },
    {
        nombre: "CartoDB Positron (Respaldo)",
        url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
        subdomains: "abcd",
        attribution: "&copy; OpenStreetMap &copy; CARTO"
    }
];

function montarCapaTeselasConRespaldo(instancia) {
    let indiceProveedor = 0;
    let erroresConsecutivos = 0;
    let capaActual = null;

    const activarProveedor = (idx) => {
        const cfg = PROVEEDORES_TILES_GRATIS[idx];
        if (!cfg) return;

        if (capaActual && instancia.hasLayer(capaActual)) {
            instancia.removeLayer(capaActual);
        }

        capaActual = L.tileLayer(cfg.url, {
            maxZoom: 19,
            subdomains: cfg.subdomains,
            crossOrigin: true,
            attribution: cfg.attribution
        });

        capaActual.on("tileload", () => {
            erroresConsecutivos = 0;
        });

        capaActual.on("tileerror", () => {
            erroresConsecutivos += 1;
            if (erroresConsecutivos >= 2 && indiceProveedor + 1 < PROVEEDORES_TILES_GRATIS.length) {
                erroresConsecutivos = 0;
                indiceProveedor += 1;
                const siguiente = PROVEEDORES_TILES_GRATIS[indiceProveedor];
                console.warn(
                    `🛰️ [MAPA_VISOR]: ${cfg.nombre} con disponibilidad limitada (503/rate-limit). Conmutando a ${siguiente.nombre}...`
                );
                activarProveedor(indiceProveedor);
            }
        });

        capaActual.addTo(instancia);
    };

    activarProveedor(0);
}

function inyectarEstilosTacticosOSM() {
    if (typeof document === "undefined" || document.getElementById("macondo-osm-dark-style")) return;
    const style = document.createElement("style");
    style.id = "macondo-osm-dark-style";
    style.textContent = `
        .macondo-osm-dark .leaflet-tile-pane {
            filter: invert(100%) hue-rotate(180deg) brightness(92%) contrast(92%) saturate(85%);
        }
        .macondo-div-icon {
            background: transparent !important;
            border: none !important;
        }
        .macondo-tooltip-cyber {
            background: #0d1117 !important;
            color: #ffffff !important;
            border: 1px solid #00e5ff !important;
            border-radius: 6px !important;
            box-shadow: 0 0 12px rgba(0, 229, 255, 0.35) !important;
            padding: 0 !important;
        }
        .macondo-tooltip-cyber::before {
            border-top-color: #00e5ff !important;
        }
    `;
    document.head.appendChild(style);
}

function limpiarInstanciaHuerfana(mapa) {
    clearTimeout(temporizadorReintentoVisibilidad);
    try {
        if (mapa && typeof mapa.remove === "function") {
            mapa.remove();
        }
    } catch (_) {}
    window.mapaMensajero = null;
    window.mapaInstancia = null;
    window.mapaInstanciaGlobal = null;
    window.mapaVisorInstancia = null;
}

function esInstanciaMapaConectada(mapa, contenedorEsperado) {
    if (!mapa || typeof mapa.getContainer !== "function") return false;
    const contActual = mapa.getContainer();
    if (!contActual || !document.body.contains(contActual)) return false;
    if (contenedorEsperado && contActual !== contenedorEsperado) return false;
    return true;
}

export function inicializarMapaMensajero(idContenedor = "mapa-mensajero-view") {
    // Priorizar el lienzo interno #mapa-mensajero-view inyectado por vistas/ruta/mapa-activa.html
    const contenedorMapa =
        document.getElementById("mapa-mensajero-view") ||
        document.getElementById(idContenedor) ||
        document.getElementById("map");

    // Si aún no se ha inyectado vistas/ruta/mapa-activa.html, esperar sin montar sobre el wrapper padre
    if (!contenedorMapa) return null;

    const mapaExistente =
        window.mapaMensajero || window.mapaInstancia || window.mapaInstanciaGlobal || window.mapaVisorInstancia;

    if (mapaExistente) {
        if (esInstanciaMapaConectada(mapaExistente, contenedorMapa)) {
            if (typeof mapaExistente.invalidateSize === "function") {
                mapaExistente.invalidateSize();
            }
            refrescarLienzoMapa();
            return mapaExistente;
        }
        // El DOM fue reemplazado por app.js: purgar la instancia desconectada antes de re-instanciar
        console.warn("♻️ [MAPA_VISOR]: Contenedor DOM reemplazado detectado. Re-montando lienzo Leaflet...");
        limpiarInstanciaHuerfana(mapaExistente);
    }

    if (typeof L === "undefined" || typeof L.map !== "function") {
        clearTimeout(temporizadorReintentoVisibilidad);
        temporizadorReintentoVisibilidad = setTimeout(() => inicializarMapaMensajero(idContenedor), 250);
        return null;
    }

    if (window.ResizeObserver) {
        if (!observadorResizeContenedor) {
            observadorResizeContenedor = new ResizeObserver((entries) => {
                for (const entry of entries) {
                    if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
                        const mapa = obtenerInstanciaMapa();
                        if (!mapa || !esInstanciaMapaConectada(mapa, entry.target)) {
                            inicializarMapaMensajero(entry.target.id || idContenedor);
                        } else {
                            mapa.invalidateSize();
                            refrescarLienzoMapa();
                        }
                    }
                }
            });
        }
        if (!contenedoresObservadosResize.has(contenedorMapa)) {
            observadorResizeContenedor.observe(contenedorMapa);
            contenedoresObservadosResize.add(contenedorMapa);
        }
    }

    const rect = contenedorMapa.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || contenedorMapa.clientWidth === 0) {
        return null;
    }

    try {
        inyectarEstilosTacticosOSM();
        contenedorMapa.classList.add("macondo-osm-dark");

        // Evitar error de Leaflet si el nodo ya tenía _leaflet_id residual
        if (contenedorMapa._leaflet_id) {
            delete contenedorMapa._leaflet_id;
            contenedorMapa.innerHTML = "";
        }

        const instancia = L.map(contenedorMapa, {
            center: [3.4516467, -76.5319854],
            zoom: 13,
            zoomControl: false,
            attributionControl: true
        });

        montarCapaTeselasConRespaldo(instancia);

        window.mapaMensajero = instancia;
        window.mapaInstancia = instancia;
        window.mapaInstanciaGlobal = instancia;
        window.mapaVisorInstancia = instancia;

        instancia.on("click", () => {
            if (window.overlayMenuActivo && typeof window.overlayMenuActivo.cerrar === "function") {
                window.overlayMenuActivo.cerrar();
            }
        });

        if (mapaEventos && typeof mapaEventos.inicializarControles === "function") {
            mapaEventos.inicializarControles(instancia);
        }

        if (typeof registrarEventosClicMapa === "function") {
            registrarEventosClicMapa(instancia);
        }

        setTimeout(() => {
            if (esInstanciaMapaConectada(instancia, contenedorMapa)) {
                instancia.invalidateSize();
                refrescarLienzoMapa();
            }
        }, 60);

        if (typeof desplegarZonaMensajeroEnMapa === "function") {
            desplegarZonaMensajeroEnMapa(instancia, "TODAS");
        }

        if (window.pendientesParaRenderizar) {
            const { listaPedidos, indiceActivo } = window.pendientesParaRenderizar;
            window.pendientesParaRenderizar = null;
            actualizarPuntosEnMapa(listaPedidos, indiceActivo);
        } else if (typeof recargarMapaCompleto === "function") {
            recargarMapaCompleto();
        }

        inicializarSeguimientoGPS();
        renderizarBotonDevSimulacion();

        console.log("✅ [MAPA_VISOR]: Lienzo táctico OpenStreetMap + Leaflet desplegado ($0.00 COP).");
        return instancia;
    } catch (e) {
        console.error("❌ [MAPA_VISOR]: Fallo crítico al instanciar OpenStreetMap/Leaflet:", e);
        return null;
    }
}

export function obtenerInstanciaMapa() {
    const mapa =
        window.mapaMensajero ||
        window.mapaInstancia ||
        window.mapaInstanciaGlobal ||
        window.mapaVisorInstancia ||
        null;
    const cont = document.getElementById("mapa-mensajero-view");
    return esInstanciaMapaConectada(mapa, cont) ? mapa : null;
}

if (typeof window !== "undefined") {
    window.obtenerCoordenadasValidasParada = obtenerCoordenadasValidasParada;
    window.inicializarMapaMensajero = inicializarMapaMensajero;
    window.inicializarMapaMensajeroModulo = inicializarMapaMensajero;
    window.actualizarPuntosEnMapa = actualizarPuntosEnMapa;
    window.recargarMapaCompleto = recargarMapaCompleto;
    window.ejecutarRefrescoLocalMapa = recargarMapaCompleto;
    window.enfocarZonaEnMapa = enfocarZonaEnMapa;
    window.enfocarParadaEnMapa = enfocarParadaEnMapa;
    window.enfocarYResaltarGrupoSCC = enfocarYResaltarGrupoSCC;
    window.refrescarLienzoMapa = refrescarLienzoMapa;
    window.obtenerInstanciaMapa = obtenerInstanciaMapa;

    document.addEventListener("modulosCargados", () => {
        inicializarMapaMensajero("mapa-mensajero-view");
    });
}

export {
    recargarMapaCompleto,
    actualizarPuntosEnMapa,
    obtenerCoordenadasValidasParada,
    refrescarLienzoMapa,
    enfocarZonaEnMapa,
    enfocarParadaEnMapa,
    enfocarYResaltarGrupoSCC,
    ejecutarBusquedaDireccion,
    toggleBuscadorMapaUI,
    activarModoSeleccionMapaUI,
    registrarEventosClicMapa
};