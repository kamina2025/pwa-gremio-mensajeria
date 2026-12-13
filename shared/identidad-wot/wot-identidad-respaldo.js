/**
 * ECOSISTEMA MACONDO P2P - IDENTIDAD PORTÁTIL Y RESPALDO CIFRADO (.MACONDO)
 * Ubicación: shared/identidad-wot/wot-identidad-respaldo.js
 */

import {
    STORAGE_KEYS_MACONDO,
    soportaWebCryptoSeguro,
    hashContingencia256,
    aplicarFlujoCTRContingencia,
    bufferABase64,
    base64ABuffer
} from "./wot-crypto-core.js";

export function leerCarneBase() {
    try {
        const raw = localStorage.getItem(STORAGE_KEYS_MACONDO.IDENTIDAD);
        if (!raw) return null;
        const c = JSON.parse(raw);
        if (!c || typeof c !== "object") return null;

        const codigoUnificado = c.codigo || c.id_firma_nodal;
        const selloUnificado = c.sello_publico || c.llave_publica_spki || c.llave_publica_completa || "";
        if (!codigoUnificado) return null;

        c.codigo = codigoUnificado;
        c.id_firma_nodal = codigoUnificado;
        c.barrio = typeof c.barrio === "string" ? c.barrio : "";
        c.direccion = typeof c.direccion === "string" ? c.direccion : c.barrio;

        if (selloUnificado) {
            c.sello_publico = selloUnificado;
            c.llave_publica_spki = selloUnificado;
        }
        if (!c.reputacion) {
            c.reputacion = {
                confianza_comunitaria: 60,
                cumplimiento_operativo: 100,
                ciclos_semestrales_limpios: 0
            };
        }
        if (!c.humanidad) {
            c.humanidad = {
                nivel_humanidad: 70,
                encuentros_cara_a_cara: 0,
                proposito: "Construir confianza y apoyo mutuo en mi barrio",
                ultimo_pulso_vivo: new Date().toISOString()
            };
        }
        return c;
    } catch (err) {
        console.warn("⚠️ [WOT_RESPALDO]: Error leyendo identidad base:", err);
        return null;
    }
}

export async function crearCarneDigitalMacondo({
    nombre,
    rol = "CIUDADANO",
    telefono = "",
    barrio = "",
    direccion = "",
    quienTeInvito = "NODO_SEMILLA",
    propositoHumano = "Construir confianza y apoyo mutuo en mi barrio"
}) {
    let selloPublico = "";
    let llavePrivada = "";
    let codigoCarne = "";
    let algoritmo = "ECDSA-P256";

    if (soportaWebCryptoSeguro()) {
        const parLlaves = await window.crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );

        const pubBuffer = await window.crypto.subtle.exportKey("spki", parLlaves.publicKey);
        const privBuffer = await window.crypto.subtle.exportKey("pkcs8", parLlaves.privateKey);

        selloPublico = bufferABase64(pubBuffer);
        llavePrivada = bufferABase64(privBuffer);

        const hashPub = await window.crypto.subtle.digest("SHA-256", pubBuffer);
        const hexHash = Array.from(new Uint8Array(hashPub))
            .slice(0, 4)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();
        codigoCarne = `MCN-${hexHash}`;
    } else {
        const seed = window.crypto.getRandomValues(new Uint8Array(32));
        const hexSeed = Array.from(seed, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        llavePrivada = `MCN-PRIV-HTTP-${hexSeed}`;
        selloPublico = `MCN-PUB-HTTP-${hashContingencia256("PUBLIC_DERIVATION", llavePrivada)}`;
        codigoCarne = `MCN-${hashContingencia256(selloPublico, "ID").slice(0, 8)}`;
        algoritmo = "FAILSAFE-ENTROPY-256";
    }

    const barrioLimpio = String(barrio || "").trim();
    const direccionLimpia = String(direccion || barrioLimpio).trim();

    const carne = {
        codigo: codigoCarne,
        id_firma_nodal: codigoCarne,
        algoritmo,
        nombre: String(nombre || "").trim() || "Vecino Macondo",
        rol,
        tipo: rol,
        telefono: String(telefono || "").trim(),
        barrio: barrioLimpio,
        direccion: direccionLimpia,
        sello_publico: selloPublico,
        llave_publica_spki: selloPublico,
        llave_publica_dispositivo: `${selloPublico.substring(0, 44)}...MCN`,
        invitado_por: String(quienTeInvito || "NODO_SEMILLA").trim(),
        pgp_invitador: String(quienTeInvito || "NODO_SEMILLA").trim(),
        creado_en: new Date().toISOString(),
        fecha_creacion: Math.floor(Date.now() / 1000),
        reputacion: {
            confianza_comunitaria: 60,
            cumplimiento_operativo: 100,
            ciclos_semestrales_limpios: 0
        },
        humanidad: {
            nivel_humanidad: 70,
            encuentros_cara_a_cara: 0,
            proposito: String(propositoHumano || "").trim() || "Apoyo mutuo y comercio justo en comunidad",
            ultimo_pulso_vivo: new Date().toISOString()
        }
    };

    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
    localStorage.setItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA, llavePrivada);

    console.log("🪪 [WOT_RESPALDO]: Carné Digital creado ->", {
        codigo: carne.codigo,
        algoritmo: carne.algoritmo,
        barrio: carne.barrio,
        direccion: carne.direccion
    });

    return carne;
}

export async function exportarCopiaSeguridad(pinUsuario) {
    const carne = leerCarneBase();
    const privRaw = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
    const pinLimpio = String(pinUsuario || "").trim();

    if (!carne || !privRaw) {
        throw new Error("Aún no tienes un Carné Digital creado en este dispositivo.");
    }
    if (pinLimpio.length < 4) {
        throw new Error("Elige un PIN de al menos 4 números para proteger tu copia.");
    }

    console.log("🔐 [WOT_RESPALDO]: Empaquetando copia cifrada para ->", {
        codigo: carne.codigo,
        nombre: carne.nombre,
        direccion: carne.direccion,
        barrio: carne.barrio
    });

    const paqueteSecreto = JSON.stringify({
        carne,
        llave_privada: privRaw,
        confianza: JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.WOT_GRAFO) || "[]"),
        minga_mita: JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]"),
        humanidad_log: JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.HUMANIDAD) || "[]"),
        exportado_en: new Date().toISOString()
    });

    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const enc = new TextEncoder();

    if (soportaWebCryptoSeguro()) {
        const claveBase = await window.crypto.subtle.importKey(
            "raw",
            enc.encode(pinLimpio),
            "PBKDF2",
            false,
            ["deriveKey"]
        );

        const claveCifrado = await window.crypto.subtle.deriveKey(
            { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
            claveBase,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt"]
        );

        const cifrado = await window.crypto.subtle.encrypt(
            { name: "AES-GCM", iv },
            claveCifrado,
            enc.encode(paqueteSecreto)
        );

        console.log("✅ [WOT_RESPALDO]: Copia cifrada AES-GCM generada correctamente.");
        return JSON.stringify(
            {
                formato: "RESPALDO_CARNE_MACONDO_V1",
                titular: carne.nombre,
                codigo: carne.codigo,
                salt: bufferABase64(salt),
                iv: bufferABase64(iv),
                datos_protegidos: bufferABase64(cifrado)
            },
            null,
            2
        );
    }

    const saltB64 = bufferABase64(salt);
    const ivB64 = bufferABase64(iv);
    const bytesCifrados = aplicarFlujoCTRContingencia(
        enc.encode(paqueteSecreto),
        `${pinLimpio}:${saltB64}:${ivB64}`
    );

    console.log("✅ [WOT_RESPALDO]: Copia cifrada FAILSAFE_LAN_CTR generada correctamente.");
    return JSON.stringify(
        {
            formato: "RESPALDO_CARNE_MACONDO_V1",
            modo_cifrado: "FAILSAFE_LAN_CTR",
            titular: carne.nombre,
            codigo: carne.codigo,
            salt: saltB64,
            iv: ivB64,
            checksum: hashContingencia256(paqueteSecreto, pinLimpio),
            datos_protegidos: bufferABase64(bytesCifrados.buffer)
        },
        null,
        2
    );
}

export async function importarCopiaSeguridad(contenidoArchivoJson, pinUsuario, postHookSincronizacion) {
    let paquete;
    try {
        paquete = typeof contenidoArchivoJson === "string"
            ? JSON.parse(contenidoArchivoJson)
            : contenidoArchivoJson;
    } catch {
        throw new Error("El archivo seleccionado no tiene un formato JSON válido.");
    }

    if (paquete?.formato !== "RESPALDO_CARNE_MACONDO_V1") {
        throw new Error("Este archivo no corresponde a un respaldo válido de Macondo.");
    }

    const pinLimpio = String(pinUsuario || "").trim();
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    console.log("📥 [WOT_RESPALDO]: Descifrando respaldo para titular ->", {
        titular: paquete.titular,
        codigo: paquete.codigo,
        modo: paquete.modo_cifrado || "AES-GCM"
    });

    try {
        let textoDescifrado = "";

        if (paquete.modo_cifrado === "FAILSAFE_LAN_CTR" || paquete.modo_cifrado === "FAILSAFE_LAN") {
            const bytesCifrados = new Uint8Array(base64ABuffer(paquete.datos_protegidos));
            let bytesPlano;

            if (paquete.modo_cifrado === "FAILSAFE_LAN_CTR") {
                bytesPlano = aplicarFlujoCTRContingencia(
                    bytesCifrados,
                    `${pinLimpio}:${paquete.salt}:${paquete.iv}`
                );
            } else {
                const llaveStream = hashContingencia256(`${pinLimpio}:${paquete.salt}:${paquete.iv}`, "BACKUP_STREAM");
                bytesPlano = new Uint8Array(bytesCifrados.length);
                for (let i = 0; i < bytesCifrados.length; i++) {
                    bytesPlano[i] = bytesCifrados[i] ^ llaveStream.charCodeAt(i % llaveStream.length);
                }
            }

            textoDescifrado = dec.decode(bytesPlano);
            if (hashContingencia256(textoDescifrado, pinLimpio) !== paquete.checksum) {
                throw new Error("PIN inválido");
            }
        } else {
            if (!soportaWebCryptoSeguro()) {
                throw new Error("Abre la app en HTTPS o localhost para descifrar un respaldo AES-GCM.");
            }
            const claveBase = await window.crypto.subtle.importKey(
                "raw",
                enc.encode(pinLimpio),
                "PBKDF2",
                false,
                ["deriveKey"]
            );

            const claveDescifrado = await window.crypto.subtle.deriveKey(
                {
                    name: "PBKDF2",
                    salt: base64ABuffer(paquete.salt),
                    iterations: 100000,
                    hash: "SHA-256"
                },
                claveBase,
                { name: "AES-GCM", length: 256 },
                false,
                ["decrypt"]
            );

            const descifrado = await window.crypto.subtle.decrypt(
                { name: "AES-GCM", iv: base64ABuffer(paquete.iv) },
                claveDescifrado,
                base64ABuffer(paquete.datos_protegidos)
            );
            textoDescifrado = dec.decode(descifrado);
        }

        const datos = JSON.parse(textoDescifrado);
        if (!datos?.carne || !datos?.llave_privada) {
            throw new Error("El contenido descifrado está incompleto.");
        }

        datos.carne.barrio = String(datos.carne.barrio || "").trim();
        datos.carne.direccion = String(datos.carne.direccion || datos.carne.barrio || "").trim();

        localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(datos.carne));
        localStorage.setItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA, datos.llave_privada);
        localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(datos.confianza || []));
        localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(datos.minga_mita || []));
        localStorage.setItem(STORAGE_KEYS_MACONDO.HUMANIDAD, JSON.stringify(datos.humanidad_log || []));

        console.log("✅ [WOT_RESPALDO]: Identidad restaurada en localStorage ->", {
            codigo: datos.carne.codigo,
            direccion: datos.carne.direccion,
            barrio: datos.carne.barrio
        });

        if (typeof postHookSincronizacion === "function") {
            postHookSincronizacion();
        }
        return leerCarneBase();
    } catch (err) {
        console.warn("❌ [WOT_RESPALDO]: Fallo al importar respaldo:", err);
        if (err.message?.includes("HTTPS") || err.message?.includes("incompleto")) throw err;
        throw new Error("El PIN ingresado no coincide con esta copia de seguridad.");
    }
}