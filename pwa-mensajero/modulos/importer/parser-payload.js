/**
 * PROTOCOLO MACONDO - ESPECIALIDAD: PARSER DE TEXTOS Y PAYLOADS
 * Ubicación: pwa-mensajero/modulos/importer/parser-payload.js
 */

import { procesarTextoHeuristico } from "../procesamiento-datos/heuristico.js";

export function parsearTextoPlanoWhatsApp(texto) {
    console.log(">>> [IMPORTER_PARSE_TEXTO]: Invocando análisis sobre texto plano...");
    if (!texto || typeof texto !== "string") return [];

    if (texto.includes("%PDF-") || texto.includes("/Root") || texto.includes("endobj")) {
        console.warn(">>> [PARSER_LOCAL_ABORT]: Código binario PDF detectado en lectura plana.");
        return [];
    }

    const textoLimpio = texto.replace(/[\x00-\x09\x0B\x0C\x0E-\x1F]/g, "");
    const lineas = textoLimpio.split(/\r?\n/);

    const paradas = [];
    let actual = null;

    const iniciarSiNoExiste = () => {
        if (!actual) {
            actual = {
                ssc: "",
                destinatario: "",
                direccion: "",
                telefono: "",
                puntoOrigen: "",
                cuotaModeradora: ""
            };
        }
    };

    const guardarActualSiValido = () => {
        if (actual && (actual.direccion || actual.destinatario || actual.telefono)) {
            paradas.push({
                ssc: actual.ssc || "SIN_SSC",
                destinatario: actual.destinatario || "Cliente General",
                direccion: actual.direccion || "Dirección no especificada",
                telefono: actual.telefono || "3000000000",
                puntoOrigen: actual.puntoOrigen || "Cafam Cali Tequendama",
                cuotaModeradora: actual.cuotaModeradora || "$0"
            });
        }
        actual = null;
    };

    const regexTelBase = /(?:(?:\+|00)57)?\s*3\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/;

    lineas.forEach((linea) => {
        const l = linea.trim();
        if (!l) {
            // Línea en blanco separa bloques si el bloque actual ya tiene dirección y destinatario
            if (actual && actual.direccion && actual.destinatario) {
                guardarActualSiValido();
            }
            return;
        }
        if (l.startsWith("🚚") || l.startsWith("%") || l.startsWith("#")) return;

        const matchSsc = l.match(/SSC(?:\s*No\.?)?:?\s*([A-Z0-9-]+)/i);
        if (matchSsc) {
            if (actual && (actual.ssc || actual.direccion || actual.destinatario)) {
                guardarActualSiValido();
            }
            iniciarSiNoExiste();
            actual.ssc = matchSsc[1].trim();
        }

        const matchNombre = l.match(
            /(?:Afiliado|Nombre\s*Cliente|Usuario|Destinatario):?\s*([A-Za-zÁÉÍÓÚÑÜáéíóúñü\s.'-]+?)(?=\s*(?:Direcci[oó]n|Dir\.?|Tel[eé]fono|Tel\.?|Celular|Cuota|Punto|SSC|$))/i
        );
        if (matchNombre && matchNombre[1].trim()) {
            if (actual && actual.destinatario && actual.direccion) {
                guardarActualSiValido();
            }
            iniciarSiNoExiste();
            actual.destinatario = matchNombre[1].replace(/[,;-]+$/, "").trim();
        }

        const matchDireccion = l.match(
            /(?:Direcci[oó]n(?:\s*Entrega)?|Dir\.?):?\s*(.+?)(?=\s*(?:Tel[eé]fono|Tel\.?|Celular|Cuota|Punto|SSC|$))/i
        );
        if (matchDireccion && matchDireccion[1].trim()) {
            if (actual && actual.direccion) {
                guardarActualSiValido();
            }
            iniciarSiNoExiste();
            actual.direccion = matchDireccion[1].replace(/[,;-]+$/, "").trim();
        }

        const matchTel = l.match(regexTelBase);
        if (matchTel && matchTel[0]) {
            iniciarSiNoExiste();
            actual.telefono = matchTel[0].replace(/[\s-]/g, "").trim();
        }

        const matchOrigen = l.match(/(?:Punto\s*Origen|Punto\s*Disp\.?):?\s*([^,\n]+)/i);
        if (matchOrigen && matchOrigen[1].trim()) {
            iniciarSiNoExiste();
            actual.puntoOrigen = matchOrigen[1].trim();
        }

        const matchCuota = l.match(/(?:Cuota\s*Moderadora|CUOTA_M\.?|Copago):?\s*(\$?\s*[\d.,]+)/i);
        if (matchCuota && matchCuota[1].trim()) {
            iniciarSiNoExiste();
            actual.cuotaModeradora = matchCuota[1].replace(/[.,]+$/, "").trim();
        }
    });

    guardarActualSiValido();

    return paradas.length > 0 ? paradas : procesarTextoHeuristico(textoLimpio);
}

export function parsearPayloadODocumento(entrada) {
    if (!entrada || typeof entrada !== "string" || !entrada.trim()) return [];
    const entradaLimpia = entrada.trim();
    let listaParadas = [];

    try {
        const matchPayload = entradaLimpia.match(/(?:payload=)([^&\s]+)/);
        if (matchPayload && matchPayload[1]) {
            listaParadas = JSON.parse(decodeURIComponent(matchPayload[1]));
        } else if (entradaLimpia.startsWith("[") || entradaLimpia.startsWith("{")) {
            listaParadas = JSON.parse(entradaLimpia);
        } else {
            listaParadas = parsearTextoPlanoWhatsApp(entradaLimpia);
        }

        if (!Array.isArray(listaParadas)) listaParadas = [listaParadas];
        return listaParadas.filter((item) => item && typeof item === "object");
    } catch (err) {
        return parsearTextoPlanoWhatsApp(entradaLimpia);
    }
}