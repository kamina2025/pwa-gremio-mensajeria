/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: ANALIZADOR HEURÍSTICO LOCAL DE TIRILLAS Y PLANILLAS
 * Ubicación: pwa-mensajero/modulos/procesamiento-datos/heuristico.js
 * Arquitectura: Determinista Local-First (Modo 3 Sin IA) / Captura GPS Nativa / Parser OCR Resiliente
 */

export function procesarTextoHeuristico(texto) {
    console.log(">>> [HEURISTICO_LOCAL_START]: Iniciando extracción defensiva local de patrones...");

    if (!texto || typeof texto !== "string") {
        console.warn("⚠️ [HEURISTICO_LOCAL]: Texto de entrada nulo o no válido.");
        return [];
    }

    // 1. Sanitización de caracteres nulos o de control
    const textoSanitizado = texto.replace(/\x00/g, "").replace(/[\x01-\x09\x0B\x0C\x0E-\x1F]/g, "");

    // 2. Autodetección de total de paradas explícito
    let totalParadasEsperadas = null;
    const matchTotal = textoSanitizado.match(/TOTAL\s*PARADAS:\s*(\d+)/i);
    if (matchTotal) {
        totalParadasEsperadas = parseInt(matchTotal[1], 10);
        console.log(`📊 [HEURISTICO_LOCAL]: Límite explícito detectado en documento: ${totalParadasEsperadas} paradas.`);
    }

    // Filtros de ruido para excluir cabeceras o meta-información
    const regexFiltroRuido = /PLANILLA DE MENSAJERÍA|REPORTE DE TRAZABILIDAD|MENSAJERO:|SCC\/STOP|DATOS DE ENTREGA|ESTADO & TRAZABILIDAD|Sincronización Local-First|Certificado Digital|FECHA PLANILLA:|TOTAL PARADAS:|Exportado:|#PLN-/i;

    const lineas = textoSanitizado
        .split(/\r?\n/)
        .map(l => l.replace(/^\|\s*/, "").replace(/\s*\|$/, "").trim())
        .filter(l => l.length > 0 && !regexFiltroRuido.test(l));

    const paradas = [];
    let currentParada = null;

    // RegEx de alta tolerancia
    const regexSscFlexible = /\b(\d{5,8})\b/;
    const regexStopTag = /^Stop\s*#(\d+)/i;
    const regexTelBase = /(?:Tel(?:[eé]fono)?|Cel(?:ular)?):?\s*((?:\+|00)?57)?\s*(3\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/i;
    const regexTelSuelto = /(?:(?:\+|00)?57)?\s*(3\d{2}[\s-]?\d{3}[\s-]?\d{4})\b/;
    const regexCuota = /(?:Cuota(?:\s*Moderadora)?|CUOTA_M\.?|Copago|Valor):?\s*(\$?\s*[\d.,]+)/i;
    const regexGps = /GPS:\s*(-?\d+\.\d+)[\s,]+(-?\d+\.\d+)|GPS:\s*(-?\d+\.\d+)(-76\.\d+)/i;
    const regexDireccionKeyword = /\b(?:carrera|cra|cr|crr|calle|cll|cl|transversal|tv|diagonal|dg|avenida|av|auto|autopista|manzana|mz|barrio)\b/i;

    const guardarParadaSiValida = (parada) => {
        if (!parada) return;
        const tieneDatos = parada.ssc || parada.direccion || (parada.destinatario && parada.destinatario.length > 2);
        if (!tieneDatos) return;

        const ordenSecuencia = parada.stopNum || paradas.length + 1;
        const sscClave = parada.ssc ? String(parada.ssc).trim() : `PNT-${ordenSecuencia}`;
        const clienteValido = (parada.destinatario && parada.destinatario.length > 2)
            ? parada.destinatario.trim()
            : "Cliente General";

        paradas.push({
            id: sscClave,
            ssc: sscClave,
            scc: sscClave,
            stopNum: ordenSecuencia,
            orden: ordenSecuencia,
            secuencia: ordenSecuencia,
            consecutivoZona: ordenSecuencia,
            destinatario: clienteValido,
            cliente: clienteValido,
            direccion: parada.direccion ? parada.direccion.trim() : "Dirección no especificada",
            dir: parada.direccion ? parada.direccion.trim() : "Dirección no especificada",
            telefono: parada.telefono ? parada.telefono.trim() : "3000000000",
            tel: parada.telefono ? parada.telefono.trim() : "3000000000",
            lat: parada.lat !== undefined ? parada.lat : null,
            lng: parada.lng !== undefined ? parada.lng : null,
            latitud: parada.lat !== undefined ? parada.lat : null,
            longitud: parada.lng !== undefined ? parada.lng : null,
            puntoOrigen: parada.puntoOrigen || "Cafam Cali Tequendama",
            cuotaModeradora: parada.cuotaModeradora || "$0",
            estado: "ASIGNADO",
            status: "asignado"
        });
    };

    for (let i = 0; i < lineas.length; i++) {
        const l = lineas[i];

        // CASO A: Fila tabular de una sola línea (delimitada por |, ; o \t con al menos 3 columnas)
        const columnas = l.split(/[|\t;]+/).map(c => c.trim()).filter(Boolean);
        if (columnas.length >= 3 && (regexDireccionKeyword.test(l) || regexTelSuelto.test(l))) {
            // Ignorar fila de encabezados CSV/Tabla
            if (/^(ssc|id|nombre|cliente|destinatario|direccion)/i.test(columnas[0]) && !/\d/.test(columnas[0])) {
                continue;
            }

            if (currentParada) {
                guardarParadaSiValida(currentParada);
                currentParada = null;
            }

            const filaParada = {
                ssc: "",
                destinatario: "",
                direccion: "",
                telefono: "",
                lat: null,
                lng: null,
                cuotaModeradora: "$0"
            };

            columnas.forEach((col) => {
                const matchTel = col.match(regexTelSuelto);
                const matchCuota = col.match(regexCuota);
                const matchGps = col.match(regexGps);

                if (matchGps) {
                    filaParada.lat = parseFloat(matchGps[1] || matchGps[3]);
                    filaParada.lng = parseFloat(matchGps[2] || matchGps[4]);
                } else if (!filaParada.ssc && /^(?:#|PNT-)?\d{4,9}$/i.test(col)) {
                    filaParada.ssc = col.replace(/^#/, "");
                } else if (matchTel && !filaParada.telefono) {
                    filaParada.telefono = matchTel[1].replace(/[\s-]/g, "");
                } else if (matchCuota) {
                    const val = matchCuota[1].trim();
                    filaParada.cuotaModeradora = val.startsWith("$") ? val : `$${val}`;
                } else if (regexDireccionKeyword.test(col) && !filaParada.direccion) {
                    filaParada.direccion = col;
                } else if (!filaParada.destinatario && !/^(ASIGNADO|ENTREGADO|PENDIENTE)$/i.test(col) && !/^\d+$/.test(col)) {
                    filaParada.destinatario = col;
                }
            });

            guardarParadaSiValida(filaParada);
            continue;
        }

        // CASO B: Estructura multilínea (Tirilla / Planilla PDF)
        const matchStop = l.match(regexStopTag);
        if (matchStop) {
            if (currentParada) {
                currentParada.stopNum = parseInt(matchStop[1], 10);
            }
            continue;
        }

        const matchSsc = l.match(regexSscFlexible);
        const esLineaNuevoBloque = matchSsc &&
            !regexTelBase.test(l) &&
            !l.includes("$") &&
            !l.toLowerCase().includes("gps") &&
            !regexDireccionKeyword.test(l);

        if (esLineaNuevoBloque) {
            const numElegido = matchSsc[1];
            if (!numElegido.startsWith("202") && !numElegido.startsWith("300")) {
                if (currentParada) guardarParadaSiValida(currentParada);

                currentParada = {
                    ssc: numElegido,
                    scc: numElegido,
                    stopNum: null,
                    destinatario: "",
                    direccion: "",
                    telefono: "",
                    lat: null,
                    lng: null,
                    cuotaModeradora: "$0"
                };

                if (l.includes("|")) {
                    const partes = l.split("|").map(p => p.trim());
                    if (partes[1] && !/^(ASIGNADO|ENTREGADO|PENDIENTE)$/i.test(partes[1])) {
                        currentParada.destinatario = partes[1];
                    }
                }
                continue;
            }
        }

        if (!currentParada) continue;

        // Captura GPS
        const matchGps = l.match(regexGps);
        if (matchGps) {
            currentParada.lat = parseFloat(matchGps[1] || matchGps[3]);
            currentParada.lng = parseFloat(matchGps[2] || matchGps[4]);
            console.log(`📍 [HEURISTICO_GPS]: Coordenadas extraídas para SSC #${currentParada.ssc}: [${currentParada.lat}, ${currentParada.lng}]`);
            continue;
        }

        // Captura Teléfono y Cuota (con o sin etiqueta explícita)
        const matchTelEtiquetado = l.match(regexTelBase);
        const matchCuotaLinea = l.match(regexCuota);
        if (matchTelEtiquetado || matchCuotaLinea) {
            if (matchTelEtiquetado && matchTelEtiquetado[2]) {
                currentParada.telefono = matchTelEtiquetado[2].replace(/[\s-]/g, "");
            }
            if (matchCuotaLinea && matchCuotaLinea[1]) {
                const cuotaVal = matchCuotaLinea[1].trim();
                currentParada.cuotaModeradora = cuotaVal.startsWith("$") ? cuotaVal : `$${cuotaVal}`;
            }
            continue;
        }

        // Línea compuesta únicamente por un número celular colombiano
        const matchTelSolo = l.match(/^(?:(?:\+|00)?57)?\s*(3\d{2}[\s-]?\d{3}[\s-]?\d{4})$/);
        if (matchTelSolo && !currentParada.telefono) {
            currentParada.telefono = matchTelSolo[1].replace(/[\s-]/g, "");
            continue;
        }

        // Captura Dirección
        if (regexDireccionKeyword.test(l)) {
            currentParada.direccion = currentParada.direccion ? `${currentParada.direccion} ${l}` : l;
            continue;
        }

        // Captura de Nombre de Destinatario
        if (!currentParada.destinatario && l.length > 2 && !/^(ASIGNADO|ENTREGADO|PENDIENTE)$/i.test(l)) {
            const sinEspacios = l.replace(/[\s-]/g, "");
            if (!/^\d+$/.test(sinEspacios)) {
                currentParada.destinatario = l.trim();
            }
        }
    }

    if (currentParada) guardarParadaSiValida(currentParada);

    let paradasFinales = paradas;
    if (totalParadasEsperadas && paradas.length > totalParadasEsperadas) {
        console.warn(`⚠️ [HEURISTICO_LOCAL]: Ajustando colección de ${paradas.length} a las ${totalParadasEsperadas} declaradas en planilla.`);
        paradasFinales = paradas.slice(0, totalParadasEsperadas);
    }

    console.log(`>>> [HEURISTICO_LOCAL_END]: Total de paradas procesadas: ${paradasFinales.length}`, paradasFinales);
    return paradasFinales;
}

export function procesarRutaHeuristica(entrada) {
    if (!entrada) return procesarTextoHeuristico("");
    if (typeof entrada === "string") {
        if (/^[A-Za-z0-9+/=]+$/.test(entrada.trim()) && entrada.length > 100) {
            try { return procesarTextoHeuristico(atob(entrada.trim())); }
            catch (e) { console.warn("⚠️ [HEURISTICO]: Falló decodificación Base64. Procesando como texto directo."); }
        }
        return procesarTextoHeuristico(entrada);
    }
    if (typeof entrada === "object") {
        if (entrada.texto) return procesarTextoHeuristico(entrada.texto);
        if (entrada.data && typeof entrada.data === "string") return procesarTextoHeuristico(entrada.data);
    }
    return [];
}

if (typeof window !== "undefined") {
    window.procesarTextoHeuristico = procesarTextoHeuristico;
    window.procesarRutaHeuristica = procesarRutaHeuristica;
    window.extraerParadasHeuristicoLocal = procesarTextoHeuristico;
}