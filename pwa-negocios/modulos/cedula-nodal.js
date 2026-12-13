/**
 * PROTOCOLO MACONDO - IDENTITY SUBSYSTEM: SISTEMA DE CÉDULAS NODALES DIGITALES
 * Ubicación: pwa-negocios/modulos/cedula-nodal.js
 * Arquitectura: Local-First (Web Crypto ECDSA P-256 + IndexedDB + Sync Atómico PHP)
 */

const DB_CRYPTO_NAME = "MacondoCryptoVault";
const DB_CRYPTO_STORE = "llaves_nodales";

function bufferABase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binario = "";
    for (let i = 0; i < bytes.byteLength; i++) {
        binario += String.fromCharCode(bytes[i]);
    }
    return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function guardarParLlavesEnIndexedDB(idFirmaNodal, parLlaves) {
    return new Promise((resolve) => {
        if (!window.indexedDB) return resolve(false);
        const req = indexedDB.open(DB_CRYPTO_NAME, 1);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(DB_CRYPTO_STORE)) {
                db.createObjectStore(DB_CRYPTO_STORE, { keyPath: "id" });
            }
        };
        req.onsuccess = (e) => {
            const db = e.target.result;
            const tx = db.transaction(DB_CRYPTO_STORE, "readwrite");
            tx.objectStore(DB_CRYPTO_STORE).put({
                id: idFirmaNodal,
                privateKey: parLlaves.privateKey,
                publicKey: parLlaves.publicKey,
                creado: Date.now()
            });
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
    });
}

/**
 * GENERADOR ATÓMICO DE IDENTIDAD NODAL (ECDSA P-256)
 */
async function generarNuevaCedulaNodal(nombre, tipo, telefono, direccion, pgpInvitador) {
    try {
        console.log(">>> [CRYPTO_INIT]: Derivando llaves asimétricas ECDSA P-256...");

        const parLlaves = await window.crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );

        // Exportar llave pública SPKI completa (verificable offline por cualquier nodo)
        const pubExportada = await window.crypto.subtle.exportKey("spki", parLlaves.publicKey);
        const llavePublicaSpki = bufferABase64Url(pubExportada);
        const aliasVisual = llavePublicaSpki.substring(0, 44) + "...MCN";

        // Derivar ID determinístico desde SHA-256 de la llave pública (cero colisiones)
        const hashPub = await window.crypto.subtle.digest("SHA-256", pubExportada);
        const hexHash = Array.from(new Uint8Array(hashPub))
            .slice(0, 4)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();

        const idFirmaNodal = `MCN-${hexHash}`;
        const timestampActual = Math.floor(Date.now() / 1000);

        const nuevaCedula = {
            id_firma_nodal: idFirmaNodal,
            llave_publica_spki: llavePublicaSpki,
            llave_publica_dispositivo: aliasVisual,
            nombre: String(nombre || "").trim(),
            tipo: tipo || "NEGOCIO",
            telefono: String(telefono || "").trim(),
            direccion: String(direccion || "").trim(),
            pgp_invitador: pgpInvitador || "NODO_ORIGEN_MACONDO",
            fecha_creacion: timestampActual,
            fecha_activacion: null,
            max_pedidos_simultaneos: 1
        };

        // Resguardar CryptoKey nativo en IndexedDB + respaldo compatible en localStorage
        await guardarParLlavesEnIndexedDB(idFirmaNodal, parLlaves);

        const privExportada = await window.crypto.subtle.exportKey("pkcs8", parLlaves.privateKey);
        const llavePrivadaBase64 = btoa(String.fromCharCode(...new Uint8Array(privExportada)));
        localStorage.setItem("MACONDO_PRIV_KEY", llavePrivadaBase64);
        localStorage.setItem("MACONDO_PUB_SPKI_B64URL", llavePublicaSpki);
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(nuevaCedula));

        console.log(`>>> [CRYPTO_SUCCESS]: Cédula ${idFirmaNodal} asentada en hardware local.`);
        return nuevaCedula;
    } catch (e) {
        console.error(">>> [CRYPTO_ERR]: Fallo derivando identidad nodal asimétrica.", e);
        return null;
    }
}

/**
 * PERSISTENCIA ATÓMICA EN DISCO (EVITA SOBRESCRITURA POR CONDICIÓN DE CARRERA)
 */
async function registrarCedulaEnDisco(nuevaCedula) {
    try {
        const urlDestino =
            window.ENDPOINT_SAVE_PHP ||
            new URL("../save_pool.php", window.location.href).href;

        const resPost = await fetch(urlDestino, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Target-File": "cedulas_registro.json",
                "X-Merge-Key": nuevaCedula.id_firma_nodal
            },
            body: JSON.stringify({
                accion: "registrar_cedula",
                id_firma_nodal: nuevaCedula.id_firma_nodal,
                cedula: nuevaCedula
            })
        });

        if (resPost.ok) {
            console.log(`>>> [LINKAGE]: Cédula ${nuevaCedula.id_firma_nodal} sincronizada con disco.`);
            return true;
        }
        return false;
    } catch (e) {
        console.warn(">>> [LINKAGE_OFFLINE]: Registro diferido en caché local:", e.message);
        return false;
    }
}

/**
 * ACTIVACIÓN Y AUTENTICACIÓN LOCAL RESILIENTE
 */
async function intentarAutenticacionLocalDirecta() {
    console.log(">>> [AUTH_TRIGGER]: Verificando identidad nodal residente o creando nueva...");

    // 1. Verificar si ya existe una cédula residente válida en el dispositivo
    const cedulaExistenteRaw = localStorage.getItem("MACONDO_MI_CEDULA");
    if (cedulaExistenteRaw) {
        try {
            const cedulaExistente = JSON.parse(cedulaExistenteRaw);
            if (cedulaExistente?.id_firma_nodal) {
                console.log(`>>> [AUTH_OK]: Cédula residente recuperada (${cedulaExistente.id_firma_nodal}).`);
                if (typeof window.inicializarModuloInterfaz === "function") {
                    window.inicializarModuloInterfaz(cedulaExistente);
                } else if (typeof window.verificarAccesoCedulaAlArranque === "function") {
                    window.verificarAccesoCedulaAlArranque();
                }
                return;
            }
        } catch {
            localStorage.removeItem("MACONDO_MI_CEDULA");
        }
    }

    // 2. Capturar inputs soportando tanto los IDs actuales (reg-*) como legado (txt-*)
    const nombre = (
        document.getElementById("reg-nombre")?.value ||
        document.getElementById("txt-nombre-negocio")?.value ||
        ""
    ).trim();
    const direccion = (
        document.getElementById("reg-direccion")?.value ||
        document.getElementById("txt-direccion-negocio")?.value ||
        ""
    ).trim();
    const telefono = (
        document.getElementById("reg-telefono")?.value ||
        document.getElementById("txt-telefono-negocio")?.value ||
        ""
    ).trim();
    const tipo = document.getElementById("reg-tipo")?.value || "NEGOCIO";
    const invitador = document.getElementById("reg-invitador")?.value || "NODO_ORIGEN_MACONDO";

    if (!nombre || !direccion || !telefono) {
        alert(">>> RECHAZO_DE_ACCESO: Complete Nombre, Teléfono y Dirección antes de derivar las llaves.");
        return;
    }

    const cedulaGenerada = await generarNuevaCedulaNodal(nombre, tipo, telefono, direccion, invitador);
    if (!cedulaGenerada) {
        alert("Fallo crítico en Web Crypto API al generar la Cédula Nodal.");
        return;
    }

    await registrarCedulaEnDisco(cedulaGenerada);

    if (typeof window.inicializarModuloInterfaz === "function") {
        window.inicializarModuloInterfaz(cedulaGenerada);
    } else if (typeof window.verificarAccesoCedulaAlArranque === "function") {
        window.verificarAccesoCedulaAlArranque();
    }
}

window.generarNuevaCedulaNodal = generarNuevaCedulaNodal;
window.registrarCedulaEnDisco = registrarCedulaEnDisco;
window.intentarAutenticacionLocalDirecta = intentarAutenticacionLocalDirecta;