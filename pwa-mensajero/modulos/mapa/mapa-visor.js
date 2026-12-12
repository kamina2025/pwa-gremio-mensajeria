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

export function inicializarMapaMensajero(idContenedor = "mapa-mensajero") {
    const contenedorMapa =
        document.getElementById(idContenedor) ||
        document.getElementById("mapa-mensajero-view") ||
        document.getElementById("mapa-fullscreen-container") ||
        document.getElementById("map");

    if (!contenedorMapa) return null;

    if (window.mapaMensajero || window.mapaInstancia || window.mapaInstanciaGlobal) {
        const mapaActivo = window.mapaMensajero || window.mapaInstancia || window.mapaInstanciaGlobal;
        if (typeof mapaActivo.invalidateSize === "function") {
            mapaActivo.invalidateSize();
        }
        refrescarLienzoMapa();
        return mapaActivo;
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
                        const mapa = window.mapaMensajero || window.mapaInstancia || window.mapaInstanciaGlobal;
                        if (!mapa) {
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

        const instancia = L.map(contenedorMapa, {
            center: [3.4516467, -76.5319854],
            zoom: 13,
            zoomControl: false,
            attributionControl: true
        });

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            crossOrigin: true,
            attribution: "&copy; OpenStreetMap"
        }).addTo(instancia);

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
            instancia.invalidateSize();
            refrescarLienzoMapa();
        }, 60);

        if (typeof desplegarZonaMensajeroEnMapa === "function") {
            desplegarZonaMensajeroEnMapa(instancia, "TODAS");
        }

        if (window.pendientesParaRenderizar) {
            const { listaPedidos, indiceActivo } = window.pendientesParaRenderizar;
            window.pendientesParaRenderizar = null;
            actualizarPuntosEnMapa(listaPedidos, indiceActivo);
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
    return (
        window.mapaMensajero ||
        window.mapaInstancia ||
        window.mapaInstanciaGlobal ||
        window.mapaVisorInstancia ||
        null
    );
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
        if (!obtenerInstanciaMapa()) inicializarMapaMensajero();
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