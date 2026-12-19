/**
 * PROTOCOLO MACONDO SOLAR - PANELES EN VIVO DEL RECEPTOR (SHOPPER, WEBTORRENT, CHAT P2P)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/receptor/receptor-paneles-live.js
 */

import { escaparHTML } from "../cliente-dom-utils.js";
import { ETIQUETAS_MOTIVO_SHOPPER, normalizarListaTareasShopper } from "./receptor-dominio.js";

let chatMontadoActual = null; // { contratoId, subClave }
let secuenciaRenderEvidencia = 0;
let ultimoObjectUrlEvidencia = null;

function liberarObjectUrlEvidencia() {
    if (ultimoObjectUrlEvidencia && typeof URL.revokeObjectURL === "function") {
        try {
            URL.revokeObjectURL(ultimoObjectUrlEvidencia);
        } catch {
            // Ignorar URL previamente liberada
        }
    }
    ultimoObjectUrlEvidencia = null;
}

function obtenerOCrearContenedor(id, ancla, marginTop = "10px") {
    if (!ancla) return null;
    let el = document.getElementById(id);
    if (!el) {
        el = document.createElement("div");
        el.id = id;
        el.style.marginTop = marginTop;
        ancla.insertAdjacentElement("afterend", el);
    }
    return el;
}

export function renderizarDetalleShopperEnReceptor(contrato) {
    const boxTelemetria = document.querySelector(".telemetria-recepcion-box");
    const contenedor = obtenerOCrearContenedor("rec-shopper-checklist-live", boxTelemetria);
    if (!contenedor) return;

    const tareas = normalizarListaTareasShopper(contrato);
    const esShopper =
        contrato?.subModalidad === "SHOPPER_TAREAS" ||
        Boolean(contrato?.shopper?.habilitado) ||
        tareas.length > 0;

    if (!esShopper && tareas.length === 0) {
        contenedor.innerHTML = "";
        return;
    }

    const total = tareas.length;
    const listos = tareas.filter(
        (t) => (t?.estadoItem || (t?.completada ? "COMPLETADO" : "PENDIENTE")) === "COMPLETADO"
    ).length;
    const novedades = tareas.filter(
        (t) => (t?.estadoItem || (t?.novedad ? "NOVEDAD" : "")) === "NOVEDAD"
    ).length;

    const badgeEstadoGlobal =
        novedades > 0
            ? `<span style="color: var(--danger-coral); font-weight: bold;">⚠️ ${novedades} novedad(es) en origen (${listos}/${total} listos)</span>`
            : listos === total && total > 0
            ? `<span style="color: var(--chlorophyll); font-weight: bold;">✅ Pedido completo (${listos}/${total} artículos listos)</span>`
            : `<span style="color: var(--solar-amber);">⏳ En verificación en comercio (${listos}/${total})</span>`;

    const filas = tareas
        .map((t, i) => {
            const estadoItem = t?.estadoItem || (t?.novedad ? "NOVEDAD" : t?.completada ? "COMPLETADO" : "PENDIENTE");
            const icono = estadoItem === "COMPLETADO" ? "✅" : estadoItem === "NOVEDAD" ? "⚠️" : "⏳";
            const motivoLegible = ETIQUETAS_MOTIVO_SHOPPER[t?.motivoNovedad] || t?.motivoNovedad || "Novedad reportada";
            const detalle =
                estadoItem === "COMPLETADO"
                    ? "Confirmado en origen"
                    : estadoItem === "NOVEDAD"
                    ? `${motivoLegible}${t?.notaNovedad ? ` — "${t.notaNovedad}"` : ""}`
                    : "Pendiente en comercio";

            return `
                <li style="margin: 6px 0; padding: 6px 8px; border-radius: 6px; background: rgba(255,255,255,0.03); font-size: 0.84rem;">
                    <div>${icono} <strong>${t?.orden || i + 1}. ${escaparHTML(t?.descripcion || `Artículo #${i + 1}`)}</strong></div>
                    <small style="display:block; margin-top:2px; opacity:0.88;">${escaparHTML(detalle)}</small>
                </li>`;
        })
        .join("");

    contenedor.innerHTML = `
        <div class="banner-solarpunk">
            <div class="banner-icono" aria-hidden="true">🛒</div>
            <div class="banner-contenido" style="width:100%;">
                <strong>Checklist Shopper en Punto de Origen</strong>
                <div style="margin-top:2px; font-size:0.82rem;">${badgeEstadoGlobal}</div>
                <ul style="list-style:none; padding:0; margin:6px 0 0;">${filas}</ul>
            </div>
        </div>
    `;
}

export async function renderizarEvidenciaP2PEnReceptor(contrato) {
    const ancla =
        document.getElementById("rec-shopper-checklist-live") ||
        document.querySelector(".telemetria-recepcion-box");
    const contenedor = obtenerOCrearContenedor("rec-evidencia-p2p-live", ancla);
    if (!contenedor) return;

    const tokenRender = ++secuenciaRenderEvidencia;
    const evRecogida = contrato?.evidencias?.recogida;
    if (!evRecogida) {
        liberarObjectUrlEvidencia();
        contenedor.innerHTML = "";
        return;
    }

    const hashCorto = escaparHTML(String(evRecogida.hashSha256 || "").slice(0, 24));

    if (!evRecogida.magnetURI) {
        liberarObjectUrlEvidencia();
        contenedor.innerHTML = `
            <div class="banner-solarpunk">
                <div class="banner-icono" aria-hidden="true">📸</div>
                <div class="banner-contenido">
                    <strong>Evidencia de Recogida (Sello Local)</strong>
                    <div style="font-size:0.82rem; opacity:0.9;">🔒 Hash SHA-256 registrado: <code>${hashCorto}...</code></div>
                </div>
            </div>`;
        return;
    }

    contenedor.innerHTML = `
        <div class="banner-solarpunk">
            <div class="banner-icono" aria-hidden="true">📡</div>
            <div class="banner-contenido" style="width:100%;">
                <strong>Evidencia de Recogida P2P (WebTorrent)</strong>
                <div style="font-size:0.82rem; color: var(--solar-amber);">Descargando imagen desde pares P2P...</div>
            </div>
        </div>`;

    try {
        if (!window.MacondoP2PEvidencia?.descargarYVerificarEvidenciaMagnet) {
            throw new Error("WEBTORRENT_MODULO_NO_CARGADO");
        }

        const res = await window.MacondoP2PEvidencia.descargarYVerificarEvidenciaMagnet(
            evRecogida.magnetURI,
            evRecogida.hashSha256
        );

        // Guarda anti-condición de carrera si el usuario cambió de contrato mientras descargaba
        if (tokenRender !== secuenciaRenderEvidencia) return;

        if (res?.ok && res?.objectUrl) {
            if (ultimoObjectUrlEvidencia && ultimoObjectUrlEvidencia !== res.objectUrl) {
                liberarObjectUrlEvidencia();
            }
            if (String(res.objectUrl).startsWith("blob:")) {
                ultimoObjectUrlEvidencia = res.objectUrl;
            }
            contenedor.innerHTML = `
                <div class="banner-solarpunk">
                    <div class="banner-icono" aria-hidden="true">📸</div>
                    <div class="banner-contenido" style="width:100%;">
                        <strong>Evidencia de Recogida Verificada (P2P · SHA-256 OK)</strong>
                        <img src="${escaparHTML(res.objectUrl)}" alt="Evidencia fotográfica de recogida" style="width:100%; max-height:260px; object-fit:cover; border-radius:8px; margin-top:6px; border:1px solid var(--chlorophyll);" />
                    </div>
                </div>`;
        } else {
            liberarObjectUrlEvidencia();
            const motivoSeguro = escaparHTML(res?.motivo || "En espera de pares P2P");
            contenedor.innerHTML = `
                <div class="banner-solarpunk">
                    <div class="banner-icono" aria-hidden="true">⏳</div>
                    <div class="banner-contenido">
                        <strong>Evidencia P2P no disponible aún (${motivoSeguro})</strong>
                        <div style="font-size:0.82rem; opacity:0.9;">Sello SHA-256 guardado en red: <code>${hashCorto}...</code></div>
                    </div>
                </div>`;
        }
    } catch {
        if (tokenRender !== secuenciaRenderEvidencia) return;
        liberarObjectUrlEvidencia();
        contenedor.innerHTML = `
            <div class="banner-solarpunk">
                <div class="banner-icono" aria-hidden="true">⏳</div>
                <div class="banner-contenido">
                    <strong>Evidencia P2P en espera de pares</strong>
                    <div style="font-size:0.82rem; opacity:0.9;">Sello SHA-256 guardado en red: <code>${hashCorto}...</code></div>
                </div>
            </div>`;
    }
}

export function desmontarChatReceptor(contratoId = null, subClave = null) {
    if (!chatMontadoActual) return;
    if (contratoId && chatMontadoActual.contratoId !== contratoId) return;
    if (subClave && chatMontadoActual.subClave !== subClave) return;

    window.MacondoP2PChatUI?.desmontarChatP2P(
        chatMontadoActual.contratoId,
        chatMontadoActual.subClave
    );
    chatMontadoActual = null;
}

export function renderizarChatP2PEnReceptor(contrato, esEntregado = false, canalSubClave = "destinatario") {
    const ancla =
        document.getElementById("rec-evidencia-p2p-live") ||
        document.getElementById("rec-shopper-checklist-live") ||
        document.querySelector(".telemetria-recepcion-box");
    const contenedor = obtenerOCrearContenedor("chat-p2p-activo", ancla);
    if (!contenedor) return;

    if (!contrato || !contrato.id || esEntregado) {
        desmontarChatReceptor();
        contenedor.innerHTML = "";
        return;
    }

    if (!window.MacondoP2PChatUI?.montarChatP2P) {
        contenedor.innerHTML = "";
        return;
    }

    const yaMontado =
        chatMontadoActual &&
        chatMontadoActual.contratoId === contrato.id &&
        chatMontadoActual.subClave === canalSubClave &&
        contenedor.querySelector(".mcp2p-chat");

    if (yaMontado) return;

    if (chatMontadoActual) {
        desmontarChatReceptor();
    }

    chatMontadoActual = { contratoId: contrato.id, subClave: canalSubClave };
    window.MacondoP2PChatUI.montarChatP2P({
        contenedorId: "chat-p2p-activo",
        contratoId: contrato.id,
        rolEnPedido: "CLIENTE",
        canalSubClave
    });
}