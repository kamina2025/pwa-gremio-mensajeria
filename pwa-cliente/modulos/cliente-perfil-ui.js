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
        const raw = localStorage.getItem("MACONDO_MI_CEDULA");
        const carne = raw ? JSON.parse(raw) : null;
        console.log("🪪 [PERFIL_CIUDADANO]: Lectura de MACONDO_MI_CEDULA ->", carne ? { codigo: carne.codigo, direccion: carne.direccion, barrio: carne.barrio } : null);
        return carne;
    } catch (err) {
        console.error("❌ [PERFIL_CIUDADANO]: Error parseando MACONDO_MI_CEDULA:", err);
        return null;
    }
}

function sincronizarCarneConPerfilCiudadano(carne) {
    if (!carne) return;
    const perfilActual = obtenerPerfilCiudadano();
    const actualizado = {
        nombre: carne.nombre || perfilActual.nombre || "",
        telefono: String(carne.telefono || perfilActual.telefono || "").replace(/\D/g, ""),
        direccion: carne.direccion || perfilActual.direccion || "",
        barrio: carne.barrio || perfilActual.barrio || ""
    };
    console.log("🔄 [PERFIL_CIUDADANO]: Sincronizando Carné PGP -> Perfil Local:", actualizado);
    guardarPerfilLocal(actualizado);
}

function montarContenedorCarneEnVistaPerfil() {
    const vistaPerfil = document.getElementById("vista-perfil");
    if (!vistaPerfil) {
        console.warn("⚠️ [PERFIL_CIUDADANO]: No se encontró #vista-perfil en el DOM.");
        return;
    }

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
                console.log("🪪 [PERFIL_CIUDADANO]: Callback onCarneListo ejecutado ->", nuevoCarne);
                sincronizarCarneConPerfilCiudadano(nuevoCarne);
                cargarPerfilCiudadanoUI();
                aplicarPreferenciasIniciales();
            }
        });
    } else {
        console.warn("⚠️ [PERFIL_CIUDADANO]: window.renderizarInterfazCarneMacondo aún no está disponible.");
    }
}

export function cargarPerfilCiudadanoUI() {
    console.log("📋 [PERFIL_CIUDADANO]: Cargando UI de perfil ciudadano...");
    montarContenedorCarneEnVistaPerfil();

    const carne = obtenerCarneActivo();
    const perfil = obtenerPerfilCiudadano();

    const nombreFinal = perfil.nombre || carne?.nombre || "";
    const telFinal = perfil.telefono || carne?.telefono || "";
    const dirFinal = perfil.direccion || carne?.direccion || "";
    const barrioFinal = perfil.barrio || carne?.barrio || "";

    console.log("📋 [PERFIL_CIUDADANO]: Valores resueltos para formulario ->", {
        nombreFinal,
        telFinal,
        dirFinal,
        barrioFinal
    });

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
    console.group("💾 [PERFIL_CIUDADANO]: Ejecutando guardarPerfilCiudadano...");

    const elNombre = document.getElementById("perfil-nombre");
    const elTel = document.getElementById("perfil-telefono");
    const elDir = document.getElementById("perfil-direccion");
    const elBarrio = document.getElementById("perfil-barrio");

    console.log("🔍 [PERFIL_CIUDADANO]: Nodos DOM detectados ->", {
        nombreExiste: Boolean(elNombre),
        telExiste: Boolean(elTel),
        dirExiste: Boolean(elDir),
        barrioExiste: Boolean(elBarrio),
        valorCrudoDir: elDir?.value
    });

    const telLimpio = String(elTel?.value || "").replace(/\D/g, "");
    if (telLimpio && !/^3\d{9}$/.test(telLimpio)) {
        console.warn("⚠️ [PERFIL_CIUDADANO]: Guardado abortado por validación de teléfono:", telLimpio);
        console.groupEnd();
        alert("📱 Verifica tu número de WhatsApp: debe tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    const perfil = {
        nombre: elNombre?.value.trim() || "",
        telefono: telLimpio,
        direccion: elDir?.value.trim() || "",
        barrio: elBarrio?.value.trim() || ""
    };

    const guardadoOk = guardarPerfilLocal(perfil);
    console.log("✅ [PERFIL_CIUDADANO]: Resultado guardarPerfilLocal ->", guardadoOk, perfil);

    // Sincronizar cambios (incluida la dirección) en el Carné Digital PGP
    const carne = obtenerCarneActivo();
    if (carne) {
        if (perfil.nombre) carne.nombre = perfil.nombre;
        if (perfil.telefono) carne.telefono = perfil.telefono;
        carne.direccion = perfil.direccion;
        if (perfil.barrio) carne.barrio = perfil.barrio;
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
        console.log("🪪 [PERFIL_CIUDADANO]: MACONDO_MI_CEDULA actualizado con dirección ->", {
            codigo: carne.codigo,
            direccion: carne.direccion,
            barrio: carne.barrio
        });
    } else {
        console.info("ℹ️ [PERFIL_CIUDADANO]: No hay Carné PGP activo aún; dirección guardada solo en perfil local.");
    }

    console.groupEnd();
    cargarPerfilCiudadanoUI();
    alert("🌻 Datos guardados en tu dispositivo y sincronizados con tu Carné Digital.");
}

export async function autocompletarDesdePerfil(navegarFn) {
    const perfil = obtenerPerfilCiudadano();
    const carne = obtenerCarneActivo();

    const nombre = perfil.nombre || carne?.nombre || "";
    const telefono = perfil.telefono || carne?.telefono || "";
    const barrio = perfil.barrio || carne?.barrio || "";
    const direccion = perfil.direccion || carne?.direccion || "";

    console.log("⚡ [PERFIL_AUTO]: Intentando autocompletar envío ->", { nombre, telefono, barrio, direccion });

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
            console.log("🌻 [PERFIL_PREFS]: Dirección inicial aplicada en #comun-origen ->", dirCompleta);
        }
    }
}

export async function exportarDatosLocales() {
    const carneActivo = obtenerCarneActivo();
    if (carneActivo && typeof window.descargarArchivoCarneMacondo === "function") {
        const usarCifrado = confirm(
            "Tienes un Carné Digital activo.\n\n" +
            "• Aceptar: Descargar Copia de Seguridad Cifrada (.macondo) con PIN (Recomendado).\n" +
            "• Cancelar: Descargar solo historial de envíos en JSON."
        );
        if (usarCifrado) {
            console.log("🔐 [BACKUP_CIUDADANO]: Exportando Carné PGP cifrado con dirección ->", carneActivo.direccion);
            await window.descargarArchivoCarneMacondo();
            return;
        }
    }

    const respaldo = {
        fechaExportacion: new Date().toISOString(),
        perfil: obtenerPerfilCiudadano(),
        envios: obtenerEnviosLocales()
    };
    console.log("💾 [BACKUP_CIUDADANO]: Exportando respaldo JSON local ->", respaldo.perfil);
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