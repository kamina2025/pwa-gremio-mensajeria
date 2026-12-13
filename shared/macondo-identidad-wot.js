/**
 * ECOSISTEMA MACONDO P2P - IDENTIDAD PORTÁTIL, RED DE CONFIANZA, HUMANIDAD, MINGA, MITA Y QR OFFLINE
 * Ubicación: shared/macondo-identidad-wot.js
 * Arquitectura: Local-First con soporte dual (WebCrypto ECDSA P-256 en HTTPS + Failsafe Entrópico en HTTP LAN)
 */

const STORAGE_KEYS_MACONDO = {
    IDENTIDAD: "MACONDO_MI_CEDULA",
    LLAVE_PRIVADA: "MACONDO_PRIV_KEY",
    WOT_GRAFO: "MACONDO_WOT_CONFIANZA",
    MINGA_MITA: "MACONDO_MINGA_MITA_LEDGER",
    HUMANIDAD: "MACONDO_HUMANIDAD_LEDGER",
    QR_NONCES: "MACONDO_QR_NONCES_CONSUMIDOS"
};

function soportaWebCryptoSeguro() {
    return Boolean(window.isSecureContext && window.crypto && window.crypto.subtle);
}

/**
 * Hash determinístico de contingencia (256-bit) para entornos HTTP LAN sin SSL
 */
function hashContingencia256(mensaje, secreto = "MACONDO_P2P") {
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
 * Sincroniza encuentros humanos previos hacia el Árbol de Confianza (Órbita 1)
 * Garantiza retrocompatibilidad con respaldos .macondo exportados antes de la unificación.
 */
function sincronizarHumanidadConArbol() {
    try {
        const encuentros = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.HUMANIDAD) || "[]");
        const grafo = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.WOT_GRAFO) || "[]");
        const carne = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.IDENTIDAD) || "null");
        if (!carne || !Array.isArray(encuentros) || !encuentros.length) return grafo;

        let huboCambios = false;

        for (const enc of encuentros) {
            const cod = String(enc?.payload?.con_codigo || "").trim().toUpperCase();
            const nom = String(enc?.payload?.con_nombre || "").trim();
            if (!cod || cod === "ENCUENTRO_BARRIAL" || cod === carne.codigo) continue;

            const yaExiste = grafo.some(
                (n) => String(n?.payload?.para_codigo || "").toUpperCase() === cod
            );

            if (!yaExiste) {
                grafo.unshift({
                    emisor_codigo: carne.codigo,
                    emisor_nombre: carne.nombre,
                    sello_publico: carne.sello_publico || "",
                    payload: {
                        tipo: "AVAL_CONFIANZA_WOT",
                        para_codigo: cod,
                        para_nombre: nom || "Compañero Macondo",
                        rol_red: "VECINO",
                        rol_destino: "VECINO",
                        nivel: "RESPALDO_PLENO",
                        peso_otorgado: 7.2,
                        verificado_qr: true,
                        nota: enc.payload?.contexto || "Humanidad verificada cara a cara"
                    },
                    firma_criptografica: enc.firma_criptografica || "SYNC_HUMANIDAD_WOT",
                    fecha: enc.fecha || new Date().toISOString()
                });
                huboCambios = true;
            }
        }

        if (huboCambios) {
            localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(grafo));
        }
        return grafo;
    } catch {
        return [];
    }
}

/**
 * Normaliza esquemas entre pwa-negocios/bodega (id_firma_nodal) y pwa-cliente/mensajero (codigo)
 */
function obtenerCarneNormalizado() {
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

        sincronizarHumanidadConArbol();
        return c;
    } catch {
        return null;
    }
}

/**
 * 1. GENERADOR DE CARNÉ DIGITAL (Identidad Universal Macondo + Capa de Humanidad)
 */
async function crearCarneDigitalMacondo({
    nombre,
    rol = "CIUDADANO",
    telefono = "",
    barrio = "",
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
        // Failsafe para pruebas en red local HTTP (Android LAN)
        const seed = window.crypto.getRandomValues(new Uint8Array(32));
        const hexSeed = Array.from(seed, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        llavePrivada = `MCN-PRIV-HTTP-${hexSeed}`;
        selloPublico = `MCN-PUB-HTTP-${hashContingencia256("PUBLIC_DERIVATION", llavePrivada)}`;
        codigoCarne = `MCN-${hashContingencia256(selloPublico, "ID").slice(0, 8)}`;
        algoritmo = "FAILSAFE-ENTROPY-256";
    }

    const carne = {
        codigo: codigoCarne,
        id_firma_nodal: codigoCarne,
        algoritmo,
        nombre: String(nombre || "").trim() || "Vecino Macondo",
        rol,
        tipo: rol,
        telefono: String(telefono || "").trim(),
        barrio: String(barrio || "").trim(),
        direccion: String(barrio || "").trim(),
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

    return carne;
}

/**
 * 2. EXPORTAR COPIA DE SEGURIDAD (Cifrada con PIN del usuario)
 */
async function exportarCopiaSeguridad(pinUsuario) {
    const carne = obtenerCarneNormalizado();
    const privRaw = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
    const pinLimpio = String(pinUsuario || "").trim();

    if (!carne || !privRaw) {
        throw new Error("Aún no tienes un Carné Digital creado en este dispositivo.");
    }
    if (pinLimpio.length < 4) {
        throw new Error("Elige un PIN de al menos 4 números para proteger tu copia.");
    }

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

    // Fallback cifrado simétrico para entorno HTTP LAN sin SubtleCrypto
    const saltB64 = bufferABase64(salt);
    const ivB64 = bufferABase64(iv);
    const llaveStream = hashContingencia256(`${pinLimpio}:${saltB64}:${ivB64}`, "BACKUP_STREAM");
    const bytesPlano = enc.encode(paqueteSecreto);
    const bytesCifrados = new Uint8Array(bytesPlano.length);
    for (let i = 0; i < bytesPlano.length; i++) {
        bytesCifrados[i] = bytesPlano[i] ^ llaveStream.charCodeAt(i % llaveStream.length);
    }

    return JSON.stringify(
        {
            formato: "RESPALDO_CARNE_MACONDO_V1",
            modo_cifrado: "FAILSAFE_LAN",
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

/**
 * 3. IMPORTAR / RECUPERAR CUENTA DESDE COPIA DE SEGURIDAD
 */
async function importarCopiaSeguridad(contenidoArchivoJson, pinUsuario) {
    const paquete = typeof contenidoArchivoJson === "string"
        ? JSON.parse(contenidoArchivoJson)
        : contenidoArchivoJson;

    if (paquete?.formato !== "RESPALDO_CARNE_MACONDO_V1") {
        throw new Error("Este archivo no corresponde a un respaldo válido de Macondo.");
    }

    const pinLimpio = String(pinUsuario || "").trim();
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    try {
        let textoDescifrado = "";

        if (paquete.modo_cifrado === "FAILSAFE_LAN") {
            const llaveStream = hashContingencia256(`${pinLimpio}:${paquete.salt}:${paquete.iv}`, "BACKUP_STREAM");
            const bytesCifrados = new Uint8Array(base64ABuffer(paquete.datos_protegidos));
            const bytesPlano = new Uint8Array(bytesCifrados.length);
            for (let i = 0; i < bytesCifrados.length; i++) {
                bytesPlano[i] = bytesCifrados[i] ^ llaveStream.charCodeAt(i % llaveStream.length);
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
        localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(datos.carne));
        localStorage.setItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA, datos.llave_privada);
        localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(datos.confianza || []));
        localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(datos.minga_mita || []));
        localStorage.setItem(STORAGE_KEYS_MACONDO.HUMANIDAD, JSON.stringify(datos.humanidad_log || []));

        return obtenerCarneNormalizado();
    } catch (err) {
        if (err.message?.includes("HTTPS")) throw err;
        throw new Error("El PIN ingresado no coincide con esta copia de seguridad.");
    }
}

/**
 * 4. FIRMA Y VERIFICACIÓN CRIPTOGRÁFICA LOCAL (ECDSA P-256 / Failsafe HTTP)
 */
async function firmarDeclaracionLocal(objetoDatos) {
    const privBase64 = localStorage.getItem(STORAGE_KEYS_MACONDO.LLAVE_PRIVADA);
    const carne = obtenerCarneNormalizado();
    if (!privBase64 || !carne) throw new Error("Identidad local no disponible para firmar.");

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
        firmaStr = `SIG-HTTP-${hashContingencia256(mensajeCanonico, carne.sello_publico)}`;
    }

    return {
        emisor_codigo: carne.codigo,
        emisor_nombre: carne.nombre,
        sello_publico: carne.sello_publico,
        payload: objetoDatos,
        firma_criptografica: firmaStr,
        fecha: new Date().toISOString()
    };
}

/**
 * 4B. PROTOCOLO QR CRIPTOGRÁFICO (HUMANIDAD, ÁRBOL DE CONFIANZA Y MINGA/MITA)
 */
async function generarPayloadQRMacondo(tipoActo = "AVAL_ARBOL", meta = {}, ttlSegundos = 180) {
    const carne = obtenerCarneNormalizado();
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
            base64ABuffer(privBase64),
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

async function procesarYVerificarQRMacondo(cadenaQR) {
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

    const miCarne = obtenerCarneNormalizado();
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

    // Verificación criptográfica offline (ECDSA P-256 o Failsafe HTTP)
    if (paquete.pk && !paquete.pk.endsWith("...MCN") && paquete.sig) {
        const { sig, ...cuerpoSinFirma } = paquete;
        if (String(sig).startsWith("SIG-HTTP-")) {
            const esperada = `SIG-HTTP-${hashContingencia256(JSON.stringify(cuerpoSinFirma), paquete.pk)}`;
            if (sig !== esperada) {
                throw new Error("Firma digital inválida: el QR fue alterado.");
            }
        } else if (soportaWebCryptoSeguro()) {
            const pubKey = await window.crypto.subtle.importKey(
                "spki",
                base64ABuffer(paquete.pk),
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
        }
    }

    // Consumir nonce y limpiar antiguos
    nonces[paquete.nonce] = ahora;
    for (const [k, ts] of Object.entries(nonces)) {
        if (ahora - ts > 86400) delete nonces[k];
    }
    localStorage.setItem(STORAGE_KEYS_MACONDO.QR_NONCES, JSON.stringify(nonces));

    // Flujo unificado: HUMANIDAD_VIVA y AVAL_ARBOL registran presencia humana + Órbita 1
    if (paquete.op === "HUMANIDAD_VIVA" || paquete.op === "AVAL_ARBOL") {
        await registrarEncuentroHumano({
            codigoCompanero: paquete.iss,
            nombreCompanero: paquete.nom,
            contexto: `Verificación presencial por QR (${paquete.meta?.sector || "En persona"})`
        });

        await emitirAvalConfianza({
            codigoDestino: paquete.iss,
            nombreDestino: paquete.nom,
            rolRed: paquete.rol || "VECINO",
            nivelConocimiento: "RESPALDO_PLENO",
            verificadoQr: true,
            comentario: paquete.meta?.nota || "Humanidad y confianza verificadas por QR"
        });

        return {
            ok: true,
            op: "AVAL_ARBOL",
            mensaje: `🌳💗 ¡${paquete.nom} (${paquete.iss}) avalado y conectado en Órbita 1 de tu Árbol de Confianza!`
        };
    }

    if (paquete.op === "MINGA_VALIDACION" || paquete.op === "MITA_VALIDACION") {
        const esMinga = paquete.op === "MINGA_VALIDACION";
        const titulo = paquete.meta?.titulo || (esMinga ? "Jornada de Minga Comunitaria" : "Cumplimiento de Mita");
        const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");

        const actaValidada = await firmarDeclaracionLocal({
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
            testigo_qr: { codigo: paquete.iss, nombre: paquete.nom, sig_emisor: paquete.sig }
        });

        historial.unshift(actaValidada);
        localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

        miCarne.reputacion.confianza_comunitaria = Math.min(100, (miCarne.reputacion.confianza_comunitaria || 60) + 5);
        if (!esMinga) {
            miCarne.reputacion.cumplimiento_operativo = Math.min(100, (miCarne.reputacion.cumplimiento_operativo || 90) + 8);
        }
        miCarne.humanidad.nivel_humanidad = Math.min(100, (miCarne.humanidad.nivel_humanidad || 70) + 3);
        localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(miCarne));

        return {
            ok: true,
            op: paquete.op,
            mensaje: esMinga
                ? `🌱 ¡Minga "${titulo}" validada por QR con ${paquete.nom}! +5% Confianza.`
                : `🛠️ ¡Mita "${titulo}" cerrada y validada por QR con ${paquete.nom}! Historial limpio.`
        };
    }

    throw new Error(`Tipo de operación QR no reconocida: ${paquete.op}`);
}

/**
 * 5. RED DE CONFIANZA UNIVERSAL (Árbol de Nodos por Cercanía, Rol y Reputación)
 */
async function emitirAvalConfianza({
    codigoDestino,
    nombreDestino,
    nivelConocimiento = "TRABAJO_COMPROBADO",
    rolRed,
    rolDestino = "VECINO",
    verificadoQr = false,
    comentario = ""
}) {
    const carneEmisor = obtenerCarneNormalizado();
    if (!carneEmisor) throw new Error("Debes tener tu Carné Digital activo para respaldar a alguien.");

    const codLimpio = String(codigoDestino || "").trim().toUpperCase();
    if (!codLimpio) throw new Error("El código MCN del compañero es obligatorio.");
    if (carneEmisor.codigo === codLimpio) throw new Error("No puedes avalarte a ti mismo.");

    const grafo = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.WOT_GRAFO) || "[]");
    const idxExistente = grafo.findIndex((a) => String(a.payload?.para_codigo || "").toUpperCase() === codLimpio);
    const previo = idxExistente >= 0 ? grafo[idxExistente].payload : null;

    const rolFinal = String(rolRed || rolDestino || previo?.rol_red || "VECINO").toUpperCase();
    const multiplicadorNivel =
        nivelConocimiento === "RESPALDO_PLENO" ? 1.2 :
        nivelConocimiento === "TRABAJO_COMPROBADO" ? 1.0 : 0.7;

    const pesoEmisor = Number((((carneEmisor.reputacion.confianza_comunitaria / 100) * 10) * multiplicadorNivel).toFixed(1));

    const declaracion = {
        tipo: "AVAL_CONFIANZA_WOT",
        para_codigo: codLimpio,
        para_nombre: String(nombreDestino || previo?.para_nombre || "Compañero Macondo").trim(),
        rol_red: rolFinal,
        rol_destino: rolFinal,
        nivel: nivelConocimiento,
        peso_otorgado: pesoEmisor,
        verificado_qr: Boolean(verificadoQr || previo?.verificado_qr),
        nota: String(comentario || "").trim()
    };

    const avalFirmado = await firmarDeclaracionLocal(declaracion);

    if (idxExistente >= 0) {
        grafo[idxExistente] = avalFirmado;
    } else {
        grafo.unshift(avalFirmado);
    }

    localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(grafo));
    return avalFirmado;
}

/**
 * 6. SISTEMA DE HUMANIDAD MACONDO P2P (Presencia Viva, Empatía y Convivencia)
 */
async function registrarEncuentroHumano({
    codigoCompanero,
    conCodigo,
    nombreCompanero,
    conNombre,
    contexto = "Saludo y verificación en persona"
}) {
    const carne = obtenerCarneNormalizado();
    if (!carne) throw new Error("Activa tu Carné Digital primero.");

    const codFinal = String(codigoCompanero || conCodigo || "ENCUENTRO_BARRIAL").trim().toUpperCase();
    const nomFinal = String(nombreCompanero || conNombre || "Vecino Macondo").trim();

    if (codFinal && carne.codigo === codFinal) {
        throw new Error("El encuentro humano debe ser con otra persona de la red.");
    }

    const encuentroFirmado = await firmarDeclaracionLocal({
        tipo: "ATESTIGUAMIENTO_HUMANO_VIVO",
        con_codigo: codFinal,
        con_nombre: nomFinal,
        contexto: String(contexto || "").trim()
    });

    const historialHumano = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.HUMANIDAD) || "[]");
    historialHumano.unshift(encuentroFirmado);
    localStorage.setItem(STORAGE_KEYS_MACONDO.HUMANIDAD, JSON.stringify(historialHumano));

    carne.humanidad.encuentros_cara_a_cara += 1;
    carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 5);
    carne.humanidad.ultimo_pulso_vivo = new Date().toISOString();
    carne.reputacion.confianza_comunitaria = Math.min(100, (carne.reputacion.confianza_comunitaria || 60) + 2);

    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
    return encuentroFirmado;
}

function actualizarPropositoHumano(nuevoProposito) {
    const carne = obtenerCarneNormalizado();
    if (!carne) return false;
    carne.humanidad.proposito = String(nuevoProposito || "").trim();
    carne.humanidad.ultimo_pulso_vivo = new Date().toISOString();
    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
    return true;
}

/**
 * 7. CONTROL RESTAURATIVO Y COOPERATIVO CON CHECKLIST: MINGA Y MITA
 */
function normalizarChecklist(pasos = []) {
    return pasos
        .map((p) => (typeof p === "string" ? { texto: p.trim(), hecho: false } : { texto: String(p.texto || "").trim(), hecho: Boolean(p.hecho) }))
        .filter((p) => p.texto.length > 0);
}

async function registrarMingaVoluntaria({
    tituloTarea,
    descripcion = "",
    pasosChecklist = [],
    puntosConfianza = 5,
    abonoDeudaSocialCop = 1000
}) {
    const carne = obtenerCarneNormalizado();
    if (!carne) throw new Error("Carné Digital no encontrado.");

    const checklist = normalizarChecklist(
        pasosChecklist.length
            ? pasosChecklist
            : [
                  "Preparar y coordinar el aporte en el sector",
                  "Ejecutar la tarea comunitaria",
                  "Validar cumplimiento por QR con un compañero de la red"
              ]
    );

    const registro = await firmarDeclaracionLocal({
        tipo: "MINGA_COOPERATIVA",
        tarea: String(tituloTarea || "Minga Comunitaria").trim(),
        detalle: String(descripcion || "").trim(),
        checklist,
        estado: "EN_PROGRESO",
        recompensa_confianza: puntosConfianza,
        reduccion_deuda_cop: abonoDeudaSocialCop
    });

    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    historial.unshift(registro);
    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

    return registro;
}

async function acordarMitaRestaurativa({
    motivoIncidente,
    compromisoReparacion,
    pasosChecklist = []
}) {
    const carne = obtenerCarneNormalizado();
    if (!carne) throw new Error("Carné Digital no encontrado.");

    const compromisoLimpio = String(compromisoReparacion || "").trim();
    const checklist = normalizarChecklist(
        pasosChecklist.length
            ? pasosChecklist
            : [
                  "Reportar y reconocer el incidente sin ocultarlo",
                  "Acordar la reparación justa con el afectado o grupo",
                  compromisoLimpio || "Cumplir acción restaurativa acordada",
                  "Confirmar cierre limpio por QR con la comunidad"
              ]
    );

    const registro = await firmarDeclaracionLocal({
        tipo: "MITA_RESTAURATIVA",
        motivo: String(motivoIncidente || "Acuerdo restaurativo").trim(),
        compromiso: compromisoLimpio,
        checklist,
        estado: "EN_REPARACION"
    });

    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    historial.unshift(registro);
    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

    return registro;
}

function recalcularEstadoMingaMita(historial, indiceHistorial) {
    const carne = obtenerCarneNormalizado();
    const item = historial[indiceHistorial];
    if (!item || !Array.isArray(item.payload?.checklist)) return { ok: false };

    const total = item.payload.checklist.length;
    const hechos = item.payload.checklist.filter((p) => p.hecho).length;
    const todoCompleto = total > 0 && hechos === total;

    let recienCompletado = false;

    if (item.payload.tipo === "MITA_RESTAURATIVA") {
        if (todoCompleto && item.payload.estado !== "REPARADO_SIN_MANCHA") {
            item.payload.estado = "REPARADO_SIN_MANCHA";
            item.fecha_cierre = new Date().toISOString();
            recienCompletado = true;
            if (carne) {
                carne.reputacion.cumplimiento_operativo = Math.min(100, (carne.reputacion.cumplimiento_operativo || 90) + 8);
                carne.reputacion.confianza_comunitaria = Math.min(100, (carne.reputacion.confianza_comunitaria || 60) + 5);
                carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 4);
                localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
            }
        } else if (!todoCompleto) {
            item.payload.estado = "EN_REPARACION";
        }
    } else if (item.payload.tipo === "MINGA_COOPERATIVA") {
        if (todoCompleto && item.payload.estado !== "MINGA_COMPLETADA_VALIDADA") {
            item.payload.estado = "MINGA_COMPLETADA_VALIDADA";
            item.fecha_cierre = new Date().toISOString();
            recienCompletado = true;
            if (carne) {
                carne.reputacion.confianza_comunitaria = Math.min(
                    100,
                    (carne.reputacion.confianza_comunitaria || 60) + (item.payload.recompensa_confianza || 5)
                );
                carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 3);
                localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
            }
        } else if (!todoCompleto) {
            item.payload.estado = "EN_PROGRESO";
        }
    }

    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));
    return { ok: true, recienCompletado, estado: item.payload.estado };
}

function alternarPasoChecklistMingaMita(indiceHistorial, indicePaso) {
    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    const item = historial[indiceHistorial];

    if (!item || !Array.isArray(item.payload?.checklist) || !item.payload.checklist[indicePaso]) {
        return { ok: false };
    }

    item.payload.checklist[indicePaso].hecho = !item.payload.checklist[indicePaso].hecho;
    return recalcularEstadoMingaMita(historial, indiceHistorial);
}

function completarMitaRestaurativa(indiceHistorial) {
    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    const item = historial[indiceHistorial];
    if (!item || !Array.isArray(item.payload?.checklist)) return false;

    item.payload.checklist.forEach((p) => {
        p.hecho = true;
    });
    return recalcularEstadoMingaMita(historial, indiceHistorial).ok;
}

// Utilidades binarias y Base64URL
function bufferABase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ABuffer(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
}

function bufferABase64Url(buffer) {
    return bufferABase64(buffer).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlABuffer(b64url) {
    const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    return base64ABuffer(b64 + pad);
}

function stringABase64Url(str) {
    return bufferABase64Url(new TextEncoder().encode(str));
}

function base64UrlAString(b64url) {
    return new TextDecoder().decode(base64UrlABuffer(b64url));
}

window.MacondoIdentidad = {
    obtenerCarneNormalizado,
    crearCarneDigitalMacondo,
    exportarCopiaSeguridad,
    importarCopiaSeguridad,
    firmarDeclaracionLocal,
    generarPayloadQRMacondo,
    procesarYVerificarQRMacondo,
    emitirAvalConfianza,
    registrarEncuentroHumano,
    actualizarPropositoHumano,
    registrarMingaVoluntaria,
    acordarMitaRestaurativa,
    alternarPasoChecklistMingaMita,
    completarMitaRestaurativa,
    sincronizarHumanidadConArbol
};