/**
 * PROTOCOLO MACONDO - CONTROLADOR DE UI PERFIL DE CONDUCTOR Y CARNÉ DIGITAL
 * Ubicación: pwa-mensajero/modulos/perfil-ui.js
 */

import { obtenerPerfilLocal, guardarPerfilLocal } from './procesamiento-datos/perfil-db.js';

function obtenerCarneConductor() {
    try {
        return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
    } catch {
        return null;
    }
}

function bufferABase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Asegura que el nodo tenga llaves ECDSA P-256 y SPKI completa para firmar QRs offline
 */
async function asegurarIdentidadNodalConductor(nombre = "", telefono = "") {
    let carne = obtenerCarneConductor();
    const privActual = localStorage.getItem("MACONDO_PRIV_KEY");

    if (carne?.id_firma_nodal && carne?.llave_publica_spki && privActual) {
        return carne;
    }

    if (window.crypto?.subtle) {
        const par = await window.crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );
        const pubSpki = await window.crypto.subtle.exportKey("spki", par.publicKey);
        const privPkcs8 = await window.crypto.subtle.exportKey("pkcs8", par.privateKey);
        const spkiB64Url = bufferABase64Url(pubSpki);

        const hashPub = await window.crypto.subtle.digest("SHA-256", pubSpki);
        const hexId = Array.from(new Uint8Array(hashPub))
            .slice(0, 4)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();

        carne = {
            ...(carne || {}),
            id_firma_nodal: carne?.id_firma_nodal || `MCN-${hexId}`,
            llave_publica_spki: spkiB64Url,
            llave_publica_dispositivo: `${spkiB64Url.substring(0, 44)}...MCN`,
            nombre: nombre || carne?.nombre || "Runner Macondo",
            tipo: "MENSAJERO",
            telefono: telefono || carne?.telefono || "",
            fecha_creacion: carne?.fecha_creacion || Math.floor(Date.now() / 1000)
        };

        localStorage.setItem("MACONDO_PRIV_KEY", btoa(String.fromCharCode(...new Uint8Array(privPkcs8))));
        localStorage.setItem("MACONDO_PUB_SPKI_B64URL", spkiB64Url);
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
    }

    return carne;
}

function archivoABase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result);
        reader.onerror = (error) => reject(error);
    });
}

function renderizarBadgeVigencia(badgeId, fechaStr) {
    const el = document.getElementById(badgeId);
    if (!el) return;
    if (!fechaStr) {
        el.innerHTML = "";
        return;
    }
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const venc = new Date(`${fechaStr}T00:00:00`);
    const dias = Math.ceil((venc - hoy) / (1000 * 60 * 60 * 24));

    if (dias < 0) {
        el.innerHTML = `<span style="color:var(--neon-red, #ff3366); font-weight:bold;">[VENCIDO]</span>`;
    } else if (dias <= 15) {
        el.innerHTML = `<span style="color:var(--neon-amber, #ffaa00); font-weight:bold;">[VENCE EN ${dias}D]</span>`;
    } else {
        el.innerHTML = `<span style="color:var(--neon-green, #00ff66);">[VIGENTE]</span>`;
    }
}

/**
 * Carga e inyecta los datos guardados en el formulario y monta el Carné Digital + QR.
 */
export async function cargarPerfilUI() {
    const perfil = (await obtenerPerfilLocal()) || {};
    const carne = await asegurarIdentidadNodalConductor(perfil.nombre, perfil.telefono);

    if (typeof window.montarCarneDigitalMensajeroUI === "function") {
        window.montarCarneDigitalMensajeroUI();
    }

    const nombreFinal = perfil.nombre || carne?.nombre || "";
    const telFinal = perfil.telefono || carne?.telefono || "";

    if (document.getElementById("perfil-nombre")) document.getElementById("perfil-nombre").value = nombreFinal;
    if (document.getElementById("perfil-cedula")) document.getElementById("perfil-cedula").value = perfil.cedula || "";
    if (document.getElementById("perfil-telefono")) document.getElementById("perfil-telefono").value = telFinal;
    if (document.getElementById("perfil-placa")) document.getElementById("perfil-placa").value = perfil.placa || "";

    if (document.getElementById("perfil-soat-vencimiento")) {
        document.getElementById("perfil-soat-vencimiento").value = perfil.soatVencimiento || "";
        renderizarBadgeVigencia("badge-vigencia-soat", perfil.soatVencimiento);
    }
    if (document.getElementById("perfil-tecno-vencimiento")) {
        document.getElementById("perfil-tecno-vencimiento").value = perfil.tecnoVencimiento || "";
        renderizarBadgeVigencia("badge-vigencia-tecno", perfil.tecnoVencimiento);
    }

    if (perfil.docPropiedad) mostrarVistaPrevia("prev-tarjeta-propiedad", perfil.docPropiedad);
    if (perfil.docSoat) mostrarVistaPrevia("prev-soat", perfil.docSoat);
    if (perfil.docTecno) mostrarVistaPrevia("prev-tecno", perfil.docTecno);
}

function mostrarVistaPrevia(elementId, base64) {
    const contenedor = document.getElementById(elementId);
    if (!contenedor) return;

    if (base64.startsWith("data:image")) {
        contenedor.innerHTML = `<img src="${base64}" alt="Documento cargado" class="img-preview-cyber" style="max-height:110px; border-radius:4px; margin-top:6px; border:1px solid var(--neon-cyan, #00e5ff);" />`;
    } else {
        contenedor.innerHTML = `<span class="badge badge-success" style="display:inline-block; margin-top:6px; color:var(--neon-green, #00ff66);">📄 Documento PDF Cargado</span>`;
    }
}

/**
 * Maneja el evento de guardado del formulario de perfil y sincroniza con el Carné Digital.
 */
export async function manejarGuardarPerfil(e) {
    if (e) e.preventDefault();

    const perfilExistente = (await obtenerPerfilLocal()) || {};

    const inputPropiedad = document.getElementById("doc-tarjeta-propiedad")?.files[0];
    const inputSoat = document.getElementById("doc-soat")?.files[0];
    const inputTecno = document.getElementById("doc-tecno")?.files[0];

    const docPropiedadB64 = inputPropiedad ? await archivoABase64(inputPropiedad) : perfilExistente.docPropiedad;
    const docSoatB64 = inputSoat ? await archivoABase64(inputSoat) : perfilExistente.docSoat;
    const docTecnoB64 = inputTecno ? await archivoABase64(inputTecno) : perfilExistente.docTecno;

    const datosPerfil = {
        nombre: document.getElementById("perfil-nombre")?.value.trim() || "",
        cedula: document.getElementById("perfil-cedula")?.value.trim() || "",
        telefono: document.getElementById("perfil-telefono")?.value.trim() || "",
        placa: document.getElementById("perfil-placa")?.value.trim().toUpperCase() || "",
        soatVencimiento: document.getElementById("perfil-soat-vencimiento")?.value || "",
        tecnoVencimiento: document.getElementById("perfil-tecno-vencimiento")?.value || "",
        docPropiedad: docPropiedadB64,
        docSoat: docSoatB64,
        docTecno: docTecnoB64
    };

    await guardarPerfilLocal(datosPerfil);

    const carne = await asegurarIdentidadNodalConductor(datosPerfil.nombre, datosPerfil.telefono);
    if (carne) {
        if (datosPerfil.nombre) carne.nombre = datosPerfil.nombre;
        if (datosPerfil.telefono) carne.telefono = datosPerfil.telefono;
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
    }

    if (typeof window.mostrarAvisoProceso === "function") {
        const id = `perfil-ok-${Date.now()}`;
        window.mostrarAvisoProceso({
            id,
            titulo: "Ficha Sincronizada",
            mensaje: "Datos del vehículo y Carné Nodal listos para firma QR.",
            estado: "exito",
            progreso: 100
        });
        window.cerrarAvisoProceso?.(id, 2000);
    } else {
        alert("✅ [ÉXITO]: Datos del perfil y Carné Nodal guardados localmente.");
    }

    await cargarPerfilUI();
}

window.cargarPerfilUI = cargarPerfilUI;
window.manejarGuardarPerfil = manejarGuardarPerfil;