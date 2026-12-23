/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR PRINCIPAL DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

import "./modulos/handshake-pedido-cliente.js";
import { cargarVistasModulares } from "./modulos/cliente-view-loader.js";
import { inicializarDelegacionEventosUI } from "./modulos/cliente-ui-router.js";
import { FIREBASE_DB_URL, estadoCliente } from "./modulos/cliente-config.js";
import {
    obtenerEnviosLocales,
    obtenerUltimoEnvioRemitente,
    obtenerLugaresFrecuentes,
    obtenerDestinatariosRecientes
} from "./modulos/cliente-persistencia.js";
import { aprobarNovedadYRecompensar } from "../shared/novedad-direccion-sync.js";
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
    sincronizarDireccionesConMapa,
    validarRutaCompletaMapa,
    vincularCheckboxRetornoMapa
} from "./modulos/cliente-mapa-verificacion.js";
import { agregarParadaAdicionalUI } from "./modulos/cliente-paradas-ui.js";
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

const VISTAS_EXCLUSIVAS_PGP = new Set(["vista-solicitar", "vista-negocios"]);
const notificacionesMostradasCliente = new Set();
const MAX_NOTIFICACIONES_CACHE = 200;
let usarCanalRespaldoTransito = false;
let appInicializada = false;
let carneListenerRegistrado = false;
let timerCotizacionReactiva = null;

function sanitizarClaveFirebaseCliente(id) {
    return String(id || "").trim().replace(/[.#$\[\]\/]/g, "_");
}

function escaparHtmlCliente(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function registrarHuellaNotificacion(huella) {
    if (notificacionesMostradasCliente.has(huella)) return false;
    if (notificacionesMostradasCliente.size >= MAX_NOTIFICACIONES_CACHE) {
        const masAntigua = notificacionesMostradasCliente.values().next().value;
        notificacionesMostradasCliente.delete(masAntigua);
    }
    notificacionesMostradasCliente.add(huella);
    return true;
}

function usuarioTieneCarnePGP() {
    return Boolean(obtenerCarnePGPLocal());
}

/**
 * Crea una nueva parada intermedia con constructor colombiano, nombre, teléfono
 * y sincronización directa con el mapa de verificación.
 */
function manejarAnadirParadaAdicional() {
    return agregarParadaAdicionalUI({
        contenedorListaId: "lista-paradas-adicionales",
        onParadasActualizadas: async () => {
            await actualizarMapaVerificacionCliente({ mantenerZoom: false });
            recalcularSiActivo();
        }
    });
}

/**
 * Inscribe el contrato en el estado global de monitoreo, navega a vista-recibir,
 * rellena #id-contrato-buscar y dispara de inmediato la revisión en vivo.
 */
async function abrirYMonitorearContrato(idEnvio) {
    const idLimpio = String(idEnvio || "").trim().replace(/^#+/, "").toUpperCase();
    if (!idLimpio || idLimpio === "SOL-0000") return;
    const idNormalizado = `#${idLimpio}`;

    estadoCliente.contratoEnRecepcionId = idNormalizado;
    abrirEnEstacionRecepcion(idNormalizado, navegarVistaApp);

    const inputBuscar = document.getElementById("id-contrato-buscar");
    if (inputBuscar) {
        inputBuscar.value = idNormalizado;
    }

    await revisarNotificacionesPedidoCliente();
}

/**
 * Sincroniza la barra inferior exclusivamente según la existencia del Carné PGP:
 * - Sin Carné: 3 botones (Recibir, Bitácora, Carné)
 * - Con Carné: 5 botones (Recibir, Enviar, Bitácora, Carné, Pronto), incluso al monitorear en Recibir
 */
function sincronizarBarraInferiorPorCarne(tienePGP) {
    const barra = document.getElementById("app-bottombar") || document.querySelector(".app-bottombar");
    if (!barra) return;

    document.body.classList.toggle("con-carne-pgp", tienePGP);
    document.body.classList.toggle("sin-carne-pgp", !tienePGP);

    const tabsExclusivosCarne = barra.querySelectorAll(
        '[data-vista="vista-solicitar"], [data-vista="vista-negocios"]'
    );

    tabsExclusivosCarne.forEach((btn) => {
        btn.hidden = !tienePGP;
        btn.style.display = tienePGP ? "" : "none";
        btn.setAttribute("aria-hidden", String(!tienePGP));
    });
}

// ============================================================================
// MEJORAS UX EN SOLICITAR.HTML (CHIPS, REPETIR ÚLTIMO, PARADAS, AUTO-FOCO)
// ============================================================================
function renderizarAtajosSolicitarUI() {
    const btnRepetir = document.getElementById("btn-repetir-ultimo-pedido");
    if (btnRepetir) {
        btnRepetir.style.display = obtenerUltimoEnvioRemitente() ? "inline-flex" : "none";
    }

    const contLugares = document.getElementById("chips-lugares-frecuentes");
    if (contLugares) {
        const lugares = obtenerLugaresFrecuentes(4);
        contLugares.replaceChildren();
        lugares.forEach((lugar) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn-chip-rapido";
            btn.textContent = `📍 ${lugar.etiqueta}`;
            btn.addEventListener("click", async () => {
                const elNom = document.getElementById("remitente-nombre");
                const elTel = document.getElementById("remitente-tel");
                const elDir = document.getElementById("comun-origen");
                if (elNom && lugar.nombre) elNom.value = lugar.nombre;
                if (elTel && lugar.telefono) elTel.value = lugar.telefono;
                if (elDir) {
                    elDir.value = lugar.direccion;
                    estadoCliente.coordsOrigen = null;
                    await sincronizarDireccionesConMapa(true);
                }
                setTextoSeguro("resumen-paso-1", `${elNom?.value || "Remitente"} · ${lugar.direccion}`);
            });
            contLugares.appendChild(btn);
        });
    }

    const contDest = document.getElementById("chips-destinatarios-recientes");
    if (contDest) {
        const dests = obtenerDestinatariosRecientes(4);
        contDest.replaceChildren();
        dests.forEach((d) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn-chip-rapido";
            btn.textContent = `👤 ${d.etiqueta}`;
            btn.addEventListener("click", async () => {
                const elNom = document.getElementById("destinatario-nombre");
                const elTel = document.getElementById("destinatario-tel");
                const elDir = document.getElementById("comun-destino");
                if (elNom) elNom.value = d.nombre;
                if (elTel && d.telefono) elTel.value = d.telefono;
                if (elDir) {
                    elDir.value = d.direccion;
                    estadoCliente.coordsDestino = null;
                    await sincronizarDireccionesConMapa(true);
                }
                setTextoSeguro("resumen-paso-2", `${d.nombre} · ${d.direccion}`);
            });
            contDest.appendChild(btn);
        });
    }
}

async function repetirUltimoPedido() {
    const ultimo = obtenerUltimoEnvioRemitente();
    if (!ultimo) return;

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined && val !== null && val !== "") el.value = val;
    };

    setVal("remitente-nombre", ultimo.remitente);
    setVal("remitente-tel", ultimo.telefonoRemitente);
    setVal("comun-origen", ultimo.puntoRecogida);
    setVal("destinatario-nombre", ultimo.destinatario);
    setVal("destinatario-tel", ultimo.telefono || ultimo.telefonoDestinatario);
    setVal("comun-destino", ultimo.direccion || ultimo.destino);
    setVal("comun-carga", ultimo.carga);
    setVal("comun-pago", ultimo.metodoPago || ultimo.finanzasExternas?.metodoPagoMensajero);

    setTextoSeguro("resumen-paso-1", `${ultimo.remitente || "Remitente"} · ${ultimo.puntoRecogida}`);
    setTextoSeguro("resumen-paso-2", `${ultimo.destinatario || "Destinatario"} · ${ultimo.direccion || ultimo.destino}`);

    // Limpiar paradas previas para evitar arrastre de una cotización distinta
    estadoCliente.coordsOrigen = null;
    estadoCliente.coordsDestino = null;
    estadoCliente.paradasAdicionales = [];
    const listaParadasDOM = document.getElementById("lista-paradas-adicionales");
    if (listaParadasDOM) listaParadasDOM.replaceChildren();

    await sincronizarDireccionesConMapa(true);

    document.getElementById("paso-solicitar-4")?.setAttribute("open", "open");
    calcularTarifaSoberanaReal();
}

function inicializarUXRapidaSolicitar() {
    const form = document.getElementById("form-solicitar-envio");
    if (!form || form.dataset.uxRapidaLista === "1") return;
    form.dataset.uxRapidaLista = "1";

    // Enlazar botón "+ Añadir parada" si no lo delega cliente-ui-router.js
    const btnAnadirParada = document.getElementById("btn-anadir-parada");
    if (btnAnadirParada && !btnAnadirParada.hasAttribute("data-action") && btnAnadirParada.dataset.paradaBound !== "1") {
        btnAnadirParada.dataset.paradaBound = "1";
        btnAnadirParada.addEventListener("click", manejarAnadirParadaAdicional);
    }

    // Avance automático de foco cuando el celular llega a 10 dígitos
    const vinculosFoco = [
        ["remitente-tel", "comun-origen"],
        ["destinatario-tel", "comun-destino"]
    ];
    vinculosFoco.forEach(([idTel, idSig]) => {
        const inputTel = document.getElementById(idTel);
        if (!inputTel) return;
        inputTel.addEventListener("input", () => {
            const digitos = inputTel.value.replace(/\D/g, "");
            if (digitos.length === 10) {
                document.getElementById(idSig)?.focus();
            }
        });
    });

    // Cotización reactiva debounced cuando ya existen origen y destino
    const dispararRecalculo = () => {
        if (timerCotizacionReactiva) clearTimeout(timerCotizacionReactiva);
        timerCotizacionReactiva = setTimeout(() => {
            const orig = document.getElementById("comun-origen")?.value?.trim();
            const dest = document.getElementById("comun-destino")?.value?.trim();
            if (orig && dest) {
                recalcularSiActivo();
            }
        }, 350);
    };

    form.addEventListener("change", (e) => {
        // Ignorar checkboxes internos de verificación del mapa para evitar doble cálculo
        if (
            e.target?.classList?.contains("chk-confirmar-parada") ||
            ["chk-confirmar-pin-a", "chk-confirmar-pin-b"].includes(e.target?.id)
        ) {
            return;
        }
        dispararRecalculo();
    });
    form.addEventListener("input", (e) => {
        if (["comun-origen", "comun-destino", "shopper-monto-adelanto"].includes(e.target?.id)) {
            dispararRecalculo();
        }
    });

    // Evitar doble disparo si el botón ya posee data-action manejado por cliente-ui-router.js
    const btnRepetir = document.getElementById("btn-repetir-ultimo-pedido");
    if (btnRepetir && !btnRepetir.hasAttribute("data-action") && btnRepetir.dataset.repetirListo !== "1") {
        btnRepetir.dataset.repetirListo = "1";
        btnRepetir.addEventListener("click", repetirUltimoPedido);
    }

    // Redirigir desde el badge #SOL-... directo a vista-recibir y monitorear en vivo
    const badgeContrato = document.getElementById("contrato-id-badge");
    if (badgeContrato && badgeContrato.dataset.clickMonitorListo !== "1") {
        badgeContrato.dataset.clickMonitorListo = "1";
        badgeContrato.addEventListener("click", async () => {
            await abrirYMonitorearContrato(badgeContrato.textContent);
        });
    }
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
        btn.title = tienePGP
            ? ""
            : "Requiere Carné Digital PGP (pulsa para activarlo en Mi Perfil)";
    });

    setTextoSeguro(
        "sidebar-modo-label",
        tienePGP ? "Nodo Ciudadano Dual · Cali" : "Modo Destinatario · Cali"
    );

    // Mantener 3 botones sin carné o 5 botones con carné en todo momento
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
        alert(
            "🪪 Estás en modo Destinatario.\n\nCrea o importa tu Carné Digital PGP en 'Mi Perfil y Carné' para habilitar los envíos punto a punto y negocios aliados."
        );
        sincronizarBarraInferiorPorCarne(false);
        return navegarVista("vista-perfil", {
            "vista-perfil": () => cargarPerfilCiudadanoUI()
        });
    }

    // Garantizar siempre 3 botones sin carné o 5 botones con carné (incluido al monitorear en Recibir)
    sincronizarBarraInferiorPorCarne(tienePGP);

    return navegarVista(idVista, {
        "vista-solicitar": () => {
            verificarRequisitosRemitentePGP();
            renderizarAtajosSolicitarUI();
            vincularCheckboxRetornoMapa();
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
    renderizarAtajosSolicitarUI();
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

    if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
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

function mostrarModalConfirmacionNovedad(idUpper, novedad, rolCliente) {
    if (document.getElementById("modal-confirmar-novedad-cliente")) return;

    const coords = novedad.coordsPropuestas || {};
    const latNum = Number(coords.lat);
    const lngNum = Number(coords.lng ?? coords.lon);
    const coordsValidas = Number.isFinite(latNum) && Number.isFinite(lngNum);
    const dirPropuesta = coords.direccion || "Nueva ubicación sugerida en mapa";
    const claveFb = sanitizarClaveFirebaseCliente(`#${idUpper}`);
    const encodedKey = encodeURIComponent(claveFb);

    const liqAnt = novedad.liquidacionAnterior || null;
    const liqProp = novedad.liquidacionPropuesta || null;
    const totalAnt = Number(liqAnt?.cobro_total_cliente_cop);
    const totalNuevo = Number(liqProp?.cobro_total_cliente_cop);
    const honorarioNuevo = Number(liqProp?.honorario_mensajero_cop);
    const distNueva = liqProp?.distancia_km;

    const bloqueTarifa = Number.isFinite(totalNuevo)
        ? `
            <div style="background:#0c2219;border:1px solid #00ff88;border-radius:8px;padding:8px;font-size:0.78rem;margin-bottom:10px;">
                <strong style="color:#00ff88;display:block;margin-bottom:4px;">💰 Nueva tarifa del trayecto</strong>
                ${Number.isFinite(totalAnt) ? `<div><strong>Anterior:</strong> <span style="text-decoration:line-through;color:#9bb;">$${totalAnt.toLocaleString("es-CO")} COP</span></div>` : ""}
                <div><strong>Nuevo total:</strong> <span style="color:#00ff88;font-weight:800;">$${totalNuevo.toLocaleString("es-CO")} COP</span></div>
                ${Number.isFinite(honorarioNuevo) ? `<div><strong>Honorario mensajero:</strong> $${honorarioNuevo.toLocaleString("es-CO")} COP</div>` : ""}
                ${distNueva ? `<div><strong>Nueva distancia:</strong> ${escaparHtmlCliente(distNueva)} km</div>` : ""}
            </div>
        `
        : "";

    const modal = document.createElement("div");
    modal.id = "modal-confirmar-novedad-cliente";
    modal.style.cssText =
        "position:fixed;inset:0;z-index:100100;background:rgba(0,0,0,0.75);" +
        "display:flex;align-items:center;justify-content:center;padding:14px;";

    modal.innerHTML = `
        <div style="width:100%;max-width:400px;background:#0d1714;border:1.5px solid #ffd166;border-radius:14px;padding:16px;color:#eef7f2;font-family:sans-serif;">
            <strong style="color:#ffd166;font-size:0.95rem;display:block;margin-bottom:6px;">
                📍 Confirmación de Ubicación (#${escaparHtmlCliente(idUpper)})
            </strong>
            <p style="font-size:0.8rem;color:#c7ddd2;margin:0 0 8px 0;">
                El mensajero reporta: <b>${escaparHtmlCliente(novedad.motivo || novedad.tipo)}</b>
            </p>
            <div style="background:#07110e;border:1px solid #2b4d3f;border-radius:8px;padding:8px;font-size:0.78rem;margin-bottom:10px;">
                <div><strong>Punto:</strong> ${escaparHtmlCliente(novedad.puntoAfectado || "DESTINO")}</div>
                <div><strong>Dirección sugerida:</strong> ${escaparHtmlCliente(dirPropuesta)}</div>
                ${coordsValidas ? `<div><strong>Coords:</strong> ${latNum.toFixed(6)}, ${lngNum.toFixed(6)}</div>` : ""}
                ${novedad.nota ? `<div><strong>Nota:</strong> ${escaparHtmlCliente(novedad.nota)}</div>` : ""}
            </div>
            ${bloqueTarifa}
            <div style="display:flex;gap:8px;">
                <button type="button" id="btn-rechazar-novedad-cli"
                    style="flex:1;padding:9px;border-radius:8px;border:1px solid #ff5c77;background:transparent;color:#ff5c77;font-weight:700;cursor:pointer;">
                    Rechazar
                </button>
                <button type="button" id="btn-aprobar-novedad-cli" ${coordsValidas ? "" : "disabled"}
                    style="flex:2;padding:9px;border-radius:8px;border:none;background:${coordsValidas ? "#00ff88" : "#445"};color:#081611;font-weight:800;cursor:${coordsValidas ? "pointer" : "not-allowed"};">
                    ✅ Aprobar Tarifa y Ruta
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
        try {
            navigator.vibrate([120, 60, 120]);
        } catch {
            // Ignorar
        }
    }

    if ("Notification" in window && Notification.permission === "granted") {
        const precioTxt = Number.isFinite(totalNuevo)
            ? ` · Nuevo total: $${totalNuevo.toLocaleString("es-CO")} COP`
            : "";
        new Notification(`Macondo · Confirmar ubicación #${idUpper}`, {
            body: `${novedad.motivo || "Cambio de dirección"}: ${dirPropuesta}${precioTxt}`
        });
    }

    document.getElementById("btn-rechazar-novedad-cli")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Enviando...";
        try {
            await Promise.all([
                fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/novedadTerritorial/estado.json`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify("RECHAZADO")
                }).catch(() => null),
                fetch(`${BASE_RTDB_URL}/notificaciones_pedidos/${encodedKey}/novedadTerritorial/estado.json`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify("RECHAZADO")
                }).catch(() => null)
            ]);
            modal.remove();
            mostrarBannerPresenciaMensajero(`↩️ Mantuviste la ubicación y tarifa original para #${idUpper}.`);
        } catch (err) {
            console.error("❌ [RECHAZAR_NOVEDAD_ERROR]:", err);
            btn.disabled = false;
            btn.textContent = "Rechazar";
        }
    });

    document.getElementById("btn-aprobar-novedad-cli")?.addEventListener("click", async (e) => {
        if (!coordsValidas) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Aplicando...";
        try {
            const res = await aprobarNovedadYRecompensar({
                firebaseDbUrl: BASE_RTDB_URL,
                contratoId: `#${idUpper}`,
                novedadActual: novedad,
                nuevaDireccion: dirPropuesta,
                nuevasCoords: { lat: latNum, lng: lngNum },
                aprobadoPor: rolCliente
            });
            modal.remove();
            const nuevoTotalFinal = res?.liquidacion?.cobro_total_cliente_cop;
            const detalleTarifa = Number.isFinite(nuevoTotalFinal)
                ? ` Nuevo total: $${nuevoTotalFinal.toLocaleString("es-CO")} COP.`
                : "";
            mostrarBannerPresenciaMensajero(
                `✅ Ubicación y tarifa aprobadas para #${idUpper}.${detalleTarifa}`
            );
        } catch (err) {
            console.error("❌ [APROBAR_NOVEDAD_ERROR]:", err);
            btn.disabled = false;
            btn.textContent = "✅ Aprobar Tarifa y Ruta";
        }
    });
}

async function consultarNotificacionContrato(claveFb) {
    const encodedKey = encodeURIComponent(claveFb);
    let notif = null;
    let novedad = null;

    if (!usarCanalRespaldoTransito) {
        const resp = await fetch(`${BASE_RTDB_URL}/notificaciones_pedidos/${encodedKey}.json`, {
            cache: "no-store"
        });

        if (resp.status === 401 || resp.status === 403) {
            usarCanalRespaldoTransito = true;
        } else if (resp.ok) {
            const data = await resp.json();
            if (data) {
                notif = data;
                novedad = data.novedadTerritorial || null;
            }
        }
    }

    if (!notif || !novedad) {
        const [respPres, respNov] = await Promise.all([
            !notif
                ? fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/presenciaMensajero.json`, { cache: "no-store" })
                : Promise.resolve(null),
            !novedad
                ? fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/novedadTerritorial.json`, { cache: "no-store" })
                : Promise.resolve(null)
        ]);

        if (respPres?.ok) notif = await respPres.json();
        if (respNov?.ok) novedad = await respNov.json();
    }

    return { notif, novedad };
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
            const { notif, novedad } = await consultarNotificacionContrato(claveFb);
            const esRemitente = idsRemitente.has(idUpper);
            const esDestinatario = Boolean(idReceptorActivo) && idReceptorActivo === idUpper;

            if (novedad && novedad.estado === "PENDIENTE_APROBACION") {
                const huellaNov = `NOV_${idUpper}_${novedad.creadoMs}`;
                const aplicaA = String(novedad.notificarA || "AMBOS").toUpperCase();
                const corresponde =
                    aplicaA === "AMBOS" ||
                    (aplicaA === "REMITENTE" && esRemitente) ||
                    (aplicaA === "DESTINATARIO" && esDestinatario);

                if (corresponde && registrarHuellaNotificacion(huellaNov)) {
                    mostrarModalConfirmacionNovedad(
                        idUpper,
                        novedad,
                        esDestinatario ? "DESTINATARIO" : "REMITENTE"
                    );
                }
            }

            if (notif && notif.etapa && notif.timestamp) {
                const huella = `${idUpper}_${notif.etapa}_${notif.timestamp}`;
                if (!registrarHuellaNotificacion(huella)) continue;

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
    anadirParadaAdicional: manejarAnadirParadaAdicional,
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
        const listaParadasDOM = document.getElementById("lista-paradas-adicionales");
        if (listaParadasDOM) listaParadasDOM.replaceChildren();
        return reiniciarFormularioCliente(aplicarPreferenciasIniciales);
    },
    buscarContratoEntrante,
    cargarContratoEnReceptor,
    confirmarRecepcionDestinatario: () => confirmarRecepcionDestinatario(navegarVistaApp),
    copiarTokenDestinatario,
    abrirEnEstacionRecepcion: abrirYMonitorearContrato,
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
        inicializarUXRapidaSolicitar();
        renderizarAtajosSolicitarUI();
        renderizarMisEnviosUI(navegarVistaApp);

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