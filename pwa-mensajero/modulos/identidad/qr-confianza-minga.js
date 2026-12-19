/**
 * PROTOCOLO MACONDO - MÓDULO DE QR CRIPTOGRÁFICO (HUMANIDAD, ÁRBOL Y MINGAS/MITAS)
 * Ubicación: pwa-mensajero/modulos/identidad/qr-confianza-minga.js
 * Dependencias: Web Crypto API (ECDSA P-256) + mapaEscanner
 */

const STORAGE_ARBOL_CONFIANZA = "MACONDO_ARBOL_CONFIANZA";
const STORAGE_BITACORA_MINGAS = "MACONDO_BITACORA_MINGAS";
const STORAGE_NONCES_USADOS = "MACONDO_QR_NONCES_USADOS";

function leerJsonLocalSeguro(clave, valorPorDefecto) {
    try {
        const raw = localStorage.getItem(clave);
        return raw ? JSON.parse(raw) : valorPorDefecto;
    } catch {
        return valorPorDefecto;
    }
}

// Utilidades Base64URL seguras para transporte en QR
function toBase64Url(bufferOrString) {
    const bytes = typeof bufferOrString === "string"
        ? new TextEncoder().encode(bufferOrString)
        : new Uint8Array(bufferOrString);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64UrlToBytes(b64url) {
    const b64 = String(b64url || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const binary = atob(b64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function generarNonceHex(longitudBytes = 8) {
    const arr = new Uint8Array(longitudBytes);
    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
        window.crypto.getRandomValues(arr);
    } else if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        crypto.getRandomValues(arr);
    } else {
        for (let i = 0; i < longitudBytes; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Carga las llaves ECDSA P-256 del nodo local (soporta PKCS8 Base64/Base64URL y JWK JSON).
 */
async function obtenerIdentidadCriptoLocal() {
    const cedula = leerJsonLocalSeguro("MACONDO_MI_CEDULA", null);
    const privRaw = localStorage.getItem("MACONDO_PRIV_KEY");

    if (!cedula || !privRaw) {
        throw new Error("Identidad nodal no inicializada en este dispositivo.");
    }

    let privateKey;
    const trimmed = privRaw.trim();
    if (trimmed.startsWith("{")) {
        const jwk = JSON.parse(trimmed);
        privateKey = await window.crypto.subtle.importKey(
            "jwk",
            jwk,
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign"]
        );
    } else {
        const privBytes = fromBase64UrlToBytes(trimmed);
        privateKey = await window.crypto.subtle.importKey(
            "pkcs8",
            privBytes.buffer,
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign"]
        );
    }

    let pubSpkiB64Url = localStorage.getItem("MACONDO_PUB_SPKI_B64URL");
    if (!pubSpkiB64Url && cedula.llave_publica_spki) {
        pubSpkiB64Url = toBase64Url(fromBase64UrlToBytes(cedula.llave_publica_spki));
    }

    return { cedula, privateKey, pubSpkiB64Url };
}

/**
 * Genera una cadena firmada lista para renderizarse como Código QR
 * @param {"HUMANIDAD_HANDSHAKE"|"AVAL_ARBOL"|"MINGA_CHECKIN"|"MITA_CIERRE"} tipoOperacion
 * @param {Object} metadata - Datos del evento, sector, rol o minga
 * @param {number} ttlSegundos - Vigencia del QR (por defecto 120s para presencialidad)
 */
export async function generarPayloadQRFirmado(tipoOperacion, metadata = {}, ttlSegundos = 120) {
    const { cedula, privateKey, pubSpkiB64Url } = await obtenerIdentidadCriptoLocal();
    const ahora = Math.floor(Date.now() / 1000);

    const cuerpo = {
        v: 1,
        op: tipoOperacion,
        iss: cedula.id_firma_nodal || cedula.codigo,
        nom: cedula.nombre || cedula.alias || "Nodo Macondo",
        pk: pubSpkiB64Url || cedula.llave_publica_dispositivo,
        ts: ahora,
        exp: ahora + ttlSegundos,
        nonce: generarNonceHex(8),
        meta: metadata
    };

    const datosCanonicos = JSON.stringify(cuerpo);
    const firmaBuffer = await window.crypto.subtle.sign(
        { name: "ECDSA", hash: { name: "SHA-256" } },
        privateKey,
        new TextEncoder().encode(datosCanonicos)
    );

    const paqueteCompleto = {
        ...cuerpo,
        sig: toBase64Url(firmaBuffer)
    };

    return `MCNQR1.${toBase64Url(JSON.stringify(paqueteCompleto))}`;
}

/**
 * Valida la autenticidad criptográfica, vigencia y no-reutilización (anti-replay) de un QR escaneado
 */
export async function verificarYProcesarQREscaneado(cadenaQR) {
    if (!cadenaQR || typeof cadenaQR !== "string" || !cadenaQR.startsWith("MCNQR1.")) {
        return { valido: false, error: "Formato de QR no pertenece al Protocolo Macondo (MCNQR1)." };
    }

    let paquete;
    try {
        const jsonBytes = fromBase64UrlToBytes(cadenaQR.slice(7));
        paquete = JSON.parse(new TextDecoder().decode(jsonBytes));
    } catch {
        return { valido: false, error: "Payload QR corrupto o ilegible." };
    }

    if (!paquete || typeof paquete !== "object" || !paquete.nonce || !paquete.sig) {
        return { valido: false, error: "El código QR no contiene firma o nonce verificable." };
    }

    const ahora = Math.floor(Date.now() / 1000);
    if (!paquete.exp || ahora > paquete.exp) {
        return { valido: false, error: "El código QR ha expirado. Solicite generar uno nuevo en persona." };
    }

    // Control Anti-Replay por Nonce
    const noncesUsados = leerJsonLocalSeguro(STORAGE_NONCES_USADOS, {});
    if (noncesUsados[paquete.nonce]) {
        return { valido: false, error: "Código QR ya utilizado anteriormente (bloqueo anti-replay)." };
    }

    // Verificación criptográfica ECDSA P-256 obligatoria cuando la llave SPKI está completa
    if (!paquete.pk || paquete.pk.endsWith("...MCN")) {
        return { valido: false, error: "El QR no incluye una llave pública SPKI completa para verificar la firma." };
    }

    try {
        const { sig, ...cuerpoSinFirma } = paquete;
        const pubBytes = fromBase64UrlToBytes(paquete.pk);
        const sigBytes = fromBase64UrlToBytes(sig);

        const publicKey = await window.crypto.subtle.importKey(
            "spki",
            pubBytes.buffer,
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["verify"]
        );

        const esFirmaValida = await window.crypto.subtle.verify(
            { name: "ECDSA", hash: { name: "SHA-256" } },
            publicKey,
            sigBytes.buffer,
            new TextEncoder().encode(JSON.stringify(cuerpoSinFirma))
        );

        if (!esFirmaValida) {
            return { valido: false, error: "Firma criptográfica inválida. Posible alteración del QR." };
        }
    } catch (err) {
        return { valido: false, error: `Error verificando llave pública del emisor: ${err.message}` };
    }

    // Registrar nonce como consumido (limpiando expirados)
    noncesUsados[paquete.nonce] = ahora;
    for (const [k, ts] of Object.entries(noncesUsados)) {
        if (ahora - ts > 86400) delete noncesUsados[k];
    }
    localStorage.setItem(STORAGE_NONCES_USADOS, JSON.stringify(noncesUsados));

    const resultadoRegistro = registrarActoComunitarioLocal(paquete);
    return {
        valido: true,
        operacion: paquete.op,
        emisor: { id: paquete.iss, nombre: paquete.nom },
        registro: resultadoRegistro
    };
}

/**
 * Persiste el vínculo en el Árbol de Confianza o en la Bitácora de Mingas/Mitas
 */
function registrarActoComunitarioLocal(paquete) {
    const fechaIso = new Date().toISOString();

    if (paquete.op === "HUMANIDAD_HANDSHAKE" || paquete.op === "AVAL_ARBOL") {
        const arbol = leerJsonLocalSeguro(STORAGE_ARBOL_CONFIANZA, {});
        const nodoPrevio = arbol[paquete.iss] || {
            id_firma_nodal: paquete.iss,
            nombre: paquete.nom,
            humanidad_verificada: false,
            avales: [],
            interacciones_presenciales: 0
        };

        if (paquete.op === "HUMANIDAD_HANDSHAKE") {
            nodoPrevio.humanidad_verificada = true;
            nodoPrevio.interacciones_presenciales += 1;
            nodoPrevio.ultima_verificacion_presencial = fechaIso;
        }

        if (paquete.op === "AVAL_ARBOL") {
            nodoPrevio.avales.push({
                fecha: fechaIso,
                rol: paquete.meta?.rol || "MIEMBRO_RED",
                sig: paquete.sig
            });
        }

        arbol[paquete.iss] = nodoPrevio;
        localStorage.setItem(STORAGE_ARBOL_CONFIANZA, JSON.stringify(arbol));
        return nodoPrevio;
    }

    if (paquete.op === "MINGA_CHECKIN" || paquete.op === "MITA_CIERRE") {
        const bitacora = leerJsonLocalSeguro(STORAGE_BITACORA_MINGAS, []);
        const entrada = {
            id_acto: `${paquete.op}-${String(paquete.nonce).slice(0, 6).toUpperCase()}`,
            tipo: paquete.op,
            convocante_id: paquete.iss,
            convocante_nombre: paquete.nom,
            titulo: paquete.meta?.titulo || "Jornada Comunitaria Macondo",
            sector: paquete.meta?.sector || "Cali",
            horas_acreditadas: Number(paquete.meta?.horas || 2),
            fecha: fechaIso,
            firma_respaldo: paquete.sig
        };

        bitacora.unshift(entrada);
        localStorage.setItem(STORAGE_BITACORA_MINGAS, JSON.stringify(bitacora));
        return entrada;
    }

    return paquete;
}

/**
 * Conecta directamente con mapaEscanner (pwa-mensajero/modulos/mapa/eventos/mapa-escanner.js)
 */
export function iniciarEscaneoConfiabilidadQR(onResultado) {
    if (typeof window === "undefined" || !window.mapaEscanner) {
        console.error(">>> [QR_CONFIANZA]: mapaEscanner no está cargado en window.");
        return;
    }

    window.mapaEscanner.iniciarEscanerCamaraSCC(async (codigoLeido) => {
        const resultado = await verificarYProcesarQREscaneado(codigoLeido);
        if (typeof onResultado === "function") {
            onResultado(resultado);
        }
    });
}

if (typeof window !== "undefined") {
    window.MacondoQRConfianza = {
        generarPayloadQRFirmado,
        verificarYProcesarQREscaneado,
        iniciarEscaneoConfiabilidadQR
    };
}