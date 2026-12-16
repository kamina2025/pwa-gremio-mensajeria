/**
 * PROTOCOLO MACONDO - BARRA INFERIOR HUD Y CONTROL DE ESTADOS OPERATIVOS
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-barra-hud.js
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { actualizarRegistroFirebase, sanitizarClaveFirebase } from "../../firebase-pool-config.js";
import {
    ESTADOS_PEDIDO_FLUJO,
    resolverTelefonoParada,
    obtenerContextoPedidoActivo,
    esModoPedidoActivo,
    obtenerModoOperativoMapa,
    establecerModoForzadoManual
} from "./pedido-contexto.js";
import {
    inyectarEstilosYModalPedido,
    abrirModalModoPedido,
    refrescarModalModoPedido
} from "./pedido-modal-ui.js";
import { confirmarFinalizacionConPGPYFoto } from "./pedido-cierre-crypto.js";
import {
    esPedidoConChecklistShopper,
    obtenerTareasShopperNormalizadas,
    resumirChecklistShopper
} from "../shopper-checklist-origen.js";

let sincronizandoHUD = false;
let pendienteResincronizarHUD = false;
let transicionandoEstadoHUD = false;

function normalizarIdBase(valor) {
    return String(valor || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
}

function emitirAvisoHUD(id, titulo, mensaje, estado = "advertencia", duracionMs = 2500) {
    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso({
            id,
            titulo,
            mensaje,
            estado,
            progreso: 100
        });
        window.cerrarAvisoProceso?.(id, duracionMs);
    }
}

export async function sincronizarBarraInferiorMapa() {
    if (sincronizandoHUD) {
        pendienteResincronizarHUD = true;
        return;
    }
    sincronizandoHUD = true;

    try {
        do {
            pendienteResincronizarHUD = false;
            inyectarEstilosYModalPedido();

            const bloqueRuta = document.getElementById("barra-modo-ruta");
            const bloquePedido = document.getElementById("barra-modo-pedido");
            const btnVolverPedido = document.getElementById("btn-cambiar-a-modo-pedido");
            const mapContainer = document.getElementById("cyber-map-container");

            if (!bloqueRuta || !bloquePedido) break;

            const ctx = await obtenerContextoPedidoActivo();
            const hayPedido = Boolean(ctx);
            const mostrarPedido = hayPedido && esModoPedidoActivo();

            window.modoOperacionMapa = mostrarPedido ? "pedido" : "ruta";

            if (mapContainer) {
                mapContainer.classList.toggle("modo-pedido-activo", mostrarPedido);
            }

            if (!mostrarPedido) {
                bloquePedido.style.display = "none";
                bloqueRuta.style.display = "flex";
                if (btnVolverPedido) {
                    btnVolverPedido.style.display = hayPedido ? "inline-flex" : "none";
                }
                continue;
            }

            bloqueRuta.style.display = "none";
            bloquePedido.style.display = "flex";

            const idxActual = ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro);
            const idxSeguro = idxActual >= 0 ? idxActual : 0;
            const metaActual = ESTADOS_PEDIDO_FLUJO[idxSeguro];
            const esFaseRecogida = ctx.estadoMacro === "EN_RUTA" || ctx.estadoMacro === "RECOGIENDO";
            const paradaTarget = esFaseRecogida
                ? ctx.paradaRecogida || ctx.paradaActiva
                : ctx.paradaEntrega || ctx.paradaActiva;
            const telActivo = resolverTelefonoParada(paradaTarget, esFaseRecogida);

            const paradaShopper = ctx.paradaRecogida || ctx.paradaEntrega;
            const esShopper = esPedidoConChecklistShopper(paradaShopper);
            const resumenShopper = esShopper
                ? resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaShopper))
                : null;

            const elTitulo = document.getElementById("hud-pedido-titulo-estado");
            if (elTitulo) {
                elTitulo.textContent = `[PEDIDO ${ctx.contratoId}] • ${metaActual.desc}`;
            }

            document.querySelectorAll("#hud-pedido-stepper .hud-step-pill").forEach((pill, idx) => {
                pill.classList.toggle("completado", idx < idxSeguro);
                pill.classList.toggle("activo", idx === idxSeguro);
                pill.classList.toggle("bloqueado", idx > idxSeguro + 1);
            });

            const btnPrincipal = document.getElementById("btn-hud-accion-principal");
            if (btnPrincipal) {
                if (ctx.estadoMacro === "RECOGIENDO" && esShopper && resumenShopper && !resumenShopper.todoRevisado) {
                    btnPrincipal.textContent = `🛒 CHECKLIST SHOPPER (${resumenShopper.completados}/${resumenShopper.total})`;
                    btnPrincipal.classList.add("hud-btn-shopper-pendiente");
                } else {
                    btnPrincipal.textContent = metaActual.accionBtn;
                    btnPrincipal.classList.remove("hud-btn-shopper-pendiente");
                }
            }

            const btnLlamar = document.getElementById("btn-hud-llamar-activo");
            if (btnLlamar) {
                btnLlamar.setAttribute("href", telActivo ? `tel:${telActivo}` : "#");
                btnLlamar.style.opacity = telActivo ? "1" : "0.45";
            }
        } while (pendienteResincronizarHUD);
    } finally {
        sincronizandoHUD = false;
    }
}

export async function ejecutarLlamadaContactoActivo(event) {
    if (event) event.preventDefault();

    const ctx = await obtenerContextoPedidoActivo();
    const esFaseRecogida = ctx?.estadoMacro === "EN_RUTA" || ctx?.estadoMacro === "RECOGIENDO";
    const parada = esFaseRecogida
        ? ctx?.paradaRecogida || ctx?.paradaActiva
        : ctx?.paradaEntrega || ctx?.paradaActiva;

    const telLimpio = resolverTelefonoParada(parada, esFaseRecogida);
    if (!telLimpio) {
        emitirAvisoHUD(
            "sin-telefono-contacto",
            "Sin Teléfono",
            "Este contacto no tiene un número telefónico registrado.",
            "advertencia",
            2500
        );
        return false;
    }

    const btn = document.getElementById("btn-hud-llamar-activo");
    if (btn) btn.setAttribute("href", `tel:${telLimpio}`);

    if (typeof window.registrarIntentoLlamada === "function") {
        window.registrarIntentoLlamada();
    }

    window.location.href = `tel:${telLimpio}`;
    return false;
}

export async function avanzarEstadoPedidoHUD(nuevoEstadoObjetivo = null) {
    if (transicionandoEstadoHUD) return false;
    transicionandoEstadoHUD = true;

    try {
        const ctx = await obtenerContextoPedidoActivo();
        if (!ctx) return false;

        const idxActual = Math.max(
            0,
            ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro)
        );

        const paradaShopper = ctx.paradaRecogida || ctx.paradaEntrega;
        const esShopper = esPedidoConChecklistShopper(paradaShopper);
        const abrirModalEnriquecido = window.abrirModalModoPedido || abrirModalModoPedido;
        const refrescarModalEnriquecido = window.refrescarModalModoPedido || refrescarModalModoPedido;

        // Si ya está en RECOGIENDO con checklist Shopper pendiente y toca el botón principal de la barra sin especificar paso
        if (!nuevoEstadoObjetivo && ctx.estadoMacro === "RECOGIENDO" && esShopper) {
            const resumen = resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaShopper));
            if (!resumen.todoRevisado) {
                await abrirModalEnriquecido();
                return false;
            }
        }

        let siguienteEstado;
        if (nuevoEstadoObjetivo) {
            const idxObjetivo = ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === nuevoEstadoObjetivo);
            if (idxObjetivo < 0) return false;

            // Etapa ya activa: operación idempotente (abre/refresca modal sin revalidar geocerca ni reescribir BD)
            if (idxObjetivo === idxActual) {
                if (nuevoEstadoObjetivo === "FINALIZAR_PEDIDO" || (nuevoEstadoObjetivo === "RECOGIENDO" && esShopper)) {
                    await abrirModalEnriquecido();
                } else {
                    await refrescarModalEnriquecido();
                }
                return true;
            }

            // Evita retroceso accidental sobre etapas ya cerradas
            if (idxObjetivo < idxActual) {
                emitirAvisoHUD(
                    "etapa-ya-completada-hud",
                    "Etapa Completada",
                    `La fase "${ESTADOS_PEDIDO_FLUJO[idxObjetivo].label}" ya fue cerrada en este contrato.`,
                    "info",
                    2200
                );
                return false;
            }

            if (idxObjetivo > idxActual + 1) {
                emitirAvisoHUD(
                    "paso-secuencial-hud",
                    "Secuencia Operativa",
                    `Completa primero "${ESTADOS_PEDIDO_FLUJO[idxActual].label}" antes de avanzar a "${ESTADOS_PEDIDO_FLUJO[idxObjetivo].label}".`,
                    "advertencia",
                    2500
                );
                return false;
            }
            siguienteEstado = nuevoEstadoObjetivo;
        } else {
            siguienteEstado =
                idxActual < ESTADOS_PEDIDO_FLUJO.length - 1
                    ? ESTADOS_PEDIDO_FLUJO[idxActual + 1].id
                    : "EJECUTAR_CIERRE";
        }

        if (
            (siguienteEstado === "RECOGIENDO" || siguienteEstado === "LLEGANDO") &&
            typeof window.validarGeocercaYNotificarPresencia === "function"
        ) {
            const paradaPunto = siguienteEstado === "RECOGIENDO" ? ctx.paradaRecogida : ctx.paradaEntrega;
            const checkPresencia = await window.validarGeocercaYNotificarPresencia(paradaPunto, siguienteEstado);
            if (!checkPresencia?.ok) return false;
        }

        if (siguienteEstado === "EJECUTAR_CIERRE") {
            const modal = document.getElementById("modal-tactico-pedido");
            const modalAbierto = modal && modal.style.display === "flex";
            if (!modalAbierto) {
                await abrirModalEnriquecido();
                return true;
            }
            return await confirmarFinalizacionConPGPYFoto();
        }

        if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
            navigator.vibrate(30);
        }

        const paradas = await obtenerParadasGuardadas();
        const ahora = new Date().toISOString();
        const contratoBaseNorm = normalizarIdBase(ctx.contratoId);

        const actualizadas = paradas.map((p) => {
            const base = normalizarIdBase(p.contratoId || p.id);
            if (base !== contratoBaseNorm) return p;

            if (siguienteEstado === "EN_RUTA") {
                return p.tipoParada === "RECOGIDA"
                    ? { ...p, estado: "EN_CAMINO", estadoMacroPedido: "EN_RUTA", ultimaActualizacion: ahora }
                    : { ...p, estadoMacroPedido: "EN_RUTA" };
            }
            if (siguienteEstado === "RECOGIENDO") {
                return p.tipoParada === "RECOGIDA"
                    ? { ...p, estado: "LLEGADO", estadoMacroPedido: "RECOGIENDO", ultimaActualizacion: ahora }
                    : { ...p, estadoMacroPedido: "RECOGIENDO" };
            }
            if (siguienteEstado === "TRASLADANDOSE") {
                if (p.tipoParada === "RECOGIDA") {
                    return { ...p, estado: "FINALIZADO", estadoMacroPedido: "TRASLADANDOSE", ultimaActualizacion: ahora };
                }
                return { ...p, estado: "EN_CAMINO", estadoMacroPedido: "TRASLADANDOSE", ultimaActualizacion: ahora };
            }
            if (siguienteEstado === "LLEGANDO") {
                if (p.tipoParada === "RECOGIDA") {
                    return { ...p, estado: "FINALIZADO", estadoMacroPedido: "LLEGANDO" };
                }
                return { ...p, estado: "LLEGADO", estadoMacroPedido: "LLEGANDO", ultimaActualizacion: ahora };
            }
            if (siguienteEstado === "FINALIZAR_PEDIDO") {
                if (p.tipoParada === "RECOGIDA") {
                    return { ...p, estado: "FINALIZADO", estadoMacroPedido: "FINALIZAR_PEDIDO" };
                }
                return { ...p, estado: "LLEGADO", estadoMacroPedido: "FINALIZAR_PEDIDO", ultimaActualizacion: ahora };
            }
            return p;
        });

        await guardarRutaZonificada(actualizadas);
        window.__CACHE_PARADAS_MACONDO__ = actualizadas;

        try {
            const claveFb = sanitizarClaveFirebase(ctx.contratoId);
            await actualizarRegistroFirebase("transito_pedidos", claveFb, {
                estadoOperativo: siguienteEstado,
                ultimaActualizacion: ahora
            });
        } catch (err) {
            console.warn("⚠️ [MODO_PEDIDO_SYNC]: Estado guardado offline:", err);
        }

        if (
            siguienteEstado === "TRASLADANDOSE" &&
            ctx.paradaEntrega &&
            typeof window.trazarRutaNavegacionInternaGPS === "function"
        ) {
            window.trazarRutaNavegacionInternaGPS(ctx.paradaEntrega, true);
        }

        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI();
        }
        await sincronizarBarraInferiorMapa();

        if (siguienteEstado === "FINALIZAR_PEDIDO" || (siguienteEstado === "RECOGIENDO" && esShopper)) {
            await abrirModalEnriquecido();
        } else {
            await refrescarModalEnriquecido();
        }

        return true;
    } finally {
        transicionandoEstadoHUD = false;
    }
}

export async function alternarModoRutaPedido() {
    establecerModoForzadoManual(esModoPedidoActivo() ? "ruta" : "pedido");
    const nuevoModo = obtenerModoOperativoMapa();

    await sincronizarBarraInferiorMapa();

    if (window.overlayMenuActivo && typeof window.overlayMenuActivo.reconstruirModo === "function") {
        window.overlayMenuActivo.reconstruirModo(nuevoModo);
    }
}

export function iniciarObservadoresBarraHUD() {
    const intentarConectar = () => {
        const bloqueRuta = document.getElementById("barra-modo-ruta");
        const bloquePedido = document.getElementById("barra-modo-pedido");
        if (bloqueRuta && bloquePedido) {
            sincronizarBarraInferiorMapa();
            return true;
        }
        return false;
    };

    if (!intentarConectar()) {
        const observador = new MutationObserver(() => {
            if (intentarConectar()) {
                observador.disconnect();
            }
        });
        observador.observe(document.body, { childList: true, subtree: true });
    }
}