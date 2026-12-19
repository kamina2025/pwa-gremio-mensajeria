/**
 * PROTOCOLO MACONDO - GESTIÓN DE MODALIDADES Y ROLES OPERATIVOS
 * Ubicación: pwa-mensajero/modulos/modalidad-controller.js
 */

export function verificarModalidadInicial() {
    const modalidadGuardada = localStorage.getItem("modalidad_activa");
    if (!modalidadGuardada) {
        console.log("👤 [MODALIDAD]: Sin modalidad previa. Estableciendo vista inicial en selector.");
        localStorage.setItem("vista_activa", "pestana-selector-modalidad");
        return "pestana-selector-modalidad";
    }
    return localStorage.getItem("vista_activa") || "pestana-ruta-activa";
}

export function abrirSelectorModalidades() {
    console.log("🔀 [MODALIDAD]: Solicitando cambio de rol/modalidad operativa...");
    if (typeof window !== "undefined" && typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña("pestana-selector-modalidad", true);
    }
}

export function seleccionarModalidadOperativa(modo) {
    const modoNormalizado = String(modo || "mensajero").trim().toLowerCase();
    console.log(`🎯 [MODALIDAD]: Modalidad seleccionada -> [${modoNormalizado.toUpperCase()}]`);
    localStorage.setItem("modalidad_activa", modoNormalizado);

    if (typeof window !== "undefined" && typeof window.renderizarMenuPorModalidad === "function") {
        window.renderizarMenuPorModalidad();
    }

    document.dispatchEvent(new CustomEvent("modalidadCambiada", { detail: { modo: modoNormalizado } }));

    if (modoNormalizado === "cliente") {
        window.location.href = "../pwa-cliente/index.html";
        return;
    }

    const vistaDestino = {
        mensajero: "pestana-ruta-activa",
        restaurante: "pestana-en-pool",
        bodega: "pestana-ruta-crear"
    }[modoNormalizado] || "pestana-ruta-activa";

    if (typeof window !== "undefined" && typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña(vistaDestino, true);
    }
}

if (typeof window !== "undefined") {
    window.abrirSelectorModalidades = abrirSelectorModalidades;
    window.seleccionarModalidadOperativa = seleccionarModalidadOperativa;
}