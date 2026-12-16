/**
 * PROTOCOLO MACONDO - SINCRONIZACIÓN DE POOL, TRÁNSITO, CUSTODIA Y CIERRE EN FIREBASE
 * Ubicación: pwa-mensajero/modulos/persistencia/pool-transito-sync.js
 */

import {
    leerColeccionFirebase,
    leerRegistroFirebase,
    guardarRegistroFirebase,
    actualizarRegistroFirebase,
    eliminarRegistroFirebase
} from "../firebase-pool-config.js";
import {
    normalizarIdContratoBase,
    buscarContratoEnDiccionario,
    obtenerIdentidadCustodioActivo,
    normalizarContratoMacondo,
    convertirContratoAParadasRuta
} from "./contrato-normalizador.js";
import {
    guardarRutaZonificada,
    obtenerParadasGuardadas
} from "./ruta-local-store.js";
import {
    obtenerClaveContratoFirebase,
    obtenerGpsMensajeroActual,
    anclarPosicionGpsDeCierre,
    validarGeocercaYNotificarPresencia
} from "./geocerca-presencia-sync.js";
import {
    leerDiccionarioLocalSeguro,
    guardarDiccionarioLocalSeguro,
    actualizarBadgesEstadoPool,
    renderizarListaPoolDOM,
    renderizarListaTransitoDOM,
    renderizarListaFinalizadosDOM
} from "./pool-transito-render.js";
import {
    ejecutarCierreContratoUnificado,
    buscarContratoEnTransitoLocal,
    refrescarSuperficiesPostCierre
} from "./contrato-liquidacion-service.js";
import {
    esPedidoConChecklistShopper,
    obtenerTareasShopperNormalizadas,
    resumirChecklistShopper,
    sincronizarReporteShopperConCliente
} from "../rutas/shopper-checklist-origen.js";

const NODO_POOL = "pool_pedidos";
const NODO_TRANSITO = "transito_pedidos";
const NODO_FINALIZADOS = "finalizados_pedidos";

const CLAVE_POOL_LOCAL = "MACONDO_POOL";
const CLAVE_TRANSITO_LOCAL = "MACONDO_TRANSITO_LOCAL";
const CLAVE_FINALIZADOS_LOCAL = "MACONDO_FINALIZADOS_LOCAL";

export { validarGeocercaYNotificarPresencia };

export async function sincronizarYRenderizarPool() {
    const contenedor = document.getElementById("pool-pedidos-dinamico");
    if (!contenedor) return;

    const btnActualizar = document.getElementById("btn-actualizar-pool");
    if (btnActualizar) btnActualizar.disabled = true;

    let poolRaw = {};
    let sincronizadoEnVivo = false;
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;

    try {
        if (estaOnline) {
            try {
                poolRaw = await leerColeccionFirebase(NODO_POOL);
                guardarDiccionarioLocalSeguro(CLAVE_POOL_LOCAL, poolRaw);
                sincronizadoEnVivo = true;
            } catch (error) {
                console.warn(">>> [RED_FIREBASE]: Nube inaccesible. Conmutando a buffer LocalStorage.", error);
                poolRaw = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
            }
        } else {
            poolRaw = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
        }

        const gpsMensajero = await obtenerGpsMensajeroActual();
        const entradas = Object.entries(poolRaw || {});
        const candidatos = entradas
            .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
            .filter((lote) => lote && (lote.estado === "POOL_DISPONIBLE" || !lote.estado));

        let disponibles = [];

        if (typeof window.filtrarPedidosVisiblesEnRadar === "function") {
            const evaluados = await window.filtrarPedidosVisiblesEnRadar(candidatos, gpsMensajero);
            disponibles = evaluados.map((ev) => ({
                ...ev.pedido,
                _radarMeta: ev
            }));
        } else {
            disponibles = candidatos.sort(
                (a, b) => new Date(b.fechaCreacion || 0) - new Date(a.fechaCreacion || 0)
            );
        }

        actualizarBadgesEstadoPool(sincronizadoEnVivo, disponibles.length);
        renderizarListaPoolDOM(contenedor, disponibles);
    } finally {
        if (btnActualizar) btnActualizar.disabled = false;
    }
}

export async function inyectarContratoEnRutaActiva(contratoEnTransito) {
    const nuevasParadas = convertirContratoAParadasRuta(contratoEnTransito);
    const actuales = await obtenerParadasGuardadas();
    const baseId = normalizarIdContratoBase(contratoEnTransito.id);

    const filtradas = actuales.filter((p) => normalizarIdContratoBase(p.contratoId || p.id) !== baseId);
    const rutaActualizada = [...filtradas, ...nuevasParadas].map((item, idx) => ({
        ...item,
        consecutivoZona: idx + 1,
        secuenciaZona: idx + 1
    }));

    await guardarRutaZonificada(rutaActualizada);

    if (typeof window.hidratarCoordenadasRutaActiva === "function") {
        await window.hidratarCoordenadasRutaActiva();
    }
    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI();
    }
    if (typeof window.renderizarParadasZonificadasUI === "function") {
        await window.renderizarParadasZonificadasUI();
    }
    if (typeof window.enfocarRecorridoContratoEnMapa === "function") {
        await window.enfocarRecorridoContratoEnMapa();
    }

    return rutaActualizada;
}

export async function procesarCustodiaPorId(idLote) {
    const poolLocal = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
    let hallado = buscarContratoEnDiccionario(poolLocal, idLote);

    if (!hallado && navigator.onLine) {
        const claveFirebase = obtenerClaveContratoFirebase(idLote);
        const remoto = claveFirebase ? await leerRegistroFirebase(NODO_POOL, claveFirebase).catch(() => null) : null;
        if (remoto && typeof remoto === "object") {
            hallado = { clave: claveFirebase, contrato: remoto };
        }
    }

    if (!hallado) {
        console.warn(`⚠️ [CUSTODIA]: Lote ${idLote} no encontrado en caché local ni nube.`);
        return false;
    }

    const normalizado = normalizarContratoMacondo(hallado.contrato, hallado.clave);
    return await procesarCustodiaEnServidor(normalizado.id, normalizado);
}

export async function procesarCustodiaEnServidor(idLote, loteObjeto) {
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    const normalizado = normalizarContratoMacondo(loteObjeto, idLote);
    const claveFirebase = obtenerClaveContratoFirebase(normalizado.id);
    const custodio = obtenerIdentidadCustodioActivo();

    if (estaOnline) {
        try {
            const enPoolRemoto = await leerRegistroFirebase(NODO_POOL, claveFirebase);
            if (!enPoolRemoto) {
                console.warn(`⚠️ [CUSTODIA_CONFLICTO]: El contrato ${normalizado.id} ya no está disponible en /pool_pedidos.`);
                alert(`⚠️ El pedido ${normalizado.id} acaba de ser tomado por otro compañero de la red.`);
                await sincronizarYRenderizarPool();
                return false;
            }
        } catch (errCheck) {
            console.warn("⚠️ [CUSTODIA_CHECK]: No se pudo verificar disponibilidad previa en nube, continuando Local-First:", errCheck);
        }
    }

    const loteEnTransito = {
        ...normalizado,
        estado: "TRANSITO",
        transportador: custodio.etiqueta,
        transportadorNombre: custodio.nombre,
        transportadorCodigo: custodio.codigo,
        fechaTransito: new Date().toISOString()
    };

    const poolLocal = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
    delete poolLocal[claveFirebase];
    delete poolLocal[normalizado.id];
    guardarDiccionarioLocalSeguro(CLAVE_POOL_LOCAL, poolLocal);

    const transitoLocal = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
    transitoLocal[claveFirebase] = loteEnTransito;
    guardarDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL, transitoLocal);

    if (!estaOnline) {
        console.log(`📴 [OFFLINE_CUSTODY]: Contrato ${normalizado.id} asignado en modo offline por ${custodio.etiqueta}.`);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    }

    // Secuencia segura: primero asegurar registro en /transito_pedidos antes de borrar de /pool_pedidos
    try {
        await guardarRegistroFirebase(NODO_TRANSITO, claveFirebase, loteEnTransito);
        await eliminarRegistroFirebase(NODO_POOL, claveFirebase);

        console.log(`>>> [FIREBASE_IO]: Contrato ${normalizado.id} migrado de Pool a Tránsito por ${custodio.etiqueta}.`);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    } catch (e) {
        console.error(">>> [FIREBASE_WRITE_ERROR]: Falló sincronización en nube. Conservado localmente.", e);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return false;
    }
}

export async function alternarTareaShopperEnParada(idParada, indiceTarea, completada) {
    const ruta = await obtenerParadasGuardadas();
    const idBuscado = String(idParada || "").trim().replace(/^#+/, "");
    const idx = ruta.findIndex(
        (p) => String(p.id || p.ssc || "").trim().replace(/^#+/, "") === idBuscado
    );
    if (idx === -1) return false;

    const parada = ruta[idx];
    const tareas = obtenerTareasShopperNormalizadas(parada);
    if (!tareas[indiceTarea]) return false;

    const nuevoEstado = Boolean(completada) ? "COMPLETADO" : "PENDIENTE";
    tareas[indiceTarea] = {
        ...tareas[indiceTarea],
        completada: Boolean(completada),
        estadoItem: nuevoEstado
    };

    const resumen = resumirChecklistShopper(tareas);
    const contratoBaseId = normalizarIdContratoBase(parada.contratoId || parada.id);
    const ahoraIso = new Date().toISOString();

    const shopperActualizado = {
        ...(parada.shopper || {}),
        habilitado: true,
        tareas,
        resumenOrigen: resumen,
        ultimaActualizacionOrigen: ahoraIso
    };

    const rutaActualizada = ruta.map((item) => {
        if (normalizarIdContratoBase(item.contratoId || item.id) !== contratoBaseId) return item;
        return {
            ...item,
            subModalidad: "SHOPPER_TAREAS",
            shopper: shopperActualizado,
            ultimaActualizacion: ahoraIso
        };
    });

    await guardarRutaZonificada(rutaActualizada);
    window.__CACHE_PARADAS_MACONDO__ = rutaActualizada;

    await sincronizarReporteShopperConCliente(parada.contratoId || parada.id, false);
    document.dispatchEvent(new CustomEvent("macondo:ruta-actualizada"));
    return true;
}

export async function actualizarEstadoPedido(idPedido, nuevoEstado, metadataExtra = {}) {
    const ruta = await obtenerParadasGuardadas();
    const idBuscado = String(idPedido || "").trim().replace(/^#+/, "");
    const index = ruta.findIndex(
        (p) => String(p.id || p.ssc || "").trim().replace(/^#+/, "") === idBuscado
    );
    if (index === -1) return ruta;

    const parada = ruta[index];
    const estadoUpper = String(nuevoEstado).toUpperCase();
    const ahoraIso = new Date().toISOString();
    const contratoBaseId = normalizarIdContratoBase(parada.contratoId || parada.id);
    const claveFirebase = obtenerClaveContratoFirebase(contratoBaseId);
    const esContratoPool = Boolean(parada.contratoId) || /^(SOL|MAC|CTR)-/i.test(contratoBaseId);

    // Guardia Shopper en Origen: impide cerrar RECOGIDA mientras existan artículos sin auditar
    if (
        esContratoPool &&
        estadoUpper === "FINALIZADO" &&
        String(parada.tipoParada || "").toUpperCase() === "RECOGIDA" &&
        esPedidoConChecklistShopper(parada)
    ) {
        const tareas = obtenerTareasShopperNormalizadas(parada);
        const resumen = resumirChecklistShopper(tareas);
        if (!resumen.todoRevisado) {
            alert(
                `🛒 CHECKLIST SHOPPER INCOMPLETO:\n\nAún tienes ${resumen.pendientes} artículo(s) sin verificar.\nMarca cada ítem como "✅ Artículo Listo" o "⚠️ Reportar Novedad" para informar al cliente antes de salir del origen.`
            );
            return ruta;
        }
        await sincronizarReporteShopperConCliente(parada.contratoId || parada.id, false);
    }

    if (esContratoPool && estadoUpper === "LLEGADO") {
        const etapa = String(parada.tipoParada || "").toUpperCase() === "RECOGIDA" ? "RECOGIENDO" : "LLEGANDO";
        const checkGeocerca = await validarGeocercaYNotificarPresencia(parada, etapa);
        if (!checkGeocerca?.ok) return ruta;
    }

    parada.estado = estadoUpper;
    parada.status = estadoUpper.toLowerCase();
    parada.causal = estadoUpper;
    parada.ultimaActualizacion = ahoraIso;
    parada.updated_at = ahoraIso;

    if (Object.keys(metadataExtra).length > 0) {
        parada.registroOperaciones = {
            ...(parada.registroOperaciones || {}),
            ...metadataExtra
        };
    }

    if (esContratoPool && estadoUpper === "FINALIZADO" && parada.tipoParada === "ENTREGA") {
        const hallado = buscarContratoEnTransitoLocal(contratoBaseId);
        const resCierre = await ejecutarCierreContratoUnificado({
            contratoCrudo: hallado?.contrato || parada,
            claveOriginal: hallado?.clave || claveFirebase,
            omitirGeocerca: Boolean(metadataExtra?.geocercaValidada),
            callbacksSync: {
                sincronizarTransito: sincronizarYRenderizarTransito,
                sincronizarFinalizados: sincronizarYRenderizarFinalizados
            }
        });
        return resCierre.ok ? resCierre.rutaRestante : ruta;
    }

    await guardarRutaZonificada(ruta);

    if (esContratoPool) {
        try {
            await actualizarRegistroFirebase(NODO_TRANSITO, claveFirebase, {
                estadoOperativoDetalle: `${parada.tipoParada || "PARADA"}_${estadoUpper}`,
                ultimaActualizacion: ahoraIso
            });
        } catch (e) {
            console.warn("⚠️ [SYNC_ETAPA_OFFLINE]: Avance guardado localmente:", e);
        }

        if (estadoUpper === "FINALIZADO" && parada.tipoParada === "RECOGIDA") {
            const paradaEntrega = ruta.find(
                (p) =>
                    normalizarIdContratoBase(p.contratoId || p.id) === contratoBaseId &&
                    p.tipoParada === "ENTREGA" &&
                    p.estado !== "FINALIZADO"
            );
            if (paradaEntrega && typeof window.trazarRutaNavegacionInternaGPS === "function") {
                window.trazarRutaNavegacionInternaGPS(paradaEntrega, true);
            }
        }
    }

    return ruta;
}

export async function sincronizarYRenderizarTransito() {
    const contenedor = document.getElementById("transito-pedidos-dinamico");
    if (!contenedor) return;

    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    let transitoRaw = {};

    try {
        if (estaOnline) {
            try {
                transitoRaw = await leerColeccionFirebase(NODO_TRANSITO);
                guardarDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL, transitoRaw);
            } catch {
                transitoRaw = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
            }
        } else {
            transitoRaw = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
        }

        const lotes = Object.entries(transitoRaw || {})
            .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
            .filter(Boolean);

        renderizarListaTransitoDOM(contenedor, lotes);
    } catch (e) {
        console.error("Fallo leyendo pedidos en tránsito:", e);
    }
}

export async function liquidarEntregaEnAsfalto(idLote, evidenciaPrevalidada = null) {
    const hallado = buscarContratoEnTransitoLocal(idLote);

    if (!hallado) {
        if (!evidenciaPrevalidada) {
            alert(`⚠️ El contrato ${idLote} no se encuentra activo en tránsito.`);
        }
        return false;
    }

    const res = await ejecutarCierreContratoUnificado({
        contratoCrudo: hallado.contrato,
        claveOriginal: hallado.clave,
        evidenciaPrevalidada,
        callbacksSync: {
            sincronizarTransito: sincronizarYRenderizarTransito,
            sincronizarFinalizados: sincronizarYRenderizarFinalizados
        }
    });

    return res.ok;
}

export async function completarRedencionContrato(contratoId, omitirPromptSiPrevalidado = false) {
    const baseId = normalizarIdContratoBase(contratoId);
    const claveFirebase = obtenerClaveContratoFirebase(baseId);
    const hallado = buscarContratoEnTransitoLocal(baseId);

    if (hallado) {
        const evidenciaFallback = omitirPromptSiPrevalidado
            ? {
                  tokenValidado: hallado.contrato?.tokenCierre || "CIERRE_CONSOLA_OPERATIVA",
                  hashSha256: null,
                  fotoBase64: null,
                  gpsEntrega: await obtenerGpsMensajeroActual(),
                  resumenPgp: "Cierre confirmado desde Consola de Pedido Actual"
              }
            : null;

        return await liquidarEntregaEnAsfalto(baseId, evidenciaFallback);
    }

    const gpsCierre = await obtenerGpsMensajeroActual();
    anclarPosicionGpsDeCierre(gpsCierre);

    const paradasActuales = await obtenerParadasGuardadas();
    const paradasRestantes = paradasActuales.filter(
        (p) => normalizarIdContratoBase(p.contratoId || p.id) !== baseId
    );
    await guardarRutaZonificada(paradasRestantes);

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(paradasRestantes);
    window.paradasMemoriaLocal = structuredClone(paradasRestantes);
    window.paradasRutaActiva = structuredClone(paradasRestantes);
    window.pedidosGlobales = structuredClone(paradasRestantes);

    if (claveFirebase) {
        await eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase).catch(() => null);
    }

    await refrescarSuperficiesPostCierre({
        sincronizarTransito: sincronizarYRenderizarTransito,
        sincronizarFinalizados: sincronizarYRenderizarFinalizados
    });
    return true;
}

export async function sincronizarYRenderizarFinalizados(filtroTexto = "") {
    const contenedor = document.getElementById("finalizados-pedidos-dinamico");
    if (!contenedor) return;

    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    let finalizadosRaw = {};

    if (estaOnline) {
        try {
            finalizadosRaw = await leerColeccionFirebase(NODO_FINALIZADOS);
            guardarDiccionarioLocalSeguro(CLAVE_FINALIZADOS_LOCAL, finalizadosRaw);
        } catch (error) {
            console.warn(">>> [FIREBASE_WARN]: Sin red para finalizados. Usando caché local:", error);
            finalizadosRaw = leerDiccionarioLocalSeguro(CLAVE_FINALIZADOS_LOCAL);
        }
    } else {
        finalizadosRaw = leerDiccionarioLocalSeguro(CLAVE_FINALIZADOS_LOCAL);
    }

    const todos = Object.entries(finalizadosRaw || {})
        .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
        .filter(Boolean)
        .sort((a, b) => new Date(b.fechaFinalizacion || 0) - new Date(a.fechaFinalizacion || 0));

    renderizarListaFinalizadosDOM(contenedor, todos, filtroTexto);
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        validarGeocercaYNotificarPresencia,
        sincronizarYRenderizarPool,
        inyectarContratoEnRutaActiva,
        procesarCustodiaPorId,
        procesarCustodiaEnServidor,
        alternarTareaShopperEnParada,
        actualizarEstadoPedido,
        sincronizarYRenderizarTransito,
        liquidarEntregaEnAsfalto,
        completarRedencionContrato,
        sincronizarYRenderizarFinalizados
    });
}