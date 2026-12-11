/**
 * PROTOCOLO MACONDO - CONTROLADOR PRINCIPAL DEL MAPA (MODO RÁSTER ESTABLE 2D)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-visor.js
 * Arquitectura: Google Maps SDK / AdvancedMarkerElement / Local-First / Orquestador PWA Resiliente
 */

import { MACONDO_MAP_ID } from "./mapa-marcadores.js";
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
    window.mapaVisorInstancia = window.mapaVisorInstancia || null;
    window.renderRutasMensajero = window.renderRutasMensajero || null;
    window.marcadoresRutaMensajero = window.marcadoresRutaMensajero || [];
    window.infoWindowMensajero = window.infoWindowMensajero || null;
    window.pendientesParaRenderizar = window.pendientesParaRenderizar || null;
}

const contenedoresObservadosResize = new WeakSet();
let observadorResizeContenedor = null;
let temporizadorReintentoVisibilidad = null;

export function inicializarMapaMensajero(idContenedor = "mapa-mensajero") {
    const contenedorMapa = document.getElementById(idContenedor) || 
                           document.getElementById("mapa-mensajero-view") || 
                           document.getElementById("mapa-fullscreen-container") ||
                           document.getElementById("map");

    if (!contenedorMapa) return null;

    if (window.mapaMensajero || window.mapaInstancia) {
        const mapaActivo = window.mapaMensajero || window.mapaInstancia;
        if (typeof google !== "undefined" && google.maps && mapaActivo) {
            google.maps.event.trigger(mapaActivo, "resize");
            refrescarLienzoMapa();
        }
        return mapaActivo;
    }

    if (typeof google === "undefined" || !google.maps || typeof google.maps.Map !== "function") {
        clearTimeout(temporizadorReintentoVisibilidad);
        temporizadorReintentoVisibilidad = setTimeout(() => inicializarMapaMensajero(idContenedor), 350);
        return null;
    }

    if (window.ResizeObserver) {
        if (!observadorResizeContenedor) {
            observadorResizeContenedor = new ResizeObserver((entries) => {
                for (const entry of entries) {
                    if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
                        if (!window.mapaMensajero && !window.mapaInstancia) {
                            inicializarMapaMensajero(entry.target.id || idContenedor);
                        } else {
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
        console.log(`🗺️ [MAPA_VISOR]: Creando lienzo con Map ID: ${MACONDO_MAP_ID}...`);

        if (!window.infoWindowMensajero && google.maps.InfoWindow) {
            window.infoWindowMensajero = new google.maps.InfoWindow();
        }

        const opcionesMapa = {
            center: { lat: 3.4516467, lng: -76.5319854 },
            zoom: 13,
            mapId: MACONDO_MAP_ID,
            disableDefaultUI: true,
            zoomControl: false,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
            gestureHandling: "greedy"
        };

        const instancia = new google.maps.Map(contenedorMapa, opcionesMapa);

        window.mapaMensajero = instancia;
        window.mapaInstancia = instancia;
        window.mapaVisorInstancia = instancia;

        instancia.addListener("click", () => {
            if (window.overlayMenuActivo && typeof window.overlayMenuActivo.cerrar === "function") {
                window.overlayMenuActivo.cerrar();
            }
        });

        if (mapaEventos && typeof mapaEventos.inicializarControles === "function") {
            mapaEventos.inicializarControles(instancia);
        }

        google.maps.event.trigger(instancia, "resize");
        refrescarLienzoMapa();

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

        console.log("✅ [MAPA_VISOR]: Instancia de Google Maps desplegada exitosamente.");
        return instancia;

    } catch (e) {
        console.error("❌ [MAPA_VISOR]: Fallo crítico al instanciar Google Maps:", e);
        return null;
    }
}

export function obtenerInstanciaMapa() {
    return window.mapaMensajero || window.mapaInstancia || window.mapaVisorInstancia || null;
}

if (typeof window !== "undefined") {
    window.obtenerCoordenadasValidasParada = obtenerCoordenadasValidasParada;
    window.inicializarMapaMensajero = inicializarMapaMensajero;
    window.actualizarPuntosEnMapa = actualizarPuntosEnMapa;
    window.recargarMapaCompleto = recargarMapaCompleto;
    window.ejecutarRefrescoLocalMapa = recargarMapaCompleto;
    window.enfocarZonaEnMapa = enfocarZonaEnMapa;
    window.enfocarParadaEnMapa = enfocarParadaEnMapa;
    window.enfocarYResaltarGrupoSCC = enfocarYResaltarGrupoSCC;
    window.refrescarLienzoMapa = refrescarLienzoMapa;
    window.obtenerInstanciaMapa = obtenerInstanciaMapa;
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

if (typeof window !== "undefined") {
    const intentarInicializar = () => {
        if (!window.mapaMensajero) {
            inicializarMapaMensajero();
        }
    };

    document.addEventListener("modulosCargados", intentarInicializar);
}