/**
 * PROTOCOLO MACONDO - ESPECIALIDAD: FUSIONADOR DE PARADAS
 * Ubicación: pwa-mensajero/modulos/importer/fusionador.js
 * Función: Deduplica por SSC real sin sobrescribir estados operativos ni GPS y persiste en IndexedDB.
 */

import { guardarRutaZonificada, obtenerParadasGuardadas } from "../mensajero-persistencia.js";
import { normalizarParadaTirilla } from "./normalizador.js";

const TOKENS_SIN_SSC = new Set(["", "N/A", "NA", "S/N", "SN", "SIN_SSC", "NULL", "UNDEFINED"]);

function esSscDeduplicable(ssc) {
    const val = String(ssc ?? "").trim().toUpperCase();
    if (!val || TOKENS_SIN_SSC.has(val)) return false;
    if (/^PNT-/i.test(val)) return false;
    return true;
}

function combinarParadaConservandoEstado(existente, nueva) {
    const tieneGpsNuevo = Number(nueva.lat) && Number(nueva.lng);
    const tieneGpsPrevio = Number(existente.lat) && Number(existente.lng);

    const latFinal = tieneGpsNuevo ? Number(nueva.lat) : tieneGpsPrevio ? Number(existente.lat) : null;
    const lngFinal = tieneGpsNuevo ? Number(nueva.lng) : tieneGpsPrevio ? Number(existente.lng) : null;

    const zonaNuevaEsGenerica = !nueva.zona || nueva.zona === "GENERAL";
    const zonaFinal = zonaNuevaEsGenerica && existente.zona ? existente.zona : nueva.zona;
    const zonaKeyFinal = zonaNuevaEsGenerica && existente.zonaKey ? existente.zonaKey : nueva.zonaKey;
    const nombreZonaFinal = zonaNuevaEsGenerica && existente.nombreZona ? existente.nombreZona : nueva.nombreZona;

    const estadoPrevio = String(existente.estado || "").toUpperCase();
    const preservarEstadoOperativo = estadoPrevio && estadoPrevio !== "ASIGNADO" && estadoPrevio !== "PENDIENTE";

    return {
        ...existente,
        ...nueva,
        id: existente.id || nueva.id,
        destinatario:
            nueva.destinatario && !/^Cliente \d+$/i.test(nueva.destinatario)
                ? nueva.destinatario
                : existente.destinatario,
        cliente:
            nueva.cliente && !/^Cliente \d+$/i.test(nueva.cliente)
                ? nueva.cliente
                : existente.cliente,
        nombre_cliente:
            nueva.nombre_cliente && !/^Cliente \d+$/i.test(nueva.nombre_cliente)
                ? nueva.nombre_cliente
                : existente.nombre_cliente,
        direccion:
            nueva.direccion && nueva.direccion !== "Dirección no especificada"
                ? nueva.direccion
                : existente.direccion,
        dir:
            nueva.dir && nueva.dir !== "Dirección no especificada"
                ? nueva.dir
                : existente.dir,
        telefono:
            nueva.telefono && nueva.telefono !== "3000000000"
                ? nueva.telefono
                : existente.telefono,
        tel:
            nueva.tel && nueva.tel !== "3000000000"
                ? nueva.tel
                : existente.tel,
        lat: latFinal,
        lng: lngFinal,
        latitud: latFinal,
        longitud: lngFinal,
        coordenadas: latFinal && lngFinal ? { lat: latFinal, lng: lngFinal } : existente.coordenadas || null,
        zona: zonaFinal,
        zonaCanonica: zonaFinal,
        zonaKey: zonaKeyFinal,
        nombreZona: nombreZonaFinal,
        zonaNombre: nombreZonaFinal,
        estado: preservarEstadoOperativo ? existente.estado : nueva.estado,
        status: preservarEstadoOperativo ? existente.status : nueva.status,
        causal: preservarEstadoOperativo ? existente.causal : nueva.causal,
        consecutivoZona: existente.consecutivoZona || nueva.consecutivoZona,
        secuenciaZona: existente.secuenciaZona || nueva.secuenciaZona,
        secuencia: existente.secuencia || nueva.secuencia,
        orden: existente.orden || nueva.orden,
        registroOperaciones: {
            ...(existente.registroOperaciones || {}),
            ...(nueva.registroOperaciones || {})
        },
        created_at: existente.created_at || nueva.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
    };
}

/**
 * Fusiona las nuevas paradas con la base existente deduplicando por SSC real.
 *
 * @param {Array<Object>} nuevasParadasRaw
 * @returns {Promise<Array<Object>>} Lista acumulada unificada.
 */
export async function fusionarYGuardarParadas(nuevasParadasRaw) {
    console.log(">>> [IMPORTER_MERGE]: Leyendo paradas existentes en almacenamiento local...");
    const paradasExistentes = (await obtenerParadasGuardadas()) || [];

    const nuevasNormalizadas = (Array.isArray(nuevasParadasRaw) ? nuevasParadasRaw : [])
        .map((p, idx) => normalizarParadaTirilla(p, paradasExistentes.length + idx))
        .filter(Boolean);

    const listaFusionada = [...paradasExistentes];

    nuevasNormalizadas.forEach((nueva) => {
        const sscNuevo = String(nueva.ssc || "").trim();
        const puedeDeduplicar = esSscDeduplicable(sscNuevo);

        const existeIndice = puedeDeduplicar
            ? listaFusionada.findIndex(
                  (p) => esSscDeduplicable(p.ssc) && String(p.ssc).trim().toUpperCase() === sscNuevo.toUpperCase()
              )
            : -1;

        if (existeIndice !== -1) {
            console.log(`🔄 [IMPORTER_MERGE_UPDATE]: Actualizando parada existente SSC: ${sscNuevo}`);
            listaFusionada[existeIndice] = combinarParadaConservandoEstado(listaFusionada[existeIndice], nueva);
        } else {
            console.log(`➕ [IMPORTER_MERGE_ADD]: Agregando nueva parada acumulada ID: ${nueva.id} (SSC: ${sscNuevo})`);
            listaFusionada.push(nueva);
        }
    });

    const listaReindexada = listaFusionada.map((parada, idxGlobal) => ({
        ...parada,
        secuencia: idxGlobal + 1,
        orden: idxGlobal + 1
    }));

    console.log(`>>> [IMPORTER_PERSIST]: Guardando un total de ${listaReindexada.length} parada(s) acumuladas en IndexedDB.`);
    await guardarRutaZonificada(listaReindexada);

    if (typeof window !== "undefined") {
        window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaReindexada);
        window.paradasMemoriaLocal = structuredClone(listaReindexada);
        window.paradasRutaActiva = structuredClone(listaReindexada);
    }

    return listaReindexada;
}