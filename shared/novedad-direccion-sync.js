/**
 * PROTOCOLO MACONDO - NOVEDAD TERRITORIAL, PRE-CÁLCULO DE TARIFA, APROBACIÓN Y RECOMPENSAS
 * Ruta: shared/novedad-direccion-sync.js
 */

export const TIPOS_NOVEDAD = {
    DIRECCION_NO_COINCIDE: {
        label: "La dirección no coincide con el punto",
        recompensa: { tipo: "MINGA", cantidad: 1 }
    },
    DIRECCION_NO_EXISTE: {
        label: "La dirección no existe",
        recompensa: { tipo: "MINGA", cantidad: 2 }
    },
    REMITENTE_NO_ENCONTRADO: {
        label: "No se encuentra al remitente",
        recompensa: { tipo: "HUMANIDAD", cantidad: 1 }
    },
    DESTINATARIO_NO_ENCONTRADO: {
        label: "No se encuentra al destinatario",
        recompensa: { tipo: "HUMANIDAD", cantidad: 1 }
    },
    AJUSTE_PRECISION_PIN: {
        label: "Ajuste fino de esquina / cruce",
        recompensa: { tipo: "NANO", cantidad: 5 }
    }
};

const PISO_BASE_COP = 3000;
const KM_PISO_BASE = 3.0;
const VALOR_KM_COP = 1000;
const REDONDEO_COP = 100;
const SERVICIO_RED_COP = 500;
const PARADA_EXTRA_RUTA_EXPRES_COP = 500;
const PARADAS_INCLUIDAS_SIN_RECARGO = 2; // Opción A: cobra desde la 3ra parada

function redondearA100(valor) {
    return Math.round(Number(valor || 0) / REDONDEO_COP) * REDONDEO_COP;
}

function normalizarClaveContrato(contratoId) {
    const limpio = String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .replace(/^[#_]+/, "")
        .toUpperCase();
    return limpio ? `_${limpio}` : "";
}

function normalizarClaveDireccion(direccion, barrio = "") {
    return `${direccion} ${barrio}`
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

function calcularDistanciaHaversineKm(coordA, coordB) {
    const R = 6371;
    const dLat = ((coordB.lat - coordA.lat) * Math.PI) / 180;
    const dLng = ((coordB.lng - coordA.lng) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((coordA.lat * Math.PI) / 180) *
            Math.cos((coordB.lat * Math.PI) / 180) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c * 1.32).toFixed(1));
}

function extraerCoord(obj) {
    if (!obj) return null;
    const lat = Number(obj.lat);
    const lng = Number(obj.lng ?? obj.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
}

export function calcularNuevaLiquidacion(distanciaKm, liquidacionPrevia = {}) {
    const distSegura = Math.max(0.3, Number(distanciaKm) || 0.3);
    const minutosEstimados = Math.round(distSegura * 2.8 + 6);
    const recargoShopper = Number(
        liquidacionPrevia?.recargo_shopper_tareas_cop ?? liquidacionPrevia?.recargoShopperTareasCop ?? 0
    );

    const numParadas = Math.max(1, Number(liquidacionPrevia?.paradas ?? 1));
    const paradasCobrables = Math.max(0, numParadas - PARADAS_INCLUIDAS_SIN_RECARGO);
    const recargoParadas = Number(
        liquidacionPrevia?.recargo_paradas_cop ?? paradasCobrables * PARADA_EXTRA_RUTA_EXPRES_COP
    );

    const baseCruda =
        distSegura <= KM_PISO_BASE
            ? PISO_BASE_COP
            : PISO_BASE_COP + (distSegura - KM_PISO_BASE) * VALOR_KM_COP;
    const honorarioDistancia = redondearA100(baseCruda);
    const honorarioCop = redondearA100(honorarioDistancia + recargoShopper + recargoParadas);

    const servicioRedCop = Number(
        liquidacionPrevia?.tarifa_servicio_cop ?? liquidacionPrevia?.tarifaServicioCop ?? SERVICIO_RED_COP
    );
    const cobroTotalCop = honorarioCop + servicioRedCop;

    return {
        ...liquidacionPrevia,
        distancia_km: Number(distSegura.toFixed(1)),
        minutos_estimados: minutosEstimados,
        paradas: numParadas,
        recargo_paradas_cop: recargoParadas,
        recargo_shopper_tareas_cop: recargoShopper,
        honorario_mensajero_cop: honorarioCop,
        tarifa_servicio_cop: servicioRedCop,
        cobro_total_cliente_cop: cobroTotalCop,
        recalculadoPorNovedad: true,
        fechaRecalculo: new Date().toISOString()
    };
}

export async function reportarNovedadTerritorial({
    firebaseDbUrl,
    contratoId,
    faseActual,
    tipoNovedad,
    puntoAfectado = "DESTINO",
    destinatarioNotificacion = "AMBOS",
    nota = "",
    mensajeroId = "",
    coordsPropuestas = null
}) {
    const clave = normalizarClaveContrato(contratoId);
    const meta = TIPOS_NOVEDAD[tipoNovedad];
    if (!clave || !meta) throw new Error("Contrato o tipo de novedad inválido");

    let pedidoActual = {};
    try {
        const resp = await fetch(`${firebaseDbUrl}/transito_pedidos/${clave}.json`, { cache: "no-store" });
        if (resp.ok) pedidoActual = (await resp.json()) || {};
    } catch {
        pedidoActual = {};
    }

    const liquidacionAnterior = pedidoActual.liquidacion || null;
    let liquidacionPropuesta = null;
    const punto = puntoAfectado === "ORIGEN" ? "ORIGEN" : "DESTINO";
    const coordNueva = extraerCoord(coordsPropuestas);

    if (coordNueva) {
        const coordOrigen =
            punto === "ORIGEN"
                ? coordNueva
                : extraerCoord(pedidoActual.coordsOrigen) ||
                  extraerCoord({ lat: pedidoActual.latOrigen, lng: pedidoActual.lngOrigen });

        const coordDestino =
            punto === "DESTINO"
                ? coordNueva
                : extraerCoord(pedidoActual.coordsDestino) ||
                  extraerCoord({ lat: pedidoActual.lat, lng: pedidoActual.lng });

        if (coordOrigen && coordDestino) {
            const distKm = calcularDistanciaHaversineKm(coordOrigen, coordDestino);
            liquidacionPropuesta = calcularNuevaLiquidacion(distKm, {
                ...(liquidacionAnterior || {}),
                paradas: Number(pedidoActual.paradas ?? liquidacionAnterior?.paradas ?? 1)
            });
        }
    }

    const ahora = Date.now();
    const novedad = {
        estado: "PENDIENTE_APROBACION",
        tipo: tipoNovedad,
        motivo: meta.label,
        faseReportada: faseActual || "DESCONOCIDA",
        puntoAfectado: punto,
        notificarA: destinatarioNotificacion,
        nota: String(nota).trim(),
        mensajeroId,
        coordsPropuestas,
        liquidacionAnterior,
        liquidacionPropuesta,
        recompensaSugerida: meta.recompensa,
        creadoMs: ahora
    };

    await Promise.all([
        fetch(`${firebaseDbUrl}/transito_pedidos/${clave}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                novedadTerritorial: novedad,
                ultimaActualizacion: new Date(ahora).toISOString()
            })
        }),
        fetch(`${firebaseDbUrl}/notificaciones_pedidos/${clave}/novedadTerritorial.json`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(novedad)
        })
    ]);

    return novedad;
}

export async function aprobarNovedadYRecompensar({
    firebaseDbUrl,
    contratoId,
    novedadActual,
    nuevaDireccion,
    barrio = "",
    nuevasCoords,
    nuevoTrayecto = null,
    aprobadoPor = "CLIENTE"
}) {
    const clave = normalizarClaveContrato(contratoId);
    if (!clave || !nuevasCoords || !Number.isFinite(nuevasCoords.lat) || !Number.isFinite(nuevasCoords.lng)) {
        throw new Error("Coordenadas inválidas para aprobar la novedad");
    }

    const ahoraIso = new Date().toISOString();
    const punto = novedadActual?.puntoAfectado === "ORIGEN" ? "ORIGEN" : "DESTINO";
    const recompensa = novedadActual?.recompensaSugerida || TIPOS_NOVEDAD.AJUSTE_PRECISION_PIN.recompensa;

    let pedidoActual = {};
    try {
        const resp = await fetch(`${firebaseDbUrl}/transito_pedidos/${clave}.json`, { cache: "no-store" });
        if (resp.ok) pedidoActual = (await resp.json()) || {};
    } catch {
        pedidoActual = {};
    }

    const liquidacionPrevia = pedidoActual.liquidacion || {};
    let liquidacionFinal = liquidacionPrevia;

    if (nuevoTrayecto) {
        liquidacionFinal = {
            ...liquidacionPrevia,
            distancia_km: nuevoTrayecto.distanciaKm,
            honorario_mensajero_cop: nuevoTrayecto.honorarioCop,
            cobro_total_cliente_cop: nuevoTrayecto.cobroTotalCop,
            recalculadoPorNovedad: true,
            fechaRecalculo: ahoraIso
        };
    } else if (novedadActual?.liquidacionPropuesta) {
        liquidacionFinal = {
            ...liquidacionPrevia,
            ...novedadActual.liquidacionPropuesta,
            recalculadoPorNovedad: true,
            fechaRecalculo: ahoraIso
        };
    } else {
        const coordOrigen =
            punto === "ORIGEN"
                ? { lat: nuevasCoords.lat, lng: nuevasCoords.lng }
                : extraerCoord(pedidoActual.coordsOrigen) ||
                  extraerCoord({ lat: pedidoActual.latOrigen, lng: pedidoActual.lngOrigen });

        const coordDestino =
            punto === "DESTINO"
                ? { lat: nuevasCoords.lat, lng: nuevasCoords.lng }
                : extraerCoord(pedidoActual.coordsDestino) ||
                  extraerCoord({ lat: pedidoActual.lat, lng: pedidoActual.lng });

        if (coordOrigen && coordDestino) {
            const distKm = calcularDistanciaHaversineKm(coordOrigen, coordDestino);
            liquidacionFinal = calcularNuevaLiquidacion(distKm, {
                ...liquidacionPrevia,
                paradas: Number(pedidoActual.paradas ?? liquidacionPrevia?.paradas ?? 1)
            });
        }
    }

    const novedadAprobada = {
        ...novedadActual,
        estado: "APROBADO",
        aprobadoPor,
        aprobadoMs: Date.now(),
        nuevaDireccion,
        nuevasCoords,
        liquidacionFinal,
        recompensaAcreditada: recompensa
    };

    const patchPedido = {
        ultimaActualizacion: ahoraIso,
        novedadTerritorial: novedadAprobada,
        liquidacion: liquidacionFinal
    };

    if (punto === "ORIGEN") {
        patchPedido.puntoRecogida = nuevaDireccion;
        patchPedido.coordsOrigen = { lat: nuevasCoords.lat, lng: nuevasCoords.lng };
        patchPedido.latOrigen = nuevasCoords.lat;
        patchPedido.lngOrigen = nuevasCoords.lng;
    } else {
        patchPedido.direccion = nuevaDireccion;
        patchPedido.coordsDestino = { lat: nuevasCoords.lat, lng: nuevasCoords.lng };
        patchPedido.lat = nuevasCoords.lat;
        patchPedido.lng = nuevasCoords.lng;
    }

    const claveDir = normalizarClaveDireccion(nuevaDireccion, barrio);
    const registroTerritorial = {
        direccion_std: nuevaDireccion,
        barrio,
        lat: Number(nuevasCoords.lat.toFixed(6)),
        lng: Number(nuevasCoords.lng.toFixed(6)),
        fuente: "CORRECCION_CAMPO_APROBADA",
        actualizado_en: ahoraIso
    };

    const peticiones = [
        fetch(`${firebaseDbUrl}/transito_pedidos/${clave}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patchPedido)
        }),
        fetch(`${firebaseDbUrl}/notificaciones_pedidos/${clave}/novedadTerritorial/estado.json`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify("APROBADO")
        }),
        fetch(`${firebaseDbUrl}/mapa_territorial/direcciones/${claveDir}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(registroTerritorial)
        })
    ];

    if (novedadActual?.mensajeroId) {
        const claveRecompensa = `${clave}_${Date.now()}`;
        peticiones.push(
            fetch(`${firebaseDbUrl}/recompensas_territoriales/${novedadActual.mensajeroId}/${claveRecompensa}.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contratoId,
                    tipo: recompensa.tipo,
                    cantidad: recompensa.cantidad,
                    motivo: novedadActual.motivo,
                    timestamp: Date.now()
                })
            })
        );
    }

    await Promise.all(peticiones);
    return { ok: true, recompensa, patchPedido, liquidacion: liquidacionFinal };
}