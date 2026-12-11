/**
 * PROTOCOLO MACONDO SOLAR - MOTOR DE TARIFAS JUSTAS, GPS Y DEEP-LINKS
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-tarifas-gps.js
 */

import { TARIFAS_CONFIG } from "./cliente-config.js";

export function obtenerCoordenadasGPS() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error("GPS_NO_SOPORTADO"));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (pos) => {
                resolve({
                    lat: Number(pos.coords.latitude.toFixed(6)),
                    lon: Number(pos.coords.longitude.toFixed(6)),
                    precision: pos.coords.accuracy ? pos.coords.accuracy.toFixed(0) : "N/A"
                });
            },
            (err) => reject(err),
            { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
        );
    });
}

export function calcularDistanciaHaversineKm(coordA, coordB) {
    const R = 6371;
    const dLat = ((coordB.lat - coordA.lat) * Math.PI) / 180;
    const dLon = ((coordB.lon - coordA.lon) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((coordA.lat * Math.PI) / 180) *
            Math.cos((coordB.lat * Math.PI) / 180) *
            Math.sin(dLon / 2) *
            Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c * 1.32).toFixed(1));
}

export function calcularLiquidacionTrayecto(distanciaKm, recargoTipo = 0) {
    const minutosEstimados = Math.round(distanciaKm * 2.8 + 6);
    let costoRodamiento = Math.round((distanciaKm * TARIFAS_CONFIG.VALOR_KM_RODAMIENTO_COP) / 100) * 100;
    let costoTiempo = Math.round((minutosEstimados * TARIFAS_CONFIG.VALOR_MINUTO_OPERATIVO_COP + recargoTipo) / 100) * 100;

    if (costoRodamiento + costoTiempo < TARIFAS_CONFIG.HONORARIO_MINIMO_MENSAJERO_COP) {
        costoTiempo = TARIFAS_CONFIG.HONORARIO_MINIMO_MENSAJERO_COP - costoRodamiento;
    }

    const honorarioMensajeroCop = Math.round((costoRodamiento + costoTiempo) / 500) * 500;
    costoTiempo = honorarioMensajeroCop - costoRodamiento;

    const totalDomicilioCop = honorarioMensajeroCop + TARIFAS_CONFIG.SERVICIO_RED_COP;
    const tarifaCorporativa = Math.round((totalDomicilioCop * 1.42) / 500) * 500;
    const ahorroReal = tarifaCorporativa - totalDomicilioCop;
    const porcentajeAhorro = Math.round((ahorroReal / tarifaCorporativa) * 100);

    return {
        distanciaKm,
        minutosEstimados,
        costoRodamiento,
        costoTiempo,
        honorarioMensajeroCop,
        tarifaServicioCop: TARIFAS_CONFIG.SERVICIO_RED_COP,
        aporteDesarrolladorCop: TARIFAS_CONFIG.APORTE_DESARROLLADOR_COP,
        aporteArcaComunCop: TARIFAS_CONFIG.APORTE_ARCA_COMUN_COP,
        totalClienteCop: totalDomicilioCop,
        tarifaCorporativa,
        ahorroReal,
        porcentajeAhorro
    };
}

export function generarTokenDeterminista(idContrato) {
    let hash = 0;
    const limpio = String(idContrato).toUpperCase().trim();
    for (let i = 0; i < limpio.length; i++) {
        hash = (hash << 5) - hash + limpio.charCodeAt(i);
        hash |= 0;
    }
    const codigo = Math.abs(hash).toString(36).toUpperCase().padStart(5, "0").slice(0, 5);
    return `MCD-${codigo}-SIG`;
}

export function construirUrlWhatsAppMensajero(pedido) {
    const payloadCodificado = encodeURIComponent(JSON.stringify([pedido]));
    const urlPwaMensajero = `https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-mensajero/?payload=${payloadCodificado}`;

    const esAliado = pedido.origenTipo === "NEGOCIO_ALIADO";
    const encabezado = esAliado
        ? `🏪 *DOMICILIO NEGOCIO ALIADO - ${pedido.id}*`
        : `🌿 *SOLICITUD DE ENVÍO CIUDADANO - ${pedido.id}*`;

    const texto =
        `${encabezado}\n` +
        `👤 *Origen:* ${pedido.remitente} (${pedido.telefonoRemitente})\n` +
        `📍 *Recoger en:* ${pedido.puntoRecogida}\n` +
        `🏁 *Entregar en:* ${pedido.direccion} (Recibe: ${pedido.destinatario} - ${pedido.telefono})\n` +
        `📦 *Detalle:* ${pedido.carga}\n` +
        `💵 *Total Cliente:* $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString("es-CO")} COP ` +
        `(Tu honorario íntegro: $${pedido.liquidacion.honorario_mensajero_cop.toLocaleString("es-CO")} | Aporte red: $500)\n` +
        `🔗 *Abrir ruta en PWA Mensajero:*\n${urlPwaMensajero}`;

    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
}

export function construirUrlWhatsAppDestinatario(pedido) {
    const baseUrl = window.location.href.split("?")[0];
    const trackingPayload = encodeURIComponent(JSON.stringify(pedido));
    const urlRastreo = `${baseUrl}?track=${encodeURIComponent(pedido.id)}&data=${trackingPayload}`;

    const texto =
        `📬 *¡Tienes un envío en camino! (${pedido.id})*\n` +
        `👤 *Envía:* ${pedido.remitente}\n` +
        `📦 *Paquete:* ${pedido.carga}\n` +
        `🔑 *Tu Llave de Recepción:* *${pedido.tokenCierre}*\n` +
        `📲 *Rastrea y muestra tu llave al mensajero aquí:*\n${urlRastreo}`;

    const telLimpio = (pedido.telefono || "").replace(/\D/g, "");
    const prefijoTel = telLimpio.length === 10 ? `57${telLimpio}` : telLimpio;
    return `https://wa.me/${prefijoTel}?text=${encodeURIComponent(texto)}`;
}

export function construirUrlWhatsAppComercio(negocio, pedido, resumenComanda, notaComanda, subtotalProductos) {
    const msgComercio =
        `🏪 *NUEVO PEDIDO MACONDO (0% COMISIÓN) - ${pedido.id}*\n` +
        `👤 *Cliente:* ${pedido.destinatario} (${pedido.telefono})\n` +
        `📍 *Entregar en:* ${pedido.direccion}\n` +
        `🍽️ *Comanda:* ${resumenComanda}\n` +
        `${notaComanda ? `📝 *Nota:* ${notaComanda}\n` : ""}` +
        `💰 *Valor limpio para tu negocio:* $${subtotalProductos.toLocaleString("es-CO")} COP (Sin descuentos)\n` +
        `🔑 *Llave de entrega:* ${pedido.tokenCierre}`;

    const telComercio = negocio.telefono.replace(/\D/g, "");
    const telComercioCO = telComercio.length === 10 ? `57${telComercio}` : telComercio;
    return `https://wa.me/${telComercioCO}?text=${encodeURIComponent(msgComercio)}`;
}