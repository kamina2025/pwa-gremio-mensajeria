/**
 * PROTOCOLO MACONDO - SINCRONIZACIÓN DE POOL, TRÁNSITO, CUSTODIA Y CIERRE EN FIREBASE
 * Ubicación: pwa-mensajero/modulos/persistencia/pool-transito-sync.js
 * Discriminación: Excluye registros tipo RUTA (pausados) en Pool, Custodia y Tránsito.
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
import { guardarRutaZonificada, obtenerParadasGuardadas } from "./ruta-local-store.js";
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

let sincronizacionPoolEnCurso = false;
const pedidosBloqueadosLogueados = new Set();

export { validarGeocercaYNotificarPresencia };

// =============================================================================
// DISCRIMINACIÓN DE RUTAS (BODEGAS / NEGOCIOS - PAUSADO Y POR DESARROLLAR)
// =============================================================================

// Cambiar a false cuando el cierre multi-parada esté listo en pwa-mensajero
const PAUSAR_RUTA_EXPRES_MULTIPARADA = false;

function esServicioRutaNoImplementado(lote) {
    if (!lote || typeof lote !== "object") return false;
    if (lote.esBodega === true) return true;

    const camposTexto = [lote.tipoContrato, lote.tipoServicio, lote.modalidad, lote.subModalidad, lote.categoria, lote.origenTipo]
        .map((v) =>
            String(v || "")
                .trim()
                .toUpperCase()
        )
        .filter(Boolean);

    if (camposTexto.some((t) => t === "BODEGA" || t.includes("CARGA_MASIVA"))) {
        return true;
    }

    if (PAUSAR_RUTA_EXPRES_MULTIPARADA) {
        const extras = Array.isArray(lote.paradasAdicionales) ? lote.paradasAdicionales.length : 0;
        const numParadas = Number(lote.paradas || 0);
        if (
            camposTexto.some((t) => t === "RUTA_EXPRES") ||
            extras > 0 ||
            numParadas > 2 ||
            lote.retornoAlInicio === true
        ) {
            return true;
        }
    }

    const idUpper = String(lote.id || lote.contratoId || "")
        .trim()
        .toUpperCase();
    return /^#?BOD-/.test(idUpper);
}

// =============================================================================
// GUARDA DE MODALIDAD SHOPPER SEGÚN NIVEL WoT (FAIL-CLOSED)
// =============================================================================

function esPedidoShopper(lote) {
    if (!lote || typeof lote !== "object") return false;
    const subMod = String(lote.subModalidad || lote.modalidad || "")
        .trim()
        .toUpperCase();
    const tareas = lote.shopper?.tareas;
    const tieneTareas = Array.isArray(tareas)
        ? tareas.length > 0
        : Boolean(tareas && typeof tareas === "object" && Object.keys(tareas).length > 0);

    return (
        subMod.includes("SHOPPER") ||
        lote.shopper?.habilitado === true ||
        Number(lote.liquidacion?.recargo_shopper_tareas_cop || 0) > 0 ||
        tieneTareas
    );
}

function obtenerEstadoWoTMensajero(codigoMcn = "") {
    const ks = typeof window !== "undefined" ? window.MacondoWoTKeyserver : null;
    if (!ks) return null;

    const codigo = String(codigoMcn || "")
        .trim()
        .toUpperCase();
    try {
        if (typeof ks.evaluarNodoEnGrafo === "function" && codigo) {
            const evaluado = ks.evaluarNodoEnGrafo(codigo);
            if (evaluado) return evaluado;
        }
        if (typeof ks.obtenerEstadoPropioEvaluado === "function") {
            return ks.obtenerEstadoPropioEvaluado();
        }
    } catch (err) {
        console.warn("⚠️ [GUARDA_SHOPPER]: Error evaluando nodo en MacondoWoTKeyserver:", err);
    }
    return null;
}

function registrarBloqueoUnaVez(lote, nivel, motivo, origen) {
    const claveLog = `${lote?.id || "SIN_ID"}:${nivel}:${motivo}`;
    if (!pedidosBloqueadosLogueados.has(claveLog)) {
        pedidosBloqueadosLogueados.add(claveLog);
        console.warn(`⛔ [GUARDA_SHOPPER]: Pedido ${lote?.id || "(sin id)"} bloqueado por ${origen} -> ${motivo}`);
    }
}

function evaluarElegibilidadModalidad(lote, codigoCustodio = "") {
    if (!esPedidoShopper(lote)) {
        return { permitido: true, motivo: "MODALIDAD_ESTANDAR" };
    }

    const guard = typeof window !== "undefined" ? window.MacondoWoTGuard : null;
    if (guard && typeof guard.puedeMensajeroTomarContrato === "function") {
        try {
            const check = guard.puedeMensajeroTomarContrato(lote);
            if (check && check.permitido === false) {
                const estado = obtenerEstadoWoTMensajero(codigoCustodio);
                const nivel = String(estado?.nivelId || "INICIADO")
                    .trim()
                    .toUpperCase();
                const motivo = check.motivo || "BLOQUEADO_WOT_GUARD";
                registrarBloqueoUnaVez(lote, nivel, motivo, "MacondoWoTGuard");
                return { permitido: false, nivel, motivo };
            }
            if (check && check.permitido === true) {
                return {
                    permitido: true,
                    nivel: String(check.rangoActual || "AUTORIZADO")
                        .trim()
                        .toUpperCase(),
                    motivo: "SHOPPER_AUTORIZADO"
                };
            }
        } catch (err) {
            console.warn("⚠️ [GUARDA_SHOPPER]: Error en MacondoWoTGuard.puedeMensajeroTomarContrato:", err);
        }
    }

    const estado = obtenerEstadoWoTMensajero(codigoCustodio);
    const nivel = String(estado?.nivelId || "INICIADO")
        .trim()
        .toUpperCase();
    const tienePermisoShopper = Array.isArray(estado?.permisos) ? estado.permisos.includes("MODO_SHOPPER") : false;

    if (!estado || !tienePermisoShopper) {
        const motivo = estado?.mita?.enMita
            ? `Degradado temporalmente por Mita (${estado.mita.diasRestantes} días restantes).`
            : `Nivel actual (${estado?.etiqueta || nivel}) sin permiso MODO_SHOPPER.`;
        registrarBloqueoUnaVez(lote, nivel, motivo, codigoCustodio || "mensajero");
        return { permitido: false, nivel, motivo };
    }

    return {
        permitido: true,
        nivel,
        motivo: "SHOPPER_AUTORIZADO"
    };
}

// =============================================================================
// POOL, CUSTODIA, TRÁNSITO Y FINALIZADOS
// =============================================================================

export async function sincronizarYRenderizarPool() {
    const contenedor = document.getElementById("pool-pedidos-dinamico");
    if (!contenedor || sincronizacionPoolEnCurso) return;

    sincronizacionPoolEnCurso = true;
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
        const custodio = obtenerIdentidadCustodioActivo();
        const codigoCustodio = String(custodio?.codigo || "")
            .trim()
            .toUpperCase();

        const entradas = Object.entries(poolRaw || {});
        const candidatosBase = entradas
            .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
            .filter(
                (lote) =>
                    lote && !esServicioRutaNoImplementado(lote) && (lote.estado === "POOL_DISPONIBLE" || !lote.estado)
            );

        const candidatosElegibles = [];
        const candidatosBloqueados = [];

        for (const lote of candidatosBase) {
            const evalMod = evaluarElegibilidadModalidad(lote, codigoCustodio);
            if (evalMod.permitido) {
                candidatosElegibles.push(lote);
            } else {
                candidatosBloqueados.push({
                    ...lote,
                    _bloqueoModalidad: evalMod
                });
            }
        }

        let disponibles = [];

        if (typeof window.filtrarPedidosVisiblesEnRadar === "function") {
            const evaluados = await window.filtrarPedidosVisiblesEnRadar(candidatosElegibles, gpsMensajero);
            disponibles = evaluados.map((ev) => ({
                ...ev.pedido,
                _radarMeta: ev
            }));
        } else {
            disponibles = candidatosElegibles.sort(
                (a, b) => new Date(b.fechaCreacion || 0) - new Date(a.fechaCreacion || 0)
            );
        }

        const listaParaRender = [
            ...disponibles,
            ...candidatosBloqueados.sort((a, b) => new Date(b.fechaCreacion || 0) - new Date(a.fechaCreacion || 0))
        ];

        actualizarBadgesEstadoPool(sincronizadoEnVivo, disponibles.length);

        const badgeContador = document.getElementById("badge-pool-contador");
        if (badgeContador && candidatosBloqueados.length > 0) {
            badgeContador.textContent = `${disponibles.length} DISPONIBLE${disponibles.length === 1 ? "" : "S"} · ${candidatosBloqueados.length} 🔒`;
        }

        renderizarListaPoolDOM(contenedor, listaParaRender);
    } finally {
        sincronizacionPoolEnCurso = false;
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
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    const poolLocal = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
    let hallado = buscarContratoEnDiccionario(poolLocal, idLote);

    if (!hallado && estaOnline) {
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

    if (esServicioRutaNoImplementado(normalizado)) {
        alert("⛔ Este servicio es de tipo RUTA (bodegas/negocios) y aún no está implementado.");
        await sincronizarYRenderizarPool();
        return false;
    }

    const claveFirebase = obtenerClaveContratoFirebase(normalizado.id);
    const custodio = obtenerIdentidadCustodioActivo();
    const codigoCustodio = String(custodio.codigo || "")
        .trim()
        .toUpperCase();

    const chequeoModalidad = evaluarElegibilidadModalidad(normalizado, codigoCustodio);
    if (!chequeoModalidad.permitido) {
        alert(
            `⛔ Pedido ${normalizado.id} en modalidad SHOPPER.\n\n` +
                `Tu nivel actual (${chequeoModalidad.nivel}) aún no está habilitado para tomar compras/tareas Shopper.\n` +
                `Sigue completando pedidos Exprés sin incidentes para ascender a Mensajero Aprendiz (3 firmas únicas).`
        );
        await sincronizarYRenderizarPool();
        return false;
    }

    if (estaOnline) {
        try {
            const enPoolRemoto = await leerRegistroFirebase(NODO_POOL, claveFirebase);
            if (!enPoolRemoto) {
                console.warn(
                    `⚠️ [CUSTODIA_CONFLICTO]: El contrato ${normalizado.id} ya no está disponible en /pool_pedidos.`
                );
                alert(`⚠️ El pedido ${normalizado.id} acaba de ser tomado por otro compañero de la red.`);
                await sincronizarYRenderizarPool();
                return false;
            }
        } catch (errCheck) {
            console.warn(
                "⚠️ [CUSTODIA_CHECK]: No se pudo verificar disponibilidad previa en nube, continuando Local-First:",
                errCheck
            );
        }
    }

    const loteEnTransito = {
        ...normalizado,
        estado: "TRANSITO",
        transportador: custodio.etiqueta,
        transportadorNombre: custodio.nombre,
        transportadorCodigo: codigoCustodio,
        mensajeroCodigo: codigoCustodio,
        custodioCodigo: codigoCustodio,
        fechaTransito: new Date().toISOString()
    };

    const poolLocal = leerDiccionarioLocalSeguro(CLAVE_POOL_LOCAL);
    delete poolLocal[claveFirebase];
    delete poolLocal[normalizado.id];
    guardarDiccionarioLocalSeguro(CLAVE_POOL_LOCAL, poolLocal);

    const transitoLocal = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
    transitoLocal[claveFirebase] = loteEnTransito;
    guardarDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL, transitoLocal);

    window.limpiarNotificacionForzosoPedido?.(normalizado.id);

    if (!estaOnline) {
        console.log(
            `📴 [OFFLINE_CUSTODY]: Contrato ${normalizado.id} asignado en modo offline por ${custodio.etiqueta}.`
        );
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    }

    try {
        await guardarRegistroFirebase(NODO_TRANSITO, claveFirebase, loteEnTransito);
        await eliminarRegistroFirebase(NODO_POOL, claveFirebase);

        console.log(
            `>>> [FIREBASE_IO]: Contrato ${normalizado.id} migrado de Pool a Tránsito por ${custodio.etiqueta}.`
        );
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
    const idBuscado = String(idParada || "")
        .trim()
        .replace(/^#+/, "");
    const idx = ruta.findIndex(
        (p) =>
            String(p.id || p.ssc || "")
                .trim()
                .replace(/^#+/, "") === idBuscado
    );
    if (idx === -1) return false;

    const parada = ruta[idx];
    const tareas = obtenerTareasShopperNormalizadas(parada);
    if (!tareas[indiceTarea]) return false;

    const marcada = Boolean(completada);
    const nuevoEstado = marcada ? "COMPLETADO" : "PENDIENTE";
    tareas[indiceTarea] = {
        ...tareas[indiceTarea],
        completada: marcada,
        estadoItem: nuevoEstado,
        ...(marcada ? { novedad: false, motivoNovedad: "", notaNovedad: "" } : {})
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
    const idBuscado = String(idPedido || "")
        .trim()
        .replace(/^#+/, "");
    const index = ruta.findIndex(
        (p) =>
            String(p.id || p.ssc || "")
                .trim()
                .replace(/^#+/, "") === idBuscado
    );
    if (index === -1) return ruta;

    const parada = ruta[index];
    const estadoUpper = String(nuevoEstado).toUpperCase();
    const ahoraIso = new Date().toISOString();
    const contratoBaseId = normalizarIdContratoBase(parada.contratoId || parada.id);
    const claveFirebase = obtenerClaveContratoFirebase(contratoBaseId);
    const esContratoPool = Boolean(parada.contratoId) || /^(SOL|MAC|CTR)-/i.test(contratoBaseId);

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
            .filter((lote) => lote && !esServicioRutaNoImplementado(lote));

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

    // Guarda bilateral: impedir cierre en TODAS las rutas si el destinatario no confirmó primero
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    if (estaOnline && claveFirebase) {
        const remotoActual = await leerRegistroFirebase(NODO_TRANSITO, claveFirebase).catch(() => null);
        const confirmado = Boolean(
            remotoActual?.confirmadoPorDestinatario === true ||
                remotoActual?.cierre?.confirmadoPorDestinatario === true ||
                remotoActual?.fechaConfirmacionDestinatario ||
                remotoActual?.tiempos?.confirmacionDestinatarioMs ||
                remotoActual?.actaRecepcionDestinatario?.confirmadoPor ||
                remotoActual?.actaRecepcion?.confirmadoPor
        );
        if (!confirmado) {
            const msg =
                `⏳ Falta la confirmación del destinatario para ${baseId}.\n\n` +
                `El destinatario debe pulsar primero "Confirmar Pedido Recibido en Mano" en su pantalla antes de cerrar el servicio.`;
            console.warn(`🔒 [CIERRE_BLOQUEADO_RECEPTOR]: ${baseId} aún no tiene confirmación del destinatario.`);
            if (typeof window.mostrarAvisoProceso === "function") {
                window.mostrarAvisoProceso({
                    id: "bloqueo-falta-confirmacion-destinatario",
                    titulo: "Esperando al Destinatario",
                    mensaje: msg,
                    estado: "error",
                    progreso: 100
                });
                window.cerrarAvisoProceso?.("bloqueo-falta-confirmacion-destinatario", 4500);
            } else {
                alert(msg);
            }
            return false;
        }
    }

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
    const paradasRestantes = paradasActuales.filter((p) => normalizarIdContratoBase(p.contratoId || p.id) !== baseId);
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
        .filter((lote) => lote && !esServicioRutaNoImplementado(lote))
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
