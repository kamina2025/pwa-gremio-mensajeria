/**
 * PROTOCOLO MACONDO - SERVICIO UNIFICADO DE CIERRE, REDENCIÓN, ACTA INMUTABLE Y CONTABILIDAD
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

function obtenerCarneMensajeroLocal() {
    try {
        if (typeof window.MacondoIdentidad?.obtenerCarneNormalizado === "function") {
            return window.MacondoIdentidad.obtenerCarneNormalizado();
        }
        return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
    } catch {
        return null;
    }
}

function normalizarCodigoMcn(valor) {
    const limpio = String(valor || "").trim().toUpperCase();
    return /^MCN-[A-Z0-9]{4,}$/.test(limpio) ? limpio : "";
}

function estaConfirmadoPorDestinatario(contrato) {
    if (!contrato || typeof contrato !== "object") return false;
    return Boolean(
        contrato.confirmadoPorDestinatario === true ||
            contrato.cierre?.confirmadoPorDestinatario === true ||
            contrato.fechaConfirmacionDestinatario ||
            contrato.tiempos?.confirmacionDestinatarioMs ||
            contrato.actaRecepcionDestinatario?.confirmadoPor ||
            contrato.actaRecepcion?.confirmadoPor
    );
}

/**
 * Fusiona los metadatos remotos del contrato en /transito_pedidos
 * (confirmación del destinatario, novedad territorial, liquidación actualizada y evidencias P2P).
 */
async function hidratarConfirmacionRemotaTransito(claveFirebase, contratoBase) {
    if (!navigator.onLine) return contratoBase;

    try {
        const remoto = await leerRegistroFirebase(NODO_TRANSITO, claveFirebase);
        if (!remoto || typeof remoto !== "object") return contratoBase;

        const actaRemota = remoto.actaRecepcionDestinatario || remoto.actaRecepcion || null;
        const emisorCodigoRemoto = normalizarCodigoMcn(
            remoto.actores?.emisorCodigo || remoto.emisorCodigoMcn || contratoBase?.emisorCodigoMcn
        );
        const destinatarioCodigoRemoto = normalizarCodigoMcn(
            remoto.actores?.destinatarioCodigo ||
                remoto.destinatarioCodigoMcn ||
                remoto.receptorCodigoMcn ||
                actaRemota?.destinatarioCodigoMcn ||
                actaRemota?.confirmadoPor ||
                contratoBase?.destinatarioCodigoMcn
        );
        const confirmadoRemoto = estaConfirmadoPorDestinatario(remoto);
        const fechaConfirmacionRemota =
            remoto.fechaConfirmacionDestinatario ||
            (remoto.tiempos?.confirmacionDestinatarioMs
                ? new Date(Number(remoto.tiempos.confirmacionDestinatarioMs)).toISOString()
                : "");

        const novedadRemota = remoto.novedadTerritorial || null;
        const novedadesExistentes = Array.isArray(contratoBase.novedades) ? [...contratoBase.novedades] : [];
        if (novedadRemota && novedadesExistentes.every((n) => n?.creadoMs !== novedadRemota.creadoMs)) {
            novedadesExistentes.push({
                tipo: novedadRemota.tipo || "NOVEDAD_TERRITORIAL",
                detalle:
                    novedadRemota.motivo ||
                    novedadRemota.nota ||
                    novedadRemota.nuevaDireccion ||
                    "Ajuste territorial",
                nuevoTotal:
                    novedadRemota.liquidacionFinal?.cobro_total_cliente_cop ??
                    novedadRemota.liquidacionPropuesta?.cobro_total_cliente_cop ??
                    null,
                nuevoHonorario:
                    novedadRemota.liquidacionFinal?.honorario_mensajero_cop ??
                    novedadRemota.liquidacionPropuesta?.honorario_mensajero_cop ??
                    null,
                distanciaKm:
                    novedadRemota.liquidacionFinal?.distancia_km ??
                    novedadRemota.liquidacionPropuesta?.distancia_km ??
                    null,
                aprobadoPor: novedadRemota.aprobadoPor || "CLIENTE",
                firma: novedadRemota.estado || "REGISTRADO",
                creadoMs: novedadRemota.creadoMs || null,
                fecha: novedadRemota.aprobadoMs
                    ? new Date(Number(novedadRemota.aprobadoMs)).toISOString()
                    : new Date(Number(novedadRemota.creadoMs || Date.now())).toISOString()
            });
        }

        return {
            ...contratoBase,
            ...(emisorCodigoRemoto ? { emisorCodigoMcn: emisorCodigoRemoto } : {}),
            ...(destinatarioCodigoRemoto ? { destinatarioCodigoMcn: destinatarioCodigoRemoto } : {}),
            ...(confirmadoRemoto ? { confirmadoPorDestinatario: true } : {}),
            ...(fechaConfirmacionRemota ? { fechaConfirmacionDestinatario: fechaConfirmacionRemota } : {}),
            ...(remoto.liquidacion
                ? { liquidacion: { ...(contratoBase.liquidacion || {}), ...remoto.liquidacion } }
                : {}),
            ...(Array.isArray(remoto.paradasAdicionales)
                ? { paradasAdicionales: remoto.paradasAdicionales }
                : {}),
            ...(remoto.ultimaParadaCompletada
                ? { ultimaParadaCompletada: remoto.ultimaParadaCompletada }
                : {}),
            ...(remoto.evidenciaUltimaParada
                ? { evidenciaUltimaParada: remoto.evidenciaUltimaParada }
                : {}),
            ...(novedadRemota ? { novedadTerritorial: novedadRemota } : {}),
            ...(novedadesExistentes.length > 0 ? { novedades: novedadesExistentes } : {}),
            ...(remoto.evidenciaRecogida ? { evidenciaRecogida: remoto.evidenciaRecogida } : {}),
            ...(remoto.evidenciaOrigen ? { evidenciaOrigen: remoto.evidenciaOrigen } : {}),
            ...(remoto.evidenciaEntrega ? { evidenciaEntrega: remoto.evidenciaEntrega } : {}),
            ...(remoto.cierre ? { cierre: { ...(contratoBase.cierre || {}), ...remoto.cierre } } : {}),
            ...(remoto.tiempos ? { tiempos: { ...(contratoBase.tiempos || {}), ...remoto.tiempos } } : {}),
            ...(remoto.actaRecepcion ? { actaRecepcion: remoto.actaRecepcion } : {}),
            ...(remoto.actaRecepcionDestinatario
                ? { actaRecepcionDestinatario: remoto.actaRecepcionDestinatario }
                : {})
        };
    } catch (err) {
        console.warn("⚠️ [WOT_CIERRE]: No se pudo hidratar confirmación remota de tránsito:", err);
        return contratoBase;
    }
}

async function publicarAristasServicioLimpioDesdeMensajero(contratoFinalizado, evidenciaPrevalidada = null) {
    if (typeof window.MacondoWoTKeyserver?.publicarAristaFirmada !== "function") {
        console.warn("⚠️ [WOT_CIERRE]: MacondoWoTKeyserver.publicarAristaFirmada no está disponible.");
        return [];
    }

    const carneMensajero = obtenerCarneMensajeroLocal();
    const miCodigo = normalizarCodigoMcn(carneMensajero?.codigo || carneMensajero?.id_firma_nodal);
    if (!miCodigo) {
        console.warn("⚠️ [WOT_CIERRE]: Carné PGP del mensajero no encontrado; se omiten aristas WoT.");
        return [];
    }

    const candidatos = new Set([
        normalizarCodigoMcn(contratoFinalizado?.actores?.emisorCodigo),
        normalizarCodigoMcn(contratoFinalizado?.emisorCodigoMcn),
        normalizarCodigoMcn(contratoFinalizado?.handshakePgp?.emisor_codigo),
        normalizarCodigoMcn(contratoFinalizado?.clienteCodigo),
        normalizarCodigoMcn(contratoFinalizado?.actores?.destinatarioCodigo),
        normalizarCodigoMcn(contratoFinalizado?.destinatarioCodigoMcn),
        normalizarCodigoMcn(contratoFinalizado?.receptorCodigoMcn),
        normalizarCodigoMcn(contratoFinalizado?.actaRecepcion?.destinatarioCodigoMcn),
        normalizarCodigoMcn(contratoFinalizado?.actaRecepcion?.confirmadoPor),
        normalizarCodigoMcn(contratoFinalizado?.actaRecepcionDestinatario?.destinatarioCodigoMcn),
        normalizarCodigoMcn(contratoFinalizado?.actaRecepcionDestinatario?.confirmadoPor)
    ]);

    candidatos.delete("");
    candidatos.delete(miCodigo);

    if (candidatos.size === 0) {
        console.log(`ℹ️ [WOT_CIERRE]: Contrato ${contratoFinalizado?.id} sin contrapartes MCN válidas.`);
        return [];
    }

    const hashEvidencia = String(
        evidenciaPrevalidada?.hashSha256 ||
            contratoFinalizado?.testigoOpticoEntrega?.hashSha256 ||
            contratoFinalizado?.evidencias?.entrega?.hashSha256 ||
            ""
    );

    const resultados = [];
    for (const destinoCodigo of candidatos) {
        try {
            const res = await window.MacondoWoTKeyserver.publicarAristaFirmada({
                destinoCodigo,
                tipo: "SERVICIO_LIMPIO",
                referenciaId: String(contratoFinalizado.id || ""),
                hashEvidencia,
                nota: `Entrega certificada del contrato ${contratoFinalizado.id} desde pwa-mensajero`
            });
            console.log(`✅ [WOT_CIERRE]: Arista SERVICIO_LIMPIO emitida ${miCodigo} -> ${destinoCodigo}`, res);
            resultados.push({ destinoCodigo, ...res });
        } catch (err) {
            console.warn(`⚠️ [WOT_ARISTA_MENSAJERO_WARN] (${destinoCodigo}):`, err);
        }
    }
    return resultados;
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

export async function ejecutarCierreContratoUnificado({
    contratoCrudo,
    claveOriginal = null,
    evidenciaPrevalidada = null,
    omitirGeocerca = false,
    permitirSinConfirmacionDestinatario = false,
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
        const contratoHidratado = await hidratarConfirmacionRemotaTransito(claveFirebase, contrato);

        if (!permitirSinConfirmacionDestinatario && !estaConfirmadoPorDestinatario(contratoHidratado)) {
            const msgBloqueo =
                `⏳ Falta la confirmación del destinatario para ${baseId}.\n\n` +
                `Por seguridad y trazabilidad WoT, el destinatario (${contratoHidratado.destinatario || "Cliente"}) debe pulsar primero "Confirmar Pedido Recibido en Mano" en su pantalla antes de que puedas cerrar y liquidar el servicio.`;

            console.warn(`🔒 [CIERRE_BLOQUEADO_RECEPTOR]: ${baseId} aún no tiene confirmación del destinatario.`);
            if (typeof window.mostrarAvisoProceso === "function") {
                window.mostrarAvisoProceso({
                    id: "bloqueo-falta-confirmacion-destinatario",
                    titulo: "Esperando al Destinatario",
                    mensaje: msgBloqueo,
                    estado: "error",
                    progreso: 100
                });
                window.cerrarAvisoProceso?.("bloqueo-falta-confirmacion-destinatario", 4500);
            } else {
                alert(msgBloqueo);
            }
            return {
                ok: false,
                motivo: "PENDIENTE_CONFIRMACION_DESTINATARIO",
                rutaRestante: null
            };
        }

        const gpsCierre = evidenciaPrevalidada?.gpsEntrega || (await obtenerGpsMensajeroActual());
        anclarPosicionGpsDeCierre(gpsCierre);

        const carneMensajero = obtenerCarneMensajeroLocal();
        const mensajeroCodigo =
            normalizarCodigoMcn(carneMensajero?.codigo || carneMensajero?.id_firma_nodal) ||
            normalizarCodigoMcn(contratoHidratado.mensajeroCodigo || contratoHidratado.custodioCodigo);

        const ahoraIso = new Date().toISOString();
        const evidenciaEntregaObj = evidenciaPrevalidada
            ? {
                  sha256: evidenciaPrevalidada.hashSha256 || null,
                  hashSha256: evidenciaPrevalidada.hashSha256 || null,
                  magnetURI: evidenciaPrevalidada.magnetURI || "",
                  infoHash: evidenciaPrevalidada.infoHash || "",
                  capturadaEn: evidenciaPrevalidada.capturadaEn || ahoraIso
              }
            : contratoHidratado.evidenciaEntrega || null;

        const contratoFinalizado = {
            ...contratoHidratado,
            id: baseId,
            estado: "FINALIZADA",
            fechaFinalizacion: ahoraIso,
            ultimaActualizacion: ahoraIso,
            gpsCierre,
            ...(mensajeroCodigo
                ? {
                      mensajeroCodigo,
                      custodioCodigo: mensajeroCodigo,
                      mensajeroNombre:
                          carneMensajero?.nombre || contratoHidratado.mensajeroNombre || "Mensajero Macondo"
                  }
                : {}),
            ...(evidenciaEntregaObj ? { evidenciaEntrega: evidenciaEntregaObj } : {}),
            ...(evidenciaPrevalidada
                ? {
                      tokenCierreValidado: evidenciaPrevalidada.tokenValidado || contratoHidratado.tokenCierre || "",
                      testigoOpticoEntrega: evidenciaEntregaObj,
                      gpsEntrega: evidenciaPrevalidada.gpsEntrega || gpsCierre,
                      verificacionTransferenciaBancaria: Boolean(
                          evidenciaPrevalidada.verificacionTransferenciaBancaria
                      ),
                      handshakePgp: evidenciaPrevalidada.resumenPgp || contratoHidratado.handshakePgp || null
                  }
                : {})
        };

        if (typeof window.MacondoActaRuta?.construirDatosActa === "function") {
            const acta = window.MacondoActaRuta.construirDatosActa(contratoFinalizado);
            contratoFinalizado.actaInmutable = acta;
            contratoFinalizado.chatBitacora = acta.chatBitacora || [];
        }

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

        // 4. Archivado idempotente en Firebase (sin Base64)
        try {
            const payloadNube = { ...contratoFinalizado };
            delete payloadNube.fotoEntregaBase64;
            await archivarContratoFinalizadoIdempotente(claveFirebase, payloadNube);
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

        // 5. Publicación de aristas SERVICIO_LIMPIO en wot-keyserver (emisor y destinatario)
        await publicarAristasServicioLimpioDesdeMensajero(contratoFinalizado, evidenciaPrevalidada);

        await refrescarSuperficiesPostCierre(callbacksSync);
        return { ok: true, rutaRestante: paradasRestantes, contratoFinalizado };
    } finally {
        liquidacionesEnCurso.delete(claveFirebase);
    }
}

export function buscarContratoEnTransitoLocal(idLote) {
    const transitoLocal = leerDiccionarioLocalSeguro(CLAVE_TRANSITO_LOCAL);
    return buscarContratoEnDiccionario(transitoLocal, idLote);
}