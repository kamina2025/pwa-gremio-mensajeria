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
import { obtenerCarnePGPLocal } from "./cliente-rol-guard.js";

function sincronizarCarneConPerfilCiudadano(carne) {
    if (!carne) return;
    const perfilActual = obtenerPerfilCiudadano();
    const actualizado = {
        nombre: carne.nombre || perfilActual.nombre || "",
        telefono: String(carne.telefono || perfilActual.telefono || "").replace(/\D/g, ""),
        direccion: carne.direccion || perfilActual.direccion || "",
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

                window.dispatchEvent(
                    new CustomEvent("macondo:carne-actualizado", { detail: nuevoCarne })
                );
            }
        });
    }
}

export function cargarPerfilCiudadanoUI() {
    montarContenedorCarneEnVistaPerfil();

    const carne = obtenerCarnePGPLocal();
    const perfil = obtenerPerfilCiudadano();

    const nombreFinal = perfil.nombre || carne?.nombre || "";
    const telFinal = perfil.telefono || carne?.telefono || "";
    const dirFinal = perfil.direccion || carne?.direccion || "";
    const barrioFinal = perfil.barrio || carne?.barrio || "";

    const elNombre = document.getElementById("perfil-nombre");
    const elTel = document.getElementById("perfil-telefono");
    const elDir = document.getElementById("perfil-direccion");
    const elBarrio = document.getElementById("perfil-barrio");

    if (elNombre) elNombre.value = nombreFinal;
    if (elTel) elTel.value = telFinal;
    if (elDir) {
        elDir.value = dirFinal;
        if (dirFinal) {
            sincronizarValorEnConstructor("perfil-direccion", dirFinal);
        }
    }
    if (elBarrio) elBarrio.value = barrioFinal;

    if (nombreFinal) setTextoSeguro("perfil-display-nombre", nombreFinal);
    if (barrioFinal || carne?.codigo) {
        const sufijoCodigo = carne?.codigo ? ` · ${carne.codigo}` : "";
        setTextoSeguro("perfil-display-nodo", `Nodo ciudadano dual · ${barrioFinal || "Cali"}${sufijoCodigo}`);
    }
}

export function guardarPerfilCiudadano(event) {
    if (event) event.preventDefault();

    const elNombre = document.getElementById("perfil-nombre");
    const elTel = document.getElementById("perfil-telefono");
    const elDir = document.getElementById("perfil-direccion");
    const elBarrio = document.getElementById("perfil-barrio");

    const telLimpio = String(elTel?.value || "").replace(/\D/g, "");
    if (telLimpio && !/^3\d{9}$/.test(telLimpio)) {
        alert("📱 Verifica tu número de WhatsApp: debe tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    const perfil = {
        nombre: elNombre?.value.trim() || "",
        telefono: telLimpio,
        direccion: elDir?.value.trim() || "",
        barrio: elBarrio?.value.trim() || ""
    };

    guardarPerfilLocal(perfil);

    try {
        const rawCarne = localStorage.getItem("MACONDO_MI_CEDULA");
        if (rawCarne) {
            const carneCrudo = JSON.parse(rawCarne);
            if (carneCrudo && typeof carneCrudo === "object") {
                if (perfil.nombre) carneCrudo.nombre = perfil.nombre;
                if (perfil.telefono) carneCrudo.telefono = perfil.telefono;
                carneCrudo.direccion = perfil.direccion;
                if (perfil.barrio) carneCrudo.barrio = perfil.barrio;
                localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carneCrudo));
                window.dispatchEvent(new CustomEvent("macondo:carne-actualizado", { detail: carneCrudo }));
            }
        }
    } catch (err) {
        console.warn("⚠️ [PERFIL_UI]: No se pudo sincronizar MACONDO_MI_CEDULA:", err);
    }

    cargarPerfilCiudadanoUI();
    alert("🌻 Datos guardados en tu dispositivo y sincronizados con tu Carné Digital.");
}

export async function autocompletarDesdePerfil(navegarFn) {
    const perfil = obtenerPerfilCiudadano();
    const carne = obtenerCarnePGPLocal();

    const nombre = perfil.nombre || carne?.nombre || "";
    const telefono = perfil.telefono || carne?.telefono || "";
    const barrio = perfil.barrio || carne?.barrio || "";
    const direccion = perfil.direccion || carne?.direccion || "";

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
        await sincronizarDireccionesConMapa(true);
    }

    const resumenPaso1 = document.getElementById("resumen-paso-1");
    if (resumenPaso1 && (nombre || direccion)) {
        resumenPaso1.textContent = `${nombre || "Remitente"} · ${elOrigen?.value || direccion}`;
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
    aplicarPreferenciasIniciales();
}

export function aplicarPreferenciasIniciales() {
    const cfg = obtenerConfigCiudadano();
    const selPagoForm = document.getElementById("comun-pago");
    if (selPagoForm && cfg.pagoDefault) selPagoForm.value = cfg.pagoDefault;

    if (cfg.autocompletar) {
        const perfil = obtenerPerfilCiudadano();
        const carne = obtenerCarnePGPLocal();

        const nombre = perfil.nombre || carne?.nombre || "";
        const telefono = perfil.telefono || carne?.telefono || "";
        const barrio = perfil.barrio || carne?.barrio || "";
        const direccion = perfil.direccion || carne?.direccion || "";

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

        const resumenPaso1 = document.getElementById("resumen-paso-1");
        if (resumenPaso1 && (elRemNombre?.value || elOrigen?.value)) {
            resumenPaso1.textContent = `${elRemNombre?.value || "Remitente"} · ${elOrigen?.value || ""}`;
        }
    }
}

export async function exportarDatosLocales() {
    const carneActivo = obtenerCarnePGPLocal();
    if (carneActivo && typeof window.descargarArchivoCarneMacondo === "function") {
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
    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `macondo-solar-respaldo-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function limpiarHistorialEnvios(onPostLimpieza) {
    if (confirm("¿Deseas borrar el historial de envíos guardado en este dispositivo? (Tu Carné Digital y tus avales NO se borrarán)")) {
        limpiarEnviosLocales();
        if (typeof onPostLimpieza === "function") onPostLimpieza();
    }
}