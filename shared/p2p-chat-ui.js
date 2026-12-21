/**
 * ECOSISTEMA MACONDO P2P - INTERFAZ REUTILIZABLE DE CHAT DIRECTO WEBRTC + EVIDENCIAS WEBTORRENT
 * Ubicación: shared/p2p-chat-ui.js
 * Requiere: shared/p2p-evidencia-canal.js
 */
(function (global) {
    "use strict";

    const SUBCANALES_MENSAJERO = ["remitente", "destinatario"];
    const canalesPorSesion = new Map();
    const promesasEnVueloPorSesion = new Map();
    const noLeidosPorSesion = new Map();
    const evidenciasPorHash = new Map();
    let contratoActualId = null;
    let canalVisibleActual = null;
    let subClaveVisibleActual = "";

    function normalizarId(id) {
        return String(id || "").trim().toUpperCase();
    }

    function construirClaveSesion(contratoId, canalSubClave = "") {
        const base = normalizarId(contratoId);
        const sub = String(canalSubClave || "").trim().toLowerCase();
        return sub ? `${base}__${sub}` : base;
    }

    function obtenerEtiquetaRol(rol, subClave = "") {
        const r = String(rol || "").trim().toUpperCase();
        const s = String(subClave || "").trim().toLowerCase();
        if (r === "MENSAJERO") return "MENSAJERO";
        if (s === "remitente") return "REMITENTE";
        if (s === "destinatario") return "DESTINATARIO";
        return r || "CLIENTE";
    }

    function obtenerEtiquetaNotificacion(rol, subClave = "") {
        const e = obtenerEtiquetaRol(rol, subClave);
        if (e === "MENSAJERO") return "Mensajero";
        if (e === "REMITENTE") return "Remitente";
        if (e === "DESTINATARIO") return "Destinatario";
        return "Cliente";
    }

    function escaparHTML(valor) {
        return String(valor ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function inyectarEstilosChatP2P() {
        if (document.getElementById("estilos-macondo-p2p-chat")) return;
        const style = document.createElement("style");
        style.id = "estilos-macondo-p2p-chat";
        style.textContent = `
            .mcp2p-chat {
                --c-bg: rgba(7, 22, 18, 0.96);
                --c-surface: rgba(4, 15, 12, 0.85);
                --c-border: rgba(52, 211, 153, 0.35);
                --c-accent: #10b981;
                --c-accent-soft: #6ee7b7;
                --c-amber: #fbbf24;
                --c-text: #ecfdf5;
                --c-muted: #a7f3d0;
                --c-radius: 12px;
                background: var(--c-bg);
                border: 1px solid var(--c-border);
                border-radius: var(--c-radius);
                padding: 12px;
                color: var(--c-text);
                font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
                margin-top: 10px;
            }
            .mcp2p-chat.tema-cyber {
                --c-bg: #12091b;
                --c-surface: #0c080f;
                --c-border: #291f33;
                --c-accent: var(--neon-green, #00ff66);
                --c-accent-soft: var(--neon-cyan, #00e5ff);
                --c-amber: var(--neon-amber, #ffaa00);
                --c-text: #f1ecf5;
                --c-muted: #9ca3af;
                --c-radius: 4px;
                font-family: var(--cyber-font, "Fira Code", monospace);
            }
            .mcp2p-tabs {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
                margin-bottom: 8px;
            }
            .mcp2p-tab {
                background: var(--c-surface);
                color: var(--c-muted);
                border: 1px solid var(--c-border);
                border-radius: 6px;
                min-height: 36px;
                padding: 4px 8px;
                font-size: 0.75rem;
                font-weight: 700;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                font-family: inherit;
            }
            .mcp2p-tab.activo-remitente {
                border-color: var(--neon-green, #00ff66);
                color: var(--neon-green, #00ff66);
                background: rgba(0, 255, 102, 0.12);
            }
            .mcp2p-tab.activo-destinatario {
                border-color: var(--neon-cyan, #00e5ff);
                color: var(--neon-cyan, #00e5ff);
                background: rgba(0, 229, 255, 0.12);
            }
            .mcp2p-badge-noleido {
                background: #ff3366;
                color: #fff;
                border-radius: 99px;
                padding: 0 6px;
                font-size: 0.68rem;
                line-height: 1.4;
            }
            .mcp2p-chat-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 8px;
                margin-bottom: 8px;
                font-size: 0.84rem;
            }
            .mcp2p-chat-estado {
                font-size: 0.72rem;
                padding: 2px 8px;
                border-radius: 99px;
                border: 1px solid var(--c-amber);
                color: var(--c-amber);
                font-family: monospace;
                white-space: nowrap;
            }
            .mcp2p-chat-estado.conectado {
                border-color: var(--c-accent);
                color: var(--c-accent);
            }
            .mcp2p-chat-mensajes {
                background: var(--c-surface);
                border: 1px solid var(--c-border);
                border-radius: 8px;
                padding: 8px;
                max-height: 220px;
                min-height: 110px;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                gap: 6px;
                margin-bottom: 8px;
            }
            .mcp2p-msg {
                max-width: 86%;
                padding: 7px 10px;
                border-radius: 8px;
                font-size: 0.82rem;
                line-height: 1.35;
                word-break: break-word;
            }
            .mcp2p-msg.propio {
                align-self: flex-end;
                background: rgba(16, 185, 129, 0.22);
                border: 1px solid var(--c-accent);
            }
            .mcp2p-msg.ajeno {
                align-self: flex-start;
                background: rgba(255, 255, 255, 0.06);
                border: 1px solid var(--c-border);
            }
            .mcp2p-msg-meta {
                font-size: 0.68rem;
                opacity: 0.72;
                margin-top: 3px;
            }
            .mcp2p-btn-ver-foto {
                margin-top: 6px;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                background: rgba(255, 170, 0, 0.14);
                border: 1px solid var(--c-amber);
                color: var(--c-amber);
                border-radius: 6px;
                padding: 4px 10px;
                font-size: 0.74rem;
                font-weight: 700;
                cursor: pointer;
            }
            .mcp2p-visor-backdrop {
                position: fixed;
                inset: 0;
                z-index: 100120;
                background: rgba(4, 6, 12, 0.9);
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            .mcp2p-visor-card {
                width: min(94vw, 520px);
                max-height: 90vh;
                background: #0d1117;
                border: 1.5px solid #ffaa00;
                border-radius: 12px;
                padding: 12px;
                color: #f1ecf5;
                font-family: monospace;
                display: flex;
                flex-direction: column;
                gap: 8px;
                overflow: auto;
            }
            .mcp2p-visor-img {
                width: 100%;
                max-height: 62vh;
                object-fit: contain;
                border-radius: 8px;
                background: #05070a;
            }
            .mcp2p-chat-form {
                display: flex;
                gap: 6px;
                align-items: center;
            }
            .mcp2p-chat-input {
                flex: 1;
                min-height: 38px;
                padding: 6px 10px;
                border-radius: 6px;
                border: 1px solid var(--c-border);
                background: var(--c-surface);
                color: #fff;
                font-size: 0.86rem;
            }
            .mcp2p-chat-btn {
                min-height: 38px;
                padding: 0 12px;
                border-radius: 6px;
                border: 1px solid var(--c-accent);
                background: rgba(16, 185, 129, 0.16);
                color: var(--c-accent-soft);
                font-weight: 700;
                cursor: pointer;
                font-size: 0.82rem;
            }
        `;
        document.head.appendChild(style);
    }

    function obtenerCodigoLocal() {
        try {
            const c = JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
            return c?.codigo || c?.id_firma_nodal || "INVITADO_LOCAL";
        } catch {
            return "INVITADO_LOCAL";
        }
    }

    function traducirEstado(estado) {
        switch (estado) {
            case "P2P_CONECTADO":
                return { texto: "🟢 P2P EN VIVO", conectado: true };
            case "NEGOCIANDO_ICE_P2P":
                return { texto: "🧊 NEGOCIANDO ICE", conectado: false };
            case "ESPERANDO_PAR_P2P":
                return { texto: "⏳ ESPERANDO PAR", conectado: false };
            case "BUSCANDO_SENAL_MENSAJERO":
                return { texto: "📡 BUSCANDO MENSAJERO", conectado: false };
            case "P2P_SIN_CANDIDATOS_ICE":
                return { texto: "⚠️ SIN CANDIDATOS ICE", conectado: false };
            case "P2P_TIMEOUT_PAR":
                return { texto: "⌛ TIMEOUT BUSCANDO PAR", conectado: false };
            case "P2P_RECONECTANDO":
                return { texto: "🔄 RECONECTANDO", conectado: false };
            case "P2P_CERRADO":
                return { texto: "⚪ DESCONECTADO", conectado: false };
            default:
                return { texto: "⏳ INICIANDO P2P", conectado: false };
        }
    }

    function esEstadoReutilizable(canal) {
        if (!canal) return false;
        if (canal.estaConectado?.()) return true;
        const estado = canal.obtenerEstado?.();
        return (
            estado === "P2P_CONECTADO" ||
            estado === "ESPERANDO_PAR_P2P" ||
            estado === "NEGOCIANDO_ICE_P2P" ||
            estado === "BUSCANDO_SENAL_MENSAJERO" ||
            estado === "INICIANDO_P2P" ||
            estado === "P2P_RECONECTANDO"
        );
    }

    function cerrarCanalesDeContratoDistinto(nuevoContratoNorm) {
        for (const [clave, entry] of Array.from(canalesPorSesion.entries())) {
            if (entry.contratoNorm !== nuevoContratoNorm) {
                global.MacondoP2PEvidencia?.cerrarCanalChatP2P(entry.contratoId, true, entry.subClave);
                canalesPorSesion.delete(clave);
                promesasEnVueloPorSesion.delete(clave);
                noLeidosPorSesion.delete(clave);
            }
        }
    }

    function notificarMensajeEntrante(contratoId, subClave, msg) {
        const emisorLocal = obtenerCodigoLocal();
        if (msg?.emisor === emisorLocal) return;

        const remitenteEtiqueta = obtenerEtiquetaNotificacion(msg?.rol, subClave);
        global.dispatchEvent(
            new CustomEvent("macondo:p2p-mensaje-recibido", {
                detail: {
                    contratoId,
                    canalSubClave: subClave,
                    remitenteEtiqueta,
                    mensaje: msg
                }
            })
        );
    }

    async function abrirVisorImagen(evidenciaInput) {
        inyectarEstilosChatP2P();
        const ev = typeof evidenciaInput === "string"
            ? evidenciasPorHash.get(evidenciaInput)
            : evidenciaInput;
        if (!ev) return;

        const previo = document.getElementById("mcp2p-visor-img-modal");
        if (previo) {
            if (previo._objectUrl) {
                URL.revokeObjectURL(previo._objectUrl);
                previo._objectUrl = null;
            }
            previo.remove();
        }

        const modal = document.createElement("div");
        modal.id = "mcp2p-visor-img-modal";
        modal.className = "mcp2p-visor-backdrop";
        modal._objectUrl = null;

        const cerrarModal = () => {
            if (modal._objectUrl) {
                URL.revokeObjectURL(modal._objectUrl);
                modal._objectUrl = null;
            }
            modal.remove();
        };

        const hashCorto = escaparHTML(String(ev.sha256 || "").slice(0, 18));
        const etapa = escaparHTML(ev.etapa || "EVIDENCIA_P2P");
        const magnetLink = ev.magnetURI
            ? `<a href="${escaparHTML(ev.magnetURI)}" target="_blank" rel="noopener" style="color:#00e5ff;font-size:0.74rem;word-break:break-all;">Magnet P2P</a>`
            : "";

        modal.innerHTML = `
            <div class="mcp2p-visor-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong style="color:#ffaa00;">📸 ${etapa}</strong>
                    <button type="button" id="mcp2p-visor-cerrar" style="background:transparent;border:1px solid #ff3366;color:#ff3366;border-radius:6px;padding:3px 10px;cursor:pointer;font-weight:bold;">✕</button>
                </div>
                <div id="mcp2p-visor-estado" style="font-size:0.76rem;color:#00e5ff;">⏳ Cargando imagen P2P...</div>
                <div id="mcp2p-visor-contenido" style="text-align:center;"></div>
                <div style="font-size:0.72rem;color:#aaa;">SHA-256: <code>${hashCorto}...</code> ${magnetLink ? "· " + magnetLink : ""}</div>
            </div>
        `;

        document.body.appendChild(modal);
        modal.querySelector("#mcp2p-visor-cerrar").onclick = cerrarModal;
        modal.onclick = (e) => {
            if (e.target === modal) cerrarModal();
        };

        const estadoEl = modal.querySelector("#mcp2p-visor-estado");
        const contenidoEl = modal.querySelector("#mcp2p-visor-contenido");

        if (ev.sha256) {
            const localDataUrl = sessionStorage.getItem(`MACONDO_EVIDENCIA_${ev.sha256.slice(0, 16)}`);
            if (localDataUrl) {
                estadoEl.textContent = "✅ Vista local verificada (SHA-256)";
                estadoEl.style.color = "#00ff66";
                contenidoEl.innerHTML = `<img src="${localDataUrl}" alt="Evidencia fotográfica" class="mcp2p-visor-img" />`;
                return;
            }
        }

        if (ev.magnetURI && typeof global.MacondoP2PEvidencia?.descargarYVerificarEvidenciaMagnet === "function") {
            const res = await global.MacondoP2PEvidencia.descargarYVerificarEvidenciaMagnet(
                ev.magnetURI,
                ev.sha256 || "",
                15000
            );
            if (!modal.isConnected) {
                if (res?.objectUrl) URL.revokeObjectURL(res.objectUrl);
                return;
            }
            if (res?.ok && res.objectUrl) {
                modal._objectUrl = res.objectUrl;
                estadoEl.textContent = res.integro
                    ? "✅ Descargada por WebTorrent · Integridad SHA-256 OK"
                    : "⚠️ Descargada por WebTorrent · Hash distinto";
                estadoEl.style.color = res.integro ? "#00ff66" : "#ffaa00";
                contenidoEl.innerHTML = `<img src="${res.objectUrl}" alt="Evidencia fotográfica" class="mcp2p-visor-img" />`;
                return;
            }
            if (res?.objectUrl) URL.revokeObjectURL(res.objectUrl);
            estadoEl.textContent = `⚠️ No se pudo descargar por P2P (${res?.motivo || "sin peers activos"})`;
            estadoEl.style.color = "#ffaa00";
            return;
        }

        estadoEl.textContent = "⚠️ Sin copia local ni magnetURI disponible.";
        estadoEl.style.color = "#ff3366";
    }

    function difundirEvidenciaATodos(contratoId, texto, evidencia) {
        const contratoNorm = normalizarId(contratoId);
        let enviados = 0;
        for (const sub of SUBCANALES_MENSAJERO) {
            const entry = canalesPorSesion.get(construirClaveSesion(contratoNorm, sub));
            if (entry?.canal) {
                const res = entry.canal.enviarTexto(texto, evidencia);
                if (res?.ok) enviados++;
            }
        }
        return { ok: enviados > 0, enviados };
    }

    function crearHtmlMensaje(msg, miCodigo, subClave = "") {
        const esPropio = msg?.emisor === miCodigo;
        const hora = msg?.ts
            ? new Date(msg.ts).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" })
            : "";
        const textoSeguro = escaparHTML(msg?.texto || "");
        const rolEtiqueta = obtenerEtiquetaRol(msg?.rol, subClave);

        let bloqueEvidencia = "";
        if (msg?.evidencia?.sha256) {
            const hashKey = String(msg.evidencia.sha256);
            evidenciasPorHash.set(hashKey, msg.evidencia);
            const hashCorto = escaparHTML(hashKey.slice(0, 14));
            const magnet = msg.evidencia.magnetURI
                ? ` · <a href="${escaparHTML(msg.evidencia.magnetURI)}" target="_blank" rel="noopener" style="color:var(--c-accent-soft);">Magnet</a>`
                : "";
            bloqueEvidencia = `
                <div style="margin-top:4px; font-size:0.74rem; color:var(--c-amber);">
                    📸 Evidencia SHA-256: <code>${hashCorto}...</code>${magnet}
                </div>
                <button type="button" class="mcp2p-btn-ver-foto" data-evidencia-hash="${escaparHTML(hashKey)}">
                    👁️ Ver fotografía
                </button>
            `;
        }

        return `
            <div class="mcp2p-msg ${esPropio ? "propio" : "ajeno"}" data-msg-id="${escaparHTML(msg?.id || "")}">
                <div>${textoSeguro}</div>
                ${bloqueEvidencia}
                <div class="mcp2p-msg-meta">${escaparHTML(rolEtiqueta)} · ${hora}</div>
            </div>
        `;
    }

    async function asegurarCanalSesion({ contratoId, rolEnPedido, subClave, onMensaje, onEstado }) {
        const contratoNorm = normalizarId(contratoId);
        const subNorm = String(subClave || "").trim().toLowerCase();
        const claveSesion = construirClaveSesion(contratoId, subNorm);

        const cbMensaje = (msg) => {
            notificarMensajeEntrante(contratoId, subNorm, msg);
            if (typeof onMensaje === "function") onMensaje(msg, subNorm);
        };
        const cbEstado = (est) => {
            if (typeof onEstado === "function") onEstado(est, subNorm);
        };

        const entry = canalesPorSesion.get(claveSesion);
        if (entry?.canal && esEstadoReutilizable(entry.canal)) {
            entry.canal.actualizarCallbacks?.({
                onMensajeRecibido: cbMensaje,
                onEstadoCambio: cbEstado
            });
            return entry.canal;
        }

        // Evita condiciones de carrera cuando se abre el chat/toast mientras ICE aún negocia
        if (promesasEnVueloPorSesion.has(claveSesion)) {
            const canalEnVuelo = await promesasEnVueloPorSesion.get(claveSesion);
            canalEnVuelo?.actualizarCallbacks?.({
                onMensajeRecibido: cbMensaje,
                onEstadoCambio: cbEstado
            });
            return canalEnVuelo;
        }

        const promesa = (async () => {
            const nuevoCanal = await global.MacondoP2PEvidencia.iniciarCanalChatP2P({
                contratoId,
                rolEnPedido,
                canalSubClave: subNorm,
                onMensajeRecibido: cbMensaje,
                onEstadoCambio: cbEstado
            });
            canalesPorSesion.set(claveSesion, {
                contratoId,
                contratoNorm,
                subClave: subNorm,
                canal: nuevoCanal
            });
            return nuevoCanal;
        })();

        promesasEnVueloPorSesion.set(claveSesion, promesa);
        try {
            return await promesa;
        } finally {
            promesasEnVueloPorSesion.delete(claveSesion);
        }
    }

    function obtenerIconoEstadoTab(contratoId, subClave) {
        const entry = canalesPorSesion.get(construirClaveSesion(contratoId, subClave));
        if (!entry?.canal) return "⏳";
        return entry.canal.estaConectado?.() ? "🟢" : "⏳";
    }

    function actualizarBadgesTabs(idLimpio, contratoId, subActiva) {
        SUBCANALES_MENSAJERO.forEach((sub) => {
            const btn = document.getElementById(`mcp2p-tab-${idLimpio}-${sub}`);
            if (!btn) return;
            const icono = obtenerIconoEstadoTab(contratoId, sub);
            const titulo = sub === "remitente" ? "Remitente" : "Destinatario";
            const iconoRol = sub === "remitente" ? "📤" : "📥";
            const clave = construirClaveSesion(contratoId, sub);
            const noLeidos = noLeidosPorSesion.get(clave) || 0;
            const badgeHtml = noLeidos > 0 ? `<span class="mcp2p-badge-noleido">${noLeidos}</span>` : "";

            btn.innerHTML = `${icono} ${iconoRol} ${titulo} ${badgeHtml}`;
            btn.classList.remove("activo-remitente", "activo-destinatario");
            if (sub === subActiva) {
                btn.classList.add(sub === "remitente" ? "activo-remitente" : "activo-destinatario");
            }
        });
    }

    async function montarChatP2P({
        contenedorId = "",
        contenedor = "",
        contratoId,
        rolEnPedido = "CLIENTE",
        canalSubClave = "",
        mostrarSelectorSubCanales = null,
        preconectarAmbos = null,
        onMensajeRecibido = null
    }) {
        inyectarEstilosChatP2P();
        const idLimpio = String(contenedorId || contenedor || "").replace(/^#/, "").trim();
        const contenedorEl = idLimpio ? document.getElementById(idLimpio) : null;
        if (!contenedorEl || !contratoId) return;

        if (!global.MacondoP2PEvidencia?.iniciarCanalChatP2P) {
            contenedorEl.innerHTML = `<small style="color:#ffaa00;">⚠️ Falta cargar shared/p2p-evidencia-canal.js</small>`;
            return;
        }

        const esMensajero = String(rolEnPedido || "").toUpperCase() === "MENSAJERO";
        const mostrarTabs =
            mostrarSelectorSubCanales !== null ? Boolean(mostrarSelectorSubCanales) : esMensajero;
        const debePreconectar =
            preconectarAmbos !== null ? Boolean(preconectarAmbos) : esMensajero;

        const esCyber = esMensajero || document.body?.classList.contains("cyber-theme");
        const miCodigo = obtenerCodigoLocal();
        const contratoNorm = normalizarId(contratoId);
        const subClaveNorm = String(canalSubClave || (esMensajero ? "remitente" : "destinatario"))
            .trim()
            .toLowerCase();
        const claveSesionVisible = construirClaveSesion(contratoId, subClaveNorm);
        const etiquetaSub = subClaveNorm ? ` · ${subClaveNorm.toUpperCase()}` : "";

        const htmlTabs = mostrarTabs
            ? `
                <div class="mcp2p-tabs">
                    <button type="button" class="mcp2p-tab" id="mcp2p-tab-${escaparHTML(idLimpio)}-remitente">
                        📤 Remitente
                    </button>
                    <button type="button" class="mcp2p-tab" id="mcp2p-tab-${escaparHTML(idLimpio)}-destinatario">
                        📥 Destinatario
                    </button>
                </div>
            `
            : "";

        contenedorEl.innerHTML = `
            <div class="mcp2p-chat ${esCyber ? "tema-cyber" : ""}">
                ${htmlTabs}
                <div class="mcp2p-chat-header">
                    <strong>💬 Chat P2P · ${escaparHTML(contratoId)}${escaparHTML(etiquetaSub)}</strong>
                    <span class="mcp2p-chat-estado" id="mcp2p-estado-${escaparHTML(idLimpio)}">⏳ INICIANDO P2P</span>
                </div>
                <div class="mcp2p-chat-mensajes" id="mcp2p-lista-${escaparHTML(idLimpio)}"></div>
                <form class="mcp2p-chat-form" id="mcp2p-form-${escaparHTML(idLimpio)}">
                    <label class="mcp2p-chat-btn" style="display:flex;align-items:center;padding:0 9px;" title="Enviar foto por WebTorrent P2P">
                        📸
                        <input type="file" accept="image/*" capture="environment" style="display:none;" id="mcp2p-foto-${escaparHTML(idLimpio)}" />
                    </label>
                    <input type="text" class="mcp2p-chat-input" id="mcp2p-inp-${escaparHTML(idLimpio)}" placeholder="Escribe un mensaje directo..." autocomplete="off" />
                    <button type="submit" class="mcp2p-chat-btn">Enviar</button>
                </form>
            </div>
        `;

        const listaEl = document.getElementById(`mcp2p-lista-${idLimpio}`);
        const estadoEl = document.getElementById(`mcp2p-estado-${idLimpio}`);
        const formEl = document.getElementById(`mcp2p-form-${idLimpio}`);
        const inputEl = document.getElementById(`mcp2p-inp-${idLimpio}`);
        const fotoEl = document.getElementById(`mcp2p-foto-${idLimpio}`);

        listaEl?.addEventListener("click", (e) => {
            const btnFoto = e.target.closest("[data-evidencia-hash]");
            if (btnFoto) {
                abrirVisorImagen(btnFoto.dataset.evidenciaHash);
            }
        });

        const appendMensaje = (msg, subMsg = subClaveNorm) => {
            if (!listaEl || !msg) return;
            if (msg.id && listaEl.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"]`)) return;
            const placeholder = listaEl.querySelector("small");
            if (placeholder) placeholder.remove();
            listaEl.insertAdjacentHTML("beforeend", crearHtmlMensaje(msg, miCodigo, subMsg));
            listaEl.scrollTop = listaEl.scrollHeight;
        };

        const actualizarEstado = (estado) => {
            if (!estadoEl) return;
            const info = traducirEstado(estado);
            estadoEl.textContent = info.texto;
            estadoEl.classList.toggle("conectado", info.conectado);
        };

        if (contratoActualId && normalizarId(contratoActualId) !== contratoNorm) {
            cerrarCanalesDeContratoDistinto(contratoNorm);
        }
        contratoActualId = contratoId;
        subClaveVisibleActual = subClaveNorm;
        noLeidosPorSesion.set(claveSesionVisible, 0);

        const manejarMensaje = (msg, subMsg) => {
            const esVisible =
                normalizarId(contratoActualId) === contratoNorm && subClaveVisibleActual === subMsg;
            if (esVisible) {
                appendMensaje(msg, subMsg);
            } else {
                const clave = construirClaveSesion(contratoId, subMsg);
                noLeidosPorSesion.set(clave, (noLeidosPorSesion.get(clave) || 0) + 1);
                actualizarBadgesTabs(idLimpio, contratoId, subClaveVisibleActual);
            }
            if (typeof onMensajeRecibido === "function") {
                onMensajeRecibido({
                    ...msg,
                    canalSubClave: subMsg,
                    remitenteEtiqueta: obtenerEtiquetaNotificacion(msg?.rol, subMsg)
                });
            }
        };

        const manejarEstado = (est, subEst) => {
            if (normalizarId(contratoActualId) !== contratoNorm) return;
            if (subClaveVisibleActual === subEst) {
                actualizarEstado(est);
            }
            actualizarBadgesTabs(idLimpio, contratoId, subClaveVisibleActual);
        };

        const canalActivo = await asegurarCanalSesion({
            contratoId,
            rolEnPedido,
            subClave: subClaveNorm,
            onMensaje: manejarMensaje,
            onEstado: manejarEstado
        });

        canalVisibleActual = canalActivo;
        actualizarEstado(canalActivo?.obtenerEstado?.() || "INICIANDO_P2P");
        actualizarBadgesTabs(idLimpio, contratoId, subClaveNorm);

        if (debePreconectar) {
            SUBCANALES_MENSAJERO.filter((s) => s !== subClaveNorm).forEach((subOtro) => {
                asegurarCanalSesion({
                    contratoId,
                    rolEnPedido,
                    subClave: subOtro,
                    onMensaje: manejarMensaje,
                    onEstado: manejarEstado
                }).then(() => {
                    if (normalizarId(contratoActualId) === contratoNorm) {
                        actualizarBadgesTabs(idLimpio, contratoId, subClaveVisibleActual);
                    }
                });
            });
        }

        if (mostrarTabs) {
            SUBCANALES_MENSAJERO.forEach((sub) => {
                const btn = document.getElementById(`mcp2p-tab-${idLimpio}-${sub}`);
                if (!btn) return;
                btn.onclick = () => {
                    if (subClaveVisibleActual === sub) return;
                    montarChatP2P({
                        contenedorId: idLimpio,
                        contratoId,
                        rolEnPedido,
                        canalSubClave: sub,
                        mostrarSelectorSubCanales: mostrarTabs,
                        preconectarAmbos: debePreconectar,
                        onMensajeRecibido
                    });
                };
            });
        }

        const historial = canalActivo?.obtenerHistorialLocal?.() || [];
        if (historial.length === 0) {
            listaEl.innerHTML = `<small style="opacity:0.65; text-align:center; margin:auto;">Sin mensajes aún. El chat viaja directo P2P sin guardar en Firebase.</small>`;
        } else {
            historial.forEach((m) => appendMensaje(m, subClaveNorm));
        }

        const obtenerCanalVigente = () =>
            canalesPorSesion.get(claveSesionVisible)?.canal || canalActivo;

        formEl.addEventListener("submit", (e) => {
            e.preventDefault();
            const txt = inputEl.value.trim();
            const canal = obtenerCanalVigente();
            if (!txt || !canal) return;
            const res = canal.enviarTexto(txt);
            if (res?.ok && res.mensaje) {
                appendMensaje(res.mensaje, subClaveNorm);
                inputEl.value = "";
            }
        });

        fotoEl.addEventListener("change", async (e) => {
            const file = e.target.files?.[0];
            const canal = obtenerCanalVigente();
            if (!file || !canal) return;
            try {
                const ev = await global.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(file, {
                    contratoId,
                    etapa: "CHAT_P2P"
                });
                const res = canal.enviarTexto(
                    "Evidencia fotográfica enviada por WebTorrent P2P",
                    ev
                );
                if (res?.ok && res.mensaje) {
                    appendMensaje(res.mensaje, subClaveNorm);
                }
            } catch (err) {
                alert("No se pudo enviar la foto por P2P: " + err.message);
            } finally {
                fotoEl.value = "";
            }
        });
    }

    function desmontarChatP2P(contratoId = null, canalSubClave = null) {
        const cerrarTodos = contratoId === null && canalSubClave === null;
        if (cerrarTodos) {
            for (const [clave, entry] of Array.from(canalesPorSesion.entries())) {
                global.MacondoP2PEvidencia?.cerrarCanalChatP2P(entry.contratoId, true, entry.subClave);
                canalesPorSesion.delete(clave);
                promesasEnVueloPorSesion.delete(clave);
                noLeidosPorSesion.delete(clave);
            }
            canalVisibleActual = null;
            contratoActualId = null;
            subClaveVisibleActual = "";
            document.getElementById("macondo-p2p-drawer")?.remove();
            return;
        }

        const idNorm = contratoId ? normalizarId(contratoId) : normalizarId(contratoActualId);
        if (!idNorm) return;

        if (canalSubClave !== null) {
            const subCerrar = String(canalSubClave).trim().toLowerCase();
            const clave = construirClaveSesion(idNorm, subCerrar);
            const entry = canalesPorSesion.get(clave);
            if (entry) {
                global.MacondoP2PEvidencia?.cerrarCanalChatP2P(entry.contratoId, true, entry.subClave);
                canalesPorSesion.delete(clave);
                promesasEnVueloPorSesion.delete(clave);
                noLeidosPorSesion.delete(clave);
            } else {
                global.MacondoP2PEvidencia?.cerrarCanalChatP2P(
                    contratoId || contratoActualId,
                    true,
                    subCerrar
                );
            }
            if (idNorm === normalizarId(contratoActualId) && subCerrar === subClaveVisibleActual) {
                canalVisibleActual = null;
                subClaveVisibleActual = "";
            }
            return;
        }

        for (const [clave, entry] of Array.from(canalesPorSesion.entries())) {
            if (entry.contratoNorm === idNorm) {
                global.MacondoP2PEvidencia?.cerrarCanalChatP2P(entry.contratoId, true, entry.subClave);
                canalesPorSesion.delete(clave);
                promesasEnVueloPorSesion.delete(clave);
                noLeidosPorSesion.delete(clave);
            }
        }
        if (idNorm === normalizarId(contratoActualId)) {
            canalVisibleActual = null;
            contratoActualId = null;
            subClaveVisibleActual = "";
        }
        document.getElementById("macondo-p2p-drawer")?.remove();
    }

    global.MacondoP2PChatUI = {
        montarChatP2P,
        montar: montarChatP2P,
        desmontarChatP2P,
        obtenerEtiquetaNotificacion,
        abrirVisorImagen,
        difundirEvidenciaATodos
    };
})(window);