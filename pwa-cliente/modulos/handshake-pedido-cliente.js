/**
 * PROTOCOLO MACONDO SOLAR - FIRMA PGP DE PEDIDOS Y RECEPCIÓN BILATERAL
 * Ubicación: pwa-cliente/modulos/handshake-pedido-cliente.js
 */

export async function firmarPayloadPedidoCliente(payloadPedido) {
    if (!window.MacondoIdentidad?.generarSelloPedidoCliente) {
        return payloadPedido;
    }

    const selloPgp = await window.MacondoIdentidad.generarSelloPedidoCliente(payloadPedido);
    return {
        ...payloadPedido,
        handshakePgp: selloPgp,
        firmaEmisorCodigo: selloPgp.emisor_codigo,
        hashContratoPgp: selloPgp.hash_contrato
    };
}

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