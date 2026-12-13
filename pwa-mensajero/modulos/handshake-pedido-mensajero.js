/**
 * CIBERUN / MACONDO P2P - CO-FIRMA PGP EN RECOGIDA Y ENTREGA DEL MENSAJERO
 * Ubicación: pwa-mensajero/modulos/handshake-pedido-mensajero.js
 */

export async function cerrarPasoPedidoConHandshake({
    pedido,
    fase = "ENTREGA",
    gpsActual = null,
    hashTestigoOptico = "",
    tratoHumano = "CORDIAL",
    resultadoOperativo = "LIMPIO",
    motivoIncidente = ""
}) {
    if (!window.MacondoIdentidad?.ejecutarHandshakeEntregaPedido) {
        throw new Error("El módulo de Identidad PGP no está disponible en esta sesión.");
    }

    const resultado = await window.MacondoIdentidad.ejecutarHandshakeEntregaPedido({
        pedido,
        fase,
        gpsActual,
        hashTestigoOptico,
        tratoHumano,
        resultadoOperativo,
        motivoIncidente
    });

    // Adjuntar el recibo criptográfico al contrato local del mensajero
    pedido.handshakeCierreMensajero = resultado.actaHandshake;
    pedido.auditoriaHumanidadOk = resultado.presenciaFisicaVerificada;
    pedido.accionComunitariaAplicada = resultado.accionComunitaria;

    return resultado;
}