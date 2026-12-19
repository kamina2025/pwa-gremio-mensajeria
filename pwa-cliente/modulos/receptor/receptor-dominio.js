/**
 * PROTOCOLO MACONDO SOLAR - DOMINIO Y REGLAS PURAS DEL RECEPTOR
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/receptor/receptor-dominio.js
 */

import { STORAGE_KEYS } from "../cliente-config.js";
import { obtenerCarnePGPLocal } from "../cliente-rol-guard.js";

export const ETIQUETAS_MOTIVO_SHOPPER = {
    SIN_STOCK: "No hay en stock / Agotado",
    PRECIO_NO_COINCIDE: "El precio no coincide",
    SUSTITUTO_DISPONIBLE: "Producto distinto / Consultar cambio",
    COMERCIO_CERRADO: "Comercio cerrado / Sin atención",
    OTRA_NOVEDAD: "Otra novedad en el punto"
};

export const ESTADOS_FINALIZADOS_VALIDOS = new Set(["ENTREGADO", "FINALIZADA", "FINALIZADO"]);

export function esContratoYaEntregado(contrato) {
    if (!contrato) return false;
    const est1 = String(contrato.estado || "").toUpperCase();
    const est2 = String(contrato.estadoOperativo || "").toUpperCase();
    return (
        ESTADOS_FINALIZADOS_VALIDOS.has(est1) ||
        ESTADOS_FINALIZADOS_VALIDOS.has(est2) ||
        contrato._nodoOrigen === "finalizados_pedidos"
    );
}

export function normalizarCodigoMcn(valor) {
    const limpio = String(valor || "").trim().toUpperCase();
    return limpio.startsWith("MCN-") ? limpio : "";
}

export function normalizarListaTareasShopper(contrato) {
    const raw = contrato?.shopper?.tareas ?? contrato?.presenciaMensajero?.shopperChecklist;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") return Object.values(raw);
    return [];
}

export function normalizarTextoIdentidad(valor) {
    return String(valor || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
}

export function normalizarTelefonoIdentidad(tel) {
    return String(tel || "").replace(/\D/g, "").slice(-10);
}

export function extraerHashEvidenciaEntrega(contrato) {
    const evEntrega = contrato?.evidencias?.entrega;
    if (evEntrega?.hashSha256) return String(evEntrega.hashSha256);
    const testigo = contrato?.testigoOpticoEntrega;
    if (typeof testigo === "string") return testigo;
    return String(testigo?.hashSha256 || "");
}

export function obtenerIdentidadLocalCiudadano() {
    const carne = obtenerCarnePGPLocal();
    const clavePerfil = STORAGE_KEYS.PERFIL_CIUDADANO || "macondo_cliente_perfil";
    let perfil = {};
    try {
        perfil = JSON.parse(localStorage.getItem(clavePerfil) || "{}");
    } catch {
        perfil = {};
    }

    return {
        codigoPgp: normalizarCodigoMcn(carne?.codigo || carne?.id_firma_nodal),
        telefono: normalizarTelefonoIdentidad(carne?.telefono || perfil?.telefono || ""),
        nombre: normalizarTextoIdentidad(carne?.nombre || perfil?.nombre || "")
    };
}

/**
 * Discrimina si el usuario actúa como remitente, destinatario o autoenvío.
 */
export function clasificarRolUsuarioEnContrato(contrato) {
    if (!contrato || typeof contrato !== "object") {
        return {
            esRemitente: false,
            esDestinatario: true,
            esAutoenvio: false,
            soloLecturaReceptor: false
        };
    }

    const idLocal = obtenerIdentidadLocalCiudadano();

    const pgpEmisor = normalizarCodigoMcn(
        contrato.actores?.emisorCodigo ||
        contrato.emisorCodigoMcn ||
        contrato.handshakePgp?.emisor_codigo ||
        contrato.firmaRemitentePgp
    );
    const telEmisor = normalizarTelefonoIdentidad(contrato.telefonoRemitente || contrato.remitenteTel || "");
    const nomEmisor = normalizarTextoIdentidad(contrato.actores?.emisorNombre || contrato.remitente || "");

    const pgpReceptor = normalizarCodigoMcn(
        contrato.actores?.destinatarioCodigo ||
        contrato.destinatarioCodigoMcn ||
        contrato.receptorCodigoMcn
    );
    const telReceptor = normalizarTelefonoIdentidad(contrato.telefonoDestinatario || contrato.destinatarioTel || "");
    const nomReceptor = normalizarTextoIdentidad(contrato.actores?.destinatarioNombre || contrato.destinatario || "");

    const esPedidoComercioParaMi = contrato.origenTipo === "NEGOCIO_ALIADO";
    const esAutoenvio =
        contrato.esAutoenvio === true ||
        String(contrato.subModalidad || "").toUpperCase() === "AUTOENVIO" ||
        Boolean(pgpEmisor && pgpReceptor && pgpEmisor === pgpReceptor);

    const comparacionPgpEmisorDisponible = Boolean(idLocal.codigoPgp && pgpEmisor);
    const coincidePgpEmisor = comparacionPgpEmisorDisponible && idLocal.codigoPgp === pgpEmisor;
    const coincideTelEmisor =
        !comparacionPgpEmisorDisponible && Boolean(idLocal.telefono && telEmisor && idLocal.telefono === telEmisor);
    const coincideNomEmisor =
        !comparacionPgpEmisorDisponible &&
        !pgpEmisor &&
        !telEmisor &&
        Boolean(idLocal.nombre && nomEmisor && idLocal.nombre === nomEmisor);

    const coincidePgpReceptor = Boolean(idLocal.codigoPgp && pgpReceptor && idLocal.codigoPgp === pgpReceptor);
    const coincideTelReceptor =
        Boolean(idLocal.telefono && telReceptor && idLocal.telefono === telReceptor);
    const coincideNomReceptor = Boolean(
        !pgpReceptor && !telReceptor && idLocal.nombre && nomReceptor && idLocal.nombre === nomReceptor
    );

    const esRemitente = !esPedidoComercioParaMi && (coincidePgpEmisor || coincideTelEmisor || coincideNomEmisor);
    const esDestinatario =
        esPedidoComercioParaMi ||
        esAutoenvio ||
        coincidePgpReceptor ||
        coincideTelReceptor ||
        coincideNomReceptor ||
        !esRemitente;

    const soloLecturaReceptor = esRemitente && !esAutoenvio;

    return { esRemitente, esDestinatario, esAutoenvio, soloLecturaReceptor };
}

/**
 * Resuelve el subcanal WebRTC aislado para evitar colisión entre 3 participantes.
 */
export function resolverSubCanalCliente(rolContrato) {
    return rolContrato?.soloLecturaReceptor ? "remitente" : "destinatario";
}

export function evaluarLlegadaMensajeroDestino(contrato) {
    if (!contrato) {
        return {
            habilitado: false,
            titulo: "Contrato pendiente de sincronización con mensajero",
            detalle: "Aún no se confirma llegada al destino en la red. Podrás confirmar cuando el mensajero arribe."
        };
    }

    const estadoBase = String(contrato.estado || "").toUpperCase();
    const estadoOp = String(
        contrato.estadoOperativo || contrato.estadoMacroPedido || contrato.estado || ""
    ).toUpperCase();
    const etapaPresencia = String(contrato.presenciaMensajero?.etapa || "").toUpperCase();
    const nodo = String(contrato._nodoOrigen || "");

    if (esContratoYaEntregado(contrato)) {
        return {
            habilitado: false,
            yaEntregado: true,
            titulo: "Entrega física ya completada",
            detalle: "Este contrato ya fue cerrado y certificado."
        };
    }

    const listoParaConfirmar =
        etapaPresencia === "LLEGANDO" ||
        estadoBase === "LLEGANDO" ||
        estadoOp === "LLEGANDO" ||
        estadoOp === "FINALIZAR_PEDIDO";

    if (listoParaConfirmar) {
        return {
            habilitado: true,
            titulo: "Mensajero en punto de entrega",
            detalle: "El mensajero reportó su llegada o está listo para finalizar. Verifica tu paquete, dicta la Llave Token y confirma recepción."
        };
    }

    if (
        etapaPresencia === "RECOGIENDO" ||
        etapaPresencia === "SHOPPER_COMPLETO_ORIGEN" ||
        etapaPresencia === "SHOPPER_NOVEDAD_ORIGEN"
    ) {
        return {
            habilitado: false,
            titulo:
                etapaPresencia === "SHOPPER_NOVEDAD_ORIGEN"
                    ? "⚠️ Mensajero en origen con novedad en compra Shopper"
                    : "🛒 Mensajero gestionando encargo en el punto de origen",
            detalle:
                "Revisa abajo el checklist de artículos y la evidencia P2P de recogida. Podrás confirmar recepción cuando llegue a tu destino."
        };
    }

    if (nodo === "pool_pedidos" || estadoOp === "POOL_DISPONIBLE" || estadoOp === "PENDIENTE") {
        return {
            habilitado: false,
            titulo: "Pedido en espera de asignación de mensajero",
            detalle: "El envío aún está en el Pool disponible. Podrás confirmar cuando el mensajero llegue a tu dirección."
        };
    }

    return {
        habilitado: false,
        titulo: "Mensajero en tránsito hacia el destino",
        detalle: "Por seguridad, la confirmación permanecerá bloqueada hasta que el mensajero reporte llegada (LLEGANDO)."
    };
}