/**
 * PROTOCOLO MACONDO - EVENTOS, BUSCADOR MULTIMODAL Y ESCÁNER TÁCTICO SCC
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-eventos.js
 * Arquitectura: Event-Driven / Modular Orchestrator
 */

import { mapaControles } from "./eventos/mapa-controles.js";
import { mapaBuscador } from "./eventos/mapa-buscador.js";
import { mapaEscanner } from "./eventos/mapa-escanner.js";
import {
    activarModoSeleccionMapaUI,
    registrarEventosClicMapa,
    toggleBuscadorMapaUI
} from "./mapa-activa.js";

export const mapaEventos = {
    mapaInstancia: null,

    inicializarControles(mapa) {
        this.mapaInstancia = mapa || window.mapaMensajero || window.mapaInstancia;
        console.log('⚡ [MAPA_EVENTOS]: Inicializando orquestador de controles, buscador y escáner.');

        mapaControles.inicializar(this.mapaInstancia);
        mapaBuscador.inicializar();
        registrarEventosClicMapa();

        mapaEscanner.inicializar((codigoEscaneado) => {
            const inputBuscador = document.getElementById("buscador-paradas-mapa");
            if (inputBuscador) inputBuscador.value = codigoEscaneado;
            mapaBuscador.ejecutarFiltradoParadas(codigoEscaneado);
        });
    },

    inicializarBuscadorMapa() {
        mapaBuscador.inicializar();
    },

    ejecutarFiltradoParadas(query) {
        return mapaBuscador.ejecutarFiltradoParadas(query);
    },

    ejecutarGeocodificacionDireccion(dir) {
        return mapaBuscador.ejecutarGeocodificacionDireccion(dir);
    },

    iniciarEscanerCamaraSCC() {
        return mapaEscanner.iniciarEscanerCamaraSCC((codigo) => {
            const inputBuscador = document.getElementById("buscador-paradas-mapa");
            if (inputBuscador) inputBuscador.value = codigo;
            mapaBuscador.ejecutarFiltradoParadas(codigo);
        });
    },

    detenerEscanerCamaraSCC() {
        return mapaEscanner.detenerEscanerCamaraSCC();
    },

    ejecutarZoom(delta) {
        return mapaControles.ejecutarZoom(delta);
    },

    alternarBloqueoMapa(estado) {
        return mapaControles.alternarBloqueoMapa(estado);
    }
};

export function ejecutarBusquedaDireccion(dir) {
    mapaBuscador.ejecutarGeocodificacionDireccion(dir);
}

export {
    activarModoSeleccionMapaUI,
    registrarEventosClicMapa,
    toggleBuscadorMapaUI
};

window.mapaEventos = mapaEventos;
window.activarModoSeleccionMapaUI = activarModoSeleccionMapaUI;
window.registrarEventosClicMapa = registrarEventosClicMapa;
window.toggleBuscadorMapaUI = toggleBuscadorMapaUI;
window.ejecutarBusquedaDireccion = ejecutarBusquedaDireccion;
window.ejecutarBusquedaParadas = (query) => mapaBuscador.ejecutarFiltradoParadas(query);

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
        mapaBuscador.inicializar();
    });
}