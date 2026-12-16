/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR REMITENTE DUAL (ENVÍO DIRECTO + SHOPPER),
 * COTIZACIÓN SOBERANA Y EMISIÓN DE CONTRATO PGP
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-envios-remitente.js
 */

import { estadoCliente } from "./cliente-config.js";
import { guardarPedidoEnPool } from "./cliente-persistencia.js";
import {
    calcularDistanciaHaversineKm,
    calcularLiquidacionTrayecto,
    generarTokenDeterminista,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppDestinatario
} from "./cliente-tarifas-gps.js";
import {
    actualizarMapaVerificacionCliente,
    sincronizarDireccionesConMapa
} from "./cliente-mapa-verificacion.js";
import { sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { setTextoSeguro, generarIdContratoUnico } from "./cliente-dom-utils.js";
import {
    obtenerCarnePGPLocal,
    verificarRequisitosRemitentePGP
} from "./cliente-rol-guard.js";
import {
    obtenerSubModalidadActiva,
    obtenerVoucherCargado,
    seleccionarSubModalidadEnvio as seleccionarSubModalidadBase,
    agregarTareaShopper as agregarTareaShopperBase,
    eliminarTareaShopper as eliminarTareaShopperBase,
    toggleAdelantoShopper,
    validarReglasShopperYFinanzas,
    cambiarMetodoPagoMensajero,
    cambiarEstadoPagoMercancia,
    procesarVoucherPagoExterno,
    reiniciarEstadoShopperYFinanzas
} from "./remitente/remitente-shopper-finanzas.js";
import {
    invalidarCacheGeocoding,
    completarPasoSolicitar,
    reiniciarAcordeonesSolicitar,
    guardarAprendizajePinMapa,
    inicializarConstructoresDireccionCliente as inicializarConstructoresBase,
    capturarGeolocalizacion as capturarGeolocalizacionBase
} from "./remitente/remitente-geo-acordeones.js";

let despachandoContrato = false;

function limpiarTelefonoColombia(telRaw) {
    return String(telRaw || "").replace(/\D/g, "");
}

function esCelularColombiaValido(telLimpio) {
    return /^3\d{9}$/.test(telLimpio);
}

// ============================================================================
// WRAPPERS CON RECÁLCULO REACTIVO DE TARIFA
// ============================================================================
export function seleccionarSubModalidadEnvio(modo = "ENVIO_DIRECTO") {
    seleccionarSubModalidadBase(modo, recalcularSiActivo);
}

export function agregarTareaShopper() {
    agregarTareaShopperBase(recalcularSiActivo);
}

export function eliminarTareaShopper(index) {
    eliminarTareaShopperBase(index, recalcularSiActivo);
}

export function inicializarConstructoresDireccionCliente() {
    inicializarConstructoresBase(recalcularSiActivo);
}

export function capturarGeolocalizacion(campo) {
    return capturarGeolocalizacionBase(campo, recalcularSiActivo);
}

export {
    toggleAdelantoShopper,
    cambiarMetodoPagoMensajero,
    cambiarEstadoPagoMercancia,
    procesarVoucherPagoExterno,
    completarPasoSolicitar,
    reiniciarAcordeonesSolicitar,
    guardarAprendizajePinMapa
};

// ============================================================================
// COTIZACIÓN SOBERANA Y EMISIÓN DE CONTRATO PGP
// ============================================================================
export async function calcularTarifaSoberanaReal() {
    const remNombre = document.getElementById("remitente-nombre")?.value.trim() || "";
    const remTel = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const origen = document.getElementById("comun-origen")?.value.trim() || "";
    const destNombre = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const destTel = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    const destino = document.getElementById("comun-destino")?.value.trim() || "";
    const carga = document.getElementById("comun-carga")?.value.trim() || "";
    const tipoEnvio = document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno";

    if (!remNombre || !remTel || !origen || !destNombre || !destTel || !destino || !carga) {
        alert("🌿 Completa los datos de origen, entrega y descripción del envío/encargo para calcular.");
        return;
    }

    if (!esCelularColombiaValido(remTel) || !esCelularColombiaValido(destTel)) {
        alert("📱 Verifica los números de WhatsApp: deben tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    const estadoPagoMercancia = document.getElementById("comun-estado-pago-mercancia")?.value || "NO_APLICA";
    const reglas = validarReglasShopperYFinanzas(estadoPagoMercancia);
    if (!reglas.ok) {
        alert(reglas.error);
        return;
    }

    if (!estadoCliente.coordsOrigen || !estadoCliente.coordsDestino) {
        await sincronizarDireccionesConMapa(false);
    }

    let distanciaKm = parseFloat(document.getElementById("comun-distancia-est")?.value || "5.0");
    if (Number.isNaN(distanciaKm) || distanciaKm <= 0) distanciaKm = 5.0;
    let fuenteTelemetria = "Estimación urbana";

    if (estadoCliente.coordsOrigen && estadoCliente.coordsDestino) {
        const kmGps = calcularDistanciaHaversineKm(estadoCliente.coordsOrigen, estadoCliente.coordsDestino);
        if (kmGps >= 0.3) {
            distanciaKm = kmGps;
            fuenteTelemetria = `GPS / OSM verificado (${distanciaKm} km)`;
        }
    }

    const subModalidad = obtenerSubModalidadActiva();
    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : tipoEnvio === "diligencia" ? 2000 : 0;
    const cot = calcularLiquidacionTrayecto(distanciaKm, recargoTipo, {
        subModalidad,
        tareas: reglas.tareasValidas
    });
    estadoCliente.ultimaCotizacion = cot;

    setTextoSeguro("badge-telemetria-ruta", `${fuenteTelemetria} · ~${cot.minutosEstimados} min`);
    setTextoSeguro("precio-corpo", `$${cot.tarifaCorporativa.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-macondo", `$${cot.totalClienteCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-ahorro", `$${cot.ahorroReal.toLocaleString("es-CO")} COP (${cot.porcentajeAhorro}%)`);

    setTextoSeguro("calc-rodamiento", `$${cot.costoRodamiento.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-tiempo", `$${cot.costoTiempo.toLocaleString("es-CO")} COP`);

    const filaShopper = document.getElementById("fila-calc-shopper");
    if (filaShopper) {
        filaShopper.style.display = cot.recargoShopperCop > 0 ? "flex" : "none";
    }
    setTextoSeguro("calc-shopper", `$${cot.recargoShopperCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-honorario", `$${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-dev", `$${cot.aporteDesarrolladorCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-arca", `$${cot.aporteArcaComunCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-servicio", `$${cot.tarifaServicioCop.toLocaleString("es-CO")} COP`);

    const modulo = document.getElementById("modulo-contra-monopolio");
    const btnLanzar = document.getElementById("btn-comun-lanzar");
    if (modulo) modulo.style.display = "block";

    const tieneCarneRemitente = verificarRequisitosRemitentePGP();
    if (btnLanzar) btnLanzar.disabled = !tieneCarneRemitente;
}

export function recalcularSiActivo() {
    const modulo = document.getElementById("modulo-contra-monopolio");
    if (modulo && modulo.style.display === "block") {
        calcularTarifaSoberanaReal();
    } else {
        estadoCliente.ultimaCotizacion = null;
    }
}

export async function lanzarPedidoComun(onPedidoCreado, navegarFn) {
    if (despachandoContrato) return;

    const carneRemitente = obtenerCarnePGPLocal();
    if (!carneRemitente) {
        verificarRequisitosRemitentePGP(null);
        alert("⚠️ Como Remitente debes crear o activar primero tu Carné Digital PGP en 'Mi Perfil y Carné'.");
        if (typeof navegarFn === "function") {
            navegarFn("vista-perfil");
        } else {
            window.navegarVista?.("vista-perfil");
        }
        return;
    }

    if (!estadoCliente.ultimaCotizacion) {
        await calcularTarifaSoberanaReal();
        if (!estadoCliente.ultimaCotizacion) return;
    }

    const remTelLimpio = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const destTelLimpio = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    if (!esCelularColombiaValido(remTelLimpio) || !esCelularColombiaValido(destTelLimpio)) {
        alert("📱 Verifica los números de WhatsApp antes de lanzar el pedido (10 dígitos empezando en 3).");
        return;
    }

    const estadoPagoMercancia = document.getElementById("comun-estado-pago-mercancia")?.value || "NO_APLICA";
    const reglas = validarReglasShopperYFinanzas(estadoPagoMercancia);
    if (!reglas.ok) {
        alert(reglas.error);
        return;
    }

    const subModalidad = obtenerSubModalidadActiva();
    const voucherCargado = obtenerVoucherCargado();
    const metodoPagoMensajero = document.getElementById("comun-pago")?.value || "EFECTIVO_ORIGEN";
    const canalPagoMercancia =
        estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE"
            ? document.getElementById("comun-canal-mercancia")?.value || "NEQUI"
            : null;
    const referenciaVoucher = document.getElementById("comun-voucher-ref")?.value.trim() || "";

    despachandoContrato = true;
    const btnLanzar = document.getElementById("btn-comun-lanzar");
    if (btnLanzar) btnLanzar.disabled = true;

    const idContrato = generarIdContratoUnico();
    const tokenCierre = generarTokenDeterminista(idContrato);
    const cot = estadoCliente.ultimaCotizacion;

    let payloadPedido = {
        id: idContrato,
        tokenCierre,
        origenTipo: "CLIENTE_PARTICULAR",
        subModalidad,
        emisorCodigoMcn: carneRemitente.codigo,
        remitente: document.getElementById("remitente-nombre")?.value.trim() || carneRemitente.nombre || "",
        telefonoRemitente: remTelLimpio,
        puntoRecogida: document.getElementById("comun-origen")?.value.trim() || "",
        latOrigen: estadoCliente.coordsOrigen ? estadoCliente.coordsOrigen.lat : null,
        lngOrigen: estadoCliente.coordsOrigen ? estadoCliente.coordsOrigen.lon : null,
        coordsOrigen: estadoCliente.coordsOrigen
            ? { lat: estadoCliente.coordsOrigen.lat, lng: estadoCliente.coordsOrigen.lon }
            : null,
        destinatario: document.getElementById("destinatario-nombre")?.value.trim() || "",
        telefono: destTelLimpio,
        direccion: document.getElementById("comun-destino")?.value.trim() || "",
        tipoEnvio: document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno",
        carga: document.getElementById("comun-carga")?.value.trim() || "",
        metodoPago: metodoPagoMensajero,
        lat: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lat : null,
        lng: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lon : null,
        coordsDestino: estadoCliente.coordsDestino
            ? { lat: estadoCliente.coordsDestino.lat, lng: estadoCliente.coordsDestino.lon }
            : null,
        shopper: {
            habilitado: subModalidad === "SHOPPER_TAREAS",
            tareas: reglas.tareasValidas,
            requiereAdelantoMensajero: reglas.requiereAdelanto,
            topeAdelantoCop: reglas.topeAdelantoCop
        },
        finanzasExternas: {
            pwaIntermediaDinero: false,
            estadoPagoMercancia,
            canalPagoMercancia,
            voucherMercancia:
                estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE" && voucherCargado
                    ? {
                          adjunto: true,
                          hashSha256: voucherCargado.hashSha256,
                          referencia: referenciaVoucher,
                          dataUrl: voucherCargado.dataUrl
                      }
                    : null,
            metodoPagoMensajero,
            alertaAntifraudeMensajero: metodoPagoMensajero === "TRANSFERENCIA_AL_ENTREGAR"
        },
        ahorroEstimadoCop: cot.ahorroReal,
        liquidacion: {
            recargo_shopper_tareas_cop: cot.recargoShopperCop || 0,
            honorario_mensajero_cop: cot.honorarioMensajeroCop,
            tarifa_servicio_cop: cot.tarifaServicioCop,
            cobro_total_cliente_cop: cot.totalClienteCop,
            pendiente_reportar_cop: cot.tarifaServicioCop,
            desglose_reporte: {
                desarrollo_mantenimiento_cop: cot.aporteDesarrolladorCop,
                arca_comun_cop: cot.aporteArcaComunCop
            }
        },
        estado: "POOL_DISPONIBLE",
        fechaCreacion: new Date().toISOString()
    };

    if (window.MacondoIdentidad?.generarSelloPedidoCliente) {
        try {
            const selloPgp = await window.MacondoIdentidad.generarSelloPedidoCliente(payloadPedido);
            payloadPedido.handshakePgp = selloPgp;
            payloadPedido.hashContratoPgp = selloPgp.hash_contrato;
        } catch (err) {
            console.warn("⚠️ [PGP_FIRMA_PEDIDO]: Error generando sello PGP del cliente:", err);
        }
    }

    if (window.MacondoHandshakePedido?.firmarContratoPedidoMacondo) {
        try {
            payloadPedido = await window.MacondoHandshakePedido.firmarContratoPedidoMacondo(payloadPedido);
        } catch (err) {
            console.warn("⚠️ [HANDSHAKE_FIRMA_PEDIDO]:", err);
        }
    }

    if (estadoCliente.coordsOrigen) {
        guardarAprendizajePinMapa("ORIGEN", estadoCliente.coordsOrigen.lat, estadoCliente.coordsOrigen.lon, true);
    }
    if (estadoCliente.coordsDestino) {
        guardarAprendizajePinMapa("DESTINO", estadoCliente.coordsDestino.lat, estadoCliente.coordsDestino.lon, true);
    }

    const logs = [
        `🔐 [CARNÉ_PGP]: Emisor verificado ${carneRemitente.codigo}`,
        `🌱 [CONTRATO_${subModalidad}]: Identificador generado ${idContrato}`,
        `📍 [VECTORES_GPS]: Origen (${payloadPedido.latOrigen ?? "N/A"}, ${payloadPedido.lngOrigen ?? "N/A"}) -> Destino (${payloadPedido.lat ?? "N/A"}, ${payloadPedido.lng ?? "N/A"})`,
        `🔑 [LLAVE_RECEPTOR]: Token de liberación ${tokenCierre} vinculado`,
        `💚 [HONORARIO]: $${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP íntegros para el mensajero`,
        "☁️ [FIREBASE_POOL]: Publicando contrato firmado en pool abierto..."
    ];

    const overlay = document.getElementById("overlay-cifrando");
    const consolaLogs = document.getElementById("log-consola-cifrado");
    if (overlay) overlay.style.display = "flex";
    if (consolaLogs) consolaLogs.textContent = "";

    let i = 0;
    const animarLogs = async () => {
        if (i < logs.length) {
            if (consolaLogs) {
                consolaLogs.textContent += logs[i] + "\n";
                consolaLogs.scrollTop = consolaLogs.scrollHeight;
            }
            i++;
            setTimeout(animarLogs, 180);
        } else {
            try {
                await guardarPedidoEnPool(payloadPedido, true);
                if (consolaLogs) consolaLogs.textContent += "✅ [POOL_SYNC]: Contrato firmado visible para mensajeros.\n";
            } catch {
                if (consolaLogs) {
                    consolaLogs.textContent +=
                        "⚠️ [OFFLINE_LOCAL]: Guardado localmente; listo para compartir por WhatsApp.\n";
                }
            } finally {
                despachandoContrato = false;
                if (btnLanzar) btnLanzar.disabled = false;
            }

            setTimeout(() => {
                if (overlay) overlay.style.display = "none";
                mostrarConfirmacionEnvio(payloadPedido);
                if (typeof onPedidoCreado === "function") onPedidoCreado();
            }, 300);
        }
    };
    animarLogs();
}

function mostrarConfirmacionEnvio(pedido) {
    const panel = document.getElementById("panel-contrato-activo");
    const btnWaMensajero = document.getElementById("btn-whatsapp-directo");
    const btnWaDestinatario = document.getElementById("btn-whatsapp-destinatario");
    const tarifaRed = pedido.liquidacion?.tarifa_servicio_cop ?? 500;
    const etiquetaModo = pedido.subModalidad === "SHOPPER_TAREAS" ? "🛒 Encargo Shopper" : "📦 Envío Directo";

    setTextoSeguro("contrato-id-badge", pedido.id);
    setTextoSeguro(
        "contrato-resumen-texto",
        `${etiquetaModo}: ${pedido.puntoRecogida} hacia ${pedido.direccion}. ` +
            `Total servicio al mensajero: $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString("es-CO")} COP ` +
            `($${pedido.liquidacion.honorario_mensajero_cop.toLocaleString("es-CO")} honorarios + $${tarifaRed.toLocaleString("es-CO")} red). ` +
            `Llave de entrega del destinatario: ${pedido.tokenCierre}.`
    );

    if (btnWaMensajero) btnWaMensajero.href = construirUrlWhatsAppMensajero(pedido);
    if (btnWaDestinatario) btnWaDestinatario.href = construirUrlWhatsAppDestinatario(pedido);

    if (panel) {
        panel.style.display = "block";
        panel.scrollIntoView({ behavior: "smooth" });
    }
}

export function reiniciarFormularioCliente(onPostReinicio) {
    [
        "comun-origen",
        "destinatario-nombre",
        "destinatario-tel",
        "comun-destino",
        "comun-carga",
        "comun-voucher-ref",
        "shopper-monto-adelanto"
    ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    reiniciarEstadoShopperYFinanzas(recalcularSiActivo);

    sincronizarValorEnConstructor("comun-origen", "");
    sincronizarValorEnConstructor("comun-destino", "");
    reiniciarAcordeonesSolicitar();

    invalidarCacheGeocoding();
    estadoCliente.coordsOrigen = null;
    estadoCliente.coordsDestino = null;
    estadoCliente.ultimaCotizacion = null;
    despachandoContrato = false;

    ["geo-log-origen", "geo-log-destino"].forEach((id) => {
        const logEl = document.getElementById(id);
        if (logEl) {
            logEl.textContent = "Sensor GPS en espera";
            logEl.style.color = "";
        }
    });

    const modContra = document.getElementById("modulo-contra-monopolio");
    const modConf = document.getElementById("panel-contrato-activo");
    const btnLanzar = document.getElementById("btn-comun-lanzar");

    if (modContra) modContra.style.display = "none";
    if (modConf) modConf.style.display = "none";
    if (btnLanzar) btnLanzar.disabled = true;

    verificarRequisitosRemitentePGP();
    if (typeof onPostReinicio === "function") onPostReinicio();
    actualizarMapaVerificacionCliente();
    window.scrollTo({ top: 0, behavior: "smooth" });
}