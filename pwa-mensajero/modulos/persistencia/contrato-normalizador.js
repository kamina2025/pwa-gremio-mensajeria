/**
 * PROTOCOLO MACONDO - NORMALIZADOR DE CONTRATOS, IDENTIDAD CUSTODIO Y DESDOBLE DE PARADAS
 * Ubicación: pwa-mensajero/modulos/persistencia/contrato-normalizador.js
 */

import { sanitizarClaveFirebase } from "../firebase-pool-config.js";

export function escaparAtributoHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

export function normalizarIdContratoBase(rawId) {
    return String(rawId || "")
        .trim()
        .replace(/^[#_]+/, "")
        .replace(/-(INICIO|FINAL|RETORNO|P\d+)$/i, "")
        .toUpperCase();
}

/**
 * Unifica EXPRES y RUTA_EXPRES en un único tipo EXPRES.
 * Los tipos vigentes son: EXPRES, SHOPPER y BODEGA.
 */
export function resolverTipoContratoNormalizado(raw = {}, idCanonico = "") {
    const explicito = String(raw.tipoContrato || "").trim().toUpperCase();
    if (explicito === "RUTA_EXPRES") return "EXPRES";
    if (["EXPRES", "SHOPPER", "BODEGA"].includes(explicito)) {
        return explicito;
    }

    const idUpper = String(idCanonico || raw.id || "").trim().toUpperCase();
    const origenUpper = String(raw.origenTipo || "").trim().toUpperCase();
    const subUpper = String(raw.subModalidad || "").trim().toUpperCase();
    const rawTareas = raw.shopper?.tareas;
    const tieneTareasShopper = Array.isArray(rawTareas)
        ? rawTareas.length > 0
        : rawTareas && typeof rawTareas === "object"
          ? Object.keys(rawTareas).length > 0
          : false;

    if (/^#?BOD-/.test(idUpper) || origenUpper.includes("BODEGA")) return "BODEGA";
    if (subUpper === "SHOPPER_TAREAS" || Boolean(raw.shopper?.habilitado) || tieneTareasShopper) return "SHOPPER";
    return "EXPRES";
}

export function buscarContratoEnDiccionario(diccionario, idBuscado) {
    if (!diccionario || typeof diccionario !== "object") return null;
    const claveSegura = sanitizarClaveFirebase(idBuscado);

    if (diccionario[claveSegura]) {
        return { clave: claveSegura, contrato: diccionario[claveSegura] };
    }
    if (diccionario[idBuscado]) {
        return { clave: idBuscado, contrato: diccionario[idBuscado] };
    }
    const entrada = Object.entries(diccionario).find(
        ([k, v]) => sanitizarClaveFirebase(k) === claveSegura || String(v?.id) === String(idBuscado)
    );
    return entrada ? { clave: entrada[0], contrato: entrada[1] } : null;
}

export function obtenerIdentidadCustodioActivo() {
    try {
        const raw = localStorage.getItem("MACONDO_MI_CEDULA");
        if (raw) {
            const carne = JSON.parse(raw);
            const codigo = String(carne?.codigo || carne?.id_firma_nodal || "").trim();
            const nombre = String(carne?.nombre || "").trim();
            if (nombre || codigo) {
                return {
                    codigo: codigo || "MCN-CUSTODIO",
                    nombre: nombre || "Mensajero Aliado",
                    etiqueta: codigo && nombre ? `${nombre} (${codigo})` : nombre || codigo
                };
            }
        }
    } catch (err) {
        console.warn("⚠️ [CUSTODIO_ID]: No se pudo leer MACONDO_MI_CEDULA:", err);
    }

    return {
        codigo: "MCN-LOCAL",
        nombre: "Unidad Custodio Activa",
        etiqueta: "Unidad Custodio Activa"
    };
}

function normalizarTareasShopperContrato(shopperRaw) {
    const rawList = shopperRaw?.tareas;
    const arreglo = Array.isArray(rawList)
        ? rawList
        : rawList && typeof rawList === "object"
        ? Object.values(rawList)
        : [];

    return arreglo.map((t, idx) => {
        const estadoItem =
            t?.estadoItem ||
            (t?.novedad ? "NOVEDAD" : t?.completada ? "COMPLETADO" : "PENDIENTE");
        return {
            orden: t?.orden || idx + 1,
            descripcion: String(t?.descripcion || `Artículo #${idx + 1}`),
            completada: estadoItem === "COMPLETADO",
            estadoItem,
            motivoNovedad: t?.motivoNovedad || "SIN_STOCK",
            notaNovedad: String(t?.notaNovedad || "")
        };
    });
}

function normalizarParadasAdicionales(rawList) {
    const arr = Array.isArray(rawList)
        ? rawList
        : rawList && typeof rawList === "object"
        ? Object.values(rawList)
        : [];

    return arr
        .map((p, idx) => {
            const latNum = Number(p?.lat || 0);
            const lngNum = Number(p?.lng || p?.lon || 0);
            const confirmado = Boolean(p?.confirmadoPorDestinatario);
            const estadoRaw = String(p?.estado || "").trim().toUpperCase();
            return {
                ...p,
                ...(p?.id ? { id: String(p.id).trim() } : {}),
                ...(p?.idParada ? { idParada: String(p.idParada).trim() } : {}),
                orden: Number(p?.orden || idx + 2),
                direccion: String(p?.direccion || "").trim(),
                nombre: String(p?.nombre || "").trim(),
                telefono: String(p?.telefono || "").trim(),
                nota: String(p?.nota || "").trim(),
                lat: latNum,
                lng: lngNum,
                ...(p?.tokenCierre ? { tokenCierre: String(p.tokenCierre).trim().toUpperCase() } : {}),
                estado: estadoRaw || (confirmado ? "ENTREGADO" : "PENDIENTE"),
                confirmadoPorDestinatario: confirmado,
                ...(p?.fechaConfirmacionDestinatario
                    ? { fechaConfirmacionDestinatario: p.fechaConfirmacionDestinatario }
                    : {}),
                ...(p?.actaRecepcionDestinatario && typeof p.actaRecepcionDestinatario === "object"
                    ? { actaRecepcionDestinatario: p.actaRecepcionDestinatario }
                    : {}),
                verificado: Boolean(p?.verificado)
            };
        })
        .filter((p) => p.direccion.length > 0);
}

function limpiarEvidenciaP2P(ev) {
    if (!ev || typeof ev !== "object") return null;
    const magnetURI = String(ev.magnetURI || "").trim().slice(0, 512);
    const infoHash = String(ev.infoHash || "").trim().slice(0, 64);
    const hashSha256 = String(ev.hashSha256 || ev.sha256 || "").trim().slice(0, 80);
    if (!magnetURI && !hashSha256) return null;
    return {
        magnetURI,
        infoHash,
        hashSha256,
        capturadaMs: Number(ev.capturadaMs || Date.parse(ev.capturadaEn) || Date.now())
    };
}

export function normalizarContratoMacondo(raw = {}, keyFallback = "") {
    const idCanonico = String(raw.id || keyFallback || "#SOL-0000").trim();
    const claveFirebase = sanitizarClaveFirebase(idCanonico);

    const honorarioMensajero = Number(
        raw.liquidacion?.honorarioMensajeroCop ??
        raw.liquidacion?.honorario_mensajero_cop ??
        raw.neto ??
        raw.tarifa ??
        0
    );
    const tarifaRed = Number(
        raw.liquidacion?.tarifaServicioCop ??
        raw.liquidacion?.tarifa_servicio_cop ??
        raw.mutual ??
        0
    );
    const totalCliente = Number(
        raw.liquidacion?.cobroTotalClienteCop ??
        raw.liquidacion?.cobro_total_cliente_cop ??
        honorarioMensajero + tarifaRed
    );
    const pendienteReportar = Number(
        raw.liquidacion?.pendienteReportarCop ??
        raw.liquidacion?.pendiente_reportar_cop ??
        tarifaRed
    );

    const mitadAporte = Math.round(tarifaRed / 2);
    const desgloseOriginal = raw.liquidacion?.desgloseReporte || raw.liquidacion?.desglose_reporte || {};
    const desarrolloCop = Number(
        desgloseOriginal.desarrolloMantenimientoCop ??
        desgloseOriginal.desarrollo_mantenimiento_cop ??
        mitadAporte
    );
    const arcaComunCop = Number(
        desgloseOriginal.arcaComunCop ??
        desgloseOriginal.arca_comun_cop ??
        Math.max(0, tarifaRed - desarrolloCop)
    );

    const latOrig = Number(raw.ruta?.origen?.lat ?? raw.latOrigen ?? raw.coordsOrigen?.lat ?? 0);
    const lngOrig = Number(raw.ruta?.origen?.lng ?? raw.lngOrigen ?? raw.coordsOrigen?.lng ?? raw.coordsOrigen?.lon ?? 0);

    const latDest = Number(raw.ruta?.destino?.lat ?? raw.lat ?? raw.coordsDestino?.lat ?? 0);
    const lngDest = Number(raw.ruta?.destino?.lng ?? raw.lng ?? raw.coordsDestino?.lng ?? raw.coordsDestino?.lon ?? 0);

    const tieneOrigValido = Math.abs(latOrig) > 0.1 && Math.abs(lngOrig) > 0.1;
    const tieneDestValido = Math.abs(latDest) > 0.1 && Math.abs(lngDest) > 0.1;

    const metodoPagoCanonico = String(
        raw.liquidacion?.metodoPagoMensajero ||
        raw.finanzasExternas?.metodoPagoMensajero ||
        raw.metodoPago ||
        "EFECTIVO_ORIGEN"
    ).toUpperCase();

    const finanzasExternas = {
        pwaIntermediaDinero: false,
        estadoPagoMercancia: raw.finanzasExternas?.estadoPagoMercancia || "NO_APLICA",
        canalPagoMercancia: raw.finanzasExternas?.canalPagoMercancia || "",
        voucherMercancia: raw.finanzasExternas?.voucherMercancia || null,
        metodoPagoMensajero: metodoPagoCanonico,
        alertaAntifraudeMensajero:
            Boolean(raw.finanzasExternas?.alertaAntifraudeMensajero) ||
            metodoPagoCanonico === "TRANSFERENCIA_AL_ENTREGAR"
    };

    const tareasShopper = normalizarTareasShopperContrato(raw.shopper);
    const esShopperHabilitado =
        raw.subModalidad === "SHOPPER_TAREAS" ||
        Boolean(raw.shopper?.habilitado) ||
        tareasShopper.length > 0;
    const subModalidad = esShopperHabilitado ? "SHOPPER_TAREAS" : raw.subModalidad || "ENVIO_DIRECTO";
    const tipoContrato = resolverTipoContratoNormalizado(
        { ...raw, subModalidad, shopper: { ...(raw.shopper || {}), habilitado: esShopperHabilitado, tareas: tareasShopper } },
        idCanonico
    );

    const paradasAdicionales = normalizarParadasAdicionales(raw.paradasAdicionales);
    const retornoAlInicio = Boolean(raw.retornoAlInicio);

    const tarifaModo =
        raw.tarifaModo === "TARIFA_ESPECIAL" ||
        raw.liquidacion?.tarifa_modo === "TARIFA_ESPECIAL" ||
        Boolean(raw.esTarifaEspecial) ||
        Boolean(raw.liquidacion?.es_tarifa_especial)
            ? "TARIFA_ESPECIAL"
            : "BASE_RED";
    const esTarifaEspecial = tarifaModo === "TARIFA_ESPECIAL";
    const tarifaEspecialCop = esTarifaEspecial ? Number(raw.tarifaEspecialCop || honorarioMensajero) : 0;

    const rawBase = raw.baseEfectivo || {};
    const baseExigida =
        Boolean(rawBase.exigida && Number(rawBase.valorCop) > 0) ||
        Boolean(raw.shopper?.requiereAdelantoMensajero && Number(raw.shopper?.topeAdelantoCop) > 0);
    const baseValorCop = baseExigida
        ? Number(rawBase.valorCop || raw.shopper?.topeAdelantoCop || 0)
        : 0;
    const baseEfectivo = {
        exigida: baseExigida,
        valorCop: baseValorCop,
        puntoPago: baseExigida ? String(rawBase.puntoPago || "TIENDA_ORIGEN") : ""
    };

    const shopperNormalizado = {
        ...(raw.shopper || {}),
        habilitado: esShopperHabilitado,
        tareas: tareasShopper,
        requiereAdelantoMensajero: Boolean(raw.shopper?.requiereAdelantoMensajero || baseExigida),
        topeAdelantoCop: Math.max(Number(raw.shopper?.topeAdelantoCop || 0), baseValorCop)
    };

    const emisorCodigoMcn = raw.actores?.emisorCodigo || raw.emisorCodigoMcn || "";
    const destinatarioCodigoMcn = raw.actores?.destinatarioCodigo || raw.destinatarioCodigoMcn || raw.receptorCodigoMcn || "";
    const mensajeroCodigo =
        raw.actores?.mensajeroCodigo ||
        raw.mensajeroCodigo ||
        raw.custodioCodigo ||
        raw.transportadorCodigo ||
        "";

    const confirmadoPorDestinatario = Boolean(
        raw.cierre?.confirmadoPorDestinatario === true ||
        raw.confirmadoPorDestinatario === true ||
        raw.tiempos?.confirmacionDestinatarioMs ||
        raw.fechaConfirmacionDestinatario ||
        raw.actaRecepcionDestinatario?.confirmadoPor ||
        raw.actaRecepcion?.confirmadoPor
    );
    const fechaConfirmacionDestinatario =
        raw.fechaConfirmacionDestinatario ||
        (raw.tiempos?.confirmacionDestinatarioMs
            ? new Date(Number(raw.tiempos.confirmacionDestinatarioMs)).toISOString()
            : "");

    const remitente = raw.actores?.emisorNombre || raw.remitente || "Cliente Macondo";
    const puntoRecogida = raw.ruta?.origen?.direccion || raw.puntoRecogida || raw.origen || "Punto de Origen Cali";
    const destinatario = raw.actores?.destinatarioNombre || raw.destinatario || "Destinatario";
    const direccion = raw.ruta?.destino?.direccion || raw.direccion || raw.destino || "Cali";

    const evidencias = {
        recogida: limpiarEvidenciaP2P(raw.evidencias?.recogida),
        entrega: limpiarEvidenciaP2P(raw.evidencias?.entrega || raw.testigoOpticoEntrega)
    };

    return {
        ...raw,
        id: idCanonico,
        _firebaseKey: claveFirebase,
        tokenCierre: raw.cierre?.tokenValidado || raw.tokenCierre || "",
        idParadaDestino: raw.idParadaDestino || `${idCanonico}-FINAL`,
        ...(raw.tokenCierreDestino ? { tokenCierreDestino: String(raw.tokenCierreDestino).trim().toUpperCase() } : {}),
        ...(raw.idParadaRetorno ? { idParadaRetorno: String(raw.idParadaRetorno).trim() } : {}),
        origenTipo: raw.origenTipo || "PARTICULAR",
        tipoContrato,
        subModalidad,
        tarifaModo,
        esTarifaEspecial,
        tarifaEspecialCop,
        baseEfectivo,
        paradasAdicionales,
        retornoAlInicio,
        shopper: shopperNormalizado,
        metodoPago: metodoPagoCanonico,
        finanzasExternas,
        emisorCodigoMcn,
        destinatarioCodigoMcn,
        ...(mensajeroCodigo ? { mensajeroCodigo } : {}),
        confirmadoPorDestinatario,
        ...(fechaConfirmacionDestinatario ? { fechaConfirmacionDestinatario } : {}),
        remitente,
        puntoRecogida,
        destinatario,
        direccion,
        destino: direccion,
        carga: raw.carga || "Paquete Estándar",
        masaKg: parseFloat(raw.masaKg ?? raw.masaTotal) || 1.5,
        masaTotal: raw.masaTotal || `${parseFloat(raw.masaKg) || 1.5} kg`,
        paradas: raw.paradas || 1 + paradasAdicionales.length + (retornoAlInicio ? 1 : 0),
        latOrigen: tieneOrigValido ? latOrig : 0,
        lngOrigen: tieneOrigValido ? lngOrig : 0,
        coordsOrigen: tieneOrigValido ? { lat: latOrig, lng: lngOrig } : null,
        lat: tieneDestValido ? latDest : 0,
        lng: tieneDestValido ? lngDest : 0,
        coordsDestino: tieneDestValido ? { lat: latDest, lng: lngDest } : null,
        evidencias,
        liquidacion: {
            ...(raw.liquidacion || {}),
            tarifa_modo: tarifaModo,
            es_tarifa_especial: esTarifaEspecial,
            recargo_paradas_cop: Number(raw.liquidacion?.recargo_paradas_cop || 0),
            recargo_shopper_tareas_cop: Number(
                raw.liquidacion?.recargoShopperTareasCop ??
                raw.liquidacion?.recargo_shopper_tareas_cop ??
                0
            ),
            honorario_mensajero_cop: honorarioMensajero,
            tarifa_servicio_cop: tarifaRed,
            cobro_total_cliente_cop: totalCliente,
            pendiente_reportar_cop: pendienteReportar,
            desglose_reporte: {
                desarrollo_mantenimiento_cop: desarrolloCop,
                arca_comun_cop: arcaComunCop
            }
        },
        tarifa: honorarioMensajero,
        neto: honorarioMensajero,
        estado: raw.estado || "POOL_DISPONIBLE"
    };
}

export function serializarContratoLimpioParaFirebase(raw = {}, extras = {}) {
    const c = normalizarContratoMacondo(raw, extras.id);
    const idCanonico = normalizarIdContratoBase(extras.id || c.id);
    const liq = c.liquidacion || {};

    const payload = {
        id: idCanonico,
        estado: String(extras.estado || c.estado || "TRANSITO").toUpperCase(),
        tipoContrato: c.tipoContrato || resolverTipoContratoNormalizado(c, idCanonico),
        tipoEnvio: c.tipoEnvio || "paquete_pequeno",
        subModalidad: c.subModalidad || "ENVIO_DIRECTO",
        origenTipo: c.origenTipo || "PARTICULAR",
        tarifaModo: c.tarifaModo || "BASE_RED",
        esTarifaEspecial: Boolean(c.esTarifaEspecial),
        tarifaEspecialCop: Number(c.tarifaEspecialCop || 0),
        baseEfectivo: c.baseEfectivo || { exigida: false, valorCop: 0, puntoPago: "" },
        ...(c.tokenCierre ? { tokenCierre: c.tokenCierre } : {}),
        idParadaDestino: c.idParadaDestino || `${idCanonico}-FINAL`,
        ...(c.tokenCierreDestino ? { tokenCierreDestino: c.tokenCierreDestino } : {}),
        ...(c.idParadaRetorno ? { idParadaRetorno: c.idParadaRetorno } : {}),
        paradasAdicionales: c.paradasAdicionales || [],
        retornoAlInicio: Boolean(c.retornoAlInicio),
        carga: c.carga || "Paquete Estándar",
        masaKg: Number(parseFloat(c.masaKg ?? c.masaTotal) || 1.5),
        paradas: Number(c.paradas || 1),
        actores: {
            emisorCodigo: c.actores?.emisorCodigo || c.emisorCodigoMcn || "",
            emisorNombre: c.remitente || "",
            destinatarioCodigo: c.actores?.destinatarioCodigo || c.destinatarioCodigoMcn || "",
            destinatarioNombre: c.destinatario || "",
            mensajeroCodigo: extras.mensajeroCodigo || c.actores?.mensajeroCodigo || c.mensajeroCodigo || c.transportadorCodigo || "",
            mensajeroNombre: extras.mensajeroNombre || c.actores?.mensajeroNombre || c.mensajeroNombre || c.transportadorNombre || ""
        },
        ruta: {
            origen: {
                direccion: c.puntoRecogida || "",
                lat: Number(c.latOrigen || 0),
                lng: Number(c.lngOrigen || 0)
            },
            destino: {
                direccion: c.direccion || "",
                lat: Number(c.lat || 0),
                lng: Number(c.lng || 0)
            }
        },
        tiempos: {
            creacionMs: Number(c.tiempos?.creacionMs || Date.parse(c.fechaCreacion) || Date.now()),
            publicadoPoolMs: Number(c.tiempos?.publicadoPoolMs || Date.parse(c.publicadoPoolAt) || 0),
            transitoMs: Number(extras.transitoMs || c.tiempos?.transitoMs || Date.parse(c.fechaTransito) || 0),
            confirmacionDestinatarioMs: Number(
                extras.confirmacionDestinatarioMs ||
                c.tiempos?.confirmacionDestinatarioMs ||
                Date.parse(c.fechaConfirmacionDestinatario) ||
                0
            ),
            finalizacionMs: Number(extras.finalizacionMs || c.tiempos?.finalizacionMs || 0)
        },
        liquidacion: {
            metodoPagoMensajero: c.metodoPago || "EFECTIVO_ORIGEN",
            tarifaModo: c.tarifaModo || "BASE_RED",
            esTarifaEspecial: Boolean(c.esTarifaEspecial),
            cobroTotalClienteCop: Number(liq.cobro_total_cliente_cop || 0),
            honorarioMensajeroCop: Number(liq.honorario_mensajero_cop || 0),
            tarifaServicioCop: Number(liq.tarifa_servicio_cop || 0),
            pendienteReportarCop: Number(liq.pendiente_reportar_cop || 0),
            recargoParadasCop: Number(liq.recargo_paradas_cop || 0),
            recargoShopperTareasCop: Number(liq.recargo_shopper_tareas_cop || 0),
            ahorroEstimadoCop: Number(c.ahorroEstimadoCop || liq.ahorroEstimadoCop || 0),
            desgloseReporte: {
                desarrolloMantenimientoCop: Number(liq.desglose_reporte?.desarrollo_mantenimiento_cop || 0),
                arcaComunCop: Number(liq.desglose_reporte?.arca_comun_cop || 0)
            }
        },
        evidencias: {
            recogida: limpiarEvidenciaP2P(extras.evidenciaRecogida || c.evidencias?.recogida),
            entrega: limpiarEvidenciaP2P(extras.evidenciaEntrega || c.evidencias?.entrega)
        },
        cierre: {
            confirmadoPorDestinatario: Boolean(
                extras.confirmadoPorDestinatario ??
                c.cierre?.confirmadoPorDestinatario ??
                c.confirmadoPorDestinatario ??
                false
            ),
            tokenValidado: String(extras.tokenValidado || c.cierre?.tokenValidado || c.tokenCierreValidado || ""),
            gpsEntrega: extras.gpsEntrega || c.cierre?.gpsEntrega || c.gpsEntrega || null
        }
    };

    if (c.shopper?.habilitado) {
        payload.shopper = {
            habilitado: true,
            requiereAdelantoMensajero: Boolean(c.shopper.requiereAdelantoMensajero),
            topeAdelantoCop: Number(c.shopper.topeAdelantoCop || 0),
            tareas: c.shopper.tareas || []
        };
    }

    return payload;
}

/**
 * Desdobla un contrato aceptado en:
 * 1) RECOGIDA (-INICIO)
 * 2) Paradas intermedias opcionales (-P02, -P03, ... o p.idParada)
 * 3) ENTREGA (-FINAL)
 * 4) RETORNO opcional al inicio (-RETORNO)
 */
export function convertirContratoAParadasRuta(contratoRaw) {
    const c = normalizarContratoMacondo(contratoRaw);
    const zonaOperativa = c.zona || "ZONA_ACTIVA";

    const latInicio = Number(c.latOrigen || c.coordsOrigen?.lat || 0);
    const lngInicio = Number(c.lngOrigen || c.coordsOrigen?.lng || 0);
    const origVerificado = Math.abs(latInicio) > 0.1 && Math.abs(lngInicio) > 0.1;

    const latFinal = Number(c.lat || c.coordsDestino?.lat || 0);
    const lngFinal = Number(c.lng || c.coordsDestino?.lng || 0);
    const destVerificado = Math.abs(latFinal) > 0.1 && Math.abs(lngFinal) > 0.1;

    const metadatosOperativos = {
        tipoContrato: c.tipoContrato || resolverTipoContratoNormalizado(c, c.id),
        subModalidad: c.subModalidad,
        tarifaModo: c.tarifaModo,
        esTarifaEspecial: c.esTarifaEspecial,
        baseEfectivo: c.baseEfectivo,
        retornoAlInicio: c.retornoAlInicio,
        shopper: c.shopper,
        metodoPago: c.metodoPago,
        finanzasExternas: c.finanzasExternas,
        evidencias: c.evidencias,
        emisorCodigoMcn: c.emisorCodigoMcn,
        destinatarioCodigoMcn: c.destinatarioCodigoMcn
    };

    const paradas = [];

    paradas.push({
        id: `${c.id}-INICIO`,
        contratoId: c.id,
        tipoParada: "RECOGIDA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        destinatario: `RECOGIDA: ${c.remitente}`,
        direccion: c.puntoRecogida,
        telefono: c.telefonoRemitente || c.telefono || "N/A",
        carga: `[RECOGER] ${c.carga}`,
        lat: origVerificado ? latInicio : 0,
        lng: origVerificado ? lngInicio : 0,
        coordenadasVerificadasCliente: origVerificado,
        estado: "ASIGNADO",
        tokenCierre: "",
        ...metadatosOperativos
    });

    (c.paradasAdicionales || []).forEach((p, idx) => {
        const tieneCoords = Math.abs(Number(p.lat || 0)) > 0.1 && Math.abs(Number(p.lng || 0)) > 0.1;
        const numParada = idx + 2;
        const idParadaFinal = p.idParada || `${c.id}-P${String(numParada).padStart(2, "0")}`;
        const nombreContacto = p.nombre || p.nota || c.destinatario;
        paradas.push({
            id: idParadaFinal,
            idParada: idParadaFinal,
            contratoId: c.id,
            tipoParada: "ENTREGA_PARADA",
            zona: zonaOperativa,
            zonaKey: zonaOperativa,
            destinatario: `PARADA ${idx + 1}: ${nombreContacto}`,
            direccion: p.direccion,
            telefono: p.telefono || c.telefono || "N/A",
            carga: `[PARADA ${idx + 1}] ${p.nota || c.carga}`,
            lat: tieneCoords ? Number(p.lat) : 0,
            lng: tieneCoords ? Number(p.lng) : 0,
            coordenadasVerificadasCliente: tieneCoords,
            estado: p.confirmadoPorDestinatario ? "FINALIZADO" : "ASIGNADO",
            confirmadoPorDestinatario: Boolean(p.confirmadoPorDestinatario),
            tokenCierre: p.tokenCierre || "",
            ...metadatosOperativos
        });
    });

    const idParadaFinal = c.idParadaDestino || `${c.id}-FINAL`;
    paradas.push({
        id: idParadaFinal,
        idParada: idParadaFinal,
        contratoId: c.id,
        tipoParada: "ENTREGA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        destinatario: `ENTREGA: ${c.destinatario}`,
        direccion: c.direccion,
        telefono: c.telefonoDestinatario || c.telefono || "N/A",
        carga: `[ENTREGAR] ${c.carga}`,
        lat: destVerificado ? latFinal : 0,
        lng: destVerificado ? lngFinal : 0,
        coordenadasVerificadasCliente: destVerificado,
        estado: "ASIGNADO",
        tokenCierre: c.tokenCierreDestino || c.tokenCierre,
        ...(c.tokenCierreDestino ? { tokenCierreDestino: c.tokenCierreDestino } : {}),
        liquidacion: c.liquidacion,
        ...metadatosOperativos
    });

    if (c.retornoAlInicio) {
        const idParadaRetorno = c.idParadaRetorno || `${c.id}-RETORNO`;
        paradas.push({
            id: idParadaRetorno,
            idParada: idParadaRetorno,
            contratoId: c.id,
            tipoParada: "RETORNO",
            zona: zonaOperativa,
            zonaKey: zonaOperativa,
            destinatario: `RETORNO: ${c.remitente}`,
            direccion: c.puntoRecogida,
            telefono: c.telefonoRemitente || c.telefono || "N/A",
            carga: `[RETORNO AL INICIO] ${c.carga}`,
            lat: origVerificado ? latInicio : 0,
            lng: origVerificado ? lngInicio : 0,
            coordenadasVerificadasCliente: origVerificado,
            estado: "ASIGNADO",
            tokenCierre: c.tokenCierre || "",
            ...metadatosOperativos
        });
    }

    return paradas.map((item, idx) => ({
        ...item,
        consecutivoZona: idx + 1,
        secuenciaZona: idx + 1
    }));
}