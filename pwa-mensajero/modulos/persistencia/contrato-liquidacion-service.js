/**
 * PROTOCOLO MACONDO - SERVICIO UNIFICADO DE CIERRE, REDENCIÓN Y CONTABILIDAD
 * Ubicación: pwa-mensajero/modulos/persistencia/contrato-liquidacion-service.js
 */

import {
    leerRegistroFirebase,
    guardarRegistroFirebase,
    eliminarRegistroFirebase
} from "../firebase-pool-config.js";
import {
    normalizarIdContratoBase,
    buscarContratoEnDiccionario,
    normalizarContratoMacondo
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
    guardarDiccionarioLocalSeguro
} from "./pool-transito-render.js";

const NODO_TRANSITO = "transito_pedidos";
const NODO_FINALIZADOS = "finalizados_pedidos";
const CLAVE_TRANSITO_LOCAL = "MACONDO_TRANSITO_LOCAL";

const liquidacionesEnCurso = new Set();

function clonarListaSegura(lista) {
    try {
        return structuredClone(lista);
    } catch {
        return JSON.parse(JSON.stringify(lista || []));
    }
}

export function registrarIngresoEnLibroContable(contratoFinalizado) {
    if (typeof window.registrarMovimientoContable !== "function") return;
    const liq = contratoFinalizado.liquidacion || {};
    const tarifaTotal = Number(liq.cobro_total_cliente_cop ?? liq.honorario_mensajero_cop ?? 0);
    const aporteRed = Number(liq.tarifa_servicio_cop ?? 0);
    const neto = Number(liq.honorario_mensajero_cop ?? Math.max(0, tarifaTotal - aporteRed));
    const destinatario = contratoFinalizado.destinatario || "Cliente";
    const direccion = contratoFinalizado.direccion || "Ruta Macondo";

    window.registrarMovimientoContable({
        id: contratoFinalizado.id,
        tipo: "PAGO",
        concepto: `Entrega ${destinatario} (${direccion})`,
        tarifa: tarifaTotal,
        rodamiento: 0,
        mutual: aporteRed,
        neto
    });
}

export async function archivarContratoFinalizadoIdempotente(claveFirebase, contratoFinalizado) {
    try {
        await guardarRegistroFirebase(NODO_FINALIZADOS, claveFirebase, contratoFinalizado);
    } catch (errPut) {
        const yaArchivado = await leerRegistroFirebase(NODO_FINALIZADOS, claveFirebase).catch(() => null);
        if (!yaArchivado) {
            throw errPut;
        }
    }
    await eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase);
}

function sincronizarCachesMemoriaGlobal(paradasRestantes) {
    window.__CACHE_PARADAS_MACONDO__ = clonarListaSegura(paradasRestantes);
    window.paradasMemoriaLocal = clonarListaSegura(paradasRestantes);
    window.paradasRutaActiva = clonarListaSegura(paradasRestantes);
    window.pedidosGlobales = clonarListaSegura(paradasRestantes);
}

export async function refrescarSuperficiesPostCierre(callbacksSync = {}) {
    const ejecutarSeguro = async (fn) => {
        if (typeof fn !== "function") return;
        try {
            await fn();
        } catch (err) {
            console.warn("⚠️ [POST_CIERRE_UI_WARN]:", err);
        }
    };

    await ejecutarSeguro(window.limpiarRutaNavegacionGPS);

    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        // refrescarConsolaOperacionesUI ya sincroniza los acordeones y notifica waypoints al mapa
        await ejecutarSeguro(window.refrescarConsolaOperacionesUI);
    } else {
        await ejecutarSeguro(window.renderizarParadasZonificadasUI);
    }

    await ejecutarSeguro(window.recargarMapaCompleto);
    await ejecutarSeguro(window.sincronizarBarraInferiorMapa);

    callbacksSync.sincronizarTransito?.();
    callbacksSync.sincronizarFinalizados?.();
}

export function validarTokenCierreInteractivo(contrato) {
    if (contrato.tokenCierre) {
        const tokenIngresado = prompt(
            `>>> PROTOCOLO DE CIERRE MACONDO (${contrato.id}):\n\n` +
                `Solicite al destinatario (${contrato.destinatario || "Cliente"}) su LLAVE TOKEN de entrega (Formato: MCD-XXXXX-SIG):`
        );

        if (tokenIngresado === null) return false;

        if (tokenIngresado.trim().toUpperCase() !== String(contrato.tokenCierre).trim().toUpperCase()) {
            alert(
                `❌ LLAVE TOKEN INVÁLIDA.\n\nEl código ingresado no coincide con el sello del contrato ${contrato.id}. Entrega no liquidada.`
            );
            return false;
        }
        return true;
    }

    return confirm(
        `>>> PROTOCOLO DE REDENCIÓN:\n\n¿Confirma la entrega física del contrato ${contrato.id} y la liberación de los fondos?`
    );
}

/**
 * Pipeline único e idempotente para liquidar un contrato desde cualquier vista
 * (Asfalto/Tránsito, Consola Operativa, HUD de Mapa o Ruta Zonificada).
 */
export async function ejecutarCierreContratoUnificado({
    contratoCrudo,
    claveOriginal = null,
    evidenciaPrevalidada = null,
    omitirGeocerca = false,
    callbacksSync = {}
}) {
    const contrato = normalizarContratoMacondo(contratoCrudo, claveOriginal || contratoCrudo?.id);
    const baseId = normalizarIdContratoBase(contrato.id);
    const claveFirebase = obtenerClaveContratoFirebase(baseId);

    if (!claveFirebase || liquidacionesEnCurso.has(claveFirebase)) {
        return { ok: false, rutaRestante: null };
    }

    if (!evidenciaPrevalidada) {
        if (!omitirGeocerca) {
            const checkGeocerca = await validarGeocercaYNotificarPresencia(contrato, "LLEGANDO");
            if (!checkGeocerca?.ok) return { ok: false, rutaRestante: null };
        }
        if (!validarTokenCierreInteractivo(contrato)) {
            return { ok: false, rutaRestante: null };
        }
    }

    liquidacionesEnCurso.add(claveFirebase);

    try {
        const gpsCierre = evidenciaPrevalidada?.gpsEntrega || (await obtenerGpsMensajeroActual());
        anclarPosicionGpsDeCierre(gpsCierre);

        const ahoraIso = new Date().toISOString();
        const contratoFinalizado = {
            ...contrato,
            id: baseId,
            estado: "FINALIZADA",
            fechaFinalizacion: ahoraIso,
            gpsCierre,
            ...(evidenciaPrevalidada
                ? {
                      tokenCierreValidado: evidenciaPrevalidada.tokenValidado || contrato.tokenCierre || "",
                      testigoOpticoEntrega: {
                          hashSha256: evidenciaPrevalidada.hashSha256 || null,
                          capturadaEn: evidenciaPrevalidada.capturadaEn || ahoraIso
                      },
                      fotoEntregaBase64: evidenciaPrevalidada.fotoBase64 || null,
                      gpsEntrega: evidenciaPrevalidada.gpsEntrega || gpsCierre,
                      verificacionTransferenciaBancaria: Boolean(
                          evidenciaPrevalidada.verificacionTransferenciaBancaria
                      ),
                      handshakePgp: evidenciaPrevalidada.resumenPgp || null
                  }
                : {})
        };

        // 1. Purgar de Tránsito Local
        const transitoLocal = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
        if (claveOriginal) delete transitoLocal[claveOriginal];
        delete transitoLocal[claveFirebase];
        delete transitoLocal[baseId];
        delete transitoLocal[`#${baseId.replace(/^#+/, "")}`];
        guardarDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL, transitoLocal);

        // 2. Purgar de Ruta Activa (IndexedDB + RAM) y renumerar secuencia
        const paradasActuales = await obtenerParadasGuardadas();
        const paradasRestantes = paradasActuales
            .filter((p) => normalizarIdContratoBase(p.contratoId || p.id) !== baseId)
            .map((item, idx) => ({
                ...item,
                consecutivoZona: idx + 1,
                secuenciaZona: idx + 1
            }));

        await guardarRutaZonificada(paradasRestantes);
        sincronizarCachesMemoriaGlobal(paradasRestantes);

        // 3. Registrar ingreso en Libro Contable
        registrarIngresoEnLibroContable(contratoFinalizado);

        // 4. Archivado idempotente en Firebase
        try {
            await archivarContratoFinalizadoIdempotente(claveFirebase, contratoFinalizado);
            if (!evidenciaPrevalidada) {
                alert(
                    `>>> REDENCIÓN EXITOSA:\n\nContrato ${baseId} validado y archivado en Firebase.\nHonorario liberado: $${Math.round(contratoFinalizado.liquidacion.honorario_mensajero_cop).toLocaleString("es-CO")} COP.`
                );
            }
        } catch (e) {
            console.error("⚠️ [CIERRE_NUBE_WARN]: Cierre guardado localmente:", e);
            if (!evidenciaPrevalidada) {
                alert(
                    `>>> CIERRE LOCAL REGISTRADO:\n\nContrato ${baseId} cerrado localmente (pendiente de red para sincronizar).`
                );
            }
        }

        await refrescarSuperficiesPostCierre(callbacksSync);
        return { ok: true, rutaRestante: paradasRestantes };
    } finally {
        liquidacionesEnCurso.delete(claveFirebase);
    }
}

export function buscarContratoEnTransitoLocal(idLote) {
    const transitoLocal = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
    return buscarContratoEnDiccionario(transitoLocal, idLote);
}