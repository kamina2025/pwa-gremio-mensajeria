/**
 * PROTOCOLO MACONDO SOLAR - FIRMA PGP DE PEDIDOS Y RECEPCIÓN BILATERAL
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/handshake-pedido-cliente.js
 */

export async function firmarPayloadPedidoCliente(payloadPedido) {
    if (!payloadPedido || typeof payloadPedido !== "object") return payloadPedido;

    let resultado = { ...payloadPedido };

    if (window.MacondoIdentidad?.generarSelloPedidoCliente) {
        try {
            const selloPgp = await window.MacondoIdentidad.generarSelloPedidoCliente(resultado);
            if (selloPgp && typeof selloPgp === "object") {
                resultado = {
                    ...resultado,
                    handshakePgp: selloPgp,
                    firmaEmisorCodigo: selloPgp.emisor_codigo || resultado.emisorCodigoMcn || null,
                    hashContratoPgp: selloPgp.hash_contrato || null
                };
            }
        } catch (err) {
            console.warn("⚠️ [HANDSHAKE_CLIENTE]: No se pudo generar el sello PGP del pedido:", err);
        }
    }

    return resultado;
}

export const firmarContratoPedidoMacondo = firmarPayloadPedidoCliente;

export async function confirmarRecepcionConHandshake(pedido, opciones = {}) {
    if (!window.MacondoIdentidad?.ejecutarHandshakeEntregaPedido) {
        return { ok: false, motivo: "Motor de identidad no cargado" };
    }

    return await window.MacondoIdentidad.ejecutarHandshakeEntregaPedido({
        pedido,
        fase: "ENTREGA",
        gpsActual: opciones.gpsActual || null,
        tratoHumano: opciones.tratoHumano || "CORDIAL",
        resultadoOperativo: opciones.resultadoOperativo || "LIMPIO",
        motivoIncidente: opciones.motivoIncidente || ""
    });
}

if (typeof window !== "undefined") {
    window.MacondoHandshakePedido = Object.freeze({
        firmarPayloadPedidoCliente,
        firmarContratoPedidoMacondo,
        confirmarRecepcionConHandshake
    });
}