/**
 * PROTOCOLO MACONDO SOLAR - PERFIL CIUDADANO, PREFERENCIAS Y RESPALDOS
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-perfil-ui.js
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerEnviosLocales,
    limpiarEnviosLocales,
    obtenerPerfilCiudadano,
    guardarPerfilLocal,
    obtenerConfigCiudadano,
    guardarConfigLocal
} from "./cliente-persistencia.js";
import { sincronizarDireccionesConMapa } from "./cliente-mapa-verificacion.js";
import { sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { setTextoSeguro } from "./cliente-dom-utils.js";

export function cargarPerfilCiudadanoUI() {
    const perfil = obtenerPerfilCiudadano();
    const elNombre = document.getElementById("perfil-nombre");
    const elTel = document.getElementById("perfil-telefono");
    const elDir = document.getElementById("perfil-direccion");
    const elBarrio = document.getElementById("perfil-barrio");

    if (elNombre && perfil.nombre) elNombre.value = perfil.nombre;
    if (elTel && perfil.telefono) elTel.value = perfil.telefono;
    if (elDir && perfil.direccion) elDir.value = perfil.direccion;
    if (elBarrio && perfil.barrio) elBarrio.value = perfil.barrio;

    if (perfil.nombre) setTextoSeguro("perfil-display-nombre", perfil.nombre);
    if (perfil.barrio) setTextoSeguro("perfil-display-nodo", `Nodo ciudadano dual · ${perfil.barrio}`);
}

export function guardarPerfilCiudadano(event) {
    if (event) event.preventDefault();
    const telLimpio = String(document.getElementById("perfil-telefono")?.value || "").replace(/\D/g, "");
    if (telLimpio && !/^3\d{9}$/.test(telLimpio)) {
        alert("📱 Verifica tu número de WhatsApp: debe tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    const perfil = {
        nombre: document.getElementById("perfil-nombre")?.value.trim() || "",
        telefono: telLimpio,
        direccion: document.getElementById("perfil-direccion")?.value.trim() || "",
        barrio: document.getElementById("perfil-barrio")?.value.trim() || ""
    };
    guardarPerfilLocal(perfil);
    console.log("🌻 [PERFIL_CIUDADANO]: Perfil local actualizado ->", perfil);
    cargarPerfilCiudadanoUI();
    alert("🌻 Perfil guardado localmente en tu dispositivo.");
}

export async function autocompletarDesdePerfil(navegarFn) {
    const perfil = obtenerPerfilCiudadano();
    if (!perfil.nombre && !perfil.telefono && !perfil.direccion) {
        alert("🌻 Aún no has guardado datos en 'Mi Perfil'. Complétalos una vez para usarlos con un toque.");
        if (typeof navegarFn === "function") navegarFn("vista-perfil");
        return;
    }
    const elRemNombre = document.getElementById("remitente-nombre");
    const elRemTel = document.getElementById("remitente-tel");
    const elOrigen = document.getElementById("comun-origen");

    if (elRemNombre && perfil.nombre) elRemNombre.value = perfil.nombre;
    if (elRemTel && perfil.telefono) elRemTel.value = perfil.telefono;
    if (elOrigen && perfil.direccion) {
        const dirCompleta =
            perfil.barrio && !perfil.direccion.includes("(")
                ? `${perfil.direccion} (${perfil.barrio})`
                : perfil.direccion;
        elOrigen.value = dirCompleta;
        sincronizarValorEnConstructor("comun-origen", dirCompleta);
        estadoCliente.coordsOrigen = null;
        console.log("🌻 [PERFIL_AUTO]: Origen autocompletado desde perfil ->", dirCompleta);
        await sincronizarDireccionesConMapa(true);
    }
}

export function cargarConfiguracionesUI() {
    const cfg = obtenerConfigCiudadano();
    const chkAuto = document.getElementById("cfg-autocompletar");
    const selPago = document.getElementById("cfg-pago-default");
    if (chkAuto) chkAuto.checked = cfg.autocompletar !== false;
    if (selPago && cfg.pagoDefault) selPago.value = cfg.pagoDefault;
}

export function guardarConfiguraciones() {
    const cfg = {
        autocompletar: document.getElementById("cfg-autocompletar")?.checked ?? true,
        pagoDefault: document.getElementById("cfg-pago-default")?.value || "EFECTIVO_ORIGEN"
    };
    guardarConfigLocal(cfg);
    console.log("⚙️ [CONFIG_CIUDADANO]: Preferencias guardadas ->", cfg);
    aplicarPreferenciasIniciales();
}

export function aplicarPreferenciasIniciales() {
    const cfg = obtenerConfigCiudadano();
    const selPagoForm = document.getElementById("comun-pago");
    if (selPagoForm && cfg.pagoDefault) selPagoForm.value = cfg.pagoDefault;

    if (cfg.autocompletar) {
        const perfil = obtenerPerfilCiudadano();
        const elRemNombre = document.getElementById("remitente-nombre");
        const elRemTel = document.getElementById("remitente-tel");
        const elOrigen = document.getElementById("comun-origen");

        if (elRemNombre && perfil.nombre && !elRemNombre.value) elRemNombre.value = perfil.nombre;
        if (elRemTel && perfil.telefono && !elRemTel.value) elRemTel.value = perfil.telefono;
        if (elOrigen && perfil.direccion && !elOrigen.value) {
            const dirCompleta =
                perfil.barrio && !perfil.direccion.includes("(")
                    ? `${perfil.direccion} (${perfil.barrio})`
                    : perfil.direccion;
            elOrigen.value = dirCompleta;
            sincronizarValorEnConstructor("comun-origen", dirCompleta);
            estadoCliente.coordsOrigen = null;
        }
    }
}

export function exportarDatosLocales() {
    const respaldo = {
        fechaExportacion: new Date().toISOString(),
        perfil: obtenerPerfilCiudadano(),
        envios: obtenerEnviosLocales()
    };
    console.log("💾 [BACKUP_CIUDADANO]: Exportando respaldo JSON local...");
    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `macondo-solar-respaldo-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

export function limpiarHistorialEnvios(onPostLimpieza) {
    if (confirm("¿Deseas borrar el historial local guardado en este dispositivo?")) {
        console.warn("🗑️ [HISTORIAL_CIUDADANO]: Purgando envíos locales...");
        limpiarEnviosLocales();
        if (typeof onPostLimpieza === "function") onPostLimpieza();
    }
}