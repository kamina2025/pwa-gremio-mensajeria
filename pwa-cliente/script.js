/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR PRINCIPAL DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

import "./modulos/handshake-pedido-cliente.js";
import { cargarVistasModulares } from "./modulos/cliente-view-loader.js";
import { inicializarDelegacionEventosUI } from "./modulos/cliente-ui-router.js";
import { estadoCliente } from "./modulos/cliente-config.js";
import {
    obtenerCarnePGPLocal,
    detectarRolInicial,
    verificarRequisitosRemitentePGP,
    actualizarEstadoReceptorPGP
} from "./modulos/cliente-rol-guard.js";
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
    actualizarMapaVerificacionCliente,
    validarRutaCompletaMapa,
    vincularCheckboxRetornoMapa
} from "./modulos/cliente-mapa-verificacion.js";
import {
    iniciarRelojLocal,
    navegarVista,
    toggleSidebar,
    setTextoSeguro
} from "./modulos/cliente-dom-utils.js";
import {
    seleccionarSubModalidadEnvio,
    agregarTareaShopper,
    eliminarTareaShopper,
    toggleAdelantoShopper,
    cambiarMetodoPagoMensajero,
    cambiarEstadoPagoMercancia,
    procesarVoucherPagoExterno,
    completarPasoSolicitar,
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
import {
    revisarNotificacionesPedidoCliente,
    iniciarMonitorNotificacionesPedidoCliente
} from "./modulos/cliente-notificaciones-vivo.js";
import {
    manejarAnadirParadaAdicional,
    renderizarAtajosSolicitarUI,
    repetirUltimoPedido,
    inicializarUXRapidaSolicitar,
    intercambiarOrigenDestino,
    autoColapsarOrigenSiCompleto
} from "./modulos/cliente-solicitar-ux.js";
import {
    inicializarOnboarding3Pasos,
    irAPasoOnboarding
} from "./modulos/cliente-onboarding-3pasos.js";

const VISTAS_EXCLUSIVAS_PGP = new Set(["vista-solicitar", "vista-negocios"]);
let appInicializada = false;
let carneListenerRegistrado = false;

const usuarioTieneCarnePGP = () => Boolean(obtenerCarnePGPLocal());

async function abrirYMonitorearContrato(idEnvio) {
    const idLimpio = String(idEnvio || "").trim().replace(/^#+/, "").toUpperCase();
    if (!idLimpio || idLimpio === "SOL-0000") return;
    const idNormalizado = `#${idLimpio}`;

    estadoCliente.contratoEnRecepcionId = idNormalizado;
    abrirEnEstacionRecepcion(idNormalizado, navegarVistaApp);

    const inputBuscar = document.getElementById("id-contrato-buscar");
    if (inputBuscar) inputBuscar.value = idNormalizado;

    await revisarNotificacionesPedidoCliente();
}

function sincronizarBarraInferiorPorCarne(tienePGP) {
    const barra = document.getElementById("app-bottombar") || document.querySelector(".app-bottombar");
    if (!barra) return;

    document.body.classList.toggle("con-carne-pgp", tienePGP);
    document.body.classList.toggle("sin-carne-pgp", !tienePGP);

    barra.querySelectorAll('[data-vista="vista-solicitar"], [data-vista="vista-negocios"]').forEach((btn) => {
        btn.hidden = !tienePGP;
        btn.style.display = tienePGP ? "" : "none";
        btn.setAttribute("aria-hidden", String(!tienePGP));
    });
}

function sincronizarUiSegunIdentidadPGP(establecerVistaInicial = false) {
    const carne = obtenerCarnePGPLocal();
    const tienePGP = Boolean(carne);
    const btnActivarTopbar = document.getElementById("btn-activar-carne-topbar");
    const badgeSolicitar = document.getElementById("badge-req-pgp-solicitar");

    if (btnActivarTopbar) {
        btnActivarTopbar.hidden = tienePGP;
        btnActivarTopbar.style.display = tienePGP ? "none" : "inline-flex";
    }
    if (badgeSolicitar) {
        badgeSolicitar.textContent = tienePGP ? "LISTO" : "PGP";
        badgeSolicitar.classList.toggle("verde", tienePGP);
    }

    document.querySelectorAll("[data-requiere-pgp='true']").forEach((btn) => {
        btn.title = tienePGP ? "" : "Requiere Carné Digital PGP (pulsa para activarlo en Mi Perfil)";
    });

    setTextoSeguro("sidebar-modo-label", tienePGP ? "Nodo Ciudadano Dual · Cali" : "Modo Destinatario · Cali");
    sincronizarBarraInferiorPorCarne(tienePGP);
    verificarRequisitosRemitentePGP(carne);
    actualizarEstadoReceptorPGP(carne);

    if (establecerVistaInicial) {
        const params = new URLSearchParams(window.location.search);
        const vistaSolicitada = params.get("vista");
        if (vistaSolicitada === "solicitar") {
            navegarVistaApp("vista-solicitar");
        } else if (vistaSolicitada && document.getElementById(`vista-${vistaSolicitada}`)) {
            navegarVistaApp(`vista-${vistaSolicitada}`);
        } else {
            const rolInicial = detectarRolInicial();
            navegarVistaApp(rolInicial === "REMITENTE" && tienePGP ? "vista-solicitar" : "vista-recibir");
        }
    }
    return tienePGP;
}

const navegarVistaApp = (idVista) => {
    const tienePGP = usuarioTieneCarnePGP();
    if (VISTAS_EXCLUSIVAS_PGP.has(idVista) && !tienePGP) {
        alert("🪪 Estás en modo Destinatario.\n\nCrea o importa tu Carné Digital PGP en 'Mi Perfil y Carné' para habilitar los envíos.");
        sincronizarBarraInferiorPorCarne(false);
        return navegarVista("vista-perfil", { "vista-perfil": () => cargarPerfilCiudadanoUI() });
    }

    sincronizarBarraInferiorPorCarne(tienePGP);
    return navegarVista(idVista, {
        "vista-solicitar": () => {
            verificarRequisitosRemitentePGP();
            renderizarAtajosSolicitarUI();
            vincularCheckboxRetornoMapa();
            actualizarMapaVerificacionCliente();
        },
        "vista-negocios": () => {
            if (document.getElementById("grid-negocios-aliados")) renderizarNegociosAliadosUI();
        },
        "vista-envios": () => renderizarMisEnviosUI(navegarVistaApp),
        "vista-recibir": () => {
            actualizarEstadoReceptorPGP();
            renderizarChipsRapidosReceptor();
        },
        "vista-perfil": () => cargarPerfilCiudadanoUI()
    });
};

const refrescarBitacoraYReceptor = () => {
    renderizarMisEnviosUI(navegarVistaApp);
    renderizarChipsRapidosReceptor();
    renderizarAtajosSolicitarUI();
};

async function copiarTokenDestinatario(btnEl) {
    const token = document.getElementById("token-display")?.textContent?.trim();
    if (!token || token === "---") return;
    try {
        await navigator.clipboard.writeText(token);
        if (btnEl) {
            const prev = btnEl.textContent;
            btnEl.textContent = "✓ Copiado";
            setTimeout(() => { btnEl.textContent = prev; }, 1500);
        }
    } catch {
        alert(`🔑 Tu Llave Token de entrega es: ${token}`);
    }
}

const handlersUI = {
    navegarVista: navegarVistaApp,
    cambiarRol: (nuevoRol) => navegarVistaApp(String(nuevoRol || "").toUpperCase() === "REMITENTE" ? "vista-solicitar" : "vista-recibir"),
    toggleSidebar,
    seleccionarSubModalidadEnvio,
    agregarTareaShopper,
    eliminarTareaShopper,
    toggleAdelantoShopper,
    cambiarMetodoPagoMensajero,
    cambiarEstadoPagoMercancia,
    procesarVoucherPagoExterno,
    completarPasoSolicitar,
    anadirParadaAdicional: manejarAnadirParadaAdicional,
    "agregar-parada-extra": manejarAnadirParadaAdicional,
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
    repetirUltimoPedido,
    intercambiarOrigenDestino,
    lanzarPedidoComun: () => {
        if (!usuarioTieneCarnePGP()) {
            alert("⚠️ Como Remitente debes activar primero tu Carné Digital PGP en 'Mi Perfil y Carné'.");
            navegarVistaApp("vista-perfil");
            return;
        }
        const chequeoRuta = validarRutaCompletaMapa();
        if (!chequeoRuta.valido) {
            alert(
                chequeoRuta.paradasPendientes > 0
                    ? `⚠️ Faltan ${chequeoRuta.paradasPendientes} parada(s) por ubicar o confirmar en el mapa.`
                    : "⚠️ Confirma Pin A (Origen) y Pin B (Entrega) en el mapa antes de continuar."
            );
            return;
        }
        return lanzarPedidoComun(refrescarBitacoraYReceptor, navegarVistaApp);
    },
    reiniciarFormularioCliente: () => {
        estadoCliente.paradasAdicionales = [];
        estadoCliente.incluirRetorno = false;
        document.getElementById("lista-paradas-adicionales")?.replaceChildren();
        const res = reiniciarFormularioCliente(aplicarPreferenciasIniciales);
        irAPasoOnboarding(1);
        return res;
    },
    buscarContratoEntrante,
    cargarContratoEnReceptor,
    confirmarRecepcionDestinatario: () => confirmarRecepcionDestinatario(navegarVistaApp),
    copiarTokenDestinatario,
    abrirEnEstacionRecepcion: abrirYMonitorearContrato,
    guardarPerfilCiudadano,
    autocompletarDesdePerfil: () => {
        const res = autocompletarDesdePerfil(navegarVistaApp);
        autoColapsarOrigenSiCompleto();
        return res;
    },
    guardarConfiguraciones,
    exportarDatosLocales,
    limpiarHistorialEnvios: () => limpiarHistorialEnvios(refrescarBitacoraYReceptor),
    guardarAprendizajePinMapa,
    revisarNotificacionesPedidoCliente,
    iniciarMonitorNotificacionesPedidoCliente
};

function registrarServiceWorkerSeguro() {
    if (!("serviceWorker" in navigator)) return;
    const reg = () => navigator.serviceWorker
        .register("./sw.js")
        .then((r) => console.log("⚙️ [SW_CLIENTE]: Activo en:", r.scope))
        .catch((err) => console.warn("⚠️ [SW_CLIENTE]: Error:", err));
    document.readyState === "complete" ? reg() : window.addEventListener("load", reg, { once: true });
}

async function inicializarAppCliente() {
    if (appInicializada) return;
    appInicializada = true;

    try {
        window.addEventListener("error", (e) => console.error("❌ [CLIENTE_ERROR_GLOBAL]:", e.message, e.error || ""));
        window.addEventListener("unhandledrejection", (e) => console.error("❌ [CLIENTE_PROMISE_REJECTION]:", e.reason || e));

        iniciarRelojLocal();
        await cargarVistasModulares();

        inicializarConstructoresDireccionCliente();
        inicializarDelegacionEventosUI(handlersUI);

        if (document.getElementById("grid-negocios-aliados")) {
            inicializarNegociosAliados();
        }

        cargarConfiguracionesUI();
        cargarPerfilCiudadanoUI();
        aplicarPreferenciasIniciales();
        inicializarMapaVerificacionCliente(() => recalcularSiActivo());
        inicializarOnboarding3Pasos();
        inicializarUXRapidaSolicitar(abrirYMonitorearContrato);
        renderizarAtajosSolicitarUI();
        renderizarMisEnviosUI(navegarVistaApp);

        if (!carneListenerRegistrado) {
            carneListenerRegistrado = true;
            window.addEventListener("macondo:carne-actualizado", (event) => {
                sincronizarUiSegunIdentidadPGP(false);
                if (event?.detail?.origen === "CREACION" || event?.detail?.origen === "IMPORTACION") {
                    navegarVistaApp("vista-solicitar");
                }
            });
        }

        sincronizarUiSegunIdentidadPGP(true);
        await procesarEnlaceEntranteDestinatario(navegarVistaApp);
        iniciarMonitorNotificacionesPedidoCliente();
        registrarServiceWorkerSeguro();
    } catch (err) {
        appInicializada = false;
        console.error("❌ [CLIENTE_INIT_ERROR]: Fallo durante el arranque:", err);
    }
}

document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", inicializarAppCliente, { once: true })
    : inicializarAppCliente();

window.navegarVista = navegarVistaApp;
window.toggleSidebar = toggleSidebar;
window.sincronizarUiSegunIdentidadPGP = sincronizarUiSegunIdentidadPGP;
window.revisarNotificacionesPedidoCliente = revisarNotificacionesPedidoCliente;
window.iniciarMonitorNotificacionesPedidoCliente = iniciarMonitorNotificacionesPedidoCliente;
window.__MACONDO_CLIENTE__ = Object.freeze(handlersUI);