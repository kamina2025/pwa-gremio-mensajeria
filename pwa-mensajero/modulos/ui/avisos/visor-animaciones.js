/**
 * PROTOCOLO MACONDO - VISOR DE ANIMACIONES Y MODALES DE PROGRESO
 * Ubicación: pwa-mensajero/modulos/ui/avisos/visor-animaciones.js
 */

function escaparTextoHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function mapearTipoAEstado(tipo) {
    const t = String(tipo || "").toLowerCase();
    if (t === "success" || t === "exito") return "exito";
    if (t === "warning" || t === "advertencia" || t === "warn") return "advertencia";
    if (t === "error" || t === "danger") return "error";
    return "procesando";
}

export class VisorAnimacionesProgreso {
    constructor() {
        this.overlayId = "cyber-modal-overlay";
        this.cardId = "cyber-modal-card";
        this.toastContainerId = "cyber-toast-container";
        this.avisosActivos = new Map();
        this.contadorToasts = 0;

        console.log("🚀 [VisorAnimaciones] Singleton de avisos inicializado.");
        if (typeof document !== "undefined") {
            this.asegurarEstructuraDOM();
        }
    }

    emitirHaptico(pattern = 50) {
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
            try {
                navigator.vibrate(pattern);
            } catch (e) {
                console.warn("[VisorAnimaciones] Vibración háptica restringida:", e);
            }
        }
    }

    asegurarEstructuraDOM() {
        if (!document.getElementById(this.toastContainerId)) {
            const toastContainer = document.createElement("div");
            toastContainer.id = this.toastContainerId;
            toastContainer.className = "cyber-toast-container";
            toastContainer.setAttribute("aria-live", "polite");
            toastContainer.setAttribute("aria-atomic", "true");
            document.body.appendChild(toastContainer);
        }

        if (!document.getElementById(this.overlayId)) {
            const overlay = document.createElement("div");
            overlay.id = this.overlayId;
            overlay.className = "cyber-modal-overlay hidden";
            overlay.setAttribute("role", "dialog");
            overlay.setAttribute("aria-modal", "true");
            overlay.innerHTML = `<div class="cyber-modal-card" id="${this.cardId}"></div>`;
            document.body.appendChild(overlay);
        }
    }

    mostrarModal(titulo = "PROCESANDO TAREA", subtitulo = "Ejecutando operaciones Local-First...") {
        console.log(`[VisorAnimaciones] Apertura de Modal: "${titulo}"`);
        this.asegurarEstructuraDOM();

        const overlay = document.getElementById(this.overlayId);
        const card = document.getElementById(this.cardId);

        if (!overlay || !card) return;

        card.innerHTML = `
            <div class="progreso-spinner-container" style="position: relative; width: 64px; height: 64px; margin: 0 auto 16px auto;">
                <div class="cyber-spinner" style="width: 100%; height: 100%; border: 4px solid rgba(0, 229, 255, 0.15); border-top: 4px solid #00e5ff; border-right: 4px solid #ff3366; border-radius: 50%; animation: spinCyber 1s linear infinite;"></div>
                <div class="cyber-icon-center" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); font-size: 22px;">⚡</div>
            </div>
            <h3 id="txt-progreso-titulo" class="progreso-titulo" style="margin: 0 0 8px 0; font-size: 1.1rem; color: #00e5ff; text-align: center; font-family: var(--cyber-font, monospace);">${escaparTextoHTML(titulo)}</h3>
            <p id="txt-progreso-subtitulo" class="progreso-subtitulo" style="margin: 0 0 16px 0; font-size: 0.85rem; color: #a3b1c2; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escaparTextoHTML(subtitulo)}</p>
            
            <div class="progreso-bar-track" style="width: 100%; height: 8px; background: #30363d; border-radius: 4px; overflow: hidden; margin-bottom: 8px;">
                <div id="progreso-bar-fill" class="progreso-bar-fill" style="width: 0%; height: 100%; background: linear-gradient(90deg, #00e5ff, #39ff14); transition: width 0.3s ease;"></div>
            </div>

            <div class="progreso-stats" style="display: flex; justify-content: space-between; font-size: 0.8rem; color: #a3b1c2; font-weight: bold; font-family: monospace;">
                <span id="txt-progreso-conteo">0/0</span>
                <span id="txt-progreso-porcentaje">0%</span>
            </div>
        `;

        overlay.classList.remove("hidden");
        this.emitirHaptico(30);
    }

    actualizarProgreso(actual, total, subtextoInfo = "") {
        const overlay = document.getElementById(this.overlayId);
        if (!overlay || overlay.classList.contains("hidden")) return;

        const pct = Math.min(100, Math.max(0, Math.round((actual / Math.max(1, total)) * 100) || 0));

        const fillEl = document.getElementById("progreso-bar-fill");
        const pctEl = document.getElementById("txt-progreso-porcentaje");
        const conteoEl = document.getElementById("txt-progreso-conteo");
        const subtituloEl = document.getElementById("txt-progreso-subtitulo");

        if (fillEl) fillEl.style.width = `${pct}%`;
        if (pctEl) pctEl.innerText = `${pct}%`;
        if (conteoEl) conteoEl.innerText = `${actual}/${total}`;
        if (subtextoInfo && subtituloEl) subtituloEl.innerText = subtextoInfo;
    }

    ocultarModal() {
        console.log("[VisorAnimaciones] Ocultando Modal Principal.");
        const overlay = document.getElementById(this.overlayId);
        if (overlay) {
            overlay.classList.add("hidden");
        }
    }

    /**
     * Despliega un Toast dinámico. Soporta tanto objeto de configuración como llamada corta (mensaje, tipo).
     */
    mostrarAvisoProceso(configOrMensaje, tipoCorto = "info") {
        let opciones;
        let autoCerrarMs = 0;

        if (typeof configOrMensaje === "string") {
            this.contadorToasts += 1;
            const estadoMapeado = mapearTipoAEstado(tipoCorto);
            opciones = {
                id: `rapido-${Date.now()}-${this.contadorToasts}`,
                titulo: estadoMapeado === "error" ? "ALERTA" : estadoMapeado === "exito" ? "COMPLETADO" : "SISTEMA",
                mensaje: configOrMensaje,
                estado: estadoMapeado,
                progreso: 100,
                acciones: []
            };
            autoCerrarMs = estadoMapeado === "error" ? 4000 : 2800;
        } else {
            opciones = configOrMensaje || {};
        }

        const {
            id = `toast-${Date.now()}-${++this.contadorToasts}`,
            titulo = "Procesando...",
            mensaje = "",
            estado = "procesando",
            progreso = 0,
            acciones = []
        } = opciones;

        this.asegurarEstructuraDOM();
        const container = document.getElementById(this.toastContainerId);
        if (!container) return id;

        const registroPrevio = this.avisosActivos.get(id);
        if (registroPrevio?.timeoutId) {
            clearTimeout(registroPrevio.timeoutId);
        }

        let toastEl = document.getElementById(`toast-proc-${id}`);

        if (!toastEl) {
            toastEl = document.createElement("div");
            toastEl.id = `toast-proc-${id}`;
            container.appendChild(toastEl);
        }

        toastEl.className = `cyber-toast toast-${estado}`;

        if (estado === "error") this.emitirHaptico([100, 50, 100]);
        if (estado === "exito") this.emitirHaptico(40);

        const pctLimpio = Math.min(100, Math.max(0, Number(progreso) || 0));

        toastEl.innerHTML = `
            <div class="cyber-toast-header">
                <span>${escaparTextoHTML(titulo)}</span>
                <span class="cyber-pct">${Math.round(pctLimpio)}%</span>
            </div>
            ${mensaje ? `<div class="cyber-toast-body">${escaparTextoHTML(mensaje)}</div>` : ""}
            <div class="cyber-progress-bar-bg">
                <div class="cyber-progress-bar-fill" style="width: ${pctLimpio}%;"></div>
            </div>
            <div class="cyber-toast-actions" id="actions-${escaparTextoHTML(id)}"></div>
        `;

        const actionsContainer = toastEl.querySelector(`#actions-${CSS.escape(String(id))}`);
        if (Array.isArray(acciones) && acciones.length > 0 && actionsContainer) {
            acciones.forEach((act) => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = `cyber-btn-touch ${act.clase || ""}`;
                btn.innerText = act.texto;
                btn.addEventListener("click", (e) => {
                    this.emitirHaptico(30);
                    if (typeof act.accion === "function") {
                        act.accion(id, e);
                    }
                });
                actionsContainer.appendChild(btn);
            });
        }

        this.avisosActivos.set(id, { element: toastEl, progreso: pctLimpio, estado, timeoutId: null });

        if (autoCerrarMs > 0) {
            this.cerrarAvisoProceso(id, autoCerrarMs);
        }

        return id;
    }

    actualizarProgresoProceso(id, progreso, mensaje = null, nuevoEstado = null) {
        const toastEl = document.getElementById(`toast-proc-${id}`);
        if (!toastEl) return;

        if (nuevoEstado) {
            toastEl.className = `cyber-toast toast-${nuevoEstado}`;
            if (nuevoEstado === "error") this.emitirHaptico([100, 50, 100]);
        }

        const fillEl = toastEl.querySelector(".cyber-progress-bar-fill");
        const pctEl = toastEl.querySelector(".cyber-pct");
        const bodyEl = toastEl.querySelector(".cyber-toast-body");

        const pctLimpio = Math.min(100, Math.max(0, Number(progreso) || 0));
        if (fillEl) fillEl.style.width = `${pctLimpio}%`;
        if (pctEl) pctEl.innerText = `${Math.round(pctLimpio)}%`;
        if (mensaje !== null && bodyEl) bodyEl.innerText = mensaje;
    }

    cerrarAvisoProceso(id, delayMs = 0) {
        const registro = this.avisosActivos.get(id);
        if (registro?.timeoutId) {
            clearTimeout(registro.timeoutId);
        }

        const timeoutId = setTimeout(() => {
            const toastEl = document.getElementById(`toast-proc-${id}`);
            if (toastEl) {
                toastEl.style.opacity = "0";
                toastEl.style.transform = "translateY(15px)";
                toastEl.style.transition = "all 0.25s ease-out";
                setTimeout(() => {
                    if (toastEl.parentNode) {
                        toastEl.parentNode.removeChild(toastEl);
                    }
                    this.avisosActivos.delete(id);
                }, 250);
            } else {
                this.avisosActivos.delete(id);
            }
        }, delayMs);

        if (registro) {
            registro.timeoutId = timeoutId;
        }
    }
}

export const visorAnimaciones = new VisorAnimacionesProgreso();

if (typeof window !== "undefined") {
    window.visorAnimaciones = visorAnimaciones;
    window.mostrarAvisoProceso = (configOrMsg, tipo) => visorAnimaciones.mostrarAvisoProceso(configOrMsg, tipo);
    window.actualizarProgresoProceso = (id, pct, msg, est) => visorAnimaciones.actualizarProgresoProceso(id, pct, msg, est);
    window.cerrarAvisoProceso = (id, delay) => visorAnimaciones.cerrarAvisoProceso(id, delay);
}