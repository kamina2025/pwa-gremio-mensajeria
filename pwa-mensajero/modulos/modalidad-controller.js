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
    if (typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña("pestana-selector-modalidad", true);
    }
}

export function seleccionarModalidadOperativa(modo) {
    console.log(`🎯 [MODALIDAD]: Modalidad seleccionada -> [${modo.toUpperCase()}]`);
    localStorage.setItem("modalidad_activa", modo);

    if (typeof window.renderizarMenuPorModalidad === "function") {
        window.renderizarMenuPorModalidad();
    }

    document.dispatchEvent(new CustomEvent("modalidadCambiada", { detail: { modo } }));

    switch (modo) {
        case "mensajero":
            window.alternarVistaPestaña("pestana-ruta-activa", true);
            break;
        case "restaurante":
            window.alternarVistaPestaña("pestana-en-pool", true);
            break;
        case "cliente":
            window.location.href = "../pwa-cliente/remitente/index.html";
            break;
        case "bodega":
            window.alternarVistaPestaña("pestana-ruta-crear", true);
            break;
        default:
            window.alternarVistaPestaña("pestana-ruta-activa", true);
            break;
    }
}

window.abrirSelectorModalidades = abrirSelectorModalidades;
window.seleccionarModalidadOperativa = seleccionarModalidadOperativa;