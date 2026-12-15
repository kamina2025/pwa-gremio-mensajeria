/**
 * PROTOCOLO MACONDO - INTERFAZ DEL MODAL TÁCTICO DE MODO PEDIDO
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-modal-ui.js
 */

import {
    ESTADOS_PEDIDO_FLUJO,
    escaparHTML,
    resolverTelefonoParada,
    obtenerContextoPedidoActivo
} from "./pedido-contexto.js";
import { obtenerEvidenciaContrato } from "./pedido-cierre-crypto.js";

function esDataUrlImagenValida(url) {
    return typeof url === "string" && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function inyectarEstilosYModalPedido() {
    if (document.getElementById("hud-modo-pedido-styles")) return;

    const style = document.createElement("style");
    style.id = "hud-modo-pedido-styles";
    style.textContent = `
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
            background: rgba(5, 8, 13, 0.9);
            backdrop-filter: blur(4px);
            align-items: flex-end;
            justify-content: center;
            padding: 12px;
        }
        .modal-pedido-card {
            width: 100%;
            max-width: 520px;
            background: #0d1117;
            border: 1.5px solid var(--neon-cyan, #00e5ff);
            border-radius: 12px;
            padding: 14px;
            color: #e6edf3;
            font-family: 'Fira Code', monospace;
            box-shadow: 0 0 28px rgba(0, 229, 255, 0.25);
            max-height: 90vh;
            overflow-y: auto;
        }
        .cierre-pgp-box {
            background: #0a1018;
            border: 1.5px solid #39ff14;
            border-radius: 10px;
            padding: 12px;
            margin-bottom: 12px;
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
        body.innerHTML = `<p style="text-align:center; color:#aaa;">No hay un pedido P2P activo en curso.</p>`;
        return;
    }

    const evidencia = obtenerEvidenciaContrato(ctx.contratoId);
    const idxActual = Math.max(
        0,
        ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro)
    );
    const metaActual = ESTADOS_PEDIDO_FLUJO[idxActual];
    const enEtapaFinal = ctx.estadoMacro === "FINALIZAR_PEDIDO";
    const honorario = Math.round(ctx.paradaEntrega?.liquidacion?.honorario_mensajero_cop || 0);

    const telRecogidaHref = resolverTelefonoParada(ctx.paradaRecogida, true);
    const telRecogidaDisplay = escaparHTML(telRecogidaHref || ctx.paradaRecogida?.telefono || "N/A");
    const telEntregaHref = resolverTelefonoParada(ctx.paradaEntrega, false);
    const telEntregaDisplay = escaparHTML(telEntregaHref || ctx.paradaEntrega?.telefono || "N/A");

    const tieneFoto = Boolean(esDataUrlImagenValida(evidencia.fotoBase64) && evidencia.hashSha256);
    const hashCorto = tieneFoto
        ? `${evidencia.hashSha256.slice(0, 16)}...${evidencia.hashSha256.slice(-6)}`
        : "";

    const panelCierreObligatorioHTML = enEtapaFinal
        ? `
        <div class="cierre-pgp-box">
            <div style="color:#39ff14; font-weight:bold; font-size:0.82rem; margin-bottom:8px;">
                🔐 CIERRE CRIPTOGRÁFICO Y TESTIGO ÓPTICO OBLIGATORIO
            </div>

            <div style="margin-bottom:10px;">
                <label style="font-size:0.74rem; color:#ffb300; display:block;">
                    1. FOTOGRAFÍA DE ENTREGA (OBLIGATORIA):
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
                    2. TOKEN DE CIERRE O FIRMA PGP DEL DESTINATARIO:
                </label>
                <input
                    type="text"
                    id="input-token-pgp-cierre"
                    class="input-token-pgp"
                    placeholder="MCD-XXXXX-SIG"
                    autocomplete="off"
                    spellcheck="false"
                />
                <small style="display:block; color:#8b9bb4; font-size:0.67rem; margin-top:4px;">
                    Solicita al cliente el código de entrega visible en su app Macondo.
                </small>
            </div>

            <div id="hud-feedback-cierre-pgp" style="display:none; font-size:0.74rem; margin-top:8px; font-weight:bold;"></div>
        </div>
        `
        : "";

    const lineaTiempoHTML = ESTADOS_PEDIDO_FLUJO.map((st, idx) => {
        const activo = idx === idxActual;
        const hecho = idx < idxActual;
        const bloqueado = idx > idxActual + 1;
        const borde = activo ? "#00e5ff" : hecho ? "#39ff14" : "#263040";
        const bg = activo ? "rgba(0,229,255,0.12)" : hecho ? "rgba(57,255,20,0.06)" : "transparent";

        return `
            <button type="button" ${bloqueado ? "disabled" : ""} onclick="window.avanzarEstadoPedidoHUD?.('${st.id}')"
                style="width:100%; text-align:left; padding:8px 10px; margin-bottom:6px; border-radius:8px; border:1px solid ${borde}; background:${bg}; color:#fff; display:flex; justify-content:space-between; align-items:center; opacity:${bloqueado ? "0.45" : "1"}; cursor:${bloqueado ? "not-allowed" : "pointer"};">
                <span>${st.icono} <strong>${st.label}</strong> <small style="color:#9ab;">— ${st.desc}</small></span>
                <span style="font-size:0.72rem; color:${hecho ? "#39ff14" : activo ? "#00e5ff" : "#556"};">
                    ${hecho ? "LISTO" : activo ? "ACTUAL" : bloqueado ? "🔒" : "→"}
                </span>
            </button>
        `;
    }).join("");

    const accionPrincipalOnclick = enEtapaFinal
        ? "window.confirmarFinalizacionConPGPYFoto?.()"
        : "window.avanzarEstadoPedidoHUD?.()";

    body.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px dashed #2b3648; padding-bottom:8px; margin-bottom:10px;">
            <span style="color:var(--neon-green, #39ff14); font-weight:bold;">[CONSOLA_PEDIDO // ${escaparHTML(ctx.contratoId)}]</span>
            <button type="button" onclick="window.cerrarModalModoPedido?.()" style="background:none; border:1px solid #ff3366; color:#ff3366; border-radius:6px; padding:4px 10px; cursor:pointer;">✕</button>
        </div>

        <div style="background:#121822; border:1px solid #253042; border-radius:8px; padding:10px; font-size:0.78rem; margin-bottom:10px; line-height:1.45;">
            <div>📦 <strong>Recogida:</strong> ${escaparHTML(ctx.paradaRecogida?.direccion || "Origen")} ${
                telRecogidaHref
                    ? `(<a href="tel:${telRecogidaHref}" style="color:#00e5ff;">${telRecogidaDisplay}</a>)`
                    : `(<span style="color:#778;">${telRecogidaDisplay}</span>)`
            }</div>
            <div style="margin-top:4px;">🏁 <strong>Entrega:</strong> ${escaparHTML(ctx.paradaEntrega?.direccion || "Destino")} ${
                telEntregaHref
                    ? `(<a href="tel:${telEntregaHref}" style="color:#39ff14;">${telEntregaDisplay}</a>)`
                    : `(<span style="color:#778;">${telEntregaDisplay}</span>)`
            }</div>
            <div style="margin-top:4px;">💰 <strong>Honorario Íntegro:</strong> <span style="color:#39ff14; font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span></div>
        </div>

        ${panelCierreObligatorioHTML}

        <div style="margin-bottom:10px;">${lineaTiempoHTML}</div>

        <button type="button" class="btn-terminal btn-crypto" onclick="${accionPrincipalOnclick}" style="width:100%; min-height:46px; font-weight:bold;">
            ${metaActual.accionBtn}
        </button>
    `;
}