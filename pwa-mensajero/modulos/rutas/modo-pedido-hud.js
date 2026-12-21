/**
 * PROTOCOLO MACONDO - HUD INFERIOR Y MODAL TÁCTICO PARA MODO PEDIDO (P2P / EXPRÉS / SHOPPER)
 * Integra difusión dual de foto de entrega y generación/difusión de Acta centralizada en modulos/planilla/.
 * Ubicación: pwa-mensajero/modulos/rutas/modo-pedido-hud.js
 */

import {
    ESTADOS_PEDIDO_FLUJO,
    obtenerContextoPedidoActivo,
    esModoPedidoActivo,
    obtenerModoOperativoMapa
} from "./pedido-hud/pedido-contexto.js";
import {
    procesarFotoEntregaObligatoria,
    confirmarFinalizacionConPGPYFoto as confirmarCierreBase
} from "./pedido-hud/pedido-cierre-crypto.js";
import {
    abrirModalModoPedido as abrirModalBase,
    cerrarModalModoPedido,
    refrescarModalModoPedido as refrescarModalBase
} from "./pedido-hud/pedido-modal-ui.js";
import {
    sincronizarBarraInferiorMapa as sincronizarBarraBase,
    ejecutarLlamadaContactoActivo,
    avanzarEstadoPedidoHUD as avanzarEstadoBase,
    alternarModoRutaPedido,
    iniciarObservadoresBarraHUD
} from "./pedido-hud/pedido-barra-hud.js";
import {
    esPedidoConChecklistShopper,
    obtenerTareasShopperNormalizadas,
    resumirChecklistShopper,
    renderizarChecklistShopperOrigenHTML,
    renderizarResumenShopperDestinoHTML,
    sincronizarReporteShopperConCliente
} from "./shopper-checklist-origen.js";
import {
    asegurarEvidenciaRecogidaYDifundir
} from "./evidencias-recogida-ui.js";
import {
    construirActaSegunTipo,
    difundirYGuardarActa,
    mostrarModalActaEntrega
} from "../planilla/planillas-ui.js";

const aperturasAutomaticasShopper = new Set();

function escaparHTMLSeguro(txt) {
    return String(txt ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function normalizarIdBase(contratoId) {
    return String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .toUpperCase();
}

function guardarEvidenciaEntregaLocal(contratoId, evidencia) {
    const idLimpio = normalizarIdBase(contratoId);
    if (!idLimpio || !evidencia) return;
    try {
        localStorage.setItem(`MACONDO_FOTO_ENTREGA_${idLimpio}`, JSON.stringify(evidencia));
    } catch {
        /* ignorar si se supera cuota */
    }
}

function forzarVisibilidadBarraModoPedido() {
    const barraRuta = document.getElementById("barra-modo-ruta");
    const barraPedido = document.getElementById("barra-modo-pedido");
    if (barraRuta) {
        barraRuta.style.display = "none";
        barraRuta.setAttribute("hidden", "true");
    }
    if (barraPedido) barraPedido.style.display = "flex";
}

export function mostrarModalVoucherExterno(voucher, finanzas = {}) {
    if (!voucher?.dataUrl) return;
    let overlay = document.getElementById("modal-visor-voucher-macondo");
    if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "modal-visor-voucher-macondo";
        overlay.style.cssText =
            "position:fixed; inset:0; z-index:100080; background:rgba(5,8,13,0.92); display:flex; align-items:center; justify-content:center; padding:14px;";
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) overlay.style.display = "none";
        });
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div style="max-width:440px; width:100%; background:#0d1117; border:1.5px solid #00e5ff; border-radius:12px; padding:14px; color:#e6edf3; font-family:monospace;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <strong style="color:#00e5ff;">🧾 VOUCHER DE PAGO EXTERNO</strong>
                <button type="button" onclick="document.getElementById('modal-visor-voucher-macondo').style.display='none'" style="background:none; border:1px solid #ff3366; color:#ff3366; border-radius:6px; padding:4px 10px; cursor:pointer;">✕</button>
            </div>
            <div style="font-size:0.75rem; color:#9ab; margin-bottom:8px; line-height:1.45;">
                • Canal: <strong style="color:#fff;">${escaparHTMLSeguro(finanzas.canalPagoMercancia || "Externo")}</strong><br>
                • Referencia: <strong style="color:#fff;">${escaparHTMLSeguro(voucher.referencia || "N/A")}</strong><br>
                • Sello: <span style="color:#39ff14;">${escaparHTMLSeguro(voucher.hashSha256 || "Verificado")}</span>
            </div>
            <img src="${escaparHTMLSeguro(voucher.dataUrl)}" alt="Comprobante de pago externo" style="width:100%; max-height:62vh; object-fit:contain; border-radius:8px; border:1px solid #30363d;" />
        </div>
    `;
    overlay.style.display = "flex";
}

async function inyectarPanelShopperYVoucherEnModal() {
    const body = document.getElementById("modal-tactico-pedido-body");
    if (!body) return;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) return;

    const paradaOrigen = ctx.paradaRecogida;
    const paradaDestino = ctx.paradaEntrega;
    const paradaRef = paradaOrigen || paradaDestino;
    const esShopper = esPedidoConChecklistShopper(paradaOrigen) || esPedidoConChecklistShopper(paradaDestino);
    const enEtapaOrigen = ctx.estadoMacro === "EN_RUTA" || ctx.estadoMacro === "RECOGIENDO";

    const slotShopper = document.getElementById("hud-shopper-origen-slot");
    if (slotShopper) {
        if (esShopper) {
            const pedidoShopperBase = {
                ...(paradaRef || {}),
                id: `${ctx.contratoId}-INICIO`,
                contratoId: ctx.contratoId,
                shopper: paradaOrigen?.shopper || paradaDestino?.shopper
            };
            slotShopper.innerHTML = enEtapaOrigen
                ? renderizarChecklistShopperOrigenHTML(pedidoShopperBase)
                : renderizarResumenShopperDestinoHTML(pedidoShopperBase);
        } else {
            slotShopper.innerHTML = "";
        }
    }

    document.getElementById("bloque-voucher-externo-modal")?.remove();
    const fin = paradaDestino?.finanzasExternas || paradaOrigen?.finanzasExternas || {};
    if (fin.estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE") {
        const bloqueVoucher = document.createElement("div");
        bloqueVoucher.id = "bloque-voucher-externo-modal";
        bloqueVoucher.style.cssText =
            "margin:0 0 10px 0;background:rgba(0,229,255,0.1);border:1px solid #00e5ff;border-radius:8px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;font-size:0.76rem;";
        bloqueVoucher.innerHTML = `
            <span style="color:#00e5ff;">🧾 Mercancía ya pagada (${escaparHTMLSeguro(fin.canalPagoMercancia || "Externo")})</span>
            ${fin.voucherMercancia?.dataUrl ? `<button type="button" id="btn-modal-ver-voucher" style="background:#00e5ff;color:#0d1117;border:none;border-radius:6px;padding:5px 10px;font-weight:bold;cursor:pointer;">VER VOUCHER</button>` : ""}
        `;
        if (slotShopper) slotShopper.insertAdjacentElement("afterend", bloqueVoucher);
        else body.insertBefore(bloqueVoucher, body.lastElementChild);

        const btnVerVoucher = document.getElementById("btn-modal-ver-voucher");
        if (btnVerVoucher && fin.voucherMercancia) {
            btnVerVoucher.onclick = () => mostrarModalVoucherExterno(fin.voucherMercancia, fin);
        }
    }
}

export async function abrirModalModoPedido() {
    await abrirModalBase();
    await inyectarPanelShopperYVoucherEnModal();
}

export async function refrescarModalModoPedido(...args) {
    const res = await refrescarModalBase(...args);
    await inyectarPanelShopperYVoucherEnModal();
    return res;
}

async function evaluarAperturaAutomaticaShopperEnRecogiendo(forzarReapertura = false) {
    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx || ctx.estadoMacro !== "RECOGIENDO") return false;

    const paradaShopper = ctx.paradaRecogida || ctx.paradaEntrega;
    if (!esPedidoConChecklistShopper(paradaShopper)) return false;

    const resumen = resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaShopper));
    if (resumen.todoRevisado && !forzarReapertura) return false;

    const claveApertura = `${ctx.contratoId}:RECOGIENDO`;
    if (!forzarReapertura && aperturasAutomaticasShopper.has(claveApertura)) return false;

    aperturasAutomaticasShopper.add(claveApertura);
    await abrirModalModoPedido();
    return true;
}

export async function avanzarEstadoPedidoHUD(nuevoEstadoObjetivo = null) {
    const ctx = await obtenerContextoPedidoActivo();
    if (ctx) {
        const idxActual = Math.max(0, ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro));
        const estadoDestino =
            nuevoEstadoObjetivo ||
            (idxActual < ESTADOS_PEDIDO_FLUJO.length - 1 ? ESTADOS_PEDIDO_FLUJO[idxActual + 1].id : "EJECUTAR_CIERRE");

        const saleDeRecogidaATraslado = ctx.estadoMacro === "RECOGIENDO" && estadoDestino === "TRASLADANDOSE";
        const paradaOrigen = ctx.paradaRecogida || ctx.paradaEntrega;

        if (saleDeRecogidaATraslado) {
            if (esPedidoConChecklistShopper(paradaOrigen)) {
                const resumen = resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaOrigen));
                if (!resumen.todoRevisado) {
                    alert(
                        `🛒 CHECKLIST SHOPPER INCOMPLETO:\n\nAún tienes ${resumen.pendientes} artículo(s) sin verificar.\nMarca cada ítem antes de salir del origen.`
                    );
                    await abrirModalModoPedido();
                    return false;
                }
                await sincronizarReporteShopperConCliente(ctx.contratoId, false);
            }

            const tieneEvidencia = await asegurarEvidenciaRecogidaYDifundir(paradaOrigen, ctx.contratoId);
            if (!tieneEvidencia) return false;
        }

        const res = await avanzarEstadoBase(nuevoEstadoObjetivo);
        if (estadoDestino === "RECOGIENDO" && esPedidoConChecklistShopper(paradaOrigen)) {
            await evaluarAperturaAutomaticaShopperEnRecogiendo(true);
        } else {
            await refrescarModalModoPedido();
        }
        return res;
    }

    const res = await avanzarEstadoBase(nuevoEstadoObjetivo);
    await refrescarModalModoPedido();
    return res;
}

export async function sincronizarBarraInferiorMapa(...args) {
    const res = await sincronizarBarraBase(...args);
    forzarVisibilidadBarraModoPedido();

    const ctx = await obtenerContextoPedidoActivo();
    const elTitulo = document.getElementById("hud-pedido-titulo-estado");
    const paradaInfo = ctx?.paradaRecogida || ctx?.paradaEntrega;

    if (elTitulo && paradaInfo) {
        const etiquetas = [];
        if (esPedidoConChecklistShopper(paradaInfo)) {
            const resumen = resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaInfo));
            etiquetas.push(`🛒 SHOPPER (${resumen.completados}/${resumen.total})`);
        }
        const metodoPago = String(
            ctx?.paradaEntrega?.finanzasExternas?.metodoPagoMensajero ||
                paradaInfo.finanzasExternas?.metodoPagoMensajero ||
                ""
        ).toUpperCase();
        if (metodoPago === "TRANSFERENCIA_AL_ENTREGAR") {
            etiquetas.push("💳 COBRO TRANSFERENCIA");
        }
        if (
            etiquetas.length > 0 &&
            !elTitulo.textContent.includes("🛒 SHOPPER") &&
            !elTitulo.textContent.includes("💳 COBRO")
        ) {
            elTitulo.textContent = `${elTitulo.textContent} · ${etiquetas.join(" · ")}`;
        }
    }

    await evaluarAperturaAutomaticaShopperEnRecogiendo(false);
    return res;
}

export async function confirmarFinalizacionConPGPYFoto(...args) {
    const ctxPrevio = await obtenerContextoPedidoActivo();
    const evidenciaRecogida = ctxPrevio?.paradaRecogida?.evidenciaRecogida || null;

    // 1. Validar token y ejecutar cierre criptográfico PRIMERO (evita duplicar actas si el token falla)
    const res = await confirmarCierreBase(...args);
    if (!res) return res;

    // 2. Extraer evidencia y MCN definitivos retornados por confirmarCierreBase
    const cierreInfoRes = res && typeof res === "object" ? res : null;
    const evidenciaFinal =
        cierreInfoRes?.evidenciaEntrega ||
        cierreInfoRes?.testigoOpticoEntrega ||
        ctxPrevio?.paradaEntrega?.evidenciaEntrega ||
        ctxPrevio?.paradaEntrega?.testigoOpticoEntrega ||
        null;

    if (ctxPrevio?.contratoId && evidenciaFinal) {
        guardarEvidenciaEntregaLocal(ctxPrevio.contratoId, evidenciaFinal);
        if (typeof window.MacondoP2PChatUI?.difundirEvidenciaATodos === "function") {
            window.MacondoP2PChatUI.difundirEvidenciaATodos(
                ctxPrevio.contratoId,
                `📸 Evidencia de entrega final verificada en destino (${ctxPrevio.contratoId}).`,
                evidenciaFinal
            );
        }
    }

    const receptorCodigoFinal =
        cierreInfoRes?.receptorCodigoMcn ||
        cierreInfoRes?.handshakePgp?.receptor_codigo ||
        cierreInfoRes?.confirmadoPor?.codigoMcn ||
        ctxPrevio?.paradaEntrega?.handshakePgp?.receptor_codigo ||
        ctxPrevio?.paradaEntrega?.receptorCodigoMcn ||
        ctxPrevio?.paradaEntrega?.destinatarioCodigoMcn ||
        "";

    // 3. Construir, guardar, difundir y mostrar UNA ÚNICA Acta definitiva
    try {
        const actaGenerada = construirActaSegunTipo({
            ctx: ctxPrevio,
            evidenciaRecogida,
            evidenciaEntrega: evidenciaFinal,
            cierreInfo: {
                ...(cierreInfoRes || {}),
                evidenciaEntrega: evidenciaFinal,
                receptorCodigoMcn: receptorCodigoFinal
            }
        });
        await difundirYGuardarActa(actaGenerada);
        mostrarModalActaEntrega(actaGenerada);
    } catch (err) {
        console.warn("⚠️ [ACTA_ENTREGA]: Error generando/mostrando acta definitiva:", err);
    }

    // 4. Cerrar subcanales WebRTC del contrato para evitar reconexiones con HTTP 401 tras DELETE en Firebase
    if (ctxPrevio?.contratoId) {
        setTimeout(() => {
            window.MacondoP2PEvidencia?.cerrarCanalesDeContrato?.(ctxPrevio.contratoId, false);
        }, 400);
    }

    // 5. Respaldo de arista WoT si liquidarEntregaEnAsfalto no existiera
    if (
        typeof window.liquidarEntregaEnAsfalto !== "function" &&
        typeof window.MacondoWoTKeyserver?.publicarAristaFirmada === "function"
    ) {
        const parada = ctxPrevio?.paradaRecogida || ctxPrevio?.paradaEntrega || {};
        const destinoCodigo = String(
            parada.emisorCodigoMcn || parada.handshakePgp?.emisor_codigo || receptorCodigoFinal || ""
        )
            .trim()
            .toUpperCase();

        if (destinoCodigo.startsWith("MCN-")) {
            await window.MacondoWoTKeyserver
                .publicarAristaFirmada({
                    destinoCodigo,
                    tipo: "SERVICIO_LIMPIO",
                    referenciaId: String(ctxPrevio?.contratoId || ""),
                    nota: "Entrega completada desde HUD táctico pwa-mensajero"
                })
                .catch(() => null);
        }
    }

    return res;
}

export {
    obtenerContextoPedidoActivo,
    esModoPedidoActivo,
    obtenerModoOperativoMapa,
    procesarFotoEntregaObligatoria,
    cerrarModalModoPedido,
    ejecutarLlamadaContactoActivo,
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
    forzarVisibilidadBarraModoPedido();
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
        confirmarFinalizacionConPGPYFoto,
        mostrarModalVoucherExterno
    });

    if (!window.__HUD_MODO_PEDIDO_INIT__) {
        window.__HUD_MODO_PEDIDO_INIT__ = true;

        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", inicializarCicloVidaHUD, { once: true });
        } else {
            inicializarCicloVidaHUD();
        }

        document.addEventListener("modulosCargados", () => {
            engancharRenderMapa();
            setTimeout(sincronizarBarraInferiorMapa, 150);
        });

        document.addEventListener("macondo:etapa-recogiendo", () => {
            setTimeout(() => {
                evaluarAperturaAutomaticaShopperEnRecogiendo(true);
            }, 120);
        });

        document.addEventListener("macondo:ruta-actualizada", () => {
            sincronizarBarraInferiorMapa();
            const modal = document.getElementById("modal-tactico-pedido");
            if (modal && modal.style.display === "flex") {
                refrescarModalModoPedido();
            }
        });

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                sincronizarBarraInferiorMapa();
            }
        });
    }
}