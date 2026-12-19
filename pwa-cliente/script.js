/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR PRINCIPAL DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

import "./modulos/handshake-pedido-cliente.js";
import { cargarVistasModulares } from "./modulos/cliente-view-loader.js";
import { inicializarDelegacionEventosUI } from "./modulos/cliente-ui-router.js";
import { FIREBASE_DB_URL, estadoCliente } from "./modulos/cliente-config.js";
import { obtenerEnviosLocales } from "./modulos/cliente-persistencia.js";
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
    actualizarMapaVerificacionCliente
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

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

// Solo Solicitar Mensajero exige Carné PGP; Negocios Aliados muestra la invitación "Próximamente"
const VISTAS_EXCLUSIVAS_PGP = new Set(["vista-solicitar"]);
const notificacionesMostradasCliente = new Set();
const MAX_NOTIFICACIONES_CACHE = 200;
let usarCanalRespaldoTransito = false;
let appInicializada = false;
let carneListenerRegistrado = false;

function sanitizarClaveFirebaseCliente(id) {
    return String(id || "").trim().replace(/[.#$\[\]\/]/g, "_");
}

function usuarioTieneCarnePGP() {
    return Boolean(obtenerCarnePGPLocal());
}

/**
 * Sincroniza el estado de identidad PGP en Topbar, Sidebar y Formularios sin ocultar pestañas del menú.
 */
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
        btn.title = tienePGP
            ? ""
            : "Requiere Carné Digital PGP (pulsa para activarlo en Mi Perfil)";
    });

    setTextoSeguro(
        "sidebar-modo-label",
        tienePGP ? "Nodo Ciudadano Dual · Cali" : "Modo Destinatario · Cali"
    );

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
    if (VISTAS_EXCLUSIVAS_PGP.has(idVista) && !usuarioTieneCarnePGP()) {
        alert(
            "🪪 Estás en modo Destinatario.\n\nCrea o importa tu Carné Digital PGP en 'Mi Perfil y Carné' para habilitar los envíos punto a punto."
        );
        return navegarVista("vista-perfil", {
            "vista-perfil": () => cargarPerfilCiudadanoUI()
        });
    }

    return navegarVista(idVista, {
        "vista-solicitar": () => {
            verificarRequisitosRemitentePGP();
            actualizarMapaVerificacionCliente();
        },
        "vista-negocios": () => {
            if (document.getElementById("grid-negocios-aliados")) {
                renderizarNegociosAliadosUI();
            }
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
};

async function copiarTokenDestinatario(btnEl) {
    const tokenEl = document.getElementById("token-display");
    const token = tokenEl?.textContent?.trim();
    if (!token || token === "---") return;

    try {
        await navigator.clipboard.writeText(token);
        if (btnEl) {
            const textoPrevio = btnEl.textContent;
            btnEl.textContent = "✓ Copiado";
            setTimeout(() => {
                btnEl.textContent = textoPrevio;
            }, 1500);
        }
    } catch {
        alert(`🔑 Tu Llave Token de entrega es: ${token}`);
    }
}

function mostrarBannerPresenciaMensajero(texto) {
    let banner = document.getElementById("banner-presencia-mensajero-pwa");
    if (!banner) {
        banner = document.createElement("div");
        banner.id = "banner-presencia-mensajero-pwa";
        banner.setAttribute("role", "status");
        banner.setAttribute("aria-live", "assertive");
        banner.style.cssText =
            "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;width:min(94vw,460px);" +
            "background:#0d1117;border:1.5px solid #39ff14;color:#e6ffed;padding:12px 14px;border-radius:10px;" +
            "font-family:'Fira Code',monospace;font-size:0.8rem;box-shadow:0 8px 24px rgba(0,255,102,0.28);";
        document.body.appendChild(banner);
    }

    banner.replaceChildren();

    const wrapper = document.createElement("div");
    wrapper.style.cssText = "display:flex;justify-content:space-between;align-items:flex-start;gap:10px;";

    const info = document.createElement("div");
    const titulo = document.createElement("strong");
    titulo.style.cssText = "color:#39ff14;display:block;margin-bottom:4px;";
    titulo.textContent = "📡 AVISO EN VIVO MACONDO";

    const cuerpo = document.createElement("span");
    cuerpo.textContent = texto;

    info.append(titulo, cuerpo);

    const btnCerrar = document.createElement("button");
    btnCerrar.type = "button";
    btnCerrar.setAttribute("aria-label", "Cerrar aviso");
    btnCerrar.style.cssText = "background:transparent;border:none;color:#9ab;font-size:1rem;cursor:pointer;";
    btnCerrar.textContent = "✕";
    btnCerrar.addEventListener("click", () => banner.remove());

    wrapper.append(info, btnCerrar);
    banner.appendChild(wrapper);

    const puedeVibrar =
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function" &&
        (navigator.userActivation ? navigator.userActivation.hasBeenActive : false);

    if (puedeVibrar) {
        try {
            navigator.vibrate([120, 60, 120]);
        } catch {
            // Ignorar restricción de vibración en segundo plano
        }
    }

    if ("Notification" in window && Notification.permission === "granted") {
        new Notification("Macondo Mensajería", { body: texto });
    }
}

async function consultarNotificacionContrato(claveFb) {
    const encodedKey = encodeURIComponent(claveFb);

    if (!usarCanalRespaldoTransito) {
        const resp = await fetch(`${BASE_RTDB_URL}/notificaciones_pedidos/${encodedKey}.json`, {
            cache: "no-store"
        });

        if (resp.status === 401 || resp.status === 403) {
            usarCanalRespaldoTransito = true;
        } else if (resp.ok) {
            const data = await resp.json();
            if (data) return data;
        }
    }

    const respTransito = await fetch(
        `${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/presenciaMensajero.json`,
        { cache: "no-store" }
    );
    if (!respTransito.ok) return null;
    return await respTransito.json();
}

export async function revisarNotificacionesPedidoCliente() {
    if (!navigator.onLine) return;

    const enviosPersistidos = typeof obtenerEnviosLocales === "function" ? obtenerEnviosLocales() : [];
    let enviosLegacy = [];
    try {
        enviosLegacy = JSON.parse(localStorage.getItem("macondo_envios_cliente") || "[]");
    } catch {
        enviosLegacy = [];
    }

    const todosEnvios = [
        ...(Array.isArray(enviosPersistidos) ? enviosPersistidos : []),
        ...(Array.isArray(enviosLegacy) ? enviosLegacy : [])
    ];

    const idsRemitente = new Set(
        todosEnvios
            .filter(
                (e) =>
                    !["FINALIZADA", "FINALIZADO", "ENTREGADO", "CANCELADO"].includes(
                        String(e?.estado || "").toUpperCase()
                    )
            )
            .map((e) => String(e?.id || "").trim().replace(/^#+/, "").toUpperCase())
            .filter(Boolean)
    );

    const idReceptorActivo = String(estadoCliente?.contratoEnRecepcionId || "")
        .trim()
        .replace(/^#+/, "")
        .toUpperCase();

    const contratosAMonitorear = new Set(idsRemitente);
    if (idReceptorActivo) contratosAMonitorear.add(idReceptorActivo);

    if (contratosAMonitorear.size === 0) return;

    for (const idUpper of contratosAMonitorear) {
        try {
            const claveFb = sanitizarClaveFirebaseCliente(`#${idUpper}`);
            const notif = await consultarNotificacionContrato(claveFb);
            if (!notif || !notif.etapa || !notif.timestamp) continue;

            const huella = `${idUpper}_${notif.etapa}_${notif.timestamp}`;
            if (notificacionesMostradasCliente.has(huella)) continue;

            if (notificacionesMostradasCliente.size >= MAX_NOTIFICACIONES_CACHE) {
                const masAntigua = notificacionesMostradasCliente.values().next().value;
                notificacionesMostradasCliente.delete(masAntigua);
            }
            notificacionesMostradasCliente.add(huella);
            const esDestinatario = Boolean(idReceptorActivo) && idReceptorActivo === idUpper;

            let mensaje = esDestinatario ? notif.mensajeDestinatario : notif.mensajeRemitente;
            if (!mensaje) {
                mensaje = esDestinatario
                    ? `🛵 El mensajero llegó al destino para el envío #${idUpper}. Ten lista tu llave token.`
                    : `🛵 El mensajero está en el punto de recogida para #${idUpper}.`;
            }

            mostrarBannerPresenciaMensajero(mensaje);

            if (esDestinatario) {
                await buscarContratoEntrante(`#${idUpper}`);
            }
        } catch {
            // Silencioso en caso de microcorte de red
        }
    }
}

export function iniciarMonitorNotificacionesPedidoCliente() {
    if ("Notification" in window && Notification.permission === "default") {
        const solicitarPermisoConGesto = () => {
            Notification.requestPermission().catch(() => null);
        };
        window.addEventListener("pointerdown", solicitarPermisoConGesto, { once: true });
        window.addEventListener("keydown", solicitarPermisoConGesto, { once: true });
    }

    revisarNotificacionesPedidoCliente();
    if (window.__monitorNotifClienteInterval) {
        clearInterval(window.__monitorNotifClienteInterval);
    }
    window.__monitorNotifClienteInterval = setInterval(revisarNotificacionesPedidoCliente, 5000);
}

const handlersUI = {
    navegarVista: navegarVistaApp,
    cambiarRol: (nuevoRol) => {
        const rolUpper = String(nuevoRol || "").toUpperCase();
        navegarVistaApp(rolUpper === "REMITENTE" ? "vista-solicitar" : "vista-recibir");
    },
    toggleSidebar,
    seleccionarSubModalidadEnvio,
    agregarTareaShopper,
    eliminarTareaShopper,
    toggleAdelantoShopper,
    cambiarMetodoPagoMensajero,
    cambiarEstadoPagoMercancia,
    procesarVoucherPagoExterno,
    completarPasoSolicitar,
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
    lanzarPedidoComun: () => {
        if (!usuarioTieneCarnePGP()) {
            alert("⚠️ Como Remitente debes activar primero tu Carné Digital PGP en 'Mi Perfil y Carné'.");
            navegarVistaApp("vista-perfil");
            return;
        }
        return lanzarPedidoComun(refrescarBitacoraYReceptor, navegarVistaApp);
    },
    reiniciarFormularioCliente: () => reiniciarFormularioCliente(aplicarPreferenciasIniciales),
    buscarContratoEntrante,
    cargarContratoEnReceptor,
    confirmarRecepcionDestinatario: () => confirmarRecepcionDestinatario(navegarVistaApp),
    copiarTokenDestinatario,
    abrirEnEstacionRecepcion: (idEnvio) => abrirEnEstacionRecepcion(idEnvio, navegarVistaApp),
    guardarPerfilCiudadano,
    autocompletarDesdePerfil: () => autocompletarDesdePerfil(navegarVistaApp),
    guardarConfiguraciones,
    exportarDatosLocales,
    limpiarHistorialEnvios: () => limpiarHistorialEnvios(refrescarBitacoraYReceptor),
    guardarAprendizajePinMapa,
    revisarNotificacionesPedidoCliente,
    iniciarMonitorNotificacionesPedidoCliente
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

    try {
        registrarManejadoresGlobalesDeError();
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
        renderizarMisEnviosUI(navegarVistaApp);

        // Escuchar creación/importación de Carné PGP sin expulsar al usuario al escanear QRs
        if (!carneListenerRegistrado) {
            carneListenerRegistrado = true;
            window.addEventListener("macondo:carne-actualizado", (event) => {
                sincronizarUiSegunIdentidadPGP(false);
                const origen = event?.detail?.origen || "";
                if (origen === "CREACION" || origen === "IMPORTACION") {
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

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inicializarAppCliente, { once: true });
} else {
    inicializarAppCliente();
}

window.navegarVista = navegarVistaApp;
window.toggleSidebar = toggleSidebar;
window.sincronizarUiSegunIdentidadPGP = sincronizarUiSegunIdentidadPGP;
window.revisarNotificacionesPedidoCliente = revisarNotificacionesPedidoCliente;
window.iniciarMonitorNotificacionesPedidoCliente = iniciarMonitorNotificacionesPedidoCliente;
window.__MACONDO_CLIENTE__ = Object.freeze(handlersUI);