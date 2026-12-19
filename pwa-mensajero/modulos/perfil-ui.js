/**
 * PROTOCOLO MACONDO - CONTROLADOR DE UI PERFIL DE CONDUCTOR Y CARNÉ DIGITAL
 * Ubicación: pwa-mensajero/modulos/perfil-ui.js
 */

import { obtenerPerfilLocal, guardarPerfilLocal } from "./procesamiento-datos/perfil-db.js";

let guardandoPerfil = false;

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

function normalizarCamposCarne(carne, nombre = "", telefono = "") {
    if (!carne) return null;
    const codigo = carne.codigo || carne.id_firma_nodal || "";
    const alias = nombre || carne.alias || carne.nombre || "Runner Macondo";
    const tel = telefono || carne.telefono || "";
    return {
        ...carne,
        codigo,
        id_firma_nodal: codigo,
        alias,
        nombre: alias,
        rol: carne.rol || carne.tipo || "MENSAJERO",
        tipo: carne.tipo || carne.rol || "MENSAJERO",
        telefono: tel
    };
}

async function asegurarIdentidadNodalConductor(nombre = "", telefono = "") {
    let carne = obtenerCarneConductor();
    const privActual = localStorage.getItem("MACONDO_PRIV_KEY");

    if ((carne?.codigo || carne?.id_firma_nodal) && carne?.llave_publica_spki && privActual) {
        const normalizado = normalizarCamposCarne(carne, nombre, telefono);
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(normalizado));
        return normalizado;
    }

    if (window.MacondoIdentidad?.crearCarneDigitalMacondo) {
        const creado = await window.MacondoIdentidad.crearCarneDigitalMacondo({
            nombre: nombre || carne?.alias || carne?.nombre || "Runner Macondo",
            telefono: telefono || carne?.telefono || "",
            rol: "MENSAJERO"
        });
        const normalizado = normalizarCamposCarne(creado, nombre, telefono);
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(normalizado));
        return normalizado;
    }

    if (window.crypto?.subtle) {
        const par = await window.crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );
        const pubSpki = await window.crypto.subtle.exportKey("spki", par.publicKey);
        const privJwk = await window.crypto.subtle.exportKey("jwk", par.privateKey);
        const spkiB64Url = bufferABase64Url(pubSpki);

        const hashPub = await window.crypto.subtle.digest("SHA-256", pubSpki);
        const hexId = Array.from(new Uint8Array(hashPub))
            .slice(0, 4)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();

        const codigoGenerado = carne?.codigo || carne?.id_firma_nodal || `MCN-${hexId}`;
        carne = normalizarCamposCarne(
            {
                ...(carne || {}),
                codigo: codigoGenerado,
                id_firma_nodal: codigoGenerado,
                llave_publica_spki: spkiB64Url,
                llave_publica_dispositivo: `${spkiB64Url.substring(0, 44)}...MCN`,
                rol: "MENSAJERO",
                tipo: "MENSAJERO",
                fecha_creacion: carne?.fecha_creacion || Math.floor(Date.now() / 1000)
            },
            nombre,
            telefono
        );

        localStorage.setItem("MACONDO_PRIV_KEY", JSON.stringify(privJwk));
        localStorage.setItem("MACONDO_PUB_SPKI_B64URL", spkiB64Url);
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
    }

    return carne;
}

function archivoABase64Optimizado(file) {
    return new Promise((resolve, reject) => {
        if (!file) {
            resolve(null);
            return;
        }

        const esImagen = file.type.startsWith("image/");
        if (!esImagen && file.size > 2.5 * 1024 * 1024) {
            reject(new Error(`El archivo "${file.name}" supera el límite de 2.5 MB.`));
            return;
        }

        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onerror = (error) => reject(error);
        reader.onload = () => {
            const dataUrl = reader.result;
            if (!esImagen) {
                resolve(dataUrl);
                return;
            }

            const img = new Image();
            img.onerror = () => resolve(dataUrl);
            img.onload = () => {
                const MAX_LADO = 1100;
                let { width, height } = img;
                if (width > MAX_LADO || height > MAX_LADO) {
                    const ratio = Math.min(MAX_LADO / width, MAX_LADO / height);
                    width = Math.round(width * ratio);
                    height = Math.round(height * ratio);
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                if (!ctx) {
                    resolve(dataUrl);
                    return;
                }
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/jpeg", 0.72));
            };
            img.src = dataUrl;
        };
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
    if (Number.isNaN(venc.getTime())) {
        el.innerHTML = "";
        return;
    }
    const dias = Math.ceil((venc - hoy) / (1000 * 60 * 60 * 24));

    if (dias < 0) {
        el.innerHTML = `<span style="color:var(--neon-red, #ff3366); font-weight:bold;">[VENCIDO]</span>`;
    } else if (dias <= 15) {
        el.innerHTML = `<span style="color:var(--neon-amber, #ffaa00); font-weight:bold;">[VENCE EN ${dias}D]</span>`;
    } else {
        el.innerHTML = `<span style="color:var(--neon-green, #00ff66);">[VIGENTE]</span>`;
    }
}

export async function cargarPerfilUI() {
    const perfil = (await obtenerPerfilLocal()) || {};
    const carne = await asegurarIdentidadNodalConductor(perfil.nombre, perfil.telefono);

    if (typeof window.montarCarneDigitalMensajeroUI === "function") {
        window.montarCarneDigitalMensajeroUI();
    }

    const nombreFinal = perfil.nombre || carne?.alias || carne?.nombre || "";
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
    if (!contenedor || typeof base64 !== "string" || !base64) return;

    contenedor.textContent = "";

    if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(base64)) {
        const img = document.createElement("img");
        img.src = base64;
        img.alt = "Documento cargado";
        img.className = "img-preview-cyber";
        img.style.cssText = "max-height:110px; border-radius:4px; margin-top:6px; border:1px solid var(--neon-cyan, #00e5ff);";
        contenedor.appendChild(img);
    } else {
        const span = document.createElement("span");
        span.className = "badge badge-success";
        span.style.cssText = "display:inline-block; margin-top:6px; color:var(--neon-green, #00ff66);";
        span.textContent = "📄 Documento PDF Cargado";
        contenedor.appendChild(span);
    }
}

export async function manejarGuardarPerfil(e) {
    if (e) e.preventDefault();
    if (guardandoPerfil) return;
    guardandoPerfil = true;

    const btnSubmit = e?.target?.querySelector?.('button[type="submit"], input[type="submit"]') || null;
    if (btnSubmit) btnSubmit.disabled = true;

    try {
        const perfilExistente = (await obtenerPerfilLocal()) || {};

        const inputPropiedad = document.getElementById("doc-tarjeta-propiedad")?.files[0];
        const inputSoat = document.getElementById("doc-soat")?.files[0];
        const inputTecno = document.getElementById("doc-tecno")?.files[0];

        const [docPropiedadB64, docSoatB64, docTecnoB64] = await Promise.all([
            inputPropiedad ? archivoABase64Optimizado(inputPropiedad) : Promise.resolve(perfilExistente.docPropiedad),
            inputSoat ? archivoABase64Optimizado(inputSoat) : Promise.resolve(perfilExistente.docSoat),
            inputTecno ? archivoABase64Optimizado(inputTecno) : Promise.resolve(perfilExistente.docTecno)
        ]);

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
            const carneActualizado = normalizarCamposCarne(carne, datosPerfil.nombre, datosPerfil.telefono);
            localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carneActualizado));
            window.dispatchEvent(
                new CustomEvent("macondo:carne-actualizado", {
                    detail: { carne: carneActualizado, origen: "PERFIL_CONDUCTOR" }
                })
            );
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
    } catch (err) {
        console.error("❌ [PERFIL_CONDUCTOR]: Error al guardar perfil:", err);
        if (typeof window.mostrarAvisoProceso === "function") {
            const id = `perfil-err-${Date.now()}`;
            window.mostrarAvisoProceso({
                id,
                titulo: "Error al Guardar Perfil",
                mensaje: err.message || "No se pudo persistir la ficha del conductor.",
                estado: "error",
                progreso: 100
            });
            window.cerrarAvisoProceso?.(id, 3000);
        }
    } finally {
        guardandoPerfil = false;
        if (btnSubmit) btnSubmit.disabled = false;
    }
}

if (typeof window !== "undefined") {
    window.cargarPerfilUI = cargarPerfilUI;
    window.manejarGuardarPerfil = manejarGuardarPerfil;
}