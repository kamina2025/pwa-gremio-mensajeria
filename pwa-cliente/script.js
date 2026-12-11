/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR PRINCIPAL DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

import { cargarVistasModulares } from "./modulos/cliente-view-loader.js";
import { inicializarDelegacionEventosUI } from "./modulos/cliente-ui-router.js";
import {
    inicializarNegociosAliados,
    seleccionarCategoriaNegocio,
    renderizarNegociosAliadosUI,
    abrirPedidoNegocio,
    cerrarPedidoNegocio,
    cambiarCantidadProductoNegocio,
    actualizarResumenPedidoNegocio,
    capturarGpsNegocio,
    confirmarPedidoNegocioAliado
} from "./modulos/cliente-negocios.js";
import {
    inicializarMapaVerificacionCliente,
    actualizarMapaVerificacionCliente
} from "./modulos/cliente-mapa-verificacion.js";
import {
    iniciarRelojLocal,
    navegarVista,
    toggleSidebar
} from "./modulos/cliente-dom-utils.js";
import {
    guardarAprendizajePinMapa,
    inicializarConstructoresDireccionCliente,
    capturarGeolocalizacion,
    calcularTarifaSoberanaReal,
    recalcularSiActivo,
    lanzarPedidoComun,
    reiniciarFormularioCliente
} from "./modulos/cliente-envios-remitente.js";
import {
    procesarEnlaceEntranteDestinatario,
    renderizarChipsRapidosReceptor,
    cargarContratoEnReceptor,
    buscarContratoEntrante,
    confirmarRecepcionDestinatario,
    renderizarMisEnviosUI,
    abrirEnEstacionRecepcion
} from "./modulos/cliente-receptor-bitacora.js";
import {
    cargarPerfilCiudadanoUI,
    guardarPerfilCiudadano,
    autocompletarDesdePerfil,
    cargarConfiguracionesUI,
    guardarConfiguraciones,
    aplicarPreferenciasIniciales,
    exportarDatosLocales,
    limpiarHistorialEnvios
} from "./modulos/cliente-perfil-ui.js";

console.log("🌱 [CLIENTE_SCRIPT]: Módulo principal de Macondo Solar cargado.");

let appInicializada = false;

const navegarVistaApp = (idVista) =>
    navegarVista(idVista, {
        "vista-solicitar": () => actualizarMapaVerificacionCliente(),
        "vista-negocios": () => renderizarNegociosAliadosUI(),
        "vista-envios": () => renderizarMisEnviosUI(navegarVistaApp),
        "vista-recibir": () => renderizarChipsRapidosReceptor(),
        "vista-perfil": () => cargarPerfilCiudadanoUI()
    });

const refrescarBitacoraYReceptor = () => {
    renderizarMisEnviosUI(navegarVistaApp);
    renderizarChipsRapidosReceptor();
};

const handlersUI = {
    navegarVista: navegarVistaApp,
    toggleSidebar,
    seleccionarCategoriaNegocio,
    filtrarNegociosAliados: renderizarNegociosAliadosUI,
    abrirPedidoNegocio,
    cerrarPedidoNegocio,
    cambiarCantidadProductoNegocio,
    actualizarResumenPedidoNegocio,
    capturarGpsNegocio,
    confirmarPedidoNegocioAliado: () => confirmarPedidoNegocioAliado(refrescarBitacoraYReceptor),
    capturarGeolocalizacion,
    calcularTarifaSoberanaReal,
    recalcularSiActivo,
    lanzarPedidoComun: () => lanzarPedidoComun(refrescarBitacoraYReceptor),
    reiniciarFormularioCliente: () => reiniciarFormularioCliente(aplicarPreferenciasIniciales),
    buscarContratoEntrante,
    cargarContratoEnReceptor,
    confirmarRecepcionDestinatario: () => confirmarRecepcionDestinatario(navegarVistaApp),
    abrirEnEstacionRecepcion: (idEnvio) => abrirEnEstacionRecepcion(idEnvio, navegarVistaApp),
    guardarPerfilCiudadano,
    autocompletarDesdePerfil: () => autocompletarDesdePerfil(navegarVistaApp),
    guardarConfiguraciones,
    exportarDatosLocales,
    limpiarHistorialEnvios: () => limpiarHistorialEnvios(refrescarBitacoraYReceptor),
    guardarAprendizajePinMapa
};

function registrarManejadoresGlobalesDeError() {
    window.addEventListener("error", (event) => {
        console.error("❌ [CLIENTE_ERROR_GLOBAL]:", event.message, event.error || "");
    });

    window.addEventListener("unhandledrejection", (event) => {
        console.error("❌ [CLIENTE_PROMISE_REJECTION]:", event.reason || event);
    });
}

function registrarServiceWorkerSeguro() {
    if (!("serviceWorker" in navigator)) return;
    const registrar = () =>
        navigator.serviceWorker
            .register("./sw.js")
            .then((reg) => console.log("⚙️ [SW_CLIENTE]: Service Worker activo en:", reg.scope))
            .catch((err) => console.warn("⚠️ [SW_CLIENTE]: No se pudo registrar sw.js:", err));

    if (document.readyState === "complete") {
        registrar();
    } else {
        window.addEventListener("load", registrar, { once: true });
    }
}

async function inicializarAppCliente() {
    if (appInicializada) return;
    appInicializada = true;

    console.group("☀️ [CLIENTE_INIT]: Inicializando Terminal Ciudadana Macondo Solar...");
    try {
        registrarManejadoresGlobalesDeError();
        iniciarRelojLocal();

        // 1. Hidratar vistas HTML antes de enlazar DOM, constructores y eventos
        await cargarVistasModulares();

        // 2. Inicializar subsistemas y delegación declarativa de UI
        inicializarConstructoresDireccionCliente();
        inicializarDelegacionEventosUI(handlersUI);
        inicializarNegociosAliados();
        cargarConfiguracionesUI();
        cargarPerfilCiudadanoUI();
        aplicarPreferenciasIniciales();
        inicializarMapaVerificacionCliente(() => recalcularSiActivo());
        renderizarMisEnviosUI(navegarVistaApp);
        procesarEnlaceEntranteDestinatario(navegarVistaApp);
        registrarServiceWorkerSeguro();

        console.log("✅ [CLIENTE_INIT]: Subsistema ciudadano listo.");
    } catch (err) {
        appInicializada = false;
        console.error("❌ [CLIENTE_INIT_ERROR]: Fallo durante el arranque:", err);
    } finally {
        console.groupEnd();
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inicializarAppCliente, { once: true });
} else {
    inicializarAppCliente();
}

// Espacio controlado para inspección o llamadas externas puntuales
window.navegarVista = navegarVistaApp;
window.toggleSidebar = toggleSidebar;
window.__MACONDO_CLIENTE__ = Object.freeze(handlersUI);