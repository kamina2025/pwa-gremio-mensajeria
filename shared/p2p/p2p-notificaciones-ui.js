/**
 * PROTOCOLO MACONDO P2P - NOTIFICACIONES TOAST, NATIVAS Y DRAWER FLOTANTE
 * Ubicación: shared/p2p/p2p-notificaciones-ui.js
 */
(function (global) {
    "use strict";

    const ns = (global.__MACONDO_P2P_INTERNAL__ = global.__MACONDO_P2P_INTERNAL__ || {});

    function abrirDrawerChatFlotante({ contratoId, rolEnPedido, subClaveNorm }) {
        const { escaparTextoSeguro } = ns.utils;
        const esMensajero = String(rolEnPedido || "").toUpperCase() === "MENSAJERO";
        let drawer = document.getElementById("macondo-p2p-drawer");

        if (!drawer) {
            drawer = document.createElement("div");
            drawer.id = "macondo-p2p-drawer";
            drawer.style.cssText =
                "position:fixed;right:12px;bottom:14px;z-index:100090;" +
                "width:min(94vw,380px);max-height:78vh;display:flex;flex-direction:column;" +
                "background:#0c080f;border:1.5px solid #00e5ff;border-radius:10px;" +
                "box-shadow:0 12px 32px rgba(0,0,0,0.68),0 0 18px rgba(0,229,255,0.22);" +
                "overflow:hidden;";

            drawer.innerHTML =
                `<div style="display:flex;justify-content:space-between;align-items:center;` +
                `padding:8px 12px;background:#12091b;border-bottom:1px solid #291f33;` +
                `color:#00e5ff;font-family:monospace;font-size:0.8rem;">` +
                `<span>💬 Chat rápido · ${escaparTextoSeguro(contratoId)}</span>` +
                `<button type="button" id="macondo-p2p-drawer-cerrar" ` +
                `style="background:transparent;border:1px solid #ff3366;color:#ff3366;` +
                `border-radius:4px;padding:2px 8px;cursor:pointer;font-weight:bold;">✕</button>` +
                `</div>` +
                `<div id="macondo-p2p-drawer-body" style="padding:8px;overflow-y:auto;"></div>`;

            document.body.appendChild(drawer);
            drawer.querySelector("#macondo-p2p-drawer-cerrar").onclick = () => drawer.remove();
        }

        if (typeof global.MacondoP2PChatUI?.montarChatP2P === "function") {
            global.MacondoP2PChatUI.montarChatP2P({
                contenedorId: "macondo-p2p-drawer-body",
                contratoId,
                rolEnPedido,
                canalSubClave: subClaveNorm,
                mostrarSelectorSubCanales: esMensajero,
                preconectarAmbos: esMensajero
            });
        }

        setTimeout(() => {
            const inp = drawer.querySelector(".mcp2p-chat-input");
            if (inp) inp.focus();
        }, 200);
    }

    function enfocarInterfazChat(ctx) {
        try {
            global.focus?.();
        } catch {
            /* ignorar */
        }
        global.dispatchEvent(
            new CustomEvent("macondo:abrir-chat-p2p", {
                detail: {
                    contratoId: ctx.contratoId,
                    clave: ctx.clave,
                    rol: ctx.rolEnPedido,
                    canalSubClave: ctx.subClaveNorm
                }
            })
        );

        const chatEmbebido =
            document.getElementById("contenedor-chat-p2p-mensajero") ||
            document.querySelector(".mcp2p-chat");
        const embebidoVisible = Boolean(chatEmbebido && chatEmbebido.offsetParent !== null);

        if (embebidoVisible) {
            chatEmbebido.scrollIntoView({ behavior: "smooth", block: "center" });
            const inp = chatEmbebido.querySelector(".mcp2p-chat-input");
            if (inp) setTimeout(() => inp.focus(), 200);
        } else {
            abrirDrawerChatFlotante(ctx);
        }
    }

    function notificarMensajeEntrante(msgObj, ctx) {
        if (!msgObj) return;
        const { escaparTextoSeguro, obtenerEtiquetaEmisor } = ns.utils;

        const esEvidenciaFoto = Boolean(msgObj.evidencia?.sha256);
        const etapaRaw = msgObj.evidencia?.etapa || "";
        const etapaLabel =
            etapaRaw === "RECOGIDA_ORIGEN"
                ? "Recogida"
                : etapaRaw === "ENTREGA_DESTINO"
                  ? "Entrega"
                  : "P2P";
        const texto = esEvidenciaFoto
            ? msgObj.texto || `Nueva evidencia fotográfica (${etapaLabel})`
            : msgObj.texto || "Nuevo mensaje P2P";
        const emisorLabel = obtenerEtiquetaEmisor(msgObj.rol, msgObj.subClave || ctx.subClaveNorm);

        if (navigator.userActivation?.hasBeenActive && navigator.vibrate) {
            try {
                navigator.vibrate(esEvidenciaFoto ? [120, 50, 120, 50, 160] : [90, 40, 90]);
            } catch {
                /* ignorar */
            }
        }

        let toast = document.getElementById("macondo-p2p-toast");
        if (!toast) {
            toast = document.createElement("div");
            toast.id = "macondo-p2p-toast";
            document.body.appendChild(toast);
        }

        const borderColor = esEvidenciaFoto ? "#ffaa00" : "#00f0ff";
        const shadowColor = esEvidenciaFoto ? "rgba(255,170,0,0.34)" : "rgba(0,240,255,0.28)";
        const tituloToast = esEvidenciaFoto
            ? `📸 Evidencia de ${escaparTextoSeguro(etapaLabel)} (${escaparTextoSeguro(emisorLabel)}) — Toca para ver`
            : `💬 Chat P2P (${escaparTextoSeguro(emisorLabel)}) — Toca para abrir`;

        toast.style.cssText =
            `position:fixed;top:14px;right:14px;z-index:100080;max-width:min(92vw,350px);` +
            `background:#0d1117;border:1.5px solid ${borderColor};color:#e6ffff;padding:10px 14px;` +
            `border-radius:10px;font-family:monospace;font-size:0.8rem;` +
            `box-shadow:0 8px 24px ${shadowColor};cursor:pointer;`;

        toast.onclick = () => {
            toast.remove();
            enfocarInterfazChat(ctx);
            if (esEvidenciaFoto && typeof global.MacondoP2PChatUI?.abrirVisorImagen === "function") {
                global.MacondoP2PChatUI.abrirVisorImagen(msgObj.evidencia);
            }
        };

        const extraHash = esEvidenciaFoto
            ? `<small style="display:block;margin-top:4px;color:#ffaa00;">SHA-256: ${escaparTextoSeguro(String(msgObj.evidencia.sha256).slice(0, 16))}...</small>`
            : "";

        toast.innerHTML =
            `<strong style="color:${borderColor};display:block;margin-bottom:3px;">${tituloToast}</strong>` +
            `<span>${escaparTextoSeguro(texto)}</span>${extraHash}`;

        clearTimeout(toast._hideTimer);
        toast._hideTimer = setTimeout(() => toast.remove(), esEvidenciaFoto ? 9500 : 6500);

        if ("Notification" in global && global.Notification.permission === "granted") {
            try {
                const tituloNotif = esEvidenciaFoto
                    ? `📸 Evidencia ${etapaLabel} — ${emisorLabel}`
                    : `Macondo P2P — ${emisorLabel}`;
                const notif = new global.Notification(tituloNotif, {
                    body: texto,
                    tag: esEvidenciaFoto
                        ? `macondo-p2p-foto-${ctx.claveMapa}`
                        : `macondo-p2p-${ctx.claveMapa}`
                });
                notif.onclick = () => {
                    notif.close();
                    enfocarInterfazChat(ctx);
                    if (esEvidenciaFoto && typeof global.MacondoP2PChatUI?.abrirVisorImagen === "function") {
                        global.MacondoP2PChatUI.abrirVisorImagen(msgObj.evidencia);
                    }
                };
            } catch {
                /* ignorar */
            }
        }
    }

    ns.ui = {
        abrirDrawerChatFlotante,
        enfocarInterfazChat,
        notificarMensajeEntrante
    };
})(window);