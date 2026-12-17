/**
 * PROTOCOLO MACONDO SOLAR - SEPARADOR DE ROLES (REMITENTE PGP vs DESTINATARIO DUAL)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-rol-guard.js
 */

import { escaparHTML } from "./cliente-dom-utils.js";

const STORAGE_KEY_ROL = "macondo_cliente_rol_activo";

export function obtenerCarnePGPLocal() {
    try {
        const raw = localStorage.getItem("MACONDO_MI_CEDULA");
        if (!raw) return null;
        const carne = JSON.parse(raw);
        if (!carne || typeof carne !== "object") return null;
        const codigo = carne.id_firma_nodal || carne.codigo || carne.llavePublica || "";
        return codigo ? { ...carne, codigo: String(codigo) } : null;
    } catch {
        return null;
    }
}

export function detectarRolInicial(ignorarSesionSiTieneCarne = false) {
    const params = new URLSearchParams(window.location.search);
    const rolUrl = (params.get("rol") || "").toUpperCase();
    const tieneTrack = params.has("track") || params.has("data");

    if (tieneTrack || rolUrl === "DESTINATARIO") {
        sessionStorage.setItem(STORAGE_KEY_ROL, "DESTINATARIO");
        return "DESTINATARIO";
    }

    if (rolUrl === "REMITENTE") {
        sessionStorage.setItem(STORAGE_KEY_ROL, "REMITENTE");
        return "REMITENTE";
    }

    const tieneCarne = Boolean(obtenerCarnePGPLocal());
    if (ignorarSesionSiTieneCarne && tieneCarne) {
        sessionStorage.setItem(STORAGE_KEY_ROL, "REMITENTE");
        return "REMITENTE";
    }

    const rolGuardado = sessionStorage.getItem(STORAGE_KEY_ROL);
    if (rolGuardado === "DESTINATARIO" || rolGuardado === "REMITENTE") {
        return rolGuardado;
    }

    return tieneCarne ? "REMITENTE" : "DESTINATARIO";
}

/**
 * Conmuta automáticamente a REMITENTE cuando se crea o importa un Carné PGP,
 * salvo que el usuario esté atendiendo un enlace ?track= o ?rol=DESTINATARIO.
 */
export function sincronizarRolTrasCambioCarne(navegarFn = null) {
    const rol = detectarRolInicial(true);
    return aplicarModoRolCliente(rol, navegarFn);
}

/**
 * Conmuta la terminal entre Remitente (con Carné PGP obligatorio)
 * y Destinatario (con o sin Carné PGP).
 */
export function aplicarModoRolCliente(rolSolicitado, navegarFn = null) {
    const rol =
        String(rolSolicitado || detectarRolInicial()).toUpperCase() === "DESTINATARIO"
            ? "DESTINATARIO"
            : "REMITENTE";

    sessionStorage.setItem(STORAGE_KEY_ROL, rol);
    document.body.dataset.rolCliente = rol;

    const carne = obtenerCarnePGPLocal();
    const esDestinatario = rol === "DESTINATARIO";

    // 1. Estado visual de los botones de rol en topbar
    const btnRem = document.getElementById("btn-rol-remitente");
    const btnDest = document.getElementById("btn-rol-destinatario");
    if (btnRem) {
        btnRem.classList.toggle("active", !esDestinatario);
        btnRem.setAttribute("aria-pressed", String(!esDestinatario));
    }
    if (btnDest) {
        btnDest.classList.toggle("active", esDestinatario);
        btnDest.setAttribute("aria-pressed", String(esDestinatario));
    }

    // 2. Ocultar vistas exclusivas de despacho cuando el usuario opera como Destinatario
    const vistasSoloRemitente = new Set(["vista-solicitar", "vista-negocios"]);
    document.querySelectorAll(".nav-item[data-vista], .bottom-tab[data-vista]").forEach((el) => {
        const vista = el.getAttribute("data-vista");
        if (vistasSoloRemitente.has(vista)) {
            el.style.display = esDestinatario ? "none" : "";
        }
    });

    // 3. Configurar estado criptográfico según el rol
    const navegar = typeof navegarFn === "function" ? navegarFn : window.navegarVista;

    if (esDestinatario) {
        actualizarEstadoReceptorPGP(carne);
        const vistaActiva = document.querySelector(".app-view.active")?.id;
        if (!vistaActiva || vistasSoloRemitente.has(vistaActiva)) {
            navegar?.("vista-recibir");
        }
    } else {
        verificarRequisitosRemitentePGP(carne);
        const vistaActiva = document.querySelector(".app-view.active")?.id;
        if (!vistaActiva || vistaActiva === "vista-recibir") {
            navegar?.("vista-solicitar");
        }
    }

    return { rol, tieneCarnePGP: Boolean(carne), carne };
}

/**
 * Verifica que el Remitente tenga su Carné PGP activo, habilita despacho y autocompleta datos.
 */
export function verificarRequisitosRemitentePGP(carne = obtenerCarnePGPLocal()) {
    const banner = document.getElementById("banner-estado-pgp-remitente");
    const btnLanzar = document.getElementById("btn-comun-lanzar");

    if (carne) {
        const codigoSeguro = escaparHTML(carne.codigo);
        const inpNombre = document.getElementById("remitente-nombre");
        const inpTel = document.getElementById("remitente-tel");
        if (inpNombre && !inpNombre.value.trim() && carne.nombre) inpNombre.value = carne.nombre;
        if (inpTel && !inpTel.value.trim() && carne.telefono) inpTel.value = carne.telefono;

        if (btnLanzar) btnLanzar.disabled = false;

        if (banner) {
            banner.className = "banner-solarpunk banner-pgp-activo";
            banner.innerHTML = `
                <div class="banner-icono" aria-hidden="true">🔐</div>
                <div class="banner-contenido">
                    <strong>Remitente Verificado · Carné PGP ${codigoSeguro}</strong>
                    <p>Tus envíos saldrán firmados criptográficamente hacia la red de mensajeros.</p>
                </div>`;
        }
        return true;
    }

    if (banner) {
        banner.className = "banner-solarpunk banner-pgp-pendiente";
        banner.innerHTML = `
            <div class="banner-icono" aria-hidden="true">⚠️</div>
            <div class="banner-contenido">
                <strong>Carné Digital PGP requerido para enviar</strong>
                <p>Para despachar paquetes como Remitente debes activar primero tu Carné Digital en <strong>Mi Perfil y Carné</strong>.</p>
                <button type="button" class="btn-pill-accion mt-2" data-vista="vista-perfil">
                    🌻 Ir a Crear mi Carné PGP
                </button>
            </div>`;
    }

    if (btnLanzar) btnLanzar.disabled = true;
    return false;
}

/**
 * Adapta la vista recibir.html según si el Destinatario tiene o no Carné PGP.
 */
export function actualizarEstadoReceptorPGP(carne = obtenerCarnePGPLocal()) {
    const banner = document.getElementById("receptor-estado-pgp-banner");
    const bloqueCofirma = document.getElementById("receptor-bloque-cofirma-pgp");
    const bloqueInvitado = document.getElementById("receptor-bloque-invitado-pgp");

    if (carne) {
        const codigoSeguro = escaparHTML(carne.codigo);
        if (banner) {
            banner.innerHTML = `🔐 <strong>Destinatario con Carné PGP (${codigoSeguro}):</strong> Co-firma bilateral, Árbol de Confianza y Auditoría de Humanidad activos.`;
        }
        if (bloqueCofirma) bloqueCofirma.style.display = "block";
        if (bloqueInvitado) bloqueInvitado.style.display = "none";
    } else {
        if (banner) {
            banner.innerHTML = `📦 <strong>Recepción Directa (Sin Carné PGP):</strong> No necesitas crear llaves para recibir tu paquete. Muestra tu <strong>Llave Token</strong> al llegar el mensajero.`;
        }
        if (bloqueCofirma) bloqueCofirma.style.display = "none";
        if (bloqueInvitado) bloqueInvitado.style.display = "block";
    }
}