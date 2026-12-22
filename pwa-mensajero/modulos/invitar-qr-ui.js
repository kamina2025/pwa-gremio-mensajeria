/**
 * PROTOCOLO MACONDO - VISTA DE INVITACIÓN RÁPIDA POR QR (CLIENTE & MENSAJERO)
 * Ruta: pwa-gremio-mensajeria/pwa-mensajero/modulos/invitar-qr-ui.js
 */

import { generarQRSVG } from "../../shared/carne-ui/qr-svg-generator.js";

const URLS_INVITACION = {
    cliente: {
        url: "https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-cliente/",
        titulo: "Macondo Solar · Pide o rastrea tu envío",
        texto: "Abre la app de clientes aquí (sin crear cuenta para recibir):"
    },
    mensajero: {
        url: "https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-mensajero/",
        titulo: "Gremio Macondo · PWA Mensajeros",
        texto: "Únete y abre la app para tomar rutas y entregas:"
    }
};

async function copiarTexto(texto) {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(texto);
        return;
    }
    const ta = document.createElement("textarea");
    ta.value = texto;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
}

export function renderizarVistaInvitarQR() {
    const boxCliente = document.getElementById("qr-invitar-cliente");
    const boxMensajero = document.getElementById("qr-invitar-mensajero");

    if (boxCliente) {
        boxCliente.innerHTML = generarQRSVG(URLS_INVITACION.cliente.url, 220);
    }
    if (boxMensajero) {
        boxMensajero.innerHTML = generarQRSVG(URLS_INVITACION.mensajero.url, 220);
    }

    document.querySelectorAll("[data-qr-copiar]").forEach((btn) => {
        if (btn.dataset.bound === "1") return;
        btn.dataset.bound = "1";
        btn.addEventListener("click", async () => {
            const tipo = btn.getAttribute("data-qr-copiar");
            const data = URLS_INVITACION[tipo];
            if (!data) return;
            try {
                await copiarTexto(data.url);
                const orig = btn.textContent;
                btn.textContent = "✅ ¡Copiado!";
                setTimeout(() => { btn.textContent = orig; }, 1600);
            } catch {
                alert(`Copia este enlace:\n${data.url}`);
            }
        });
    });

    document.querySelectorAll("[data-qr-compartir]").forEach((btn) => {
        if (btn.dataset.bound === "1") return;
        btn.dataset.bound = "1";
        btn.addEventListener("click", async () => {
            const tipo = btn.getAttribute("data-qr-compartir");
            const data = URLS_INVITACION[tipo];
            if (!data) return;

            if (navigator.share) {
                await navigator.share({
                    title: data.titulo,
                    text: data.texto,
                    url: data.url
                }).catch(() => {});
            } else {
                const waText = `${data.texto}\n${data.url}`;
                window.open(`https://wa.me/?text=${encodeURIComponent(waText)}`, "_blank", "noopener");
            }
        });
    });
}

if (typeof window !== "undefined") {
    window.renderizarVistaInvitarQR = renderizarVistaInvitarQR;
}