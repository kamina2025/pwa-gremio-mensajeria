/**
 * PROTOCOLO MACONDO - BARRA INFERIOR HUD Y CONTROL DE ESTADOS OPERATIVOS
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-barra-hud.js
 * Estado: Prioridad exclusiva a MODO PEDIDO (Shopper / Exprés Multi-parada). Modo Ruta pausado.
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../../mensajero-persistencia.js";
import { actualizarRegistroFirebase, sanitizarClaveFirebase } from "../../firebase-pool-config.js";
import {
    ESTADOS_PEDIDO_FLUJO,
    resolverTelefonoParada,
    obtenerContextoPedidoActivo,
    establecerModoForzadoManual
} from "./pedido-contexto.js";
import { inyectarEstilosYModalPedido, abrirModalModoPedido, refrescarModalModoPedido } from "./pedido-modal-ui.js";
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
        .replace(/-(INICIO|FINAL|REC|ENT|RET|RETORNO|P\d+)$/i, "")
        .toUpperCase();
}

function obtenerIdParadaExacto(p) {
    return String(p?.id || p?.idParada || p?.ssc || p?.scc || "")
        .trim()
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

function ocultarBarraRutaPausada(bloqueRuta) {
    if (!bloqueRuta) return;
    bloqueRuta.style.display = "none";
    bloqueRuta.setAttribute("hidden", "true");
    bloqueRuta.setAttribute("aria-hidden", "true");
}

function actualizarBarraProgresoRuta(porcentaje) {
    const pct = Math.min(100, Math.max(0, Math.round(Number(porcentaje) || 0)));
    const barraProgreso = document.getElementById("hud-pedido-progreso-barra");
    if (barraProgreso) {
        barraProgreso.style.width = `${pct}%`;
        barraProgreso.style.transition = "width 280ms ease";
        barraProgreso.setAttribute("aria-valuenow", String(pct));
    }
}

function aplicarEstadoStandbyBarraPedido(elTitulo, btnPrincipal, btnLlamar) {
    if (elTitulo) {
        elTitulo.textContent = "[SIN PEDIDO ACTIVO] • Esperando servicio Shopper / Exprés";
    }

    actualizarBarraProgresoRuta(0);

    document.querySelectorAll("#hud-pedido-stepper .hud-step-pill").forEach((pill) => {
        pill.classList.remove("completado", "activo");
        pill.classList.add("bloqueado");
        pill.disabled = true;
    });

    if (btnPrincipal) {
        btnPrincipal.textContent = "SIN PEDIDO ACTIVO • IR A POOL";
        btnPrincipal.classList.remove("hud-btn-shopper-pendiente");
        btnPrincipal.disabled = true;
        btnPrincipal.style.opacity = "0.6";
    }

    if (btnLlamar) {
        btnLlamar.setAttribute("href", "#");
        btnLlamar.style.opacity = "0.4";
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
            const mapContainer = document.getElementById("cyber-map-container");

            ocultarBarraRutaPausada(bloqueRuta);
            if (!bloquePedido) break;

            // Modo Ruta (bodegas) pausado: operar siempre en Modo Pedido
            window.modoOperacionMapa = "pedido";
            establecerModoForzadoManual?.("pedido");

            bloquePedido.style.display = "flex";
            if (mapContainer) {
                mapContainer.classList.add("modo-pedido-activo");
            }

            const ctx = await obtenerContextoPedidoActivo();
            const elTitulo = document.getElementById("hud-pedido-titulo-estado");
            const btnPrincipal = document.getElementById("btn-hud-accion-principal");
            const btnLlamar = document.getElementById("btn-hud-llamar-activo");

            if (!ctx) {
                aplicarEstadoStandbyBarraPedido(elTitulo, btnPrincipal, btnLlamar);
                continue;
            }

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

            // --- PROGRESO REAL DE LA RUTA POR PARADAS ---
            const todasParadas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];
            const contratoBaseNorm = normalizarIdBase(ctx.contratoId);
            const paradasContrato = todasParadas.filter(
                (p) => normalizarIdBase(p.contratoId || p.id) === contratoBaseNorm
            );
            const totalParadas = paradasContrato.length || 1;
            const completadas = paradasContrato.filter((p) =>
                ["FINALIZADO", "ENTREGADO", "NOVEDAD"].includes(String(p.estado || "").toUpperCase())
            ).length;
            const porcentajeRuta = Math.round((completadas / totalParadas) * 100);

            if (elTitulo) {
                const paradaActualNum = Math.min(completadas + 1, totalParadas);
                elTitulo.textContent =
                    totalParadas > 1
                        ? `[PEDIDO ${ctx.contratoId}] • Parada ${paradaActualNum}/${totalParadas} (${porcentajeRuta}%) • ${metaActual.desc}`
                        : `[PEDIDO ${ctx.contratoId}] • ${metaActual.desc}`;
            }

            actualizarBarraProgresoRuta(porcentajeRuta);

            // --- ACTUALIZAR PÍLDORAS DEL STEPPER ---
            document.querySelectorAll("#hud-pedido-stepper .hud-step-pill").forEach((pill, idx) => {
                const completado = idx < idxSeguro;
                const activo = idx === idxSeguro;
                const bloqueado = idx > idxSeguro + 1;

                pill.classList.toggle("completado", completado);
                pill.classList.toggle("activo", activo);
                pill.classList.toggle("bloqueado", bloqueado);
                pill.disabled = bloqueado;
            });

            if (btnPrincipal) {
                btnPrincipal.disabled = false;
                btnPrincipal.style.opacity = "1";
                if (ctx.estadoMacro === "RECOGIENDO" && esShopper && resumenShopper && !resumenShopper.todoRevisado) {
                    btnPrincipal.textContent = `🛒 CHECKLIST SHOPPER (${resumenShopper.completados}/${resumenShopper.total})`;
                    btnPrincipal.classList.add("hud-btn-shopper-pendiente");
                } else {
                    btnPrincipal.textContent = metaActual.accionBtn;
                    btnPrincipal.classList.remove("hud-btn-shopper-pendiente");
                }
            }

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
    if (!ctx) {
        emitirAvisoHUD(
            "sin-pedido-llamada",
            "Sin Pedido Activo",
            "No hay un servicio en curso para realizar llamadas.",
            "info",
            2200
        );
        return false;
    }

    const esFaseRecogida = ctx.estadoMacro === "EN_RUTA" || ctx.estadoMacro === "RECOGIENDO";
    const parada = esFaseRecogida ? ctx.paradaRecogida || ctx.paradaActiva : ctx.paradaEntrega || ctx.paradaActiva;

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

            if (idxObjetivo === idxActual) {
                if (nuevoEstadoObjetivo === "FINALIZAR_PEDIDO" || (nuevoEstadoObjetivo === "RECOGIENDO" && esShopper)) {
                    await abrirModalEnriquecido();
                } else {
                    await refrescarModalEnriquecido();
                }
                return true;
            }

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

        const paradaDestinoObjetivo = ctx.paradaEntrega || ctx.paradaActiva;
        const idRecogidaObjetivo = obtenerIdParadaExacto(ctx.paradaRecogida);
        const idEntregaObjetivo = obtenerIdParadaExacto(paradaDestinoObjetivo);

        if (
            (siguienteEstado === "RECOGIENDO" || siguienteEstado === "LLEGANDO") &&
            typeof window.validarGeocercaYNotificarPresencia === "function"
        ) {
            const paradaPunto = siguienteEstado === "RECOGIENDO" ? ctx.paradaRecogida : paradaDestinoObjetivo;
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

            const idParada = obtenerIdParadaExacto(p);
            const esRecogida = p.tipoParada === "RECOGIDA" || (idRecogidaObjetivo && idParada === idRecogidaObjetivo);
            const esEntregaObjetivo = idEntregaObjetivo && idParada === idEntregaObjetivo;

            if (siguienteEstado === "EN_RUTA") {
                return esRecogida
                    ? { ...p, estado: "EN_CAMINO", estadoMacroPedido: "EN_RUTA", ultimaActualizacion: ahora }
                    : { ...p, estadoMacroPedido: "EN_RUTA" };
            }
            if (siguienteEstado === "RECOGIENDO") {
                return esRecogida
                    ? { ...p, estado: "LLEGADO", estadoMacroPedido: "RECOGIENDO", ultimaActualizacion: ahora }
                    : { ...p, estadoMacroPedido: "RECOGIENDO" };
            }
            if (siguienteEstado === "TRASLADANDOSE") {
                if (esRecogida) {
                    return {
                        ...p,
                        estado: "FINALIZADO",
                        estadoMacroPedido: "TRASLADANDOSE",
                        ultimaActualizacion: ahora
                    };
                }
                if (esEntregaObjetivo) {
                    return {
                        ...p,
                        estado: "EN_CAMINO",
                        estadoMacroPedido: "TRASLADANDOSE",
                        ultimaActualizacion: ahora
                    };
                }
                return { ...p, estadoMacroPedido: "TRASLADANDOSE" };
            }
            if (siguienteEstado === "LLEGANDO") {
                if (esRecogida) {
                    return { ...p, estado: "FINALIZADO", estadoMacroPedido: "LLEGANDO" };
                }
                if (esEntregaObjetivo) {
                    return { ...p, estado: "LLEGADO", estadoMacroPedido: "LLEGANDO", ultimaActualizacion: ahora };
                }
                return { ...p, estadoMacroPedido: "LLEGANDO" };
            }
            if (siguienteEstado === "FINALIZAR_PEDIDO") {
                if (esRecogida) {
                    return { ...p, estado: "FINALIZADO", estadoMacroPedido: "FINALIZAR_PEDIDO" };
                }
                if (esEntregaObjetivo) {
                    return {
                        ...p,
                        estado: "LLEGADO",
                        estadoMacroPedido: "FINALIZAR_PEDIDO",
                        ultimaActualizacion: ahora
                    };
                }
                return { ...p, estadoMacroPedido: "FINALIZAR_PEDIDO" };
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
            paradaDestinoObjetivo &&
            typeof window.trazarRutaNavegacionInternaGPS === "function"
        ) {
            window.trazarRutaNavegacionInternaGPS(paradaDestinoObjetivo, true);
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
    establecerModoForzadoManual?.("pedido");
    window.modoOperacionMapa = "pedido";

    emitirAvisoHUD(
        "aviso-modo-ruta-pausado",
        "Modo Ruta Pausado",
        "El modo ruta (bodegas y negocios) está en desarrollo. Operando en modo pedido.",
        "advertencia",
        3000
    );

    await sincronizarBarraInferiorMapa();

    if (window.overlayMenuActivo && typeof window.overlayMenuActivo.reconstruirModo === "function") {
        window.overlayMenuActivo.reconstruirModo("pedido");
    }
    return false;
}

export function iniciarObservadoresBarraHUD() {
    const intentarConectar = () => {
        const bloquePedido = document.getElementById("barra-modo-pedido");
        if (bloquePedido) {
            ocultarBarraRutaPausada(document.getElementById("barra-modo-ruta"));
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