/**
 * PROTOCOLO MACONDO - NÚCLEO DE ACTAS, EXPORTACIÓN Y DIFUSIÓN P2P
 * Concentra la normalización de actas/planillas por tipo de contrato:
 * PEDIDO_EXPRES | SHOPPER | RUTA_BODEGA | DOMICILIO
 * Ubicación: pwa-mensajero/modulos/planilla/planillas-export.js
 */

export const STORAGE_ACTAS_KEY = "MACONDO_ACTAS_ENTREGA";

export const TIPOS_CONTRATO = {
    RUTA_BODEGA: "RUTA_BODEGA",
    SHOPPER: "SHOPPER",
    PEDIDO_EXPRES: "PEDIDO_EXPRES",
    DOMICILIO: "DOMICILIO"
};

export function escaparHTML(txt) {
    return String(txt ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function formatearFechaHora(ts) {
    if (!ts) return "No registrada";
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString("es-CO");
}

function calcularMinutosEntre(inicio, fin) {
    const a = inicio ? new Date(inicio).getTime() : NaN;
    const b = fin ? new Date(fin).getTime() : NaN;
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    return Math.round(((b - a) / 60000) * 10) / 10;
}

function leerEvidenciaLocalRecogida(contratoId) {
    const idLimpio = String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
    if (!idLimpio) return null;
    try {
        return JSON.parse(localStorage.getItem(`MACONDO_FOTO_RECOGIDA_${idLimpio}`) || "null");
    } catch {
        return null;
    }
}

/**
 * Detecta el tipo de contrato de una parada, planilla o contexto activo.
 * @param {Object} obj
 * @returns {string}
 */
export function detectarTipoContrato(obj = {}) {
    const raw = String(obj.tipoContrato || obj.subModalidad || obj.modalidad || "").toUpperCase();
    if (raw.includes("SHOPPER") || obj.shopper?.habilitado) return TIPOS_CONTRATO.SHOPPER;
    if (raw.includes("BODEGA") || raw.includes("RUTA") || obj.zonaKey || (Array.isArray(obj.paradas) && obj.paradas.length > 1)) {
        return TIPOS_CONTRATO.RUTA_BODEGA;
    }
    if (raw.includes("EXPRES") || raw.includes("EXPRESS") || raw.includes("P2P")) {
        return TIPOS_CONTRATO.PEDIDO_EXPRES;
    }
    if (raw.includes("DOMICILIO") || raw.includes("NEGOCIO_ALIADO") || raw.includes("RESTAURANTE")) {
        return TIPOS_CONTRATO.DOMICILIO;
    }
    return obj.scc ? TIPOS_CONTRATO.RUTA_BODEGA : TIPOS_CONTRATO.PEDIDO_EXPRES;
}

export function obtenerEtiquetaTipoContrato(tipo) {
    switch (tipo) {
        case TIPOS_CONTRATO.SHOPPER:
            return "ACTA SHOPPER (COMPRA Y ENTREGA)";
        case TIPOS_CONTRATO.PEDIDO_EXPRES:
            return "ACTA PEDIDO EXPRÉS (P2P)";
        case TIPOS_CONTRATO.DOMICILIO:
            return "ACTA DOMICILIO / ALIADO";
        case TIPOS_CONTRATO.RUTA_BODEGA:
        default:
            return "PLANILLA / ACTA DE RUTA BODEGA";
    }
}

function extraerNovedades(fuentes = []) {
    const lista = [];
    for (const p of fuentes) {
        if (!p || typeof p !== "object") continue;
        if (Array.isArray(p.novedades)) {
            for (const n of p.novedades) if (n) lista.push(n);
        }
        if (p.novedad && typeof p.novedad === "object") lista.push(p.novedad);
    }

    const unicas = [];
    const vistas = new Set();
    for (const n of lista) {
        const key = `${n.fechaReporte || n.ts || ""}|${n.motivo || n.tipo || ""}`;
        if (vistas.has(key)) continue;
        vistas.add(key);
        unicas.push({
            tipo: n.tipo || "NOVEDAD",
            motivo: n.motivo || "Sin motivo especificado",
            fecha: n.fechaReporte || n.ts || null,
            intentosLlamadas: Number(n.intentosLlamadas || 0),
            gps: n.coordenadasGPS || null
        });
    }
    return unicas;
}

/**
 * Construye un Acta estructurada según el tipo de contrato.
 */
export function construirActaSegunTipo({
    ctx = null,
    planilla = null,
    evidenciaRecogida = null,
    evidenciaEntrega = null,
    cierreInfo = null
} = {}) {
    const paradaOrigen = ctx?.paradaRecogida || planilla?.paradas?.[0] || {};
    const paradaDestino = ctx?.paradaEntrega || planilla?.paradas?.[planilla?.paradas?.length - 1] || paradaOrigen;
    const baseRef = planilla || paradaOrigen || paradaDestino || {};
    const tipoContrato = detectarTipoContrato({
        ...baseRef,
        paradas: planilla?.paradas || []
    });

    const contratoId = String(
        ctx?.contratoId ||
            planilla?.id ||
            paradaOrigen.contratoId ||
            paradaDestino.contratoId ||
            `SRV-${Date.now().toString().slice(-5)}`
    )
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "");

    const rec = evidenciaRecogida || paradaOrigen.evidenciaRecogida || leerEvidenciaLocalRecogida(contratoId) || null;
    const ent = evidenciaEntrega || paradaDestino.evidenciaEntrega || null;

    const tsToma = planilla?.creadoEn || paradaOrigen.fechaAsignacion || paradaOrigen.creadoEn || null;
    const tsRecogida = rec?.ts || rec?.capturadaMs || paradaOrigen.fechaRecogida || null;
    const tsEntrega = ent?.ts || cierreInfo?.capturadaEn || planilla?.updated_at || new Date().toISOString();
    const duracionTotalMin = calcularMinutosEntre(tsToma || tsRecogida, tsEntrega);

    const novedades = extraerNovedades([
        paradaOrigen,
        paradaDestino,
        ...(Array.isArray(planilla?.paradas) ? planilla.paradas : [])
    ]);

    return {
        folio: `ACTA-${contratoId}-${Date.now().toString(36).toUpperCase()}`,
        id: planilla?.id || contratoId,
        contratoId,
        tipoContrato,
        tituloTipo: obtenerEtiquetaTipoContrato(tipoContrato),
        generadaEn: new Date().toISOString(),
        zona: planilla?.zona || paradaOrigen.zona || "GENERAL",
        scc: planilla?.scc || "",
        paradas: Array.isArray(planilla?.paradas) ? planilla.paradas : [],
        participantes: {
            remitente: {
                nombre: paradaOrigen.remitente || "Remitente / Origen",
                codigoMcn: paradaOrigen.emisorCodigoMcn || paradaOrigen.handshakePgp?.emisor_codigo || "N/D"
            },
            destinatario: {
                nombre: paradaDestino.destinatario || paradaDestino.cliente || "Destinatario",
                codigoMcn: paradaDestino.destinatarioCodigoMcn || paradaOrigen.destinatarioCodigoMcn || "N/D"
            },
            mensajero: {
                nombre:
                    planilla?.nombreMensajero ||
                    paradaOrigen.mensajeroNombre ||
                    localStorage.getItem("nombreMensajero") ||
                    window.PERFIL_CONDUCTOR_ACTIVO?.nombre ||
                    "Mensajero",
                codigoMcn:
                    paradaOrigen.mensajeroCodigoMcn ||
                    window.PERFIL_CONDUCTOR_ACTIVO?.codigoMcn ||
                    "N/D",
                placa: planilla?.placaMensajero || localStorage.getItem("placaMensajero") || "N/A"
            }
        },
        lineaTiempo: {
            tomaPedido: tsToma,
            recogidaOrigen: tsRecogida,
            entregaDestino: tsEntrega,
            duracionTotalMin
        },
        firmas: {
            tokenValidado: cierreInfo?.tokenValidado || paradaDestino.tokenCierre || "VALIDADO",
            verificadoEnServidor: Boolean(cierreInfo?.verificadoContraServidor),
            resumenPgp: cierreInfo?.resumenPgp || paradaDestino.resumenPgp || "Handshake bilateral registrado"
        },
        evidencias: {
            recogidaOrigen: rec
                ? {
                      sha256: rec.sha256 || rec.hashSha256 || "",
                      magnetURI: rec.magnetURI || "",
                      ts: rec.ts || rec.capturadaMs || null
                  }
                : null,
            entregaDestino: ent
                ? {
                      sha256: ent.sha256 || ent.hashSha256 || "",
                      magnetURI: ent.magnetURI || "",
                      ts: ent.ts || null
                  }
                : null
        },
        novedades,
        estadoFinal: planilla?.estadoScc || "FINALIZADO"
    };
}

/**
 * Formatea un Acta (o Planilla) en texto plano para chat P2P o WhatsApp.
 */
export function formatearActaTextoResumen(acta) {
    if (!acta) return "";
    const tipo = acta.tipoContrato || detectarTipoContrato(acta);
    const titulo = acta.tituloTipo || obtenerEtiquetaTipoContrato(tipo);
    const rec = acta.evidencias?.recogidaOrigen;
    const ent = acta.evidencias?.entregaDestino;
    const dur = acta.lineaTiempo?.duracionTotalMin != null ? `${acta.lineaTiempo.duracionTotalMin} min` : "N/D";
    const novTxt =
        Array.isArray(acta.novedades) && acta.novedades.length > 0
            ? acta.novedades.map((n, i) => `  ${i + 1}. [${n.tipo}] ${n.motivo} (${formatearFechaHora(n.fecha)})`).join("\n")
            : "  Sin novedades ni incidentes.";

    const lineas = [
        `📄 ${titulo}`,
        `Folio: ${acta.folio || acta.id || "N/A"} | Contrato: ${acta.contratoId || acta.id || "N/A"}`,
        `Remitente: ${acta.participantes?.remitente?.nombre || "N/D"} (${acta.participantes?.remitente?.codigoMcn || "N/D"})`,
        `Destinatario: ${acta.participantes?.destinatario?.nombre || "N/D"} (${acta.participantes?.destinatario?.codigoMcn || "N/D"})`,
        `Mensajero: ${acta.participantes?.mensajero?.nombre || "N/D"} (${acta.participantes?.mensajero?.codigoMcn || "N/D"})`,
        `Tiempos -> Recogida: ${formatearFechaHora(acta.lineaTiempo?.recogidaOrigen)} | Entrega: ${formatearFechaHora(acta.lineaTiempo?.entregaDestino)} | Duración: ${dur}`,
        `Firmas -> Token: ${acta.firmas?.tokenValidado || "N/D"} | PGP: ${acta.firmas?.resumenPgp || "N/D"}`
    ];

    if (rec?.sha256) {
        lineas.push(`Foto Recogida -> SHA-256: ${String(rec.sha256).slice(0, 18)}...${rec.magnetURI ? `\n  Magnet: ${rec.magnetURI}` : ""}`);
    }
    if (ent?.sha256) {
        lineas.push(`Foto Entrega -> SHA-256: ${String(ent.sha256).slice(0, 18)}...${ent.magnetURI ? `\n  Magnet: ${ent.magnetURI}` : ""}`);
    }

    lineas.push(`Novedades / Incidentes:\n${novTxt}`);
    return lineas.join("\n");
}

export function guardarActaLocal(acta) {
    if (!acta) return;
    try {
        const prev = JSON.parse(localStorage.getItem(STORAGE_ACTAS_KEY) || "[]");
        const filtradas = prev.filter((a) => (a.folio || a.id) !== (acta.folio || acta.id));
        filtradas.unshift(acta);
        localStorage.setItem(STORAGE_ACTAS_KEY, JSON.stringify(filtradas.slice(0, 60)));
    } catch {
        /* ignorar si se supera cuota */
    }
}

export function obtenerActasLocales() {
    try {
        const data = JSON.parse(localStorage.getItem(STORAGE_ACTAS_KEY) || "[]");
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

/**
 * Guarda el acta en local y la difunde por chat P2P a Remitente y Destinatario.
 */
export async function difundirYGuardarActa(acta) {
    guardarActaLocal(acta);
    const resumenTexto = formatearActaTextoResumen(acta);

    const evidenciaActa = acta.evidencias?.entregaDestino?.sha256
        ? acta.evidencias.entregaDestino
        : acta.evidencias?.recogidaOrigen || null;

    if (typeof window.MacondoP2PChatUI?.difundirEvidenciaATodos === "function") {
        window.MacondoP2PChatUI.difundirEvidenciaATodos(
            acta.contratoId || acta.id,
            resumenTexto,
            evidenciaActa ? { ...evidenciaActa, etapa: "ACTA_ENTREGA", acta } : { etapa: "ACTA_ENTREGA", acta }
        );
    }

    return { ok: true, resumenTexto, acta };
}

/**
 * Genera un enlace nativo de WhatsApp adaptado tanto para Actas individuales como para Planillas de Ruta.
 * @param {Object} planillaOActa
 */
export function compartirPlanillaWhatsApp(planillaOActa) {
    if (!planillaOActa) {
        alert("⚠️ No hay datos de planilla o acta para compartir.");
        return;
    }

    const tipo = planillaOActa.tipoContrato || detectarTipoContrato(planillaOActa);
    let textoMsg = "";

    if (tipo !== TIPOS_CONTRATO.RUTA_BODEGA || !Array.isArray(planillaOActa.paradas) || planillaOActa.paradas.length <= 1) {
        textoMsg = formatearActaTextoResumen(planillaOActa);
    } else {
        const codigoPlanilla = planillaOActa.codigo || planillaOActa.folio || planillaOActa.id || `PLN-${Date.now().toString().slice(-4)}`;
        textoMsg = `📋 *${obtenerEtiquetaTipoContrato(tipo)} #${codigoPlanilla}*\n`;
        textoMsg += `📅 *Fecha:* ${new Date().toLocaleDateString("es-CO")}\n`;
        textoMsg += `📦 *Total Paradas:* ${planillaOActa.paradas.length}\n`;
        textoMsg += `------------------------------------\n\n`;

        planillaOActa.paradas.forEach((parada, i) => {
            const sec = parada.secuencia || i + 1;
            const cliente = parada.destinatario || parada.cliente || "Cliente";
            const direccion = parada.direccion || parada.dir || "Sin dirección";
            const estado = (parada.estado || "ASIGNADO").toUpperCase();
            const lat = parada.lat || parada.latitud;
            const lng = parada.lng || parada.longitud;

            textoMsg += `*#STOP ${sec}* [${estado}]\n`;
            textoMsg += `👤 *Cliente:* ${cliente}\n`;
            textoMsg += `📍 *Dir:* ${direccion}\n`;
            if (parada.telefono || parada.tel) textoMsg += `📞 *Tel:* ${parada.telefono || parada.tel}\n`;
            if (lat && lng) textoMsg += `🌐 *Ubicación GPS:* https://maps.google.com/?q=${lat},${lng}\n`;
            textoMsg += `------------------------------------\n`;
        });
    }

    const urlWA = `https://api.whatsapp.com/send?text=${encodeURIComponent(textoMsg)}`;
    window.open(urlWA, "_blank");
}

/**
 * Descarga el acta o planilla en formato JSON interoperable.
 * @param {Object} planillaOActa
 */
export function exportarPlanillaJSON(planillaOActa) {
    if (!planillaOActa) {
        alert("⚠️ No se seleccionó ninguna planilla o acta válida.");
        return;
    }

    const tipoContrato = planillaOActa.tipoContrato || detectarTipoContrato(planillaOActa);
    const payloadExport = {
        version: "2.0-MACONDO",
        tipo: tipoContrato === TIPOS_CONTRATO.RUTA_BODEGA ? "PLANILLA_LOCAL_EXPORT" : "ACTA_CONTRATO_EXPORT",
        tipoContrato,
        exportado_en: new Date().toISOString(),
        data: planillaOActa
    };

    const blob = new Blob([JSON.stringify(payloadExport, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const filename = `${tipoContrato}_${planillaOActa.folio || planillaOActa.codigo || planillaOActa.id || Date.now()}.json`;

    const downloadLink = document.createElement("a");
    downloadLink.href = url;
    downloadLink.download = filename;
    document.body.appendChild(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}