/**
 * PROTOCOLO MACONDO - CONTROLADOR DE LA VISTA MAPA (LEAFLET / OSM / GOOGLE MAPS)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-controlador.js
 * Estado: Prioridad exclusiva a MODO PEDIDO (Shopper / Exprés). Modo Ruta pausado.
 */

import { mutarMarcadorPorId, renderizarMarcadoresInteractivos } from "./mapa-marcadores.js";

window.marcadoresParadasMap = window.marcadoresParadasMap || new Map();
window.modoOperacionMapa = "pedido";

const ESTADOS_TERMINALES_PEDIDO = new Set([
    "FINALIZADO",
    "ENTREGADO",
    "COMPLETADO",
    "CANCELADO",
    "finalizado",
    "entregado",
    "completado",
    "cancelado"
]);

/**
 * Determina si existe actualmente un contrato de tipo PEDIDO en curso sin finalizar.
 */
export function tienePedidoActivoEnCurso() {
    const fuentes = [
        window.pedidosGlobales,
        window.paradasRutaActiva,
        window.__CACHE_PARADAS_MACONDO__,
        window.paradasMemoriaLocal
    ];

    for (const lista of fuentes) {
        if (!Array.isArray(lista) || lista.length === 0) continue;

        const activo = lista.find((p) => {
            if (!p) return false;
            const estado = String(p.estado || p.status || "").trim();
            if (ESTADOS_TERMINALES_PEDIDO.has(estado)) return false;

            const idStr = String(p.id || p.contratoId || "").toUpperCase();
            return (
                Boolean(p.contratoId) ||
                p.tipoParada === "RECOGIDA" ||
                p.tipoParada === "ENTREGA" ||
                String(p.tipoServicio || p.modalidad || "").toUpperCase() === "PEDIDO" ||
                /^#?(SOL|MAC|CTR)-/.test(idStr)
            );
        });

        if (activo) return true;
    }

    return false;
}

/**
 * Modo Ruta se encuentra pausado y por desarrollar; el mapa siempre opera en modo Pedido.
 */
export function esModoPedidoActivo() {
    return true;
}

function mostrarAvisoModoRutaPausado() {
    const mensaje = "El modo ruta (bodegas y negocios) está pausado y en desarrollo. Operando en modo pedido.";
    const idToast = "aviso-modo-ruta-pausado";

    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso({
            id: idToast,
            titulo: "Modo Ruta Pausado",
            mensaje,
            estado: "advertencia",
            progreso: 100
        });
        window.cerrarAvisoProceso?.(idToast, 3800);
    }
}

function sincronizarBarrasInferioresModo() {
    const barraRuta = document.getElementById("barra-modo-ruta");
    const barraPedido = document.getElementById("barra-modo-pedido");

    if (barraRuta) {
        barraRuta.style.display = "none";
        barraRuta.setAttribute("hidden", "true");
    }
    if (barraPedido) {
        barraPedido.style.display = "flex";
    }
}

async function ejecutarCambioModoSeguro() {
    window.modoOperacionMapa = "pedido";
    mostrarAvisoModoRutaPausado();
    sincronizarBarrasInferioresModo();
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        await window.sincronizarBarraInferiorMapa();
    }
    return false;
}

Object.defineProperty(window, "alternarModoRutaPedido", {
    configurable: true,
    enumerable: true,
    get() {
        return () => ejecutarCambioModoSeguro();
    },
    set() {
        // Bloqueado intencionalmente mientras el modo ruta esté pausado
    }
});

window.tienePedidoActivoEnCurso = tienePedidoActivoEnCurso;
window.esModoPedidoActivo = esModoPedidoActivo;

window.mutarEstadoParadaMapaUI = function (idParada, nuevoEstado, causalText = "") {
    mutarMarcadorPorId(idParada, nuevoEstado, causalText);
};

window.renderizarParadasEnMapaCyberpunk = function (listaParadas = []) {
    window.modoOperacionMapa = "pedido";
    sincronizarBarrasInferioresModo();
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        window.sincronizarBarraInferiorMapa();
    }
    return renderizarMarcadoresInteractivos(listaParadas, 0);
};