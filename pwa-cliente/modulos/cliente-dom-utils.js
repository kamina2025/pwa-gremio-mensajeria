/**
 * PROTOCOLO MACONDO SOLAR - UTILIDADES DOM, RELOJ Y NAVEGACIÓN
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-dom-utils.js
 */

import { TITULOS_VISTAS } from "./cliente-config.js";

export function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function setTextoSeguro(id, valor) {
    const el = document.getElementById(id);
    if (el) el.textContent = valor;
}

export function generarIdContratoUnico() {
    const tiempoBase36 = Date.now().toString(36).slice(-3).toUpperCase();
    const aleatorio = Math.floor(100 + Math.random() * 900);
    return `#SOL-${tiempoBase36}${aleatorio}`;
}

export function iniciarRelojLocal() {
    if (window.__relojClienteInterval) {
        clearInterval(window.__relojClienteInterval);
    }
    const actualizar = () => {
        const ahora = new Date().toLocaleTimeString("es-CO", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });
        setTextoSeguro("reloj-nodo", `${ahora.slice(0, 5)} COT`);
        setTextoSeguro("sidebar-reloj", `${ahora} COT`);
    };
    actualizar();
    window.__relojClienteInterval = setInterval(actualizar, 1000);
}

export function toggleSidebar(abrir) {
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (!sidebar || !backdrop) return;

    sidebar.classList.toggle("open", Boolean(abrir));
    backdrop.classList.toggle("visible", Boolean(abrir));
}

export function navegarVista(idVista, hooksVista = {}) {
    console.log(`🧭 [CLIENTE_NAV]: Cambiando a vista -> ${idVista}`);
    document.querySelectorAll(".app-view").forEach((v) => v.classList.remove("active"));
    const vistaObjetivo = document.getElementById(idVista);
    if (vistaObjetivo) vistaObjetivo.classList.add("active");

    document.querySelectorAll(".nav-item, .bottom-tab").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-vista") === idVista);
    });

    if (TITULOS_VISTAS[idVista]) {
        setTextoSeguro("topbar-titulo-vista", TITULOS_VISTAS[idVista]);
    }

    if (typeof hooksVista[idVista] === "function") {
        hooksVista[idVista]();
    }

    toggleSidebar(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
}