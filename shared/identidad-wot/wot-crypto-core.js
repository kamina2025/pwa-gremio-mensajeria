/**
 * ECOSISTEMA MACONDO P2P - NÚCLEO CRIPTOGRÁFICO Y CODIFICACIÓN BINARIA
 * Ubicación: shared/identidad-wot/wot-crypto-core.js
 */

export const STORAGE_KEYS_MACONDO = {
    IDENTIDAD: "MACONDO_MI_CEDULA",
    LLAVE_PRIVADA: "MACONDO_PRIV_KEY",
    WOT_GRAFO: "MACONDO_WOT_CONFIANZA",
    MINGA_MITA: "MACONDO_MINGA_MITA_LEDGER",
    HUMANIDAD: "MACONDO_HUMANIDAD_LEDGER",
    QR_NONCES: "MACONDO_QR_NONCES_CONSUMIDOS"
};

export function soportaWebCryptoSeguro() {
    return Boolean(window.isSecureContext && window.crypto && window.crypto.subtle);
}

/**
 * Indica si existe una llave privada local disponible para firmar declaraciones.
 */
export function tieneLlavePrivadaLocal() {
    try {
        const privBase64 = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
        return Boolean(privBase64 && String(privBase64).trim().length > 0);
    } catch {
        return false;
    }
}

/**
 * Hash determinístico de contingencia (256-bit) para entornos HTTP LAN sin SSL
 */
export function hashContingencia256(mensaje, secreto = "MACONDO_P2P") {
    const input = `${secreto}::${mensaje}`;
    const seeds = [
        0x811c9dc5, 0x01000193, 0xdeadbeef, 0xcafebabe,
        0x12345678, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35
    ];
    for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        for (let s = 0; s < seeds.length; s++) {
            seeds[s] ^= code + (s + 1) * 17;
            seeds[s] = Math.imul(seeds[s], 0x01000193) >>> 0;
        }
    }
    return seeds.map((n) => n.toString(16).padStart(8, "0")).join("").toUpperCase();
}

/**
 * Cifrado/descifrado simétrico por bloques CTR para contingencia HTTP LAN
 */
export function aplicarFlujoCTRContingencia(bytesEntrada, semillaMaestra) {
    const salida = new Uint8Array(bytesEntrada.length);
    let bloqueHex = "";
    let indiceBloque = 0;

    for (let i = 0; i < bytesEntrada.length; i++) {
        if (i % 32 === 0) {
            bloqueHex = hashContingencia256(`${semillaMaestra}::BLK_${indiceBloque++}`, "CTR_STREAM");
        }
        const posHex = (i % 32) * 2;
        const byteClave = parseInt(bloqueHex.slice(posHex, posHex + 2), 16);
        salida[i] = bytesEntrada[i] ^ byteClave;
    }
    return salida;
}

export function bufferABase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

export function base64ABuffer(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
}

export function bufferABase64Url(buffer) {
    return bufferABase64(buffer).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlABuffer(b64url) {
    const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    return base64ABuffer(b64 + pad);
}

export function stringABase64Url(str) {
    return bufferABase64Url(new TextEncoder().encode(str));
}

export function base64UrlAString(b64url) {
    return new TextDecoder().decode(base64UrlABuffer(b64url));
}

/**
 * Firma cualquier objeto JSON con la llave privada local (ECDSA P-256 o Failsafe LAN)
 */
export async function firmarDeclaracionLocal(objetoDatos, carneActivo) {
    const privBase64 = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
    if (!privBase64) {
        throw new Error(
            `Identidad local incompleta para firmar: falta ${STORAGE_KEYS_MACONDO.LLAVE_PRIVADA} en localStorage.`
        );
    }
    if (!carneActivo) {
        throw new Error(
            `Identidad local incompleta para firmar: falta ${STORAGE_KEYS_MACONDO.IDENTIDAD} activo.`
        );
    }

    const mensajeCanonico = JSON.stringify(objetoDatos);
    let firmaStr = "";

    if (soportaWebCryptoSeguro() && !privBase64.startsWith("MCN-PRIV-HTTP-")) {
        const llavePrivada = await window.crypto.subtle.importKey(
            "pkcs8",
            base64ABuffer(privBase64),
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign"]
        );

        const firmaBuffer = await window.crypto.subtle.sign(
            { name: "ECDSA", hash: { name: "SHA-256" } },
            llavePrivada,
            new TextEncoder().encode(mensajeCanonico)
        );
        firmaStr = bufferABase64(firmaBuffer);
    } else {
        firmaStr = `SIG-HTTP-${hashContingencia256(mensajeCanonico, carneActivo.sello_publico)}`;
    }

    return {
        emisor_codigo: carneActivo.codigo,
        emisor_nombre: carneActivo.nombre,
        sello_publico: carneActivo.sello_publico,
        payload: objetoDatos,
        firma_criptografica: firmaStr,
        fecha: new Date().toISOString()
    };
}