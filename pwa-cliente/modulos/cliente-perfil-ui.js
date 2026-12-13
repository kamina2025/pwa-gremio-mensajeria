/**
 * PROTOCOLO MACONDO SOLAR - PERFIL CIUDADANO, CARNÉ DIGITAL Y RESPALDOS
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

function obtenerCarneActivo() {
    try {
        return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
    } catch {
        return null;
    }
}

function sincronizarCarneConPerfilCiudadano(carne) {
    if (!carne) return;
    const perfilActual = obtenerPerfilCiudadano();
    const actualizado = {
        nombre: carne.nombre || perfilActual.nombre || "",
        telefono: String(carne.telefono || perfilActual.telefono || "").replace(/\D/g, ""),
        direccion: perfilActual.direccion || "",
        barrio: carne.barrio || perfilActual.barrio || ""
    };
    guardarPerfilLocal(actualizado);
}

function montarContenedorCarneEnVistaPerfil() {
    const vistaPerfil = document.getElementById("vista-perfil");
    if (!vistaPerfil) return;

    let contenedor = document.getElementById("macondo-perfil-universal");
    if (!contenedor) {
        contenedor = document.createElement("div");
        contenedor.id = "macondo-perfil-universal";
        contenedor.style.marginBottom = "16px";
        vistaPerfil.prepend(contenedor);
    }

    if (typeof window.renderizarInterfazCarneMacondo === "function") {
        window.renderizarInterfazCarneMacondo("macondo-perfil-universal", {
            rol: "CIUDADANO",
            onCarneListo: (nuevoCarne) => {
                sincronizarCarneConPerfilCiudadano(nuevoCarne);
                cargarPerfilCiudadanoUI();
                aplicarPreferenciasIniciales();
            }
        });
    }
}

export function cargarPerfilCiudadanoUI() {
    montarContenedorCarneEnVistaPerfil();

    const carne = obtenerCarneActivo();
    const perfil = obtenerPerfilCiudadano();

    const nombreFinal = perfil.nombre || carne?.nombre || "";
    const telFinal = perfil.telefono || carne?.telefono || "";
    const barrioFinal = perfil.barrio || carne?.barrio || "";

    const elNombre = document.getElementById("perfil-nombre");
    const elTel = document.getElementById("perfil-telefono");
    const elDir = document.getElementById("perfil-direccion");
    const elBarrio = document.getElementById("perfil-barrio");

    if (elNombre && nombreFinal) elNombre.value = nombreFinal;
    if (elTel && telFinal) elTel.value = telFinal;
    if (elDir && perfil.direccion) elDir.value = perfil.direccion;
    if (elBarrio && barrioFinal) elBarrio.value = barrioFinal;

    if (nombreFinal) setTextoSeguro("perfil-display-nombre", nombreFinal);
    if (barrioFinal || carne?.codigo) {
        const sufijoCodigo = carne?.codigo ? ` · ${carne.codigo}` : "";
        setTextoSeguro("perfil-display-nodo", `Nodo ciudadano dual · ${barrioFinal || "Cali"}${sufijoCodigo}`);
    }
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

    // Sincronizar cambios básicos en el Carné Digital si ya está activo
    const carne = obtenerCarneActivo();
    if (carne) {
        if (perfil.nombre) carne.nombre = perfil.nombre;
        if (perfil.telefono) carne.telefono = perfil.telefono;
        if (perfil.barrio) carne.barrio = perfil.barrio;
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
    }

    console.log("🌻 [PERFIL_CIUDADANO]: Perfil y Carné sincronizados ->", perfil);
    cargarPerfilCiudadanoUI();
    alert("🌻 Datos guardados en tu dispositivo y sincronizados con tu Carné Digital.");
}

export async function autocompletarDesdePerfil(navegarFn) {
    const perfil = obtenerPerfilCiudadano();
    const carne = obtenerCarneActivo();

    const nombre = perfil.nombre || carne?.nombre || "";
    const telefono = perfil.telefono || carne?.telefono || "";
    const barrio = perfil.barrio || carne?.barrio || "";
    const direccion = perfil.direccion || "";

    if (!nombre && !telefono && !direccion) {
        alert("🌻 Aún no has creado tu Carné ni guardado datos en 'Mi Perfil'. Complétalos una vez para usarlos con un toque.");
        if (typeof navegarFn === "function") navegarFn("vista-perfil");
        return;
    }

    const elRemNombre = document.getElementById("remitente-nombre");
    const elRemTel = document.getElementById("remitente-tel");
    const elOrigen = document.getElementById("comun-origen");

    if (elRemNombre && nombre) elRemNombre.value = nombre;
    if (elRemTel && telefono) elRemTel.value = telefono;
    if (elOrigen && direccion) {
        const dirCompleta =
            barrio && !direccion.includes("(")
                ? `${direccion} (${barrio})`
                : direccion;
        elOrigen.value = dirCompleta;
        sincronizarValorEnConstructor("comun-origen", dirCompleta);
        estadoCliente.coordsOrigen = null;
        console.log("🌻 [PERFIL_AUTO]: Origen autocompletado ->", dirCompleta);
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
        const carne = obtenerCarneActivo();

        const nombre = perfil.nombre || carne?.nombre || "";
        const telefono = perfil.telefono || carne?.telefono || "";
        const barrio = perfil.barrio || carne?.barrio || "";
        const direccion = perfil.direccion || "";

        const elRemNombre = document.getElementById("remitente-nombre");
        const elRemTel = document.getElementById("remitente-tel");
        const elOrigen = document.getElementById("comun-origen");

        if (elRemNombre && nombre && !elRemNombre.value) elRemNombre.value = nombre;
        if (elRemTel && telefono && !elRemTel.value) elRemTel.value = telefono;
        if (elOrigen && direccion && !elOrigen.value) {
            const dirCompleta =
                barrio && !direccion.includes("(")
                    ? `${direccion} (${barrio})`
                    : direccion;
            elOrigen.value = dirCompleta;
            sincronizarValorEnConstructor("comun-origen", dirCompleta);
            estadoCliente.coordsOrigen = null;
        }
    }
}

export async function exportarDatosLocales() {
    // Si tiene Carné Digital activo, ofrece descargar el respaldo cifrado .macondo con PIN
    if (obtenerCarneActivo() && typeof window.descargarArchivoCarneMacondo === "function") {
        const usarCifrado = confirm(
            "Tienes un Carné Digital activo.\n\n" +
            "• Aceptar: Descargar Copia de Seguridad Cifrada (.macondo) con PIN (Recomendado).\n" +
            "• Cancelar: Descargar solo historial de envíos en JSON."
        );
        if (usarCifrado) {
            await window.descargarArchivoCarneMacondo();
            return;
        }
    }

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
    if (confirm("¿Deseas borrar el historial de envíos guardado en este dispositivo? (Tu Carné Digital y tus avales NO se borrarán)")) {
        console.warn("🗑️ [HISTORIAL_CIUDADANO]: Purgando envíos locales...");
        limpiarEnviosLocales();
        if (typeof onPostLimpieza === "function") onPostLimpieza();
    }
}