/**
 * ECOSISTEMA MACONDO P2P - PROTOCOLO QR CRIPTOGRÁFICO OFFLINE (MCNQR1)
 * Ubicación: shared/identidad-wot/wot-qr-protocolo.js
 */

import {
    STORAGE_KEYS_MACONDO,
    soportaWebCryptoSeguro,
    hashContingencia256,
    base64ABuffer,
    bufferABase64Url,
    base64UrlABuffer,
    stringABase64Url,
    base64UrlAString,
    firmarDeclaracionLocal
} from "./wot-crypto-core.js";
import { leerCarneBase } from "./wot-identidad-respaldo.js";
import { registrarEncuentroHumano, emitirAvalConfianza } from "./wot-arbol-humanidad.js";

function normalizarBase64Estandar(b64) {
    const limpio = String(b64 || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    return limpio.padEnd(Math.ceil(limpio.length / 4) * 4, "=");
}

function emitirCarneActualizadoQR(carne, origen) {
    if (typeof window !== "undefined") {
        window.dispatchEvent(
            new CustomEvent("macondo:carne-actualizado", {
                detail: { carne, origen }
            })
        );
    }
}

export async function generarPayloadQRMacondo(tipoActo = "AVAL_ARBOL", meta = {}, ttlSegundos = 180) {
    const carne = leerCarneBase();
    const privBase64 = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
    if (!carne || !privBase64) {
        throw new Error("Activa tu Carné Digital antes de generar un código QR firmado.");
    }

    const ahora = Math.floor(Date.now() / 1000);
    const nonceBytes = window.crypto.getRandomValues(new Uint8Array(6));
    const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, "0")).join("");

    const cuerpo = {
        v: 1,
        op: tipoActo,
        iss: carne.codigo,
        nom: carne.nombre,
        rol: carne.rol || "CIUDADANO",
        pk: carne.sello_publico || "",
        ts: ahora,
        exp: ahora + ttlSegundos,
        nonce,
        meta
    };

    let sigUrl = "";
    if (soportaWebCryptoSeguro() && !privBase64.startsWith("MCN-PRIV-HTTP-")) {
        const llavePrivada = await window.crypto.subtle.importKey(
            "pkcs8",
            base64ABuffer(normalizarBase64Estandar(privBase64)),
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign"]
        );

        const firmaBuffer = await window.crypto.subtle.sign(
            { name: "ECDSA", hash: { name: "SHA-256" } },
            llavePrivada,
            new TextEncoder().encode(JSON.stringify(cuerpo))
        );
        sigUrl = bufferABase64Url(firmaBuffer);
    } else {
        sigUrl = `SIG-HTTP-${hashContingencia256(JSON.stringify(cuerpo), carne.sello_publico)}`;
    }

    const paquete = { ...cuerpo, sig: sigUrl };
    return `MCNQR1.${stringABase64Url(JSON.stringify(paquete))}`;
}

export async function procesarYVerificarQRMacondo(cadenaQR) {
    const limpio = String(cadenaQR || "").trim();
    if (!limpio.startsWith("MCNQR1.")) {
        throw new Error("El código escaneado no pertenece al Protocolo Macondo (MCNQR1).");
    }

    let paquete;
    try {
        const jsonTexto = base64UrlAString(limpio.slice(7));
        paquete = JSON.parse(jsonTexto);
    } catch {
        throw new Error("El contenido del código QR está corrupto o incompleto.");
    }

    const miCarne = leerCarneBase();
    if (!miCarne) {
        throw new Error("Activa primero tu Carné Digital para validar códigos de compañeros.");
    }
    if (paquete.iss === miCarne.codigo) {
        throw new Error("No puedes escanear tu propio código QR. Intercámbialo con otra persona.");
    }

    const ahora = Math.floor(Date.now() / 1000);
    if (!paquete.exp || ahora > paquete.exp) {
        throw new Error("Este código QR ya expiró (vigencia de 3 minutos). Pide generar uno nuevo.");
    }

    const nonces = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.QR_NONCES) || "{}");
    if (nonces[paquete.nonce]) {
        throw new Error("Este código QR ya fue utilizado anteriormente (protección anti-duplicado).");
    }

    let firmaVerificada = false;
    if (!paquete.pk || paquete.pk.endsWith("...MCN") || !paquete.sig) {
        throw new Error("El código QR carece de sello público o firma criptográfica verificable.");
    }

    const { sig, ...cuerpoSinFirma } = paquete;
    if (String(sig).startsWith("SIG-HTTP-")) {
        const esperada = `SIG-HTTP-${hashContingencia256(JSON.stringify(cuerpoSinFirma), paquete.pk)}`;
        if (sig !== esperada) {
            throw new Error("Firma digital LAN inválida: el QR fue alterado.");
        }
        firmaVerificada = true;
    } else {
        if (!soportaWebCryptoSeguro()) {
            throw new Error("Abre la app en HTTPS o localhost para verificar la firma criptográfica ECDSA de este QR.");
        }
        const pubKey = await window.crypto.subtle.importKey(
            "spki",
            base64ABuffer(normalizarBase64Estandar(paquete.pk)),
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["verify"]
        );

        const esValida = await window.crypto.subtle.verify(
            { name: "ECDSA", hash: { name: "SHA-256" } },
            pubKey,
            base64UrlABuffer(sig),
            new TextEncoder().encode(JSON.stringify(cuerpoSinFirma))
        );

        if (!esValida) {
            throw new Error("Firma digital inválida: el QR fue alterado o no corresponde al titular.");
        }
        firmaVerificada = true;
    }

    nonces[paquete.nonce] = ahora;
    for (const [k, ts] of Object.entries(nonces)) {
        if (ahora - ts > 86400) delete nonces[k];
    }
    localStorage.setItem(STORAGE_KEYS_MACONDO.QR_NONCES, JSON.stringify(nonces));

    if (paquete.op === "HUMANIDAD_VIVA" || paquete.op === "AVAL_ARBOL") {
        const rolEmitido = String(paquete.rol || "VECINO").toUpperCase();
        const avalRes = await emitirAvalConfianza({
            codigoDestino: paquete.iss,
            nombreDestino: paquete.nom,
            rolRed: rolEmitido,
            nivelConocimiento: "RESPALDO_PLENO",
            verificadoQr: true,
            tipoAristaKeyserver: "PADRINO",
            comentario: paquete.meta?.nota || "Humanidad y confianza verificadas por QR"
        });

        await registrarEncuentroHumano({
            codigoCompanero: paquete.iss,
            nombreCompanero: paquete.nom,
            rolRed: rolEmitido,
            contexto: `Verificación presencial por QR (${paquete.meta?.sector || "En persona"})`,
            omitirAutoSyncArbol: true
        });

        const carneActualizada = leerCarneBase();
        emitirCarneActualizadoQR(carneActualizada, "QR_AVAL");

        const sync = avalRes?.sync_keyserver;
        const estadoSyncTexto = sync?.ok
            ? `\n☁️ Arista PADRINO sincronizada en Keyserver (${sync.entorno}).`
            : sync?.offline
                ? `\n📡 Guardado en cola offline para sincronizar con el Keyserver.`
                : `\n⚠️ Pendiente de sincronizar con Keyserver (${sync?.motivo || "sin conexión"}).`;

        return {
            ok: true,
            op: "AVAL_ARBOL",
            tipoActo: "AVAL_ARBOL",
            firmaVerificada,
            syncKeyserver: sync || null,
            mensaje: `🌳💗 ¡${paquete.nom} (${paquete.iss}) avalado y conectado en Órbita 1 de tu Árbol de Confianza!${estadoSyncTexto}`
        };
    }

    if (paquete.op === "MINGA_VALIDACION" || paquete.op === "MITA_VALIDACION") {
        const esMinga = paquete.op === "MINGA_VALIDACION";
        const titulo = paquete.meta?.titulo || (esMinga ? "Jornada de Minga Comunitaria" : "Cumplimiento de Mita");
        const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");

        const actaValidada = await firmarDeclaracionLocal(
            {
                tipo: esMinga ? "MINGA_COOPERATIVA" : "MITA_RESTAURATIVA",
                tarea: titulo,
                motivo: titulo,
                compromiso: `Validado presencialmente por QR con ${paquete.nom} (${paquete.iss})`,
                checklist: [
                    { texto: "Encuentro presencial y verificación de identidad QR", hecho: true },
                    { texto: `Testimonio firmado por testigo ${paquete.nom} (${paquete.iss})`, hecho: true }
                ],
                estado: esMinga ? "MINGA_COMPLETADA_VALIDADA" : "REPARADO_SIN_MANCHA",
                recompensa_confianza: esMinga ? 6 : 5,
                recompensa_aplicada: true,
                testigo_qr: { codigo: paquete.iss, nombre: paquete.nom, sig_emisor: paquete.sig }
            },
            miCarne
        );

        historial.unshift(actaValidada);
        localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

        miCarne.reputacion.confianza_comunitaria = Math.min(100, (miCarne.reputacion.confianza_comunitaria || 60) + 5);
        if (!esMinga) {
            miCarne.reputacion.cumplimiento_operativo = Math.min(100, (miCarne.reputacion.cumplimiento_operativo || 90) + 8);
        }
        miCarne.humanidad.nivel_humanidad = Math.min(100, (miCarne.humanidad.nivel_humanidad || 70) + 3);
        miCarne.humanidad.ultimo_pulso_vivo = new Date().toISOString();
        localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(miCarne));

        emitirCarneActualizadoQR(miCarne, paquete.op);

        return {
            ok: true,
            op: paquete.op,
            tipoActo: paquete.op,
            firmaVerificada,
            mensaje: esMinga
                ? `🌱 ¡Minga "${titulo}" validada por QR con ${paquete.nom}! +5% Confianza.`
                : `🛠️ ¡Mita "${titulo}" cerrada y validada por QR con ${paquete.nom}! Historial limpio.`
        };
    }

    throw new Error(`Tipo de operación QR no reconocida: ${paquete.op}`);
}