/**
 * PROTOCOLO MACONDO - INTERFAZ DEL MODAL TÁCTICO DE MODO PEDIDO
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-modal-ui.js
 */

import {
    ESTADOS_PEDIDO_FLUJO,
    escaparHTML,
    resolverTelefonoParada,
    obtenerContextoPedidoActivo,
    esParadaRetorno,
    esParadaDestinoFinal,
    esParadaIntermedia
} from "./pedido-contexto.js";
import { obtenerEvidenciaContrato } from "./pedido-cierre-crypto.js";
import {
    esPedidoConChecklistShopper,
    obtenerTareasShopperNormalizadas,
    resumirChecklistShopper
} from "../shopper-checklist-origen.js";

function esDataUrlImagenValida(url) {
    return typeof url === "string" && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

function obtenerIdParadaModal(parada) {
    return String(parada?.idParada || parada?.id || parada?.ssc || parada?.scc || "")
        .trim()
        .toUpperCase();
}

export function contratoRequiereCandadoTransferencia(ctx) {
    const entrega = ctx?.paradaEntrega || {};
    const recogida = ctx?.paradaRecogida || {};
    const metodo = String(
        entrega.finanzasExternas?.metodoPagoMensajero ||
            entrega.metodoPago ||
            recogida.finanzasExternas?.metodoPagoMensajero ||
            recogida.metodoPago ||
            ""
    ).toUpperCase();

    return (
        metodo === "TRANSFERENCIA_AL_ENTREGAR" ||
        Boolean(entrega.finanzasExternas?.alertaAntifraudeMensajero) ||
        Boolean(recogida.finanzasExternas?.alertaAntifraudeMensajero)
    );
}

export function inyectarEstilosYModalPedido() {
    if (document.getElementById("hud-modo-pedido-styles")) return;

    const style = document.createElement("style");
    style.id = "hud-modo-pedido-styles";
    style.textContent = `
        @keyframes hudFadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
        }
        @keyframes hudSlideUp {
            from { opacity: 0; transform: translateY(26px) scale(0.985); }
            to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes hudPulseAmber {
            0%, 100% { box-shadow: 0 0 0 0 rgba(255, 179, 0, 0.45); }
            50% { box-shadow: 0 0 14px 2px rgba(255, 179, 0, 0.35); }
        }
        .hud-btn-shopper-pendiente {
            border-color: #ffb300 !important;
            color: #ffb300 !important;
            animation: hudPulseAmber 2s infinite;
        }
        .hud-step-pill {
            background: #131922;
            border: 1px solid #2a3444;
            color: #6c7a89;
            border-radius: 6px;
            padding: 4px 2px;
            font-family: 'Fira Code', monospace;
            font-size: 0.6rem;
            text-align: center;
            cursor: pointer;
            line-height: 1.15;
            touch-action: manipulation;
            transition: all 0.18s ease;
        }
        .hud-step-pill.completado {
            border-color: rgba(57, 255, 20, 0.45);
            color: #39ff14;
            background: rgba(57, 255, 20, 0.08);
        }
        .hud-step-pill.activo {
            border-color: var(--neon-cyan, #00e5ff);
            color: #0d1117;
            background: var(--neon-cyan, #00e5ff);
            font-weight: bold;
            box-shadow: 0 0 10px rgba(0, 229, 255, 0.5);
        }
        .hud-step-pill.bloqueado {
            opacity: 0.45;
            cursor: not-allowed;
        }
        #modal-tactico-pedido {
            display: none;
            position: fixed;
            inset: 0;
            z-index: 100000;
            background: rgba(4, 7, 12, 0.88);
            backdrop-filter: blur(6px);
            -webkit-backdrop-filter: blur(6px);
            align-items: flex-end;
            justify-content: center;
            padding: 10px;
            animation: hudFadeIn 0.18s ease-out;
        }
        .modal-pedido-card {
            width: 100%;
            max-width: 520px;
            background: linear-gradient(180deg, #0f1520 0%, #090d14 100%);
            border: 1.5px solid var(--neon-cyan, #00e5ff);
            border-radius: 16px 16px 12px 12px;
            padding: 14px;
            color: #e6edf3;
            font-family: 'Fira Code', monospace;
            box-shadow: 0 -6px 32px rgba(0, 229, 255, 0.22);
            max-height: 91vh;
            overflow-y: auto;
            overscroll-behavior: contain;
            animation: hudSlideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .modal-pedido-card::-webkit-scrollbar {
            width: 5px;
        }
        .modal-pedido-card::-webkit-scrollbar-thumb {
            background: #263244;
            border-radius: 999px;
        }
        .hud-sheet-handle {
            width: 38px;
            height: 4px;
            background: #2b384b;
            border-radius: 999px;
            margin: 0 auto 10px auto;
        }
        .hud-ruta-card {
            background: rgba(18, 25, 36, 0.92);
            border: 1px solid #263347;
            border-radius: 10px;
            padding: 10px 12px;
            font-size: 0.77rem;
            margin-bottom: 10px;
            line-height: 1.45;
        }
        .hud-timeline-btn {
            width: 100%;
            text-align: left;
            padding: 9px 11px;
            margin-bottom: 6px;
            border-radius: 9px;
            color: #fff;
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 8px;
            transition: transform 0.12s ease, background 0.18s ease, border-color 0.18s ease;
            touch-action: manipulation;
        }
        .hud-timeline-btn:not(:disabled):active {
            transform: scale(0.985);
        }
        .cierre-pgp-box {
            background: #0a1018;
            border: 1.5px solid #39ff14;
            border-radius: 10px;
            padding: 12px;
            margin-bottom: 12px;
        }
        .alerta-antifraude-box {
            background: rgba(255, 179, 0, 0.1);
            border: 1.5px solid #ffb300;
            border-radius: 8px;
            padding: 10px;
            margin-bottom: 10px;
        }
        .input-token-pgp {
            width: 100%;
            box-sizing: border-box;
            background: #05080d;
            border: 1.5px solid #00e5ff;
            color: #39ff14;
            font-family: 'Fira Code', monospace;
            font-size: 1rem;
            font-weight: bold;
            letter-spacing: 1.5px;
            text-transform: uppercase;
            padding: 10px 12px;
            border-radius: 8px;
            margin-top: 6px;
        }
        .btn-camara-obligatoria {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            width: 100%;
            box-sizing: border-box;
            min-height: 44px;
            border: 1.5px dashed #ffb300;
            background: rgba(255, 179, 0, 0.08);
            color: #ffb300;
            border-radius: 8px;
            font-weight: bold;
            font-size: 0.78rem;
            cursor: pointer;
            margin-top: 6px;
        }
        .btn-camara-obligatoria.ok {
            border-style: solid;
            border-color: #39ff14;
            background: rgba(57, 255, 20, 0.1);
            color: #39ff14;
        }
    `;
    document.head.appendChild(style);

    const modal = document.createElement("div");
    modal.id = "modal-tactico-pedido";
    modal.innerHTML = `<div class="modal-pedido-card" id="modal-tactico-pedido-body"></div>`;
    modal.addEventListener("click", (e) => {
        if (e.target === modal) cerrarModalModoPedido();
    });
    document.body.appendChild(modal);
}

export async function abrirModalModoPedido() {
    inyectarEstilosYModalPedido();
    await refrescarModalModoPedido();
    const modal = document.getElementById("modal-tactico-pedido");
    if (modal) modal.style.display = "flex";
}

export function cerrarModalModoPedido() {
    const modal = document.getElementById("modal-tactico-pedido");
    if (modal) modal.style.display = "none";
}

export async function refrescarModalModoPedido() {
    const body = document.getElementById("modal-tactico-pedido-body");
    if (!body) return;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) {
        body.removeAttribute("data-parada-id");
        body.innerHTML = `<p style="text-align:center; color:#aaa;">No hay un pedido P2P activo en curso.</p>`;
        return;
    }

    const paradaObjetivo = ctx.paradaActiva || ctx.paradaEntrega || ctx.paradaRecogida;
    const idParadaActiva = obtenerIdParadaModal(paradaObjetivo);
    const idParadaPrevia = body.getAttribute("data-parada-id") || "";
    const mismaParada = Boolean(idParadaActiva && idParadaActiva === idParadaPrevia);

    // Solo conservar inputs en memoria si seguimos refrescando la misma parada
    const chkPrevioMarcado = mismaParada
        ? Boolean(document.getElementById("chk-antifraude-transferencia-ok")?.checked)
        : false;
    const tokenPrevio = mismaParada
        ? document.getElementById("input-token-pgp-cierre")?.value || ""
        : "";

    body.setAttribute("data-parada-id", idParadaActiva);

    const enRetorno = Boolean(ctx.esRetorno ?? esParadaRetorno(paradaObjetivo));
    const enDestinoFinal = Boolean(ctx.esDestinoFinal ?? esParadaDestinoFinal(paradaObjetivo));
    const enIntermedia = Boolean(ctx.esIntermedia ?? esParadaIntermedia(paradaObjetivo));

    const evidencia = obtenerEvidenciaContrato(ctx.contratoId);
    const idxActual = Math.max(
        0,
        ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro)
    );
    const metaActual = ESTADOS_PEDIDO_FLUJO[idxActual];
    const enEtapaFinal = ctx.estadoMacro === "FINALIZAR_PEDIDO";
    const requiereCandadoTransferencia = enEtapaFinal && contratoRequiereCandadoTransferencia(ctx);
    const honorario = Math.round(
        ctx.paradaEntrega?.liquidacion?.honorario_mensajero_cop ||
            ctx.paradaRecogida?.liquidacion?.honorario_mensajero_cop ||
            0
    );

    const paradaShopper = ctx.paradaRecogida || ctx.paradaEntrega;
    const esShopper = esPedidoConChecklistShopper(paradaShopper);
    const resumenShopper = esShopper
        ? resumirChecklistShopper(obtenerTareasShopperNormalizadas(paradaShopper))
        : null;
    const enEtapaOrigen = ctx.estadoMacro === "EN_RUTA" || ctx.estadoMacro === "RECOGIENDO";
    const bloqueoSalidaShopper = Boolean(
        enEtapaOrigen && esShopper && resumenShopper && !resumenShopper.todoRevisado
    );

    const telRecogidaHref = resolverTelefonoParada(ctx.paradaRecogida, true);
    const telRecogidaDisplay = escaparHTML(telRecogidaHref || ctx.paradaRecogida?.telefono || "N/A");
    const telEntregaHref = resolverTelefonoParada(ctx.paradaEntrega, enRetorno);
    const telEntregaDisplay = escaparHTML(telEntregaHref || ctx.paradaEntrega?.telefono || "N/A");

    const tieneFoto = Boolean(esDataUrlImagenValida(evidencia.fotoBase64) && evidencia.hashSha256);
    const hashCorto = tieneFoto
        ? `${evidencia.hashSha256.slice(0, 16)}...${evidencia.hashSha256.slice(-6)}`
        : "";

    const tituloTokenCierre = enRetorno
        ? "2. TOKEN DE RETORNO DEL REMITENTE (ORIGEN):"
        : enIntermedia
          ? `2. TOKEN DE CIERRE PARADA (${escaparHTML(idParadaActiva)}):`
          : "2. TOKEN DE CIERRE O FIRMA PGP DEL DESTINATARIO:";

    const ayudaTokenCierre = enRetorno
        ? "Solicita al remitente en el punto de origen el código principal del contrato (MCD-XXXXX-SIG)."
        : enIntermedia
          ? "Solicita al receptor de esta parada intermedia su código de entrega (MCD-XXXXX-SIG)."
          : "Solicita al destinatario el código de entrega visible en su app Macondo.";

    const etiquetaDestinoRuta = enRetorno
        ? "↩️ <strong style=\"color:#ffb300;\">Retorno (Origen):</strong>"
        : enIntermedia
          ? "📍 <strong style=\"color:#00e5ff;\">Parada Actual:</strong>"
          : "🏁 <strong style=\"color:#39ff14;\">Destino:</strong>";

    const badgeEtapa = enRetorno
        ? `<span style="background:rgba(255,179,0,0.16); color:#ffb300; border:1px solid #ffb300; padding:2px 7px; border-radius:999px; font-size:0.64rem;">↩️ RETORNO</span>`
        : enIntermedia
          ? `<span style="background:rgba(0,229,255,0.14); color:#00e5ff; border:1px solid #00e5ff; padding:2px 7px; border-radius:999px; font-size:0.64rem;">📍 ${escaparHTML(idParadaActiva)}</span>`
          : enDestinoFinal
            ? `<span style="background:rgba(57,255,20,0.12); color:#39ff14; border:1px solid #39ff14; padding:2px 7px; border-radius:999px; font-size:0.64rem;">🏁 FINAL</span>`
            : "";

    const candadoTransferenciaHTML = requiereCandadoTransferencia
        ? `
        <div class="alerta-antifraude-box">
            <div style="color:#ffb300; font-weight:bold; font-size:0.78rem; margin-bottom:6px;">
                ⚠️ CANDADO ANTIFRAUDE: COBRO POR TRANSFERENCIA AL ENTREGAR
            </div>
            <p style="margin:0 0 8px 0; font-size:0.71rem; color:#e6edf3; line-height:1.4;">
                No entregues el paquete ni liberes el contrato sin verificar el ingreso real de
                <strong style="color:#39ff14;">$${honorario.toLocaleString("es-CO")} COP</strong> en tu app bancaria.
            </p>
            <label style="display:flex; align-items:flex-start; gap:8px; cursor:pointer; font-size:0.74rem; color:#39ff14; font-weight:bold;">
                <input
                    type="checkbox"
                    id="chk-antifraude-transferencia-ok"
                    ${chkPrevioMarcado ? "checked" : ""}
                    style="width:18px; height:18px; margin-top:2px; accent-color:#39ff14;"
                />
                <span>Confirmo que verifiqué el ingreso real de la transferencia en mi cuenta bancaria.</span>
            </label>
        </div>
        `
        : "";

    const panelCierreObligatorioHTML = enEtapaFinal
        ? `
        <div class="cierre-pgp-box">
            <div style="color:${enRetorno ? "#ffb300" : "#39ff14"}; font-weight:bold; font-size:0.82rem; margin-bottom:8px;">
                ${enRetorno ? "↩️ CIERRE DE RETORNO Y TESTIGO ÓPTICO" : "🔐 CIERRE CRIPTOGRÁFICO Y TESTIGO ÓPTICO OBLIGATORIO"}
            </div>

            ${candadoTransferenciaHTML}

            <div style="margin-bottom:10px;">
                <label style="font-size:0.74rem; color:#ffb300; display:block;">
                    1. FOTOGRAFÍA DE ${enRetorno ? "RETORNO" : "ENTREGA"} (OBLIGATORIA):
                </label>
                <label for="input-foto-entrega-cierre" class="btn-camara-obligatoria ${tieneFoto ? "ok" : ""}">
                    ${tieneFoto ? "✅ FOTO CAPTURADA • REEMPLAZAR" : "📸 TOMAR FOTO DEL PAQUETE ENTREGADO"}
                </label>
                <input
                    type="file"
                    id="input-foto-entrega-cierre"
                    accept="image/*"
                    capture="environment"
                    style="display:none;"
                    onchange="window.procesarFotoEntregaObligatoria?.(this)"
                />
                <div id="hud-estado-foto-cierre" style="font-size:0.68rem; margin-top:4px; color:${tieneFoto ? "#39ff14" : "#9ab"}; word-break:break-all;">
                    ${tieneFoto ? `[INTEGRIDAD_OK] ${escaparHTML(hashCorto)}` : "Pendiente: se calculará hash SHA-256 automáticamente."}
                </div>
                ${
                    tieneFoto
                        ? `<img src="${evidencia.fotoBase64}" alt="Evidencia entrega" style="width:100%; max-height:130px; object-fit:cover; border-radius:6px; margin-top:6px; border:1px solid #39ff14;" />`
                        : ""
                }
            </div>

            <div>
                <label for="input-token-pgp-cierre" style="font-size:0.74rem; color:#00e5ff; display:block;">
                    ${tituloTokenCierre}
                </label>
                <input
                    type="text"
                    id="input-token-pgp-cierre"
                    class="input-token-pgp"
                    placeholder="MCD-XXXXX-SIG"
                    value="${escaparHTML(tokenPrevio)}"
                    autocomplete="off"
                    spellcheck="false"
                />
                <small style="display:block; color:#8b9bb4; font-size:0.67rem; margin-top:4px;">
                    ${ayudaTokenCierre}
                </small>
            </div>

            <div id="hud-feedback-cierre-pgp" style="display:none; font-size:0.74rem; margin-top:8px; font-weight:bold;"></div>
        </div>
        `
        : "";

    const lineaTiempoHTML = ESTADOS_PEDIDO_FLUJO.map((st, idx) => {
        const activo = idx === idxActual;
        const hecho = idx < idxActual;
        const bloqueadoPorChecklist =
            bloqueoSalidaShopper && ["TRASLADANDOSE", "LLEGANDO", "FINALIZAR_PEDIDO"].includes(st.id);
        const bloqueado = idx > idxActual + 1 || bloqueadoPorChecklist;
        const borde = activo ? "#00e5ff" : hecho ? "#39ff14" : "#263040";
        const bg = activo ? "rgba(0,229,255,0.14)" : hecho ? "rgba(57,255,20,0.07)" : "rgba(15,21,32,0.6)";

        return `
            <button type="button" class="hud-timeline-btn" ${bloqueado ? "disabled" : ""} onclick="window.avanzarEstadoPedidoHUD?.('${st.id}')"
                style="border:1px solid ${borde}; background:${bg}; opacity:${bloqueado ? "0.45" : "1"}; cursor:${bloqueado ? "not-allowed" : "pointer"};">
                <span>${st.icono} <strong>${st.label}</strong> <small style="color:#9ab;">— ${st.desc}</small></span>
                <span style="font-size:0.7rem; white-space:nowrap; color:${hecho ? "#39ff14" : activo ? "#00e5ff" : "#678"};">
                    ${hecho ? "LISTO" : activo ? "ACTUAL" : bloqueadoPorChecklist ? "🛒 CHECKLIST" : bloqueado ? "🔒" : "→"}
                </span>
            </button>
        `;
    }).join("");

    const accionPrincipalOnclick = enEtapaFinal
        ? "window.confirmarFinalizacionConPGPYFoto?.()"
        : "window.avanzarEstadoPedidoHUD?.()";

    const deshabilitarBotonInicial = requiereCandadoTransferencia && !chkPrevioMarcado;
    const etiquetaBotonCierre = enRetorno
        ? "VALIDAR TOKEN Y CERRAR RETORNO ↩️"
        : enIntermedia
          ? "VALIDAR TOKEN Y COMPLETAR PARADA ✅"
          : "VALIDAR TOKEN Y CERRAR ENTREGA ✅";
    const etiquetaBotonPrincipal = bloqueoSalidaShopper
        ? `🔒 AUDITA LOS ${resumenShopper.pendientes} ÍTEM(S) PARA SALIR DEL ORIGEN`
        : enEtapaFinal
          ? etiquetaBotonCierre
          : metaActual.accionBtn;

    const badgeModalidad = esShopper
        ? `<span style="background:rgba(255,179,0,0.16); color:#ffb300; border:1px solid #ffb300; padding:2px 7px; border-radius:999px; font-size:0.66rem;">🛒 SHOPPER</span>`
        : `<span style="background:rgba(0,229,255,0.14); color:#00e5ff; border:1px solid #00e5ff; padding:2px 7px; border-radius:999px; font-size:0.66rem;">📦 DIRECTO</span>`;

    body.innerHTML = `
        <div class="hud-sheet-handle"></div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; border-bottom:1px dashed #2b3648; padding-bottom:8px; margin-bottom:10px;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span style="color:var(--neon-green, #39ff14); font-weight:bold; font-size:0.84rem;">${escaparHTML(ctx.contratoId)}</span>
                ${badgeModalidad}
                ${badgeEtapa}
            </div>
            <button type="button" onclick="window.cerrarModalModoPedido?.()" aria-label="Cerrar consola" style="background:rgba(255,51,102,0.1); border:1px solid #ff3366; color:#ff3366; border-radius:8px; padding:5px 11px; font-weight:bold; cursor:pointer;">✕</button>
        </div>

        <div class="hud-ruta-card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                <div>📦 <strong style="color:#00e5ff;">Origen:</strong> ${escaparHTML(ctx.paradaRecogida?.direccion || "Origen")}</div>
                ${
                    telRecogidaHref
                        ? `<a href="tel:${telRecogidaHref}" style="background:rgba(0,229,255,0.12); border:1px solid #00e5ff; color:#00e5ff; text-decoration:none; padding:2px 8px; border-radius:6px; font-size:0.7rem; white-space:nowrap;">📞 ${telRecogidaDisplay}</a>`
                        : `<span style="color:#778; font-size:0.7rem;">${telRecogidaDisplay}</span>`
                }
            </div>
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-top:6px;">
                <div>${etiquetaDestinoRuta} ${escaparHTML(ctx.paradaEntrega?.direccion || "Destino")}</div>
                ${
                    telEntregaHref
                        ? `<a href="tel:${telEntregaHref}" style="background:rgba(57,255,20,0.12); border:1px solid #39ff14; color:#39ff14; text-decoration:none; padding:2px 8px; border-radius:6px; font-size:0.7rem; white-space:nowrap;">📞 ${telEntregaDisplay}</a>`
                        : `<span style="color:#778; font-size:0.7rem;">${telEntregaDisplay}</span>`
                }
            </div>
            <div style="margin-top:8px; padding-top:6px; border-top:1px dashed #222e40; display:flex; justify-content:space-between; align-items:center;">
                <span style="color:#9ab;">💰 Honorario Íntegro:</span>
                <span style="color:#39ff14; font-weight:bold; font-size:0.84rem;">$${honorario.toLocaleString("es-CO")} COP</span>
            </div>
        </div>

        <div id="hud-shopper-origen-slot"></div>

        ${panelCierreObligatorioHTML}

        <div style="margin-bottom:10px;">${lineaTiempoHTML}</div>

        <button
            type="button"
            id="btn-confirmar-cierre-pgp"
            class="btn-terminal btn-crypto"
            ${deshabilitarBotonInicial ? "disabled" : ""}
            onclick="${accionPrincipalOnclick}"
            style="width:100%; min-height:48px; font-weight:bold; border-radius:10px; ${
                bloqueoSalidaShopper
                    ? "border-color:#ffb300; color:#ffb300; background:rgba(255,179,0,0.12);"
                    : enRetorno && enEtapaFinal
                      ? "border-color:#ffb300; color:#ffb300; background:rgba(255,179,0,0.12);"
                      : ""
            } opacity:${deshabilitarBotonInicial ? "0.45" : "1"};"
        >
            ${etiquetaBotonPrincipal}
        </button>
    `;

    const chkAntifraude = document.getElementById("chk-antifraude-transferencia-ok");
    const btnCerrar = document.getElementById("btn-confirmar-cierre-pgp");
    if (chkAntifraude && btnCerrar) {
        chkAntifraude.addEventListener("change", () => {
            btnCerrar.disabled = !chkAntifraude.checked;
            btnCerrar.style.opacity = chkAntifraude.checked ? "1" : "0.45";
        });
    }
}