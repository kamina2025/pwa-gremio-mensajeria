/**
 * PROTOCOLO MACONDO - NORMALIZADOR DE RUTAS, PAYLOADS Y ORDENAMIENTO
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-normalizador.js
 */

import { guardarRutaZonificada, obtenerParadasGuardadas } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";

const VALORES_ID_INVALIDOS = new Set(["", "N/A", "NA", "SIN_SSC", "SIN_SCC", "NULL", "UNDEFINED", "NONE"]);

function limpiarTokenId(valor) {
    if (valor === null || valor === undefined) return "";
    const limpio = String(valor).replace(/^(?:#|PNT-)+/i, "").trim();
    return VALORES_ID_INVALIDOS.has(limpio.toUpperCase()) ? "" : limpio;
}

export function normalizarClaveZona(zonaRaw) {
    if (!zonaRaw || typeof zonaRaw !== "string") return "GENERAL";
    const limpia = zonaRaw
        .trim()
        .toLowerCase()
        .replace(/^zona[_\s-]*/i, "")
        .replace(/[\s_]+/g, "-");
    return limpia ? limpia.toUpperCase() : "GENERAL";
}

export function obtenerIdUnicoParada(p) {
    if (!p) return "";
    if (typeof p === "string" || typeof p === "number") return limpiarTokenId(p);

    return (
        limpiarTokenId(p.ssc) ||
        limpiarTokenId(p.scc) ||
        limpiarTokenId(p.id) ||
        limpiarTokenId(p.idParada) ||
        limpiarTokenId(p.id_parada) ||
        ""
    );
}

export function ordenarParadasPorSecuencia(paradas) {
    if (!Array.isArray(paradas) || paradas.length === 0) return [];

    return [...paradas].sort((a, b) => {
        const seqA = parseInt(a.secuencia ?? a.orden ?? a.consecutivoZona ?? a.secuenciaZona ?? 0, 10);
        const seqB = parseInt(b.secuencia ?? b.orden ?? b.consecutivoZona ?? b.secuenciaZona ?? 0, 10);
        return seqA - seqB;
    });
}

/**
 * Recalcula consecutivos internos por zona (1..N) y secuencias globales únicas (1..M)
 * evitando colisiones entre zonas distintas.
 * @param {Array<Object>} listaParadas
 * @returns {Array<Object>}
 */
export function recalcularSecuenciasGlobales(listaParadas) {
    if (!Array.isArray(listaParadas)) return [];
    const TAMANO_CLUSTER = 4;
    const contadoresPorZona = new Map();

    return listaParadas.map((p, idxGlobal) => {
        const zonaCanon = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p));
        const consecZona = (contadoresPorZona.get(zonaCanon) || 0) + 1;
        contadoresPorZona.set(zonaCanon, consecZona);

        const seqGlobal = idxGlobal + 1;
        return {
            ...p,
            zona: zonaCanon,
            zonaCanonica: zonaCanon,
            consecutivoZona: consecZona,
            secuenciaZona: consecZona,
            secuencia: seqGlobal,
            orden: seqGlobal,
            grupoId: `GRUPO-${Math.ceil(consecZona / TAMANO_CLUSTER).toString().padStart(2, "0")}`
        };
    });
}

export function normalizarYOrdenarColeccionParadas(listaParadasRaw) {
    if (!Array.isArray(listaParadasRaw)) return [];

    const idsUsados = new Set();

    const paradasNormalizadas = listaParadasRaw
        .filter((p) => p && typeof p === "object")
        .map((p, idx) => {
            const secuenciaCalculada = parseInt(
                p.secuencia ?? p.orden ?? p.consecutivoZona ?? p.secuenciaZona ?? idx + 1,
                10
            );
            const claveCanonica = estandarizarZonaCanonica(
                obtenerZonaParadaCanonica(p) || p.zonaKey || p.nombreZona || p.zona || p.zonaNombre
            );

            let idLimpio = obtenerIdUnicoParada(p) || `PNT-${Date.now().toString(36)}-${idx + 1}`;
            if (idsUsados.has(idLimpio)) {
                idLimpio = `${idLimpio}-${idx + 1}`;
            }
            idsUsados.add(idLimpio);

            const nombreCliente = p.destinatario || p.cliente || p.nombre_cliente || p.nombre || "CLIENTE N/A";
            const direccionTexto = p.direccion || p.dir || p.direccion_entrega || "SIN DIRECCIÓN";
            const telefonoTexto = p.telefono || p.tel || p.celular || "N/A";
            const cuotaValor = p.cuotaModeradora || p.copago || p.cuota || "";
            const notasTexto = p.observaciones || p.notas || "";

            const estadoBruto = p.estado || p.status || p.causal || "PENDIENTE";
            const estadoUpper = String(estadoBruto).toUpperCase();
            const statusLower = String(estadoBruto).toLowerCase();

            const rawLat = p.lat ?? p.latitud ?? p.coordenadas?.lat;
            const rawLng = p.lng ?? p.longitud ?? p.coordenadas?.lng;
            const latNum = rawLat !== null && rawLat !== undefined && rawLat !== "" ? parseFloat(rawLat) : NaN;
            const lngNum = rawLng !== null && rawLng !== undefined && rawLng !== "" ? parseFloat(rawLng) : NaN;
            const coordsValidas = !isNaN(latNum) && !isNaN(lngNum) && latNum !== 0 && lngNum !== 0;

            return {
                ...p,
                id: idLimpio,
                ssc: limpiarTokenId(p.ssc) || idLimpio,
                scc: limpiarTokenId(p.scc) || idLimpio,
                destinatario: nombreCliente,
                cliente: nombreCliente,
                nombre_cliente: nombreCliente,
                direccion: direccionTexto,
                dir: direccionTexto,
                telefono: telefonoTexto,
                tel: telefonoTexto,
                cuotaModeradora: cuotaValor,
                copago: cuotaValor,
                observaciones: notasTexto,
                notas: notasTexto,
                lat: coordsValidas ? latNum : null,
                lng: coordsValidas ? lngNum : null,
                latitud: coordsValidas ? latNum : null,
                longitud: coordsValidas ? lngNum : null,
                zona: claveCanonica,
                zonaCanonica: claveCanonica,
                zonaKey: normalizarClaveZona(claveCanonica),
                nombreZona: `ZONA ${claveCanonica}`,
                zonaNombre: `ZONA ${claveCanonica}`,
                consecutivoZona: parseInt(p.consecutivoZona || secuenciaCalculada, 10),
                secuenciaZona: parseInt(p.secuenciaZona || secuenciaCalculada, 10),
                secuencia: secuenciaCalculada,
                orden: secuenciaCalculada,
                estado: estadoUpper,
                causal: estadoUpper,
                status: statusLower,
                registroOperaciones: p.registroOperaciones || {},
                updated_at: p.updated_at || new Date().toISOString()
            };
        });

    return recalcularSecuenciasGlobales(ordenarParadasPorSecuencia(paradasNormalizadas));
}

export async function procesarPayloadOStorage() {
    let listaPedidos = [];
    let paradasGuardadasLocal = [];

    try {
        paradasGuardadasLocal = (await obtenerParadasGuardadas()) || [];
    } catch (e) {
        console.warn("⚠️ [RUTAS_NORMALIZADOR]: Fallo al consultar IndexedDB local:", e);
    }

    if (Array.isArray(paradasGuardadasLocal) && paradasGuardadasLocal.length > 0) {
        listaPedidos = normalizarYOrdenarColeccionParadas(paradasGuardadasLocal);
    } else {
        const urlParams =
            typeof window !== "undefined" && window.location ? new URLSearchParams(window.location.search) : null;
        const payloadRaw = urlParams ? urlParams.get("payload") : null;

        if (payloadRaw) {
            try {
                const parsed = JSON.parse(decodeURIComponent(payloadRaw));
                listaPedidos = normalizarYOrdenarColeccionParadas(parsed);
                await guardarRutaZonificada(listaPedidos);
            } catch (e) {
                console.error("❌ [PAYLOAD_ERROR]: Error procesando payload URL:", e);
                listaPedidos = [];
            }
        }
    }

    const listaOrdenada = ordenarParadasPorSecuencia(listaPedidos);

    if (typeof window !== "undefined") {
        window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaOrdenada);
        window.paradasMemoriaLocal = structuredClone(listaOrdenada);
        window.paradasRutaActiva = structuredClone(listaOrdenada);
        window.pedidosGlobales = structuredClone(listaOrdenada);
    }

    return listaOrdenada;
}

export async function buscarIndiceActivo(listaPedidosRaw) {
    let listaPedidos = await Promise.resolve(listaPedidosRaw);

    if (!Array.isArray(listaPedidos)) {
        listaPedidos = await obtenerParadasGuardadas();
    }

    if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) {
        return 0;
    }

    const index = listaPedidos.findIndex((p) => {
        if (!p) return false;
        const est = String(p.estado || p.status || p.causal || "").toUpperCase();
        return est !== "FINALIZADO" && est !== "NOVEDAD" && est !== "ENTREGADO" && est !== "CANCELADO";
    });

    return index !== -1 ? index : 0;
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        obtenerIdUnicoParada,
        ordenarParadasPorSecuencia,
        recalcularSecuenciasGlobales,
        normalizarYOrdenarColeccionParadas,
        procesarPayloadOStorage,
        evaluarOrigenDatos: procesarPayloadOStorage,
        normalizarYObtenerParadasActivas: procesarPayloadOStorage,
        normalizarClaveZona,
        buscarIndiceActivo
    });
}