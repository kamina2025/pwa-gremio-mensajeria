/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR DE RECEPCIÓN Y BITÁCORA (FACHADA COMPATIBLE)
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

function tieneLlavePrivadaDisponible() {
    try {
        const raw = localStorage.getItem(KEY_PRIVADA_MACONDO);
        return Boolean(raw && String(raw).trim().length > 0);
    } catch {
        return false;
    }
}

export async function procesarEnlaceEntranteDestinatario(navegarFn) {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get("track");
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
        console.log("🔎 [DESTINATARIO_LINK]: Abriendo rastreo automático en modo Destinatario ->", trackId);
        aplicarModoRolCliente("DESTINATARIO", navegarFn);
        const inputBuscar = document.getElementById("id-contrato-buscar");
        if (inputBuscar) inputBuscar.value = trackId;
        await buscarContratoEntrante(trackId);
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

export async function buscarContratoEntrante(idOpcional = null) {
    actualizarEstadoReceptorPGP();

    const rawInput =
        (typeof idOpcional === "string" ? idOpcional : null) ||
        document.getElementById("id-contrato-buscar")?.value.trim() ||
        "";
    if (!rawInput) {
        alert("📬 Ingresa un código de contrato válido (ej. #SOL-4821).");
        return;
    }

    const idNormalizado = rawInput.startsWith("#") ? rawInput.toUpperCase() : `#${rawInput.toUpperCase()}`;
    const localMatch =
        obtenerEnviosLocales().find((e) => String(e?.id || "").toUpperCase() === idNormalizado) || null;
    const remotoMatch = await consultarContratoEnFirebase(idNormalizado);
    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id: idNormalizado } : localMatch;

    if (encontrado && esContratoYaEntregado(localMatch) && !esContratoYaEntregado(encontrado)) {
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

    estadoCliente.contratoEnRecepcionId = idNormalizado;

    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    const estadoLlegada = evaluarLlegadaMensajeroDestino(encontrado);

    if (encontrado) {
        const estadoActual = encontrado.estadoOperativo || encontrado.estado || "EN_CUSTODIA";
        const esEntregado = esContratoYaEntregado(encontrado);
        const total = encontrado.liquidacion?.cobroTotalClienteCop ?? encontrado.liquidacion?.cobro_total_cliente_cop ?? 0;
        const metodoPago = encontrado.liquidacion?.metodoPagoMensajero || encontrado.metodoPago || "";
        const textoPago =
            metodoPago === "EFECTIVO_DESTINO" || encontrado.origenTipo === "NEGOCIO_ALIADO"
                ? `$${total.toLocaleString("es-CO")} COP (Pagar al recibir)`
                : `$0 COP (Saldado en origen / Transferencia)`;

        const dirDestino = encontrado.ruta?.destino?.direccion || encontrado.direccion || encontrado.destino || "Punto de entrega registrado";
        const firmaPgpOrigen = encontrado.handshakePgp?.emisor_codigo
            ? ` [PGP: ${encontrado.handshakePgp.emisor_codigo}]`
            : "";
        const nomRemitente = `${encontrado.actores?.emisorNombre || encontrado.remitente || "Nodo Remitente"}${firmaPgpOrigen}`;
        const puntoOrigen = encontrado.ruta?.origen?.direccion || encontrado.puntoRecogida || "Origen registrado";
        const nomDestinatario = encontrado.actores?.destinatarioNombre || encontrado.destinatario || "Destinatario";

        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", esEntregado ? "ENTREGADO_Y_LIBERADO" : estadoActual);
        setTextoSeguro("rec-origen-texto", `${nomRemitente} (${puntoOrigen})`);
        setTextoSeguro("rec-destino-texto", `${dirDestino} (${nomDestinatario})`);
        setTextoSeguro("rec-carga-texto", encontrado.carga || "Paquete bajo custodia");
        setTextoSeguro("rec-recaudo-texto", textoPago);
        setTextoSeguro("token-display", encontrado.cierre?.tokenValidado || encontrado.tokenCierre || generarTokenDeterminista(idNormalizado));

        const subCanalCliente = resolverSubCanalCliente(rolContrato);
        renderizarDetalleShopperEnReceptor(encontrado);
        renderizarEvidenciaP2PEnReceptor(encontrado);
        renderizarChatP2PEnReceptor(encontrado, esEntregado, subCanalCliente);

        if (rolContrato.soloLecturaReceptor) {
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
            if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoLlegada.titulo);
            if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoLlegada.detalle);
            if (btnConfirmar) {
                btnConfirmar.disabled = !estadoLlegada.habilitado;
                btnConfirmar.textContent = esEntregado
                    ? "✅ Entrega Física Ya Confirmada"
                    : estadoLlegada.habilitado
                    ? "✅ Confirmar Pedido Recibido en Mano"
                    : "⏳ Esperando Llegada del Mensajero";
            }
        }
    } else {
        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", "CUSTODIO_EN_RUTA (Verificación Nodal)");
        setTextoSeguro("rec-origen-texto", "Nodo Remitente / Comercio Macondo");
        setTextoSeguro("rec-destino-texto", "Tu punto de entrega registrado");
        setTextoSeguro("rec-carga-texto", "Pedido bajo custodia");
        setTextoSeguro("rec-recaudo-texto", "Verificar acuerdo con origen");
        setTextoSeguro("token-display", generarTokenDeterminista(idNormalizado));
        renderizarDetalleShopperEnReceptor(null);
        renderizarEvidenciaP2PEnReceptor(null);
        renderizarChatP2PEnReceptor(null, true);

        if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoLlegada.titulo);
        if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoLlegada.detalle);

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
    if (!id) return;

    const envios = obtenerEnviosLocales();
    const idBuscado = String(id).toUpperCase();
    const localMatch = envios.find((e) => String(e?.id || "").toUpperCase() === idBuscado) || null;
    const remotoMatch = await consultarContratoEnFirebase(id);
    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id } : localMatch;

    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    if (rolContrato.soloLecturaReceptor) {
        alert("🔒 Este envío fue emitido por ti hacia otro destinatario. Solo el destinatario puede confirmar la recepción física.");
        return;
    }

    const estadoLlegada = evaluarLlegadaMensajeroDestino(encontrado);
    if (!estadoLlegada.habilitado) {
        alert(`⏳ ${estadoLlegada.titulo}: ${estadoLlegada.detalle}`);
        return;
    }

    const carneReceptor = obtenerCarnePGPLocal();
    const codigoReceptor = normalizarCodigoMcn(carneReceptor?.codigo || carneReceptor?.id_firma_nodal);
    const fechaEntrega = new Date().toISOString();
    const privKeyOk = tieneLlavePrivadaDisponible();

    let actaCierre = {
        contratoId: id,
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
                    contratoId: id,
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
                        referenciaId: String(id),
                        hashEvidencia: extraerHashEvidenciaEntrega(encontrado),
                        nota: `Recepción física confirmada sin novedad para ${id} desde pwa-cliente`
                    });
                    aristaPublicadaOk = Boolean(resArista?.ok || resArista?.encolada);
                    console.log(`✅ [WOT_RECEPTOR]: Arista SERVICIO_LIMPIO emitida ${codigoReceptor} -> ${mensajeroCodigo}`);
                } catch (err) {
                    console.warn("⚠️ [WOT_ARISTA_CLIENTE_WARN]:", err);
                }
            }
        }
    } else if (rolContrato.esAutoenvio) {
        console.info(`ℹ️ [WOT_ANTIFRAUDE]: Autoenvío ${id} cerrado sin emitir arista SERVICIO_LIMPIO.`);
    }

    if (encontrado) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
        encontrado.fechaEntrega = fechaEntrega;
        encontrado.actaRecepcionDestinatario = actaCierre;
        if (codigoReceptor) {
            encontrado.destinatarioCodigoMcn = codigoReceptor;
        }
        await guardarPedidoEnPool(encontrado, false);
    }

    await notificarRecepcionEnFirebase(id, fechaEntrega, actaCierre);

    desmontarChatReceptor(id, "destinatario");
    renderizarMisEnviosUI(navegarFn);
    await buscarContratoEntrante(id);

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
        ? `✅ Recepción confirmada${sufijoFirma}${sufijoWoT} para ${id}.`
        : `✅ Recepción confirmada para ${id}. El contrato ha sido cerrado con éxito.`;
    alert(mensaje);
}

/**
 * Consulta /finalizados_pedidos (con respaldo en Bitácora local) y abre/imprime el Acta Inmutable.
 */
export async function abrirActaDesdeBitacoraCliente(contratoId) {
    const idLimpio = String(contratoId || "").trim();
    const clave = idLimpio.replace(/[^A-Za-z0-9_-]/g, "_");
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