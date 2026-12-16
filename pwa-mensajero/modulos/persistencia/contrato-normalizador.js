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
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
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

/**
 * Obtiene la identidad real del mensajero desde su Carné Digital PGP (MACONDO_MI_CEDULA)
 * para firmar la custodia en Firebase sin usar nombres genéricos.
 */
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

/**
 * Normaliza un contrato publicado por pwa-cliente preservando coordenadas verificadas,
 * el desglose financiero completo, la sub-modalidad Shopper y el candado de transferencia.
 */
export function normalizarContratoMacondo(raw = {}, keyFallback = "") {
    const idCanonico = String(raw.id || keyFallback || "#SOL-0000").trim();
    const claveFirebase = sanitizarClaveFirebase(idCanonico);

    const honorarioMensajero = Number(raw.liquidacion?.honorario_mensajero_cop ?? raw.neto ?? raw.tarifa ?? 0);
    const tarifaRed = Number(raw.liquidacion?.tarifa_servicio_cop ?? raw.mutual ?? 0);
    const totalCliente = Number(raw.liquidacion?.cobro_total_cliente_cop ?? honorarioMensajero + tarifaRed);
    const pendienteReportar = Number(raw.liquidacion?.pendiente_reportar_cop ?? tarifaRed);

    const mitadAporte = Math.round(tarifaRed / 2);
    const desgloseOriginal = raw.liquidacion?.desglose_reporte || {};
    const desarrolloCop = Number(desgloseOriginal.desarrollo_mantenimiento_cop ?? mitadAporte);
    const arcaComunCop = Number(desgloseOriginal.arca_comun_cop ?? Math.max(0, tarifaRed - desarrolloCop));

    const latOrig = Number(raw.latOrigen ?? raw.coordsOrigen?.lat ?? 0);
    const lngOrig = Number(raw.lngOrigen ?? raw.coordsOrigen?.lng ?? raw.coordsOrigen?.lon ?? 0);

    const latDest = Number(raw.lat ?? raw.coordsDestino?.lat ?? 0);
    const lngDest = Number(raw.lng ?? raw.coordsDestino?.lng ?? raw.coordsDestino?.lon ?? 0);

    const tieneOrigValido = Math.abs(latOrig) > 0.1 && Math.abs(lngOrig) > 0.1;
    const tieneDestValido = Math.abs(latDest) > 0.1 && Math.abs(lngDest) > 0.1;

    const metodoPagoCanonico = String(
        raw.finanzasExternas?.metodoPagoMensajero || raw.metodoPago || "EFECTIVO_ORIGEN"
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

    const shopperNormalizado = {
        ...(raw.shopper || {}),
        habilitado: esShopperHabilitado,
        tareas: tareasShopper,
        requiereAdelantoMensajero: Boolean(raw.shopper?.requiereAdelantoMensajero),
        topeAdelantoCop: Number(raw.shopper?.topeAdelantoCop || 0)
    };

    return {
        ...raw,
        id: idCanonico,
        _firebaseKey: claveFirebase,
        tokenCierre: raw.tokenCierre || "",
        origenTipo: raw.origenTipo || "PARTICULAR",
        subModalidad,
        shopper: shopperNormalizado,
        metodoPago: metodoPagoCanonico,
        finanzasExternas,
        remitente: raw.remitente || "Cliente Macondo",
        puntoRecogida: raw.puntoRecogida || raw.origen || "Punto de Origen Cali",
        destinatario: raw.destinatario || "Destinatario",
        direccion: raw.direccion || raw.destino || "Cali",
        destino: raw.direccion || raw.destino || "Cali",
        carga: raw.carga || "Paquete Estándar",
        masaTotal: raw.masaTotal || "1.5 kg",
        paradas: raw.paradas || (Array.isArray(raw.puntos) ? raw.puntos.length : 1),
        latOrigen: tieneOrigValido ? latOrig : 0,
        lngOrigen: tieneOrigValido ? lngOrig : 0,
        coordsOrigen: tieneOrigValido ? { lat: latOrig, lng: lngOrig } : null,
        lat: tieneDestValido ? latDest : 0,
        lng: tieneDestValido ? lngDest : 0,
        coordsDestino: tieneDestValido ? { lat: latDest, lng: lngDest } : null,
        liquidacion: {
            ...(raw.liquidacion || {}),
            recargo_shopper_tareas_cop: Number(raw.liquidacion?.recargo_shopper_tareas_cop ?? 0),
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

/**
 * Desdobla un contrato aceptado de la Pool en 2 paradas operativas (Recogida -> Entrega)
 * conservando coordenadas, tareas Shopper y candado de pago por transferencia.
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
        subModalidad: c.subModalidad,
        shopper: c.shopper,
        metodoPago: c.metodoPago,
        finanzasExternas: c.finanzasExternas
    };

    const paradaInicio = {
        id: `${c.id}-INICIO`,
        contratoId: c.id,
        tipoParada: "RECOGIDA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        consecutivoZona: 1,
        secuenciaZona: 1,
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
    };

    const paradaFinal = {
        id: `${c.id}-FINAL`,
        contratoId: c.id,
        tipoParada: "ENTREGA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        consecutivoZona: 2,
        secuenciaZona: 2,
        destinatario: `ENTREGA: ${c.destinatario}`,
        direccion: c.direccion,
        telefono: c.telefonoDestinatario || c.telefono || "N/A",
        carga: `[ENTREGAR] ${c.carga}`,
        lat: destVerificado ? latFinal : 0,
        lng: destVerificado ? lngFinal : 0,
        coordenadasVerificadasCliente: destVerificado,
        estado: "ASIGNADO",
        tokenCierre: c.tokenCierre,
        liquidacion: c.liquidacion,
        ...metadatosOperativos
    };

    return [paradaInicio, paradaFinal];
}