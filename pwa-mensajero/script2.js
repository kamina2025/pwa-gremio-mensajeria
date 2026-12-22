/**
 * PROTOCOLO MACONDO - CONTROLADOR PRINCIPAL Y ORQUESTADOR PWA TÁCTICO
 * Ubicación: pwa-mensajero/script2.js
 * Arquitectura: Async Local-First (IndexedDB / LocalStorage) con Invocación Cloud Multimodal
 */

import {
    guardarRutaZonificada,
    obtenerParadasGuardadas,
    sincronizarYRenderizarPool,
    sincronizarYRenderizarTransito
} from "./modulos/mensajero-persistencia.js";

import { inicializarMapaMensajero, refrescarLienzoMapa } from "./modulos/mapa/mapa-visor.js";
import { ImportadorMasivoMensajero } from "./modulos/mensajero-importer.js";
import {
    registrarIntentoLlamada as registrarLlamadaFlujo,
    configurarEventosFormularioNovedad
} from "./modulos/mensajero-flujo.js";

import {
    inicializarRutaPayload,
    obtenerListaPedidosGlobal,
    obtenerIndicePedidoActivo,
    obtenerLlamadasRealizadas,
    setLlamadasRealizadas,
    refrescarUI,
    avanzarAlSiguientePedido,
    determinarSiguientePedidoActivo,
    ejecutarPasoAceptarPedido,
    ejecutarPasoNotificarLlegada,
    ejecutarPasoFinalizarPedido,
    borrarParadaLocalUI,
    purgarTodaLaRutaUI,
    iniciarRutaCompleta
} from "./modulos/rutas/rutas-orquestador-flujo.js";

import { procesarCargaManualEnlace } from "./modulos/importer/carga-manual-handler.js";
import {
    inicializarControlSidebar,
    sincronizarEstadoActivoSidebar,
    manejarClicSubmenu,
    manejarNavegacionSidebar
} from "./modulos/mensajero-sidebar.js";
import { inicializarEventosPWA } from "./modulos/mensajero-pwa.js";
import "./modulos/mapa/mapa-controlador.js";

import { cambiarPestanaPlanillas, cargarPlanillasReportadasUI } from "./modulos/planilla/planillas-ui.js";
import { exportarYRespaldarPlanillaPDF } from "./modulos/planilla/planillas-pdf-sync.js";
import { guardarPlanillaReportada } from "./modulos/procesamiento-datos/planillas-db.js";
import { cargarPerfilUI, manejarGuardarPerfil } from "./modulos/perfil-ui.js";
import { generarQRSVG } from "../shared/carne-ui/qr-svg-generator.js";

// --- 1. CONFIGURACIÓN DE ENDPOINT API ---
if (typeof window !== "undefined") {
    try {
        window.ENDPOINT_API_PHP = new URL("../api.php", window.location.href).href;
    } catch {
        window.ENDPOINT_API_PHP = "../api.php";
    }
    console.log(`🌐 [CONFIG_ENDPOINT]: API local configurada -> ${window.ENDPOINT_API_PHP}`);
}

const MAPA_ALIASES_VISTAS = {
    "mapa-activa": "mapa-fullscreen-container",
    mapa: "mapa-fullscreen-container",
    "pestana-mapa-activa": "mapa-fullscreen-container",
    "pestana-mapa": "mapa-fullscreen-container",
    "ruta-activa": "pestana-ruta-activa",
    crear: "pestana-ruta-crear",
    historial: "pestana-monedero-historial",
    saldo: "pestana-monedero-saldo",
    planillas: "pestana-notificaciones-planillas",
    reportes: "pestana-notificaciones-reportes",
    conductor: "pestana-perfil-conductor",
    carne: "pestana-perfil-conductor",
    "invitar-qr": "pestana-invitar-qr",
    "selector-modalidad": "pestana-selector-modalidad",
    "pedido-actual": "pestana-pedido-actual",
    "pedidos-en-pool": "pestana-en-pool",
    "pedidos-finalizados": "pestana-finalizados",
    "pestana-pedidos-pool": "pestana-en-pool"
};

function normalizarIdVista(targetInput) {
    if (!targetInput) return "";
    let targetId = String(targetInput).replace("#", "").trim();
    if (targetId.includes("/")) {
        const partes = targetId.split("/");
        targetId = partes[partes.length - 1].replace(".html", "");
    }
    return MAPA_ALIASES_VISTAS[targetId] || targetId;
}

// --- HELPER: MONTAR CARNÉ DIGITAL, WOT, MINGAS Y MITAS EN PERFIL MENSAJERO ---
function montarCarneDigitalMensajeroUI() {
    const vistaPerfil = document.getElementById("pestana-perfil-conductor");
    if (!vistaPerfil) return;

    let contenedor = document.getElementById("macondo-perfil-mensajero");
    if (!contenedor) {
        contenedor = document.createElement("div");
        contenedor.id = "macondo-perfil-mensajero";
        contenedor.style.marginBottom = "16px";
        vistaPerfil.prepend(contenedor);
    }

    if (typeof window.renderizarInterfazCarneMacondo === "function") {
        window.renderizarInterfazCarneMacondo("macondo-perfil-mensajero", {
            rol: "MENSAJERO",
            onCarneListo: (carne) => {
                const inpNombre = document.querySelector(
                    "#perfil-nombre, #pestana-perfil-conductor input[name='nombre'], #perfil-nombre-conductor"
                );
                const inpTel = document.querySelector(
                    "#perfil-telefono, #pestana-perfil-conductor input[name='telefono'], #perfil-telefono-conductor"
                );
                if (inpNombre && !inpNombre.value && carne?.nombre) inpNombre.value = carne.nombre;
                if (inpTel && !inpTel.value && carne?.telefono) inpTel.value = carne.telefono;
            }
        });
    }
}

// --- HELPER: RENDERIZAR PANEL INVITAR CON QR (invitar-qr.html) ---
function obtenerUrlsInvitacionQR() {
    return {
        cliente: new URL("../pwa-cliente/", window.location.href).href,
        mensajero: new URL("./", window.location.href).href
    };
}

function inicializarVistaInvitarQR() {
    const contenedorCliente = document.getElementById("qr-invitar-cliente");
    const contenedorMensajero = document.getElementById("qr-invitar-mensajero");
    if (!contenedorCliente && !contenedorMensajero) return;

    const urls = obtenerUrlsInvitacionQR();

    if (contenedorCliente) {
        contenedorCliente.innerHTML = generarQRSVG(urls.cliente, 196);
        const label = contenedorCliente.closest(".invitar-qr-card")?.querySelector(".invitar-qr-url");
        if (label) label.textContent = urls.cliente;
    }

    if (contenedorMensajero) {
        contenedorMensajero.innerHTML = generarQRSVG(urls.mensajero, 196);
        const label = contenedorMensajero.closest(".invitar-qr-card")?.querySelector(".invitar-qr-url");
        if (label) label.textContent = urls.mensajero;
    }
}

// --- 2. CONTROL DE BARRA INFERIOR CON MUTEX ANTI-CARRERA ---
let cargandoBarraPromesa = null;

function sincronizarEstadoBarraInferior(vistaActivaId) {
    const vistaNormalizada = normalizarIdVista(vistaActivaId);
    const items = document.querySelectorAll("#contenedor-barra-inferior .nav-item[data-vista]");
    items.forEach((btn) => {
        const btnVista = normalizarIdVista(btn.getAttribute("data-vista"));
        const activo = btnVista === vistaNormalizada;
        btn.classList.toggle("active", activo);
        if (activo) {
            btn.setAttribute("aria-current", "page");
        } else {
            btn.removeAttribute("aria-current");
        }
    });
}

export async function cargarBarraInferior(vistaTarget = "", reintentos = 3) {
    const contenedorFooter = document.getElementById("contenedor-barra-inferior") || document.querySelector("footer");

    if (!contenedorFooter) {
        if (reintentos > 0) {
            setTimeout(() => cargarBarraInferior(vistaTarget, reintentos - 1), 100);
        }
        return;
    }

    const vistaActivaActual = normalizarIdVista(
        vistaTarget || localStorage.getItem("vista_activa") || "pestana-ruta-activa"
    );
    const esVistaMapa = vistaActivaActual === "mapa-fullscreen-container";

    const rutaComponente = esVistaMapa
        ? "componentes/barra-inferior/mapa-barra-infe.html"
        : "componentes/barra-inferior/inicio-barra-infe.html";

    if (contenedorFooter.dataset.componenteCargado === rutaComponente && contenedorFooter.children.length > 0) {
        sincronizarEstadoBarraInferior(vistaActivaActual);
        return;
    }

    if (cargandoBarraPromesa) {
        await cargandoBarraPromesa;
        if (contenedorFooter.dataset.componenteCargado === rutaComponente) {
            sincronizarEstadoBarraInferior(vistaActivaActual);
            return;
        }
    }

    cargandoBarraPromesa = fetch(rutaComponente)
        .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.text();
        })
        .then((html) => {
            if (html && html.trim().length > 0) {
                contenedorFooter.innerHTML = html;
                contenedorFooter.dataset.componenteCargado = rutaComponente;
                sincronizarEstadoBarraInferior(vistaActivaActual);
            }
        })
        .catch((err) => {
            console.error("❌ [BARRA_INFERIOR]: Error al cargar componente de barra:", err);
        })
        .finally(() => {
            cargandoBarraPromesa = null;
        });

    return cargandoBarraPromesa;
}

// --- 3. ENRUTADOR ATÓMICO DE VISTAS Y PESTAÑAS ---
export function alternarVistaPestaña(targetInput, forzarNavegacion = false) {
    if (!targetInput) return;

    const targetId = normalizarIdVista(targetInput);
    const vistaPrevia = localStorage.getItem("vista_activa");
    const esTransicionMapa = targetId === "mapa-fullscreen-container";

    if (window.__BLOQUEAR_REBOOT_VISTA__ && !forzarNavegacion) {
        if (vistaPrevia === targetId) return;
        window.__BLOQUEAR_REBOOT_VISTA__ = false;
    }

    localStorage.setItem("vista_activa", targetId);

    const todasLasVistas = document.querySelectorAll(
        ".contenedor-pestana, .vista-pantalla, .pestana-contenido, [id^='pestana-'], #mapa-fullscreen-container"
    );
    let nodoEncontrado = false;

    todasLasVistas.forEach((v) => {
        if (v.id !== targetId && v.closest?.(`#${targetId}`)) return;

        if (v.id === targetId) {
            v.style.display = "block";
            v.style.width = "100%";
            v.style.minHeight = esTransicionMapa ? "100dvh" : "auto";
            v.classList.remove("oculto");
            v.classList.add("activa");
            nodoEncontrado = true;
        } else if (v.id && !v.id.includes("lienzo") && !v.id.includes("canvas")) {
            v.style.display = "none";
            v.classList.add("oculto");
            v.classList.remove("activa");
        }
    });

    if (!nodoEncontrado) {
        const nodoDirecto = document.getElementById(targetId);
        if (nodoDirecto) {
            nodoDirecto.style.display = "block";
            nodoDirecto.style.width = "100%";
            nodoDirecto.classList.remove("oculto");
            nodoDirecto.classList.add("activa");
        }
    }

    sincronizarEstadoActivoSidebar(targetId);

    if (targetId === "pestana-notificaciones-planillas") {
        cargarPlanillasReportadasUI();
    } else if (targetId === "pestana-perfil-conductor") {
        cargarPerfilUI();
        montarCarneDigitalMensajeroUI();
    } else if (targetId === "pestana-invitar-qr") {
        inicializarVistaInvitarQR();
    } else if (targetId === "pestana-monedero-saldo" || targetId === "pestana-monedero-historial") {
        if (typeof window.calcularYRenderizarLibro === "function") {
            window.calcularYRenderizarLibro();
        }
    } else if (targetId === "pestana-en-pool") {
        sincronizarYRenderizarPool();
    } else if (targetId === "pestana-finalizados" || targetId === "pestana-pedido-actual") {
        sincronizarYRenderizarTransito();
    } else if (esTransicionMapa) {
        const mapaLienzo =
            document.getElementById("mapa-mensajero-view") ||
            document.getElementById("mapa-lienzo") ||
            document.querySelector(".mapa-canvas");
        if (mapaLienzo) {
            mapaLienzo.style.display = "block";
            mapaLienzo.style.width = "100%";
            mapaLienzo.style.height = "100%";
        }

        requestAnimationFrame(() => {
            inicializarMapaMensajero("mapa-mensajero-view");
            setTimeout(() => {
                window.dispatchEvent(new Event("resize"));
                const instanciaMapa = window.mapaInstanciaGlobal || window.mapaMensajero || window.mapaInstancia;
                if (instanciaMapa && typeof instanciaMapa.invalidateSize === "function") {
                    instanciaMapa.invalidateSize(true);
                }
                refrescarLienzoMapa();
            }, 120);
        });
    }

    cargarBarraInferior(targetId);
}

// --- 4. GESTIÓN DE MODALIDADES Y ROLES OPERATIVOS ---
function resolverVistaInicialPorModalidad() {
    const hashRaw = window.location.hash ? window.location.hash.replace("#", "").trim() : "";
    if (hashRaw) {
        const vistaPorHash = normalizarIdVista(hashRaw);
        if (document.getElementById(vistaPorHash)) {
            localStorage.setItem("vista_activa", vistaPorHash);
            return vistaPorHash;
        }
    }

    const modalidadGuardada = localStorage.getItem("modalidad_activa");
    if (!modalidadGuardada) {
        localStorage.setItem("vista_activa", "pestana-selector-modalidad");
        return "pestana-selector-modalidad";
    }
    return normalizarIdVista(localStorage.getItem("vista_activa")) || "pestana-ruta-activa";
}

export function abrirSelectorModalidades() {
    alternarVistaPestaña("pestana-selector-modalidad", true);
}

export function seleccionarModalidadOperativa(modo) {
    localStorage.setItem("modalidad_activa", modo);

    if (typeof window.renderizarMenuPorModalidad === "function") {
        window.renderizarMenuPorModalidad();
    }

    document.dispatchEvent(new CustomEvent("modalidadCambiada", { detail: { modo } }));

    const rutasPorModalidad = {
        mensajero: "pestana-ruta-activa",
        restaurante: "pestana-en-pool",
        bodega: "pestana-ruta-crear"
    };

    if (modo === "cliente") {
        window.location.href = "../pwa-cliente/index.html";
        return;
    }

    alternarVistaPestaña(rutasPorModalidad[modo] || "pestana-ruta-activa", true);
}

// --- 5. EXPOSICIONES GLOBALES (COMPATIBILIDAD UI) ---
Object.assign(window, {
    cargarBarraInferior,
    alternarVistaPestaña,
    alternarVista: alternarVistaPestaña,
    navegarA: (rutaVista, forzar = true) => alternarVistaPestaña(rutaVista, forzar),
    navegarVistaSidebar: (rutaVista) => alternarVistaPestaña(rutaVista, true),
    manejarNavegacionSidebar: (btnNav) =>
        manejarNavegacionSidebar(btnNav, (targetId) => alternarVistaPestaña(targetId, true)),
    manejarClicSubmenu,
    inicializarMapaMensajero,
    refrescarLienzoMapa,
    cargarPerfilUI,
    manejarGuardarPerfil,
    montarCarneDigitalMensajeroUI,
    inicializarVistaInvitarQR,
    cambiarPestanaPlanillas,
    cargarPlanillasReportadasUI,
    ejecutarPasoAceptarPedido,
    ejecutarPasoNotificarLlegada,
    ejecutarPasoFinalizarPedido,
    borrarParadaLocalUI,
    purgarTodaLaRutaUI,
    iniciarRutaCompleta,
    procesarCargaManualEnlace,
    refrescarUI,
    abrirSelectorModalidades,
    seleccionarModalidadOperativa
});

// --- 6. CICLO DE INICIALIZACIÓN DE LA PWA ---
inicializarEventosPWA();
let aplicacionInicializada = false;

async function inicializarConsolaYMenu() {
    if (aplicacionInicializada) return;
    aplicacionInicializada = true;

    console.group("🔄 [PWA_INIT]: Inicializando componentes y orquestador...");
    try {
        const vistaInicial = resolverVistaInicialPorModalidad();
        inicializarControlSidebar();
        montarCarneDigitalMensajeroUI();
        inicializarVistaInvitarQR();

        if (ImportadorMasivoMensajero?.vincularEscuchas) {
            ImportadorMasivoMensajero.vincularEscuchas();
        }

        await inicializarRutaPayload();

        configurarEventosFormularioNovedad(
            () => obtenerListaPedidosGlobal()[obtenerIndicePedidoActivo()],
            () => obtenerLlamadasRealizadas(),
            avanzarAlSiguientePedido
        );

        if (typeof sincronizarYRenderizarPool === "function") await sincronizarYRenderizarPool();
        if (typeof sincronizarYRenderizarTransito === "function") await sincronizarYRenderizarTransito();
        if (typeof window.calcularYRenderizarLibro === "function") window.calcularYRenderizarLibro();

        alternarVistaPestaña(vistaInicial, true);
        console.log("✅ [PWA_INIT]: Inicialización completada.");
    } catch (err) {
        console.error("❌ [PWA_INIT_ERROR]: Fallo crítico durante la inicialización:", err);
    } finally {
        console.groupEnd();
    }
}

if (window.__MODULOS_CARGADOS__) {
    inicializarConsolaYMenu();
} else {
    document.addEventListener("modulosCargados", inicializarConsolaYMenu, { once: true });
    document.addEventListener("DOMContentLoaded", () => {
        if (window.__MODULOS_CARGADOS__ || !document.querySelector("[data-include]")) {
            inicializarConsolaYMenu();
        }
    });
}

window.addEventListener("hashchange", () => {
    const hashRaw = window.location.hash ? window.location.hash.replace("#", "").trim() : "";
    if (!hashRaw) return;
    const vistaPorHash = normalizarIdVista(hashRaw);
    if (document.getElementById(vistaPorHash)) {
        alternarVistaPestaña(vistaPorHash, true);
    }
});

// --- 7. DELEGACIÓN GLOBAL DE EVENTOS ---
document.addEventListener("click", (e) => {
    const btnSubmenu = e.target.closest(".btn-submenu-toggle");
    if (btnSubmenu) {
        e.stopPropagation();
        manejarClicSubmenu(btnSubmenu, e);
        return;
    }

    const btnNav = e.target.closest(".sidebar .nav-btn:not(.btn-submenu-toggle)");
    if (btnNav) {
        window.manejarNavegacionSidebar(btnNav);
        return;
    }

    const btnCopiarQR = e.target.closest("[data-qr-copiar]");
    if (btnCopiarQR) {
        const tipo = btnCopiarQR.getAttribute("data-qr-copiar");
        const url = obtenerUrlsInvitacionQR()[tipo];
        if (!url) return;
        navigator.clipboard
            ?.writeText(url)
            .then(() => notificarTactico("Enlace Copiado", `Listo para compartir: ${url}`, "exito", 2000))
            .catch(() => prompt("Copia este enlace:", url));
        return;
    }

    const btnCompartirQR = e.target.closest("[data-qr-compartir]");
    if (btnCompartirQR) {
        const tipo = btnCompartirQR.getAttribute("data-qr-compartir");
        const url = obtenerUrlsInvitacionQR()[tipo];
        if (!url) return;
        const titulo = tipo === "cliente" ? "Macondo · App para Clientes" : "Macondo · App para Mensajeros";
        if (navigator.share) {
            navigator.share({ title: titulo, text: titulo, url }).catch(() => {});
        } else {
            navigator.clipboard
                ?.writeText(url)
                .then(() => notificarTactico("Enlace Copiado", "Tu navegador no soporta compartir nativo; enlace copiado.", "info", 2400))
                .catch(() => prompt("Comparte este enlace:", url));
        }
        return;
    }

    if (e.target.classList.contains("cerrar-modal") || e.target.classList.contains("modal-overlay")) {
        const modal = e.target.closest(".modal-overlay") || e.target;
        modal.classList.remove("activo");
        return;
    }

    const cardBtn = e.target.closest(".card-btn");
    if (cardBtn) {
        const targetId = cardBtn.getAttribute("data-target");
        if (targetId) alternarVistaPestaña(targetId, true);
        return;
    }

    const btnTabPlanilla = e.target.closest(".tab-btn[data-tab]");
    if (btnTabPlanilla) {
        cambiarPestanaPlanillas(btnTabPlanilla.getAttribute("data-tab"));
        return;
    }

    if (e.target.closest("#btn-rescanalizar-planillas")) {
        cargarPlanillasReportadasUI();
        return;
    }

    const btnExportarPdf = e.target.closest(".btn-exportar-planilla");
    if (btnExportarPdf) {
        const planillaId = btnExportarPdf.getAttribute("data-id");
        const toastId = `pdf-${planillaId}`;

        window.mostrarAvisoProceso?.({
            id: toastId,
            titulo: "Exportando PDF",
            mensaje: "Generando archivo de planilla y respaldo...",
            estado: "procesando",
            progreso: 30
        });

        exportarYRespaldarPlanillaPDF(planillaId)
            .then(() => {
                window.actualizarProgresoProceso?.(toastId, 100, "¡PDF generado exitosamente!", "exito");
                window.cerrarAvisoProceso?.(toastId, 1800);
            })
            .catch((err) => {
                console.error("❌ [PLANILLAS]: Error al exportar PDF:", err);
                window.mostrarAvisoProceso?.({
                    id: toastId,
                    titulo: "Error de Exportación",
                    mensaje: "No se pudo generar el documento PDF.",
                    estado: "error",
                    progreso: 100,
                    acciones: [{ texto: "Cerrar", clase: "danger", accion: (id) => window.cerrarAvisoProceso?.(id) }]
                });
            });
    }
});

// --- 8. OPERACIONES DE PARADAS Y PLANILLAS ---
function notificarTactico(titulo, mensaje, estado = "info", duracion = 2500) {
    if (typeof window.mostrarAvisoProceso === "function") {
        const id = `aviso-${Date.now()}`;
        window.mostrarAvisoProceso({ id, titulo, mensaje, estado, progreso: 100 });
        if (duracion > 0) window.cerrarAvisoProceso?.(id, duracion);
    } else {
        console.warn(`[${titulo}]: ${mensaje}`);
    }
}

function sincronizarListaGlobalYRAM(paradas = []) {
    const seguras = Array.isArray(paradas) ? paradas : [];
    const lista = obtenerListaPedidosGlobal();
    lista.length = 0;
    lista.push(...seguras);

    window.__CACHE_PARADAS_MACONDO__ = seguras;
    window.paradasMemoriaLocal = seguras;
    window.paradasRutaActiva = seguras;
    window.pedidosGlobales = seguras;
}

function resolverClaveParada(parada) {
    return String(parada?.id || parada?.ssc || parada?.scc || "").trim();
}

function cerrarModalGestionParada() {
    const modalDialog = document.getElementById("modal-gestion-parada");
    if (!modalDialog) return;
    modalDialog.classList.remove("active");
    if (modalDialog.open && typeof modalDialog.close === "function") {
        modalDialog.close();
    } else {
        modalDialog.style.display = "none";
    }
}

function obtenerDatosConductorLocal() {
    let perfilObj = {};
    let carneObj = {};
    try {
        const raw = localStorage.getItem("perfil_conductor_macondo") || localStorage.getItem("MACONDO_PERFIL_CONDUCTOR");
        if (raw) perfilObj = JSON.parse(raw);
    } catch {
        perfilObj = {};
    }
    try {
        const rawCarne = localStorage.getItem("MACONDO_MI_CEDULA");
        if (rawCarne) carneObj = JSON.parse(rawCarne);
    } catch {
        carneObj = {};
    }

    return {
        nombre:
            perfilObj.nombreCompleto ||
            perfilObj.nombre ||
            carneObj.nombre ||
            localStorage.getItem("nombreMensajero") ||
            "Mensajero Acreditado",
        placa:
            perfilObj.placa ||
            perfilObj.placaVehiculo ||
            localStorage.getItem("placaMensajero") ||
            "MXX-000",
        codigoCarne: carneObj.codigo || "SIN_CARNE"
    };
}

function leerCampoParada(ids = []) {
    for (const id of ids) {
        const el = document.getElementById(id);
        if (el && typeof el.value === "string") return el.value.trim();
    }
    return "";
}

function escribirCampoParada(ids = [], valor = "") {
    for (const id of ids) {
        const el = document.getElementById(id);
        if (el) el.value = valor;
    }
}

window.registrarIntentoLlamada = () => {
    registrarLlamadaFlujo(
        () => obtenerLlamadasRealizadas(),
        (v) => setLlamadasRealizadas(v),
        refrescarUI
    );
};

window.refrescarConsolaOperacionesUI = async (paradasOpcionales) => {
    const paradas = paradasOpcionales || (await obtenerParadasGuardadas());
    sincronizarListaGlobalYRAM(paradas);
    await determinarSiguientePedidoActivo();
    refrescarUI();
};

window.prepararEdicionParadaUI = (idParada) => {
    const targetId = String(idParada || "").trim();
    const parada = obtenerListaPedidosGlobal().find((p) => resolverClaveParada(p) === targetId);
    if (!parada) return;

    escribirCampoParada(["input-parada-id", "edit-parada-id"], resolverClaveParada(parada));
    escribirCampoParada(["input-parada-cliente", "edit-parada-destinatario"], parada.destinatario || "");
    escribirCampoParada(["input-parada-direccion", "edit-parada-direccion"], parada.direccion || "");
    escribirCampoParada(["input-parada-telefono", "edit-parada-telefono"], parada.telefono || "");
    escribirCampoParada(["input-parada-ssc", "edit-parada-ssc"], parada.ssc || parada.scc || "");
    escribirCampoParada(["input-parada-cuota", "edit-parada-cuota"], parada.cuotaModeradora || "");
    escribirCampoParada(["input-parada-zona"], parada.zona || "");
    escribirCampoParada(["input-parada-observaciones"], parada.observaciones || parada.notas || "");

    const modalDialog = document.getElementById("modal-gestion-parada");
    if (modalDialog) {
        modalDialog.classList.add("active");
        if (typeof modalDialog.showModal === "function") {
            if (!modalDialog.open) modalDialog.showModal();
        } else {
            modalDialog.style.display = "block";
        }
    }
};

window.limpiarFormularioParadaUI = () => {
    const form = document.getElementById("form-gestion-parada");
    if (form) form.reset();

    [
        "input-parada-id",
        "input-parada-cliente",
        "input-parada-direccion",
        "input-parada-telefono",
        "input-parada-ssc",
        "input-parada-cuota",
        "input-parada-zona",
        "input-parada-observaciones",
        "edit-parada-id",
        "edit-parada-destinatario",
        "edit-parada-direccion",
        "edit-parada-telefono",
        "edit-parada-ssc",
        "edit-parada-cuota"
    ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });
};

window.agregarParadaLocal = async (nuevaParadaDatos) => {
    if (!nuevaParadaDatos?.direccion) return;

    const rutaActual = (await obtenerParadasGuardadas()) || [];
    const nuevaParada = {
        id: `#PNT-${Math.floor(1000 + Math.random() * 9000)}`,
        ssc: nuevaParadaDatos.ssc || "N/A",
        destinatario: nuevaParadaDatos.destinatario || "Cliente Nuevo",
        direccion: nuevaParadaDatos.direccion,
        telefono: nuevaParadaDatos.telefono || "3000000000",
        puntoOrigen: nuevaParadaDatos.puntoOrigen || "Punto de Origen",
        cuotaModeradora: nuevaParadaDatos.cuotaModeradora || "$0",
        zona: nuevaParadaDatos.zona || "",
        observaciones: nuevaParadaDatos.observaciones || "",
        carga: nuevaParadaDatos.carga || "Paquete Estándar",
        estado: "ASIGNADO",
        registroOperaciones: {},
        lat: nuevaParadaDatos.lat || null,
        lng: nuevaParadaDatos.lng || null
    };

    rutaActual.push(nuevaParada);
    await guardarRutaZonificada(rutaActual);
    sincronizarListaGlobalYRAM(rutaActual);

    await determinarSiguientePedidoActivo();
    refrescarUI();
};

window.guardarParadaManualUI = async () => {
    const id = leerCampoParada(["input-parada-id", "edit-parada-id"]);
    const destinatario = leerCampoParada(["input-parada-cliente", "edit-parada-destinatario"]);
    const direccion = leerCampoParada(["input-parada-direccion", "edit-parada-direccion"]);
    const telefono = leerCampoParada(["input-parada-telefono", "edit-parada-telefono"]);
    const ssc = leerCampoParada(["input-parada-ssc", "edit-parada-ssc"]);
    const cuotaModeradora = leerCampoParada(["input-parada-cuota", "edit-parada-cuota"]);
    const zona = leerCampoParada(["input-parada-zona"]);
    const observaciones = leerCampoParada(["input-parada-observaciones"]);

    if (!destinatario || !direccion) {
        notificarTactico("Campos Requeridos", "Ingrese al menos el Destinatario y la Dirección.", "error");
        return;
    }

    const toastId = "guardar-parada";
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: id ? "Actualizando Parada" : "Creando Parada",
        mensaje: "Sincronizando con almacenamiento IndexedDB...",
        estado: "procesando",
        progreso: 40
    });

    try {
        if (id) {
            let rutaActual = (await obtenerParadasGuardadas()) || [];
            rutaActual = rutaActual.map((p) =>
                resolverClaveParada(p) === id
                    ? {
                          ...p,
                          destinatario,
                          direccion,
                          telefono: telefono || "3000000000",
                          ssc: ssc || "N/A",
                          cuotaModeradora: cuotaModeradora || "$0",
                          zona: zona || p.zona || "",
                          observaciones: observaciones || p.observaciones || "",
                          updated_at: new Date().toISOString()
                      }
                    : p
            );

            await guardarRutaZonificada(rutaActual);
            sincronizarListaGlobalYRAM(rutaActual);

            await determinarSiguientePedidoActivo();
            refrescarUI();
        } else {
            await window.agregarParadaLocal({
                destinatario,
                direccion,
                telefono,
                ssc,
                cuotaModeradora,
                zona,
                observaciones
            });
        }

        window.limpiarFormularioParadaUI();
        cerrarModalGestionParada();
        window.actualizarProgresoProceso?.(toastId, 100, "¡Parada guardada con éxito!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1500);
    } catch (err) {
        console.error("❌ [PARADA_MANUAL]: Error guardando en IndexedDB:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al guardar la parada localmente.", "error");
        window.cerrarAvisoProceso?.(toastId, 2500);
    }
};

window.generarPlanillaDesdeRuta = async () => {
    const paradasActuales = (await obtenerParadasGuardadas()) || [];
    if (paradasActuales.length === 0) {
        notificarTactico("Sin Datos", "No hay paradas activas para generar una planilla.", "error");
        return;
    }

    const toastId = `planilla-${Date.now()}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Generando Planilla",
        mensaje: "Procesando historial y estados SCC...",
        estado: "procesando",
        progreso: 30
    });

    const conductor = obtenerDatosConductorLocal();

    const nuevaPlanilla = {
        scc: paradasActuales.map((p) => p.ssc || p.scc || p.id).join(", "),
        fecha: new Date().toLocaleDateString("es-CO"),
        nombreMensajero: conductor.nombre,
        placaMensajero: conductor.placa,
        codigoCarneMacondo: conductor.codigoCarne,
        estadoScc: paradasActuales.every((p) => p.estado === "FINALIZADO" || p.estado === "ENTREGADO")
            ? "Entregado"
            : "Devuelto",
        paradas: paradasActuales.map((p) => ({
            id: p.id,
            ssc: p.ssc || p.scc || p.id,
            destinatario: p.destinatario || "Cliente General",
            direccion: p.direccion || "Dirección no especificada",
            telefono: p.telefono || "N/A",
            cuotaModeradora: p.cuotaModeradora || "$0",
            estado: p.estado === "FINALIZADO" ? "ENTREGADO" : p.estado || "DEVUELTO",
            registroOperaciones: p.registroOperaciones || {}
        })),
        creadoEn: new Date().toISOString()
    };

    try {
        window.actualizarProgresoProceso?.(toastId, 75, "Guardando en módulo de planillas...");
        await guardarPlanillaReportada(nuevaPlanilla);

        window.actualizarProgresoProceso?.(toastId, 100, "¡Planilla guardada exitosamente!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1500);
        alternarVistaPestaña("pestana-notificaciones-planillas", true);
    } catch (err) {
        console.error("❌ [PLANILLA]: Error generando planilla:", err);
        window.mostrarAvisoProceso?.({
            id: toastId,
            titulo: "Error de Planilla",
            mensaje: "Ocurrió un fallo al guardar la planilla local.",
            estado: "error",
            progreso: 100,
            acciones: [{ texto: "Cerrar", clase: "danger", accion: (id) => window.cerrarAvisoProceso?.(id) }]
        });
    }
};