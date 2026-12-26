/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR DE RECEPCIÓN Y BITÁCORA (FACHADA COMPATIBLE)
 * Soporta validación y cierre independiente por parada (#SOL-XXXX-P02, -FINAL, -RETORNO o ?parada=2).
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-receptor-bitacora.js
 */

import { estadoCliente, FIREBASE_DB_URL } from "./cliente-config.js";
import {
    obtenerEnviosLocales,
    guardarPedidoEnPool,
    notificarRecepcionEnFirebase,
    consultarContratoEnFirebase
} from "./cliente-persistencia.js";
import { generarTokenDeterminista } from "./cliente-tarifas-gps.js";
import { setTextoSeguro } from "./cliente-dom-utils.js";
import {
    obtenerCarnePGPLocal,
    actualizarEstadoReceptorPGP,
    aplicarModoRolCliente
} from "./cliente-rol-guard.js";

import {
    esContratoYaEntregado,
    normalizarCodigoMcn,
    extraerHashEvidenciaEntrega,
    clasificarRolUsuarioEnContrato,
    resolverSubCanalCliente,
    evaluarLlegadaMensajeroDestino
} from "./receptor/receptor-dominio.js";
import {
    renderizarDetalleShopperEnReceptor,
    renderizarEvidenciaP2PEnReceptor,
    renderizarChatP2PEnReceptor,
    desmontarChatReceptor
} from "./receptor/receptor-paneles-live.js";
import {
    renderizarChipsReceptor,
    renderizarBitacoraEnvios
} from "./receptor/bitacora-envios-ui.js";

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

const KEY_PRIVADA_MACONDO = "MACONDO_PRIV_KEY";

export { clasificarRolUsuarioEnContrato };

function sanitizarClaveRtdb(id) {
    return String(id || "")
        .trim()
        .replace(/[^A-Za-z0-9_-]/g, "_");
}

function tieneLlavePrivadaDisponible() {
    try {
        const raw = localStorage.getItem(KEY_PRIVADA_MACONDO);
        return Boolean(raw && String(raw).trim().length > 0);
    } catch {
        return false;
    }
}

/**
 * Extrae el ID base del contrato y el identificador de parada opcional.
 */
function parsearReferenciaContrato(rawInput, paradaQueryParam = null) {
    const limpio = String(rawInput || "").trim().toUpperCase();
    const conHash = limpio.startsWith("#") ? limpio : `#${limpio}`;

    const matchP = conHash.match(/^(#[^-]+-[^-]+)-P(\d+)$/i);
    if (matchP) {
        const idBase = matchP[1].toUpperCase();
        const num = parseInt(matchP[2], 10);
        return {
            idBase,
            paradaId: `${idBase}-P${String(num).padStart(2, "0")}`,
            ordenParada: num,
            tipoRef: "INTERMEDIA"
        };
    }

    const matchEspecial = conHash.match(/^(#[^-]+-[^-]+)-(FINAL|RETORNO|DEST)$/i);
    if (matchEspecial) {
        const idBase = matchEspecial[1].toUpperCase();
        const sufijo = matchEspecial[2].toUpperCase() === "DEST" ? "FINAL" : matchEspecial[2].toUpperCase();
        return {
            idBase,
            paradaId: `${idBase}-${sufijo}`,
            ordenParada: null,
            tipoRef: sufijo
        };
    }

    if (paradaQueryParam !== null && paradaQueryParam !== undefined && String(paradaQueryParam).trim() !== "") {
        const rawP = String(paradaQueryParam).trim().toUpperCase();
        if (rawP === "FINAL" || rawP === "RETORNO") {
            return {
                idBase: conHash,
                paradaId: `${conHash}-${rawP}`,
                ordenParada: null,
                tipoRef: rawP
            };
        }
        const num = parseInt(rawP.replace(/\D/g, ""), 10);
        if (Number.isFinite(num) && num >= 1) {
            return {
                idBase: conHash,
                paradaId: `${conHash}-P${String(num).padStart(2, "0")}`,
                ordenParada: num,
                tipoRef: "INTERMEDIA"
            };
        }
    }

    return {
        idBase: conHash,
        paradaId: null,
        ordenParada: null,
        tipoRef: "RAIZ"
    };
}

function buscarParadaEnContrato(contrato, ref) {
    if (!contrato || !ref) return null;

    if (ref.tipoRef === "FINAL") {
        const idFinal = contrato.idParadaDestino || `${contrato.id}-FINAL`;
        return {
            idParada: idFinal,
            tipoParada: "FINAL",
            orden: (Array.isArray(contrato.paradasAdicionales) ? contrato.paradasAdicionales.length : 0) + 2,
            direccion: contrato.ruta?.destino?.direccion || contrato.direccion || contrato.destino || "",
            nombre: contrato.actores?.destinatarioNombre || contrato.destinatario || "Destinatario",
            nota: contrato.carga || "Entrega final",
            tokenCierre: contrato.tokenCierreDestino || contrato.tokenCierre || generarTokenDeterminista(idFinal),
            estado: contrato.estadoOperativo || contrato.estado || "PENDIENTE",
            confirmadoPorDestinatario: Boolean(contrato.confirmadoPorDestinatario)
        };
    }

    if (ref.tipoRef === "RETORNO") {
        const idRetorno = contrato.idParadaRetorno || `${contrato.id}-RETORNO`;
        return {
            idParada: idRetorno,
            tipoParada: "RETORNO",
            orden: (Array.isArray(contrato.paradasAdicionales) ? contrato.paradasAdicionales.length : 0) + 3,
            direccion: contrato.ruta?.origen?.direccion || contrato.puntoRecogida || "",
            nombre: contrato.actores?.emisorNombre || contrato.remitente || "Remitente",
            nota: `[RETORNO AL INICIO] ${contrato.carga || ""}`.trim(),
            tokenCierre: contrato.tokenCierre || generarTokenDeterminista(idRetorno),
            estado: contrato.estadoOperativo || contrato.estado || "PENDIENTE",
            confirmadoPorDestinatario: Boolean(contrato.confirmadoPorDestinatario)
        };
    }

    const paradas = Array.isArray(contrato.paradasAdicionales) ? contrato.paradasAdicionales : [];
    if (!paradas.length) return null;

    if (ref.paradaId) {
        const porId = paradas.find(
            (p) => String(p?.idParada || "").trim().toUpperCase() === String(ref.paradaId).trim().toUpperCase()
        );
        if (porId) return { ...porId, tipoParada: "INTERMEDIA" };
    }

    if (Number.isFinite(ref.ordenParada)) {
        const porOrden = paradas.find((p) => Number(p?.orden) === Number(ref.ordenParada));
        if (porOrden) return { ...porOrden, tipoParada: "INTERMEDIA" };
    }

    return null;
}

function esEstadoParadaCerrada(parada) {
    if (!parada) return false;
    const est = String(parada.estado || "").toUpperCase();
    return ["ENTREGADO", "FINALIZADO", "FINALIZADA"].includes(est) || Boolean(parada.confirmadoPorDestinatario);
}

function evaluarEstadoRecepcion(contrato, paradaObjetivo = null, ref = null) {
    if (paradaObjetivo && paradaObjetivo.tipoParada === "INTERMEDIA") {
        const estadoParada = String(paradaObjetivo.estado || "PENDIENTE").toUpperCase();
        if (esEstadoParadaCerrada(paradaObjetivo)) {
            return {
                esEntregado: true,
                habilitado: false,
                titulo: `Parada #${paradaObjetivo.orden} (${paradaObjetivo.idParada}) ya confirmada`,
                detalle: "Tu entrega en este punto ya fue registrada y cerrada."
            };
        }

        const presencia = contrato?.presenciaMensajero || null;
        const presenciaEsDeEstaParada =
            presencia?.etapa === "LLEGANDO" &&
            (
                (presencia?.idParada &&
                    String(presencia.idParada).trim().toUpperCase() ===
                        String(paradaObjetivo.idParada).trim().toUpperCase()) ||
                (contrato?.faseActual === "ENTREGA_PARADA" &&
                    Number(presencia?.ordenParada) === Number(paradaObjetivo.orden))
            );

        const mensajeroEnParada = ["LLEGANDO", "EN_DESTINO"].includes(estadoParada) || presenciaEsDeEstaParada;
        if (mensajeroEnParada) {
            return {
                esEntregado: false,
                habilitado: true,
                titulo: `🔔 ¡El mensajero ya llegó a tu parada #${paradaObjetivo.orden}!`,
                detalle: "Verifica tu paquete, muéstrale el token de esta parada y confirma la recepción."
            };
        }

        return {
            esEntregado: false,
            habilitado: false,
            titulo: `⏳ El mensajero aún no llega a la parada #${paradaObjetivo.orden}`,
            detalle: "El botón se habilitará cuando el mensajero marque llegada en tu dirección."
        };
    }

    if (ref?.tipoRef === "INTERMEDIA" && !paradaObjetivo) {
        return {
            esEntregado: false,
            habilitado: false,
            titulo: `Parada ${ref.paradaId} no encontrada en este contrato`,
            detalle: "Verifica el código de seguimiento o consulta con el remitente."
        };
    }

    // Parada FINAL, RETORNO o contrato raíz
    const yaCerradoGlobal = esContratoYaEntregado(contrato);
    if (yaCerradoGlobal) {
        return {
            esEntregado: true,
            habilitado: false,
            titulo: "Entrega física ya completada",
            detalle: "Este contrato ya fue cerrado y certificado."
        };
    }

    // Evitar confirmar sobre la raíz cuando existen paradas intermedias pendientes
    const paradasExtra = Array.isArray(contrato?.paradasAdicionales) ? contrato.paradasAdicionales : [];
    const hayIntermediasPendientes = paradasExtra.some((p) => !esEstadoParadaCerrada(p));
    if (ref?.tipoRef === "RAIZ" && hayIntermediasPendientes) {
        return {
            esEntregado: false,
            habilitado: false,
            titulo: "⏳ Contrato multiparada en curso",
            detalle: "Usa el enlace específico de tu parada (ej. -P02, -P03 o -FINAL) para confirmar sin cerrar el contrato completo."
        };
    }

    return {
        esEntregado: false,
        ...evaluarLlegadaMensajeroDestino(contrato)
    };
}

export async function procesarEnlaceEntranteDestinatario(navegarFn) {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get("track");
    const paradaParam = params.get("parada");
    const dataRaw = params.get("data");

    if (dataRaw) {
        try {
            const pedidoEntrante = JSON.parse(decodeURIComponent(dataRaw));
            if (pedidoEntrante && typeof pedidoEntrante === "object" && typeof pedidoEntrante.id === "string") {
                console.log("📥 [DESTINATARIO_LINK]: Paquete entrante importado desde URL ->", pedidoEntrante.id);
                await guardarPedidoEnPool(pedidoEntrante, false);
                renderizarMisEnviosUI(navegarFn);
            }
        } catch (e) {
            console.warn("⚠️ [DESTINATARIO_LINK]: No se pudo decodificar el paquete entrante:", e);
        }
    }

    if (trackId) {
        const ref = parsearReferenciaContrato(trackId, paradaParam);
        const displayId = ref.paradaId || ref.idBase;
        console.log("🔎 [DESTINATARIO_LINK]: Abriendo rastreo automático en modo Destinatario ->", displayId);
        aplicarModoRolCliente("DESTINATARIO", navegarFn);
        const inputBuscar = document.getElementById("id-contrato-buscar");
        if (inputBuscar) inputBuscar.value = displayId;
        await buscarContratoEntrante(displayId, ref.ordenParada);
    }
}

export function renderizarChipsRapidosReceptor() {
    renderizarChipsReceptor((idContrato) => cargarContratoEnReceptor(idContrato));
}

export function cargarContratoEnReceptor(idContrato) {
    const input = document.getElementById("id-contrato-buscar");
    if (input) input.value = idContrato;
    buscarContratoEntrante(idContrato);
}

export async function buscarContratoEntrante(idOpcional = null, paradaOpcional = null) {
    actualizarEstadoReceptorPGP();

    const rawInput =
        (typeof idOpcional === "string" ? idOpcional : null) ||
        document.getElementById("id-contrato-buscar")?.value.trim() ||
        "";
    if (!rawInput) {
        alert("📬 Ingresa un código de contrato válido (ej. #SOL-4821, #SOL-4821-P02 o #SOL-4821-FINAL).");
        return;
    }

    const ref = parsearReferenciaContrato(rawInput, paradaOpcional);
    const idBase = ref.idBase;
    const localMatch =
        obtenerEnviosLocales().find((e) => String(e?.id || "").toUpperCase() === idBase) || null;
    const remotoMatch = await consultarContratoEnFirebase(idBase);
    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id: idBase } : localMatch;

    if (encontrado && ref.tipoRef === "RAIZ" && esContratoYaEntregado(localMatch) && !esContratoYaEntregado(encontrado)) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
    }

    if (encontrado) {
        await guardarPedidoEnPool(encontrado, false);
    }

    const panelEntrega = document.getElementById("panel-estado-entrega");
    const btnConfirmar = document.getElementById("btn-confirmar-recepcion-fisica");
    const avisoTitulo = document.getElementById("aviso-llegada-titulo");
    const avisoDetalle = document.getElementById("aviso-llegada-detalle");

    estadoCliente.contratoEnRecepcionId = idBase;
    estadoCliente.paradaEnRecepcionId = ref.paradaId || null;

    const paradaObjetivo = encontrado ? buscarParadaEnContrato(encontrado, ref) : null;
    const idDisplay = paradaObjetivo?.idParada || ref.paradaId || idBase;
    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    const estadoEval = evaluarEstadoRecepcion(encontrado, paradaObjetivo, ref);

    if (encontrado) {
        const esEntregado = estadoEval.esEntregado;
        const estadoActual = paradaObjetivo
            ? String(paradaObjetivo.estado || "PENDIENTE").toUpperCase()
            : encontrado.estadoOperativo || encontrado.estado || "EN_CUSTODIA";
        const total = encontrado.liquidacion?.cobroTotalClienteCop ?? encontrado.liquidacion?.cobro_total_cliente_cop ?? 0;
        const metodoPago = encontrado.liquidacion?.metodoPagoMensajero || encontrado.metodoPago || "";
        const textoPago =
            metodoPago === "EFECTIVO_DESTINO" || encontrado.origenTipo === "NEGOCIO_ALIADO"
                ? `$${total.toLocaleString("es-CO")} COP (Pagar al recibir)`
                : `$0 COP (Saldado en origen / Transferencia)`;

        const dirDestino = paradaObjetivo
            ? paradaObjetivo.direccion || "Punto de parada registrado"
            : encontrado.ruta?.destino?.direccion || encontrado.direccion || encontrado.destino || "Punto de entrega registrado";
        const firmaPgpOrigen = encontrado.handshakePgp?.emisor_codigo
            ? ` [PGP: ${encontrado.handshakePgp.emisor_codigo}]`
            : "";
        const nomRemitente = `${encontrado.actores?.emisorNombre || encontrado.remitente || "Nodo Remitente"}${firmaPgpOrigen}`;
        const puntoOrigen = encontrado.ruta?.origen?.direccion || encontrado.puntoRecogida || "Origen registrado";
        const nomDestinatario = paradaObjetivo
            ? paradaObjetivo.nombre || `Destinatario Parada #${paradaObjetivo.orden}`
            : encontrado.actores?.destinatarioNombre || encontrado.destinatario || "Destinatario";
        const tokenMostrar = paradaObjetivo
            ? paradaObjetivo.tokenCierre || generarTokenDeterminista(paradaObjetivo.idParada || idDisplay)
            : encontrado.cierre?.tokenValidado || encontrado.tokenCierre || generarTokenDeterminista(idBase);

        setTextoSeguro("txt-id-activo", idDisplay);
        setTextoSeguro("rec-estado-texto", esEntregado ? "ENTREGADO_Y_LIBERADO" : estadoActual);
        setTextoSeguro("rec-origen-texto", `${nomRemitente} (${puntoOrigen})`);
        setTextoSeguro("rec-destino-texto", `${dirDestino} (${nomDestinatario})`);
        setTextoSeguro("rec-carga-texto", paradaObjetivo?.nota || encontrado.carga || "Paquete bajo custodia");
        setTextoSeguro("rec-recaudo-texto", textoPago);
        setTextoSeguro("token-display", tokenMostrar);

        const subCanalCliente = resolverSubCanalCliente(rolContrato);
        renderizarDetalleShopperEnReceptor(encontrado);
        renderizarEvidenciaP2PEnReceptor(encontrado);
        renderizarChatP2PEnReceptor(encontrado, esEntregado, subCanalCliente);

        if (rolContrato.soloLecturaReceptor && ref.tipoRef !== "RETORNO") {
            setTextoSeguro("aviso-llegada-titulo", "📤 Envío emitido por ti (Modo Solo Monitoreo)");
            setTextoSeguro(
                "aviso-llegada-detalle",
                "Eres el remitente de este contrato. Solo el destinatario puede confirmar la recepción física; puedes monitorear el checklist y compartir el enlace desde Bitácora."
            );
            if (btnConfirmar) {
                btnConfirmar.disabled = true;
                btnConfirmar.textContent = "🔒 Cierre exclusivo del Destinatario";
            }
        } else {
            if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoEval.titulo);
            if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoEval.detalle);
            if (btnConfirmar) {
                btnConfirmar.disabled = !estadoEval.habilitado;
                btnConfirmar.textContent = esEntregado
                    ? "✅ Entrega Física Ya Confirmada"
                    : estadoEval.habilitado
                    ? "✅ Confirmar Pedido Recibido en Mano"
                    : "⏳ Esperando Llegada del Mensajero";
            }
        }
    } else {
        setTextoSeguro("txt-id-activo", idDisplay);
        setTextoSeguro("rec-estado-texto", "CUSTODIO_EN_RUTA (Verificación Nodal)");
        setTextoSeguro("rec-origen-texto", "Nodo Remitente / Comercio Macondo");
        setTextoSeguro("rec-destino-texto", "Tu punto de entrega registrado");
        setTextoSeguro("rec-carga-texto", "Pedido bajo custodia");
        setTextoSeguro("rec-recaudo-texto", "Verificar acuerdo con origen");
        setTextoSeguro("token-display", generarTokenDeterminista(idDisplay));
        renderizarDetalleShopperEnReceptor(null);
        renderizarEvidenciaP2PEnReceptor(null);
        renderizarChatP2PEnReceptor(null, true);

        if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoEval.titulo);
        if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoEval.detalle);

        if (btnConfirmar) {
            btnConfirmar.disabled = true;
            btnConfirmar.textContent = "⏳ Esperando Sincronización de Llegada";
        }
    }

    if (panelEntrega) {
        panelEntrega.style.display = "block";
        panelEntrega.scrollIntoView({ behavior: "smooth" });
    }
}

export async function confirmarRecepcionDestinatario(navegarFn) {
    const id = estadoCliente.contratoEnRecepcionId;
    const paradaId = estadoCliente.paradaEnRecepcionId || null;
    if (!id) return;

    const ref = parsearReferenciaContrato(paradaId || id);
    const envios = obtenerEnviosLocales();
    const idBuscado = String(id).toUpperCase();
    const localMatch = envios.find((e) => String(e?.id || "").toUpperCase() === idBuscado) || null;
    const remotoMatch = await consultarContratoEnFirebase(id);
    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id } : localMatch;

    const paradaObjetivo = encontrado ? buscarParadaEnContrato(encontrado, ref) : null;
    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    if (rolContrato.soloLecturaReceptor && ref.tipoRef !== "RETORNO") {
        alert("🔒 Este envío fue emitido por ti hacia otro destinatario. Solo el destinatario puede confirmar la recepción física.");
        return;
    }

    const estadoEval = evaluarEstadoRecepcion(encontrado, paradaObjetivo, ref);
    if (!estadoEval.habilitado) {
        alert(`⏳ ${estadoEval.titulo}: ${estadoEval.detalle}`);
        return;
    }

    const carneReceptor = obtenerCarnePGPLocal();
    const codigoReceptor = normalizarCodigoMcn(carneReceptor?.codigo || carneReceptor?.id_firma_nodal);
    const fechaEntrega = new Date().toISOString();
    const privKeyOk = tieneLlavePrivadaDisponible();
    const refActaId = paradaObjetivo?.idParada || id;

    let actaCierre = {
        contratoId: id,
        paradaId: paradaObjetivo?.idParada || null,
        confirmadoPor: codigoReceptor || "DESTINATARIO_INVITADO",
        ...(codigoReceptor ? { destinatarioCodigoMcn: codigoReceptor } : {}),
        tieneCarnePGP: Boolean(codigoReceptor),
        estadoFirma: codigoReceptor
            ? (privKeyOk ? "PENDIENTE_FIRMA" : "SIN_LLAVE_PRIVADA_LOCAL")
            : "INVITADO_SIN_CARNE",
        esAutoenvio: rolContrato.esAutoenvio,
        fechaEntrega
    };

    if (codigoReceptor && encontrado && typeof window.MacondoIdentidad?.firmarDeclaracionLocal === "function") {
        if (!privKeyOk) {
            console.warn(
                `⚠️ [RECEPTOR_PGP_FIRMA]: Carné ${codigoReceptor} detectado pero falta ${KEY_PRIVADA_MACONDO} en localStorage. La recepción se registrará sin firma PGP local.`
            );
        } else {
            try {
                const declaracionFirmada = await window.MacondoIdentidad.firmarDeclaracionLocal({
                    tipo: "CONFIRMACION_RECEPCION_ENTREGA",
                    contratoId: refActaId,
                    mensajeroCodigo: normalizarCodigoMcn(
                        encontrado.actores?.mensajeroCodigo ||
                        encontrado.mensajeroCodigo ||
                        encontrado.custodioCodigo ||
                        encontrado.asignadoCodigo
                    ),
                    tratoHumano: "CORDIAL",
                    resultadoOperativo: "LIMPIO",
                    esAutoenvio: rolContrato.esAutoenvio,
                    fechaEntrega
                });
                actaCierre = {
                    ...actaCierre,
                    estadoFirma: "FIRMADA_LOCAL",
                    firma_criptografica: declaracionFirmada.firma_criptografica,
                    sello_publico: declaracionFirmada.sello_publico,
                    emisor_codigo: declaracionFirmada.emisor_codigo
                };
            } catch (err) {
                actaCierre.estadoFirma = "ERROR_FIRMA_LOCAL";
                console.warn("⚠️ [RECEPTOR_PGP_FIRMA]:", err);
            }
        }
    }

    const permitirAristaReputacion = Boolean(codigoReceptor && !rolContrato.esAutoenvio && !rolContrato.esRemitente);
    let aristaPublicadaOk = false;

    if (permitirAristaReputacion && encontrado && window.MacondoWoTKeyserver) {
        if (typeof window.MacondoWoTKeyserver.registrarNodoEnKeyserver === "function") {
            try {
                await window.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                console.log(`🌳 [WOT_RECEPTOR]: Nodo ${codigoReceptor} sincronizado en el Keyserver.`);
            } catch (err) {
                console.warn("⚠️ [WOT_RECEPTOR_NODO_WARN]:", err);
            }
        }

        if (typeof window.MacondoWoTKeyserver.publicarAristaFirmada === "function") {
            const mensajeroCodigo = normalizarCodigoMcn(
                encontrado.actores?.mensajeroCodigo ||
                encontrado.mensajeroCodigo ||
                encontrado.custodioCodigo ||
                encontrado.asignadoCodigo ||
                encontrado.mensajero?.codigo
            );

            if (mensajeroCodigo && mensajeroCodigo !== codigoReceptor) {
                try {
                    const resArista = await window.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajeroCodigo,
                        tipo: "SERVICIO_LIMPIO",
                        referenciaId: String(refActaId),
                        hashEvidencia: extraerHashEvidenciaEntrega(encontrado),
                        nota: `Recepción física confirmada sin novedad para ${refActaId} desde pwa-cliente`
                    });
                    aristaPublicadaOk = Boolean(resArista?.ok || resArista?.encolada);
                    console.log(`✅ [WOT_RECEPTOR]: Arista SERVICIO_LIMPIO emitida ${codigoReceptor} -> ${mensajeroCodigo}`);
                } catch (err) {
                    console.warn("⚠️ [WOT_ARISTA_CLIENTE_WARN]:", err);
                }
            }
        }
    } else if (rolContrato.esAutoenvio) {
        console.info(`ℹ️ [WOT_ANTIFRAUDE]: Autoenvío ${refActaId} cerrado sin emitir arista SERVICIO_LIMPIO.`);
    }

    const esParadaIntermedia = paradaObjetivo?.tipoParada === "INTERMEDIA";
    let todasIntermediasCerradas = true;

    if (encontrado) {
        if (esParadaIntermedia && Array.isArray(encontrado.paradasAdicionales)) {
            encontrado.paradasAdicionales = encontrado.paradasAdicionales.map((p) => {
                if (String(p?.idParada || "").toUpperCase() === String(paradaObjetivo.idParada).toUpperCase()) {
                    return {
                        ...p,
                        estado: "ENTREGADO",
                        confirmadoPorDestinatario: true,
                        fechaEntrega,
                        fechaConfirmacionDestinatario: fechaEntrega,
                        actaRecepcionDestinatario: actaCierre
                    };
                }
                return p;
            });

            todasIntermediasCerradas = encontrado.paradasAdicionales.every((p) => esEstadoParadaCerrada(p));
            await notificarRecepcionEnFirebase(id, fechaEntrega, actaCierre, paradaObjetivo.idParada);
        } else {
            encontrado.estado = "ENTREGADO";
            encontrado.estadoOperativo = "ENTREGADO";
            encontrado.confirmadoPorDestinatario = true;
            encontrado.fechaEntrega = fechaEntrega;
            encontrado.actaRecepcionDestinatario = actaCierre;
            await notificarRecepcionEnFirebase(id, fechaEntrega, actaCierre, paradaObjetivo?.idParada || null);
        }

        if (codigoReceptor && !esParadaIntermedia) {
            encontrado.destinatarioCodigoMcn = codigoReceptor;
        }
        await guardarPedidoEnPool(encontrado, false);
    }

    if (!esParadaIntermedia || todasIntermediasCerradas) {
        desmontarChatReceptor(id, "destinatario");
    }
    renderizarMisEnviosUI(navegarFn);
    await buscarContratoEntrante(refActaId);

    const sufijoWoT = aristaPublicadaOk
        ? " y arista SERVICIO_LIMPIO emitida al Árbol de Confianza"
        : rolContrato.esAutoenvio
        ? " (autoenvío: no suma reputación en el Árbol de Confianza)"
        : "";
    const sufijoFirma =
        actaCierre.estadoFirma === "FIRMADA_LOCAL"
            ? `, co-firmada con tu Carné PGP (${codigoReceptor})`
            : codigoReceptor && !privKeyOk
            ? ` (aviso: falta tu llave privada ${KEY_PRIVADA_MACONDO} en este dispositivo para co-firmar)`
            : "";

    const mensaje = codigoReceptor
        ? `✅ Recepción confirmada${sufijoFirma}${sufijoWoT} para ${refActaId}.`
        : `✅ Recepción confirmada para ${refActaId}.`;
    alert(mensaje);
}

/**
 * Consulta /finalizados_pedidos (con respaldo en Bitácora local) y abre/imprime el Acta Inmutable.
 */
export async function abrirActaDesdeBitacoraCliente(contratoId) {
    const idLimpio = String(contratoId || "").trim();
    const clave = sanitizarClaveRtdb(idLimpio);
    let data = null;

    if (navigator.onLine) {
        try {
            const res = await fetch(`${BASE_RTDB_URL}/finalizados_pedidos/${encodeURIComponent(clave)}.json`, {
                cache: "no-store"
            });
            if (res.ok) data = await res.json();
        } catch {
            /* fallback a local */
        }
    }

    if (!data) {
        const localLista = obtenerEnviosLocales();
        data = localLista.find(
            (e) =>
                String(e?.id || "").toUpperCase() === idLimpio.toUpperCase() ||
                String(e?.contratoId || "").toUpperCase() === idLimpio.toUpperCase()
        );
    }

    if (!data) {
        alert(`No se encontró el acta inmutable para el pedido ${idLimpio}.`);
        return;
    }

    if (typeof window.MacondoActaRuta?.abrirActaParaImprimir === "function") {
        window.MacondoActaRuta.abrirActaParaImprimir(data.actaInmutable || data);
    } else {
        alert("El módulo shared/macondo-acta-ruta.js no está cargado en esta vista.");
    }
}

export function renderizarMisEnviosUI(navegarFn) {
    renderizarBitacoraEnvios(navegarFn, (idEnvio) => abrirEnEstacionRecepcion(idEnvio, navegarFn));
}

export function abrirEnEstacionRecepcion(idEnvio, navegarFn) {
    const idLimpio = String(idEnvio || "").trim();
    if (!idLimpio) return;

    const navegar =
        typeof navegarFn === "function"
            ? navegarFn
            : typeof window.navegarVista === "function"
            ? window.navegarVista
            : undefined;

    if (typeof navegar === "function") {
        navegar("vista-recibir");
    } else {
        aplicarModoRolCliente("DESTINATARIO", navegar);
    }
    cargarContratoEnReceptor(idLimpio);
}

if (typeof window !== "undefined") {
    window.abrirEnEstacionRecepcion = abrirEnEstacionRecepcion;
    window.abrirActaDesdeBitacoraCliente = abrirActaDesdeBitacoraCliente;
}