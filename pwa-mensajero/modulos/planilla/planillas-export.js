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
    const d = new Date(Number.isFinite(Number(ts)) ? Number(ts) : ts);
    return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString("es-CO");
}

function normalizarIdBase(contratoId) {
    return String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .toUpperCase();
}

function normalizarClaveChat(contratoId) {
    return String(normalizarIdBase(contratoId))
        .replace(/^#/, "_")
        .replace(/[.#$/[\]]/g, "_");
}

function normalizarTimestampSegundos(val) {
    if (!val) return "0";
    const num = Number(val);
    const ms = Number.isFinite(num) ? num : new Date(val).getTime();
    return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : String(val);
}

function normalizarEvidencia(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
        const limpio = raw.trim();
        if (!limpio) return null;
        return {
            sha256: limpio.replace(/^SHA256:/i, ""),
            magnetURI: "",
            ts: null
        };
    }
    if (typeof raw === "object") {
        const sha = raw.sha256 || raw.hashSha256 || raw.hash || raw.digest || "";
        const magnet = raw.magnetURI || raw.magnet || "";
        if (!sha && !magnet) return null;
        return {
            sha256: String(sha).replace(/^SHA256:/i, ""),
            magnetURI: magnet,
            ts: raw.ts || raw.capturadaMs || raw.capturadaEn || null
        };
    }
    return null;
}

function extraerChecklistShopperActa(fuentes = []) {
    let shopperObj = null;
    for (const f of fuentes) {
        if (!f || typeof f !== "object") continue;
        const s = f.shopper;
        if (s && typeof s === "object" && (s.habilitado || s.tareas)) {
            shopperObj = s;
            break;
        }
        const cs = f.checklistShopper;
        if (cs && typeof cs === "object" && Array.isArray(cs.tareas) && cs.tareas.length > 0) {
            shopperObj = cs;
            break;
        }
    }
    if (!shopperObj) return null;

    const raw = shopperObj.tareas;
    const arr = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
    if (arr.length === 0) return null;

    const tareas = arr.map((t, idx) => {
        const estadoItem =
            t?.estadoItem ||
            (t?.novedad ? "NOVEDAD" : t?.completada ? "COMPLETADO" : "PENDIENTE");
        return {
            orden: t?.orden || idx + 1,
            descripcion: String(t?.descripcion || `Artículo #${idx + 1}`),
            estadoItem,
            completada: estadoItem === "COMPLETADO",
            motivoNovedad: estadoItem === "NOVEDAD" ? String(t?.motivoNovedad || "SIN_STOCK") : "",
            notaNovedad: estadoItem === "NOVEDAD" ? String(t?.notaNovedad || "") : ""
        };
    });

    const total = tareas.length;
    const completados = tareas.filter((t) => t.estadoItem === "COMPLETADO").length;
    const conNovedad = tareas.filter((t) => t.estadoItem === "NOVEDAD").length;
    const pendientes = tareas.filter((t) => t.estadoItem === "PENDIENTE").length;

    return {
        total,
        completados,
        conNovedad,
        pendientes,
        tareas
    };
}

function formatearResumenPgp(raw) {
    if (!raw) return "Handshake bilateral registrado";
    if (typeof raw === "string") {
        const limpio = raw.trim();
        return limpio || "Handshake bilateral registrado";
    }
    if (typeof raw !== "object") return "Handshake bilateral registrado";

    const idFirma = raw.handshakeId || raw.id || raw.folio || raw.firma_id || "";
    const firmaRaw = raw.firma_criptografica || raw.firma || "";
    const hashRaw = raw.hash || raw.hashSha256 || raw.sha256 || raw.digest || "";
    const firmaCorta = firmaRaw ? `${String(firmaRaw).replace(/^SHA256:/i, "").slice(0, 16)}...` : "";
    const hashCorto =
        hashRaw && String(hashRaw) !== String(firmaRaw)
            ? `${String(hashRaw).replace(/^SHA256:/i, "").slice(0, 16)}...`
            : "";
    const algoritmo = raw.algoritmo || raw.protocolo || "";
    const estado = raw.estado || (raw.ok === true ? "VERIFICADO" : "");
    const emisor = raw.emisor_codigo || raw.emisorCodigo || "";
    const receptor = raw.receptor_codigo || raw.receptorCodigo || raw.destinatario_codigo || "";

    const partes = [
        estado ? String(estado).toUpperCase() : "",
        idFirma ? `ID: ${idFirma}` : "",
        firmaCorta ? `Firma: ${firmaCorta}` : "",
        hashCorto ? `Hash: ${hashCorto}` : "",
        algoritmo ? String(algoritmo) : "",
        emisor && receptor ? `${emisor} <-> ${receptor}` : ""
    ].filter(Boolean);

    return partes.length > 0 ? partes.join(" · ") : "Handshake bilateral registrado";
}

function calcularMinutosEntre(inicio, fin) {
    const a = inicio ? new Date(Number.isFinite(Number(inicio)) ? Number(inicio) : inicio).getTime() : NaN;
    const b = fin ? new Date(Number.isFinite(Number(fin)) ? Number(fin) : fin).getTime() : NaN;
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    return Math.round(((b - a) / 60000) * 10) / 10;
}

function leerCedulaLocal() {
    try {
        return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null") || {};
    } catch {
        return {};
    }
}

function leerEvidenciaLocal(prefijo, contratoId) {
    const idLimpio = normalizarIdBase(contratoId);
    if (!idLimpio) return null;
    try {
        return JSON.parse(localStorage.getItem(`${prefijo}${idLimpio}`) || "null");
    } catch {
        return null;
    }
}

function contarContratosUnicos(paradas = []) {
    if (!Array.isArray(paradas)) return 0;
    const ids = new Set(
        paradas
            .map((p) => normalizarIdBase(p?.contratoId || p?.id || ""))
            .filter(Boolean)
    );
    return ids.size;
}

function extraerChatBitacoraLocal(contratoId) {
    const clave = normalizarClaveChat(contratoId);
    if (!clave) return [];

    const claves = [
        { key: `MACONDO_CHAT_${clave}__remitente`, canal: "REMITENTE" },
        { key: `MACONDO_CHAT_${clave}__destinatario`, canal: "DESTINATARIO" },
        { key: `MACONDO_CHAT_${clave}`, canal: "GENERAL" }
    ];

    const mensajes = [];
    const vistos = new Set();

    for (const { key, canal } of claves) {
        try {
            const lista = JSON.parse(localStorage.getItem(key) || "[]");
            if (!Array.isArray(lista)) continue;
            for (const m of lista) {
                if (!m || !m.id || vistos.has(m.id)) continue;

                // Evitar recursión: excluir actas/planillas previamente difundidas al chat
                const texto = String(m.texto || "").trim();
                const etapa = String(m.evidencia?.etapa || "").toUpperCase();
                if (
                    etapa === "ACTA_ENTREGA" ||
                    /^(?:📄\s*)?(ACTA\s+(PEDIDO|SHOPPER|DOMICILIO)|PLANILLA\s*\/\s*ACTA)/i.test(texto)
                ) {
                    continue;
                }

                vistos.add(m.id);
                mensajes.push({
                    id: m.id,
                    ts: m.ts || null,
                    rol: m.rol || "CLIENTE",
                    subClave: String(m.subClave || canal).toUpperCase(),
                    emisor: m.emisor || "",
                    texto: m.texto || "",
                    evidenciaSha256: m.evidencia?.sha256 || ""
                });
            }
        } catch {
            /* ignorar si JSON está corrupto */
        }
    }

    mensajes.sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
    return mensajes.slice(-80);
}

/**
 * Detecta el tipo de contrato de una parada, planilla o contexto activo.
 * @param {Object} obj
 * @returns {string}
 */
export function detectarTipoContrato(obj = {}) {
    const raw = String(obj.tipoContrato || obj.subModalidad || obj.modalidad || "").toUpperCase();
    if (raw.includes("SHOPPER") || obj.shopper?.habilitado) return TIPOS_CONTRATO.SHOPPER;
    if (raw.includes("EXPRES") || raw.includes("EXPRESS") || raw.includes("P2P")) {
        return TIPOS_CONTRATO.PEDIDO_EXPRES;
    }
    if (raw.includes("DOMICILIO") || raw.includes("NEGOCIO_ALIADO") || raw.includes("RESTAURANTE")) {
        return TIPOS_CONTRATO.DOMICILIO;
    }

    const totalContratosUnicos = contarContratosUnicos(obj.paradas);
    if (raw.includes("BODEGA") || raw.includes("RUTA") || totalContratosUnicos > 1) {
        return TIPOS_CONTRATO.RUTA_BODEGA;
    }
    if (obj.scc && totalContratosUnicos !== 1) {
        return TIPOS_CONTRATO.RUTA_BODEGA;
    }
    return TIPOS_CONTRATO.PEDIDO_EXPRES;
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
        if (p.novedadTerritorial && typeof p.novedadTerritorial === "object") {
            const nt = p.novedadTerritorial;
            const liq = nt.liquidacionFinal || nt.liquidacionPropuesta || p.liquidacion || null;
            const nuevoTotal = Number(liq?.cobro_total_cliente_cop);
            const nuevoHonorario = Number(liq?.honorario_mensajero_cop);
            const distKm = liq?.distancia_km ?? null;
            const punto = nt.puntoAfectado === "ORIGEN" ? "ORIGEN" : "DESTINO";
            lista.push({
                tipo: nt.tipo || "AJUSTE_TARIFA_TRAYECTO",
                motivo:
                    nt.motivo ||
                    nt.nota ||
                    `Reubicación de ${punto}${nt.nuevaDireccion ? ` (${nt.nuevaDireccion})` : ""}${Number.isFinite(nuevoTotal) ? ` — Nuevo total $${nuevoTotal.toLocaleString("es-CO")} COP` : ""}${distKm ? ` · ${distKm} km` : ""}`,
                fecha: nt.aprobadoMs || nt.creadoMs || null,
                nuevoTotal: Number.isFinite(nuevoTotal) ? nuevoTotal : null,
                nuevoHonorario: Number.isFinite(nuevoHonorario) ? nuevoHonorario : null,
                distanciaKm: distKm,
                aprobadoPor: nt.aprobadoPor || nt.emisorCodigoMcn || "",
                firma: nt.firmaAprobacion || nt.estado || ""
            });
        }
    }

    const unicas = [];
    const vistas = new Map();

    for (const n of lista) {
        const fechaVal = n.fecha || n.fechaReporte || n.aprobadoMs || n.creadoMs || n.ts || null;
        const motivoVal = n.motivo || n.detalle || "Sin motivo especificado";
        const totalNorm = Number.isFinite(Number(n.nuevoTotal)) ? Number(n.nuevoTotal) : "";
        const distNorm = n.distanciaKm ?? "";
        const aprobadoNorm = String(n.aprobadoPor || "").trim().toUpperCase();
        const tipoNorm = String(n.tipo || "NOVEDAD").toUpperCase();

        // Si es un ajuste con monto/distancia, deduplicar en ventana de 5 min (evita duplicar creación vs aprobación)
        const ms = fechaVal ? (Number.isFinite(Number(fechaVal)) ? Number(fechaVal) : new Date(fechaVal).getTime()) : NaN;
        const bucketTiempo =
            totalNorm !== "" && distNorm !== "" && Number.isFinite(ms)
                ? `W${Math.floor(ms / 300000)}`
                : normalizarTimestampSegundos(fechaVal);

        const key = `${tipoNorm}|${totalNorm}|${distNorm}|${aprobadoNorm}|${bucketTiempo}`;

        const registro = {
            tipo: n.tipo || "NOVEDAD",
            motivo: motivoVal,
            fecha: fechaVal,
            nuevoTotal: totalNorm === "" ? null : totalNorm,
            nuevoHonorario: Number.isFinite(Number(n.nuevoHonorario)) ? Number(n.nuevoHonorario) : null,
            distanciaKm: n.distanciaKm ?? null,
            aprobadoPor: n.aprobadoPor || "",
            firma: n.firma || "",
            intentosLlamadas: Number(n.intentosLlamadas || 0),
            gps: n.coordenadasGPS || null
        };

        if (vistas.has(key)) {
            const idxExistente = vistas.get(key);
            const prev = unicas[idxExistente];
            const msPrev = prev.fecha
                ? new Date(Number.isFinite(Number(prev.fecha)) ? Number(prev.fecha) : prev.fecha).getTime()
                : 0;
            if (Number.isFinite(ms) && ms >= msPrev) {
                unicas[idxExistente] = {
                    ...prev,
                    ...registro,
                    motivo: registro.motivo || prev.motivo,
                    firma: registro.firma || prev.firma
                };
            }
            continue;
        }

        vistas.set(key, unicas.length);
        unicas.push(registro);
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
        paradas: planilla?.paradas || [paradaOrigen, paradaDestino].filter((x) => x && Object.keys(x).length > 0)
    });

    const contratoId = String(
        ctx?.contratoId ||
            planilla?.id ||
            paradaOrigen.contratoId ||
            paradaDestino.contratoId ||
            `SRV-${Date.now().toString().slice(-5)}`
    )
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "");

    const cedulaLocal = leerCedulaLocal();

    const rec =
        normalizarEvidencia(evidenciaRecogida) ||
        normalizarEvidencia(paradaOrigen.evidenciaRecogida) ||
        normalizarEvidencia(leerEvidenciaLocal("MACONDO_FOTO_RECOGIDA_", contratoId)) ||
        null;

    const ent =
        normalizarEvidencia(evidenciaEntrega) ||
        normalizarEvidencia(cierreInfo?.evidenciaEntrega) ||
        normalizarEvidencia(cierreInfo?.testigoOpticoEntrega) ||
        normalizarEvidencia(ctx?.evidenciaEntrega) ||
        normalizarEvidencia(paradaDestino.evidenciaEntrega) ||
        normalizarEvidencia(paradaDestino.testigoOpticoEntrega) ||
        normalizarEvidencia(paradaOrigen.evidenciaEntrega) ||
        normalizarEvidencia(paradaOrigen.testigoOpticoEntrega) ||
        normalizarEvidencia(leerEvidenciaLocal("MACONDO_FOTO_ENTREGA_", contratoId)) ||
        null;

    const tsToma = planilla?.creadoEn || paradaOrigen.fechaAsignacion || paradaOrigen.creadoEn || null;
    const tsRecogida = rec?.ts || paradaOrigen.fechaRecogida || null;
    const tsEntrega = ent?.ts || cierreInfo?.capturadaEn || planilla?.updated_at || new Date().toISOString();
    const duracionTotalMin = calcularMinutosEntre(tsToma || tsRecogida, tsEntrega);

    const fuentesActa = [
        ctx?.paradaRecogida,
        ctx?.paradaEntrega,
        paradaOrigen,
        paradaDestino,
        cierreInfo,
        planilla,
        ...(Array.isArray(planilla?.paradas) ? planilla.paradas : [])
    ];

    const novedades = extraerNovedades(fuentesActa);
    const checklistShopper = extraerChecklistShopperActa(fuentesActa);
    const chatBitacora = extraerChatBitacoraLocal(contratoId);

    const mensajeroNombre =
        planilla?.nombreMensajero ||
        paradaOrigen.mensajeroNombre ||
        cedulaLocal?.nombre ||
        cedulaLocal?.alias ||
        localStorage.getItem("nombreMensajero") ||
        window.PERFIL_CONDUCTOR_ACTIVO?.nombre ||
        "Mensajero";

    const mensajeroCodigo =
        paradaOrigen.mensajeroCodigoMcn ||
        paradaDestino.mensajeroCodigoMcn ||
        paradaDestino.handshakePgp?.mensajero_codigo ||
        cedulaLocal?.codigo ||
        cedulaLocal?.id_firma_nodal ||
        window.PERFIL_CONDUCTOR_ACTIVO?.codigoMcn ||
        "N/D";

    const remitenteCodigo =
        paradaOrigen.emisorCodigoMcn ||
        paradaOrigen.handshakePgp?.emisor_codigo ||
        paradaDestino.emisorCodigoMcn ||
        "N/D";

    const destinatarioCodigo =
        cierreInfo?.receptorCodigoMcn ||
        cierreInfo?.destinatarioCodigoMcn ||
        cierreInfo?.confirmadoPor?.codigoMcn ||
        cierreInfo?.confirmadoPor?.codigo ||
        (typeof cierreInfo?.confirmadoPor === "string" && cierreInfo.confirmadoPor.startsWith("MCN-")
            ? cierreInfo.confirmadoPor
            : "") ||
        cierreInfo?.handshakePgp?.receptor_codigo ||
        cierreInfo?.handshakePgp?.destinatario_codigo ||
        cierreInfo?.handshakePgp?.receptor?.codigo ||
        paradaDestino.destinatarioCodigoMcn ||
        paradaDestino.receptorCodigoMcn ||
        paradaDestino.codigoReceptor ||
        paradaDestino.confirmacionReceptor?.codigoMcn ||
        paradaDestino.handshakePgp?.receptor_codigo ||
        paradaDestino.handshakePgp?.destinatario_codigo ||
        paradaDestino.receptor?.codigoMcn ||
        paradaOrigen.destinatarioCodigoMcn ||
        paradaOrigen.receptorCodigoMcn ||
        "N/D";

    const resumenPgpRaw =
        cierreInfo?.resumenPgp ||
        cierreInfo?.handshakePgp ||
        paradaDestino.resumenPgp ||
        paradaDestino.handshakePgp ||
        null;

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
                codigoMcn: remitenteCodigo
            },
            destinatario: {
                nombre: paradaDestino.destinatario || paradaDestino.cliente || "Destinatario",
                codigoMcn: destinatarioCodigo
            },
            mensajero: {
                nombre: mensajeroNombre,
                codigoMcn: mensajeroCodigo,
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
            tokenValidado: cierreInfo?.tokenValidado || paradaDestino.tokenCierreValidado || paradaDestino.tokenCierre || "VALIDADO",
            verificadoEnServidor: Boolean(cierreInfo?.verificadoContraServidor),
            resumenPgp: formatearResumenPgp(resumenPgpRaw),
            resumenPgpRaw
        },
        evidencias: {
            recogidaOrigen: rec,
            entregaDestino: ent
        },
        checklistShopper,
        novedades,
        chatBitacora,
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
            ? acta.novedades
                  .map((n, i) => {
                      const extra = [
                          n.nuevoTotal != null ? `$${n.nuevoTotal.toLocaleString("es-CO")} COP` : "",
                          n.distanciaKm ? `${n.distanciaKm} km` : "",
                          n.aprobadoPor ? `Aprobó: ${n.aprobadoPor}` : ""
                      ]
                          .filter(Boolean)
                          .join(" · ");
                      return `  ${i + 1}. [${n.tipo}] ${n.motivo}${extra ? ` (${extra})` : ""} — ${formatearFechaHora(n.fecha)}`;
                  })
                  .join("\n")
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

    if (acta.checklistShopper && Array.isArray(acta.checklistShopper.tareas) && acta.checklistShopper.tareas.length > 0) {
        const cs = acta.checklistShopper;
        const itemsTxt = cs.tareas
            .map((t) => {
                const icono = t.estadoItem === "COMPLETADO" ? "✅" : t.estadoItem === "NOVEDAD" ? "⚠️" : "⏳";
                const detalleNov =
                    t.estadoItem === "NOVEDAD"
                        ? ` [${t.motivoNovedad || "NOVEDAD"}${t.notaNovedad ? `: ${t.notaNovedad}` : ""}]`
                        : "";
                return `  ${icono} #${t.orden} ${t.descripcion} (${t.estadoItem})${detalleNov}`;
            })
            .join("\n");
        lineas.push(
            `Checklist Shopper (${cs.completados}/${cs.total} completos${cs.conNovedad > 0 ? `, ${cs.conNovedad} novedad` : ""}${cs.pendientes > 0 ? `, ${cs.pendientes} pendiente` : ""}):\n${itemsTxt}`
        );
    }

    lineas.push(`Novedades / Incidentes:\n${novTxt}`);

    if (Array.isArray(acta.chatBitacora) && acta.chatBitacora.length > 0) {
        const chatTxt = acta.chatBitacora
            .slice(-15)
            .map((m) => `  [${m.rol}${m.subClave ? `/${m.subClave}` : ""}] ${m.texto}`)
            .join("\n");
        lineas.push(`Bitácora Chat P2P (${acta.chatBitacora.length} mensajes):\n${chatTxt}`);
    }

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