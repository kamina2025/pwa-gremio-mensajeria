/**
 * PROTOCOLO MACONDO - HUD INFERIOR Y MODAL TÁCTICO PARA MODO PEDIDO (P2P / EXPRÉS)
 * Fachada modularizada que re-exporta contexto, cierre criptográfico, modal y barra HUD.
 * Ubicación: pwa-mensajero/modulos/rutas/modo-pedido-hud.js
 */

import {
    obtenerContextoPedidoActivo,
    esModoPedidoActivo,
    obtenerModoOperativoMapa
} from "./pedido-hud/pedido-contexto.js";
import {
    procesarFotoEntregaObligatoria,
    confirmarFinalizacionConPGPYFoto
} from "./pedido-hud/pedido-cierre-crypto.js";
import {
    abrirModalModoPedido,
    cerrarModalModoPedido,
    refrescarModalModoPedido
} from "./pedido-hud/pedido-modal-ui.js";
import {
    sincronizarBarraInferiorMapa,
    ejecutarLlamadaContactoActivo,
    avanzarEstadoPedidoHUD,
    alternarModoRutaPedido,
    iniciarObservadoresBarraHUD
} from "./pedido-hud/pedido-barra-hud.js";

export {
    obtenerContextoPedidoActivo,
    esModoPedidoActivo,
    obtenerModoOperativoMapa,
    procesarFotoEntregaObligatoria,
    confirmarFinalizacionConPGPYFoto,
    abrirModalModoPedido,
    cerrarModalModoPedido,
    refrescarModalModoPedido,
    sincronizarBarraInferiorMapa,
    ejecutarLlamadaContactoActivo,
    avanzarEstadoPedidoHUD,
    alternarModoRutaPedido
};

function engancharRenderMapa() {
    if (typeof window.actualizarPuntosEnMapa === "function" && !window.actualizarPuntosEnMapa.__hudHooked) {
        const fnOriginal = window.actualizarPuntosEnMapa;
        const wrapped = function (...args) {
            const res = fnOriginal.apply(this, args);
            sincronizarBarraInferiorMapa();
            return res;
        };
        wrapped.__hudHooked = true;
        window.actualizarPuntosEnMapa = wrapped;
    }
}

function inicializarCicloVidaHUD() {
    iniciarObservadoresBarraHUD();
    engancharRenderMapa();
    sincronizarBarraInferiorMapa();
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        esModoPedidoActivo,
        obtenerModoOperativoMapa,
        obtenerContextoPedidoActivo,
        ejecutarLlamadaContactoActivo,
        avanzarEstadoPedidoHUD,
        sincronizarBarraInferiorMapa,
        abrirModalModoPedido,
        cerrarModalModoPedido,
        refrescarModalModoPedido,
        alternarModoRutaPedido,
        procesarFotoEntregaObligatoria,
        confirmarFinalizacionConPGPYFoto
    });

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", inicializarCicloVidaHUD, { once: true });
    } else {
        inicializarCicloVidaHUD();
    }

    document.addEventListener("modulosCargados", () => {
        engancharRenderMapa();
        setTimeout(sincronizarBarraInferiorMapa, 150);
    });

    document.addEventListener("macondo:ruta-actualizada", () => {
        sincronizarBarraInferiorMapa();
    });

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            sincronizarBarraInferiorMapa();
        }
    });
}