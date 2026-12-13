/**
 * PROTOCOLO MACONDO - CONTROLADOR DE LA VISTA MAPA (LEAFLET / OSM / GOOGLE MAPS)
 * Ubicación: pwa-mensajero/modulos/mapa/mapa-controlador.js
 */

import { mutarMarcadorPorId, renderizarMarcadoresInteractivos } from "./mapa-marcadores.js";

window.marcadoresParadasMap = window.marcadoresParadasMap || new Map();
window.modoOperacionMapa = window.modoOperacionMapa || "ruta";

// Nota: FINALIZAR_PEDIDO NO es terminal; es la etapa activa de validación PGP + Foto antes del cierre.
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

export function esModoPedidoActivo() {
    const hayPedido = tienePedidoActivoEnCurso();
    if (!hayPedido) return false;
    return String(window.modoOperacionMapa || "pedido").toLowerCase() === "pedido";
}

function mostrarAvisoServicioEsPedido() {
    const mensaje = "El servicio actual es un pedido, no una ruta. Termina el servicio actual para pasar a modo ruta.";
    const idToast = "aviso-bloqueo-modo-ruta";

    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso({
            id: idToast,
            titulo: "Servicio de Pedido en Curso",
            mensaje,
            estado: "advertencia",
            progreso: 100
        });
        window.cerrarAvisoProceso?.(idToast, 4200);
    }

    const banner = document.getElementById("aviso-bloqueo-modo-ruta");
    if (banner) {
        banner.textContent = `⚠️ ${mensaje}`;
        banner.style.display = "block";
        clearTimeout(window.__timerBannerBloqueoRuta);
        window.__timerBannerBloqueoRuta = setTimeout(() => {
            banner.style.display = "none";
        }, 4200);
    }
}

function sincronizarBarrasInferioresModo(modoDestino) {
    const barraRuta = document.getElementById("barra-modo-ruta");
    const barraPedido = document.getElementById("barra-modo-pedido");
    const btnCambiarAPedido = document.getElementById("btn-cambiar-a-modo-pedido");
    const hayPedido = tienePedidoActivoEnCurso();

    if (!barraRuta || !barraPedido) return;

    const mostrarPedido = modoDestino === "pedido" && hayPedido;

    if (mostrarPedido) {
        barraRuta.style.display = "none";
        barraPedido.style.display = "flex";
    } else {
        barraPedido.style.display = "none";
        barraRuta.style.display = "flex";
        if (btnCambiarAPedido) {
            btnCambiarAPedido.style.display = hayPedido ? "inline-flex" : "none";
        }
    }
}

async function ejecutarCambioModoSeguro(handlerOriginal, args = []) {
    const barraPedido = document.getElementById("barra-modo-pedido");
    const estaEnBarraPedido =
        barraPedido && getComputedStyle(barraPedido).display !== "none";

    const modoSolicitado =
        typeof args[0] === "string"
            ? args[0].toLowerCase()
            : estaEnBarraPedido
            ? "ruta"
            : "pedido";

    // Bloquear paso a RUTA si hay un PEDIDO activo sin terminar
    if (modoSolicitado === "ruta" && tienePedidoActivoEnCurso()) {
        mostrarAvisoServicioEsPedido();
        window.modoOperacionMapa = "pedido";
        sincronizarBarrasInferioresModo("pedido");
        if (typeof window.sincronizarBarraInferiorMapa === "function") {
            await window.sincronizarBarraInferiorMapa();
        }
        return false;
    }

    // Cerrar el menú orbital actual y reconstruirlo para el nuevo modo
    if (window.overlayMenuActivo) {
        if (typeof window.overlayMenuActivo.cerrar === "function") {
            window.overlayMenuActivo.cerrar();
        }
        if (typeof window.overlayMenuActivo.reconstruirModo === "function") {
            window.overlayMenuActivo.reconstruirModo(modoSolicitado);
        }
    }

    window.modoOperacionMapa = modoSolicitado;

    if (typeof handlerOriginal === "function") {
        await handlerOriginal(...args);
    }

    sincronizarBarrasInferioresModo(modoSolicitado);
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        await window.sincronizarBarraInferiorMapa();
    }
    return true;
}

// Interceptar window.alternarModoRutaPedido tanto si ya existe como si se define después
let _fnAlternarModoBase =
    typeof window.alternarModoRutaPedido === "function" ? window.alternarModoRutaPedido : null;

Object.defineProperty(window, "alternarModoRutaPedido", {
    configurable: true,
    enumerable: true,
    get() {
        return (...args) => ejecutarCambioModoSeguro(_fnAlternarModoBase, args);
    },
    set(nuevaFn) {
        if (typeof nuevaFn === "function") {
            _fnAlternarModoBase = nuevaFn;
        }
    }
});

window.tienePedidoActivoEnCurso = tienePedidoActivoEnCurso;
window.esModoPedidoActivo = esModoPedidoActivo;

window.mutarEstadoParadaMapaUI = function (idParada, nuevoEstado, causalText = "") {
    mutarMarcadorPorId(idParada, nuevoEstado, causalText);
};

window.renderizarParadasEnMapaCyberpunk = function (listaParadas = []) {
    window.modoOperacionMapa = tienePedidoActivoEnCurso() ? "pedido" : "ruta";
    sincronizarBarrasInferioresModo(window.modoOperacionMapa);
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        window.sincronizarBarraInferiorMapa();
    }
    return renderizarMarcadoresInteractivos(listaParadas, 0);
};