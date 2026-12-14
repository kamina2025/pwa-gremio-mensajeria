/**
 * PROTOCOLO MACONDO SOLAR - FLUJO REMITENTE (CON FIRMA PGP), TARIFA SOBERANA Y APRENDIZAJE GEO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-envios-remitente.js
 */

import { estadoCliente } from "./cliente-config.js";
import { guardarPedidoEnPool } from "./cliente-persistencia.js";
import {
    obtenerCoordenadasGPS,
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
import {
    montarConstructorDireccion,
    geocodificarDireccionEstructuradaCali,
    sincronizarValorEnConstructor,
    obtenerEstructuraDesdeInput
} from "./cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "./cliente-geocode-db.js";
import { actualizarResumenPedidoNegocio } from "./cliente-negocios.js";
import { setTextoSeguro, generarIdContratoUnico } from "./cliente-dom-utils.js";
import {
    obtenerCarnePGPLocal,
    verificarRequisitosRemitentePGP
} from "./cliente-rol-guard.js";

const ultimasCoordsAprendidas = { ORIGEN: "", DESTINO: "" };
const timersAprendizajePin = { ORIGEN: null, DESTINO: null };
const secuenciaGeocoding = { ORIGEN: 0, DESTINO: 0, NEGOCIO: 0 };
const ultimaFirmaConsulta = { ORIGEN: "", DESTINO: "", NEGOCIO: "" };
let despachandoContrato = false;

function limpiarTelefonoColombia(telRaw) {
    return String(telRaw || "").replace(/\D/g, "");
}

function esCelularColombiaValido(telLimpio) {
    return /^3\d{9}$/.test(telLimpio);
}

function barrioListoParaConsultar(estructura) {
    const barrio = String(estructura?.barrio || "").trim();
    return barrio.length === 0 || barrio.length >= 3;
}

function construirFirmaConsulta(textoEstandar, estructura) {
    const textoNorm = String(textoEstandar || "").trim().toLowerCase();
    const barrioNorm = String(estructura?.barrio || "").trim().toLowerCase();
    return `${textoNorm}|${barrioNorm}`;
}

export function guardarAprendizajePinMapa(tipoPunto, lat, lng, inmediato = false) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const inputEl = document.getElementById(inputId);
    const direccion = inputEl?.value?.trim();
    if (!direccion || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        console.warn(`⚠️ [GEO_DB_LEARN]: Datos insuficientes para aprender pin ${tipoPunto}.`, { direccion, lat, lng });
        return;
    }

    const latFixed = Number(lat.toFixed(6));
    const lngFixed = Number(lng.toFixed(6));
    const firmaActual = `${direccion.toLowerCase()}|${latFixed},${lngFixed}`;

    if (ultimasCoordsAprendidas[tipoPunto] === firmaActual) return;

    const persistir = () => {
        ultimasCoordsAprendidas[tipoPunto] = firmaActual;
        const estructura = obtenerEstructuraDesdeInput(inputEl) || {};
        console.log(
            `📌 [GEO_DB_LEARN]: Guardando punto verificado ${tipoPunto} -> "${direccion}" (${latFixed}, ${lngFixed})`
        );

        registrarCoordenadaVerificada({
            direccion,
            estructura,
            lat: latFixed,
            lng: lngFixed,
            fuente: inmediato ? "PEDIDO_CONFIRMADO" : "PIN_CLIENTE"
        });
    };

    if (timersAprendizajePin[tipoPunto]) {
        clearTimeout(timersAprendizajePin[tipoPunto]);
        timersAprendizajePin[tipoPunto] = null;
    }

    if (inmediato) {
        persistir();
    } else {
        timersAprendizajePin[tipoPunto] = setTimeout(persistir, 600);
    }
}

export function inicializarConstructoresDireccionCliente() {
    console.log("🧭 [GEO_BUILDER]: Montando constructores estructurados de dirección...");

    montarConstructorDireccion({
        contenedorId: "builder-comun-origen",
        inputDestinoId: "comun-origen",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.ORIGEN && estadoCliente.coordsOrigen) return;
            ultimaFirmaConsulta.ORIGEN = firma;

            const ticket = ++secuenciaGeocoding.ORIGEN;
            console.log(`🔍 [GEO_BUILDER_ORIGEN #${ticket}]: Consultando -> "${textoEstandar}"`, estructura);

            const logEl = document.getElementById("geo-log-origen");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.ORIGEN) {
                console.log(`⏭️ [GEO_BUILDER_ORIGEN #${ticket}]: Respuesta rezagada descartada.`);
                return;
            }

            if (coords) {
                estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
                console.log(
                    `✅ [GEO_BUILDER_ORIGEN #${ticket}]: Ubicado vía ${coords.fuente} -> (${coords.lat}, ${coords.lon}) [${coords.queryUsada}]`
                );
                if (logEl) {
                    logEl.textContent = `🌿 Origen fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                recalcularSiActivo();
            } else {
                ultimaFirmaConsulta.ORIGEN = "";
                console.warn(`⚠️ [GEO_BUILDER_ORIGEN #${ticket}]: Sin coincidencia exacta para "${textoEstandar}".`);
                if (logEl) {
                    logEl.textContent = "⚠️ Cruce no hallado; ajusta el pin A manualmente en el mapa.";
                    logEl.style.color = "var(--danger-coral)";
                }
            }
        }
    });

    montarConstructorDireccion({
        contenedorId: "builder-comun-destino",
        inputDestinoId: "comun-destino",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.DESTINO && estadoCliente.coordsDestino) return;
            ultimaFirmaConsulta.DESTINO = firma;

            const ticket = ++secuenciaGeocoding.DESTINO;
            console.log(`🔍 [GEO_BUILDER_DESTINO #${ticket}]: Consultando -> "${textoEstandar}"`, estructura);

            const logEl = document.getElementById("geo-log-destino");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.DESTINO) {
                console.log(`⏭️ [GEO_BUILDER_DESTINO #${ticket}]: Respuesta rezagada descartada.`);
                return;
            }

            if (coords) {
                estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };
                console.log(
                    `✅ [GEO_BUILDER_DESTINO #${ticket}]: Ubicado vía ${coords.fuente} -> (${coords.lat}, ${coords.lon}) [${coords.queryUsada}]`
                );
                if (logEl) {
                    logEl.textContent = `🌿 Destino fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                recalcularSiActivo();
            } else {
                ultimaFirmaConsulta.DESTINO = "";
                console.warn(`⚠️ [GEO_BUILDER_DESTINO #${ticket}]: Sin coincidencia exacta para "${textoEstandar}".`);
                if (logEl) {
                    logEl.textContent = "⚠️ Cruce no hallado; ajusta el pin B manualmente en el mapa.";
                    logEl.style.color = "var(--danger-coral)";
                }
            }
        }
    });

    montarConstructorDireccion({
        contenedorId: "builder-neg-cliente-direccion",
        inputDestinoId: "neg-cliente-direccion",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.NEGOCIO && estadoCliente.coordsNegocioCliente) return;
            ultimaFirmaConsulta.NEGOCIO = firma;

            const ticket = ++secuenciaGeocoding.NEGOCIO;
            console.log(`🔍 [GEO_BUILDER_NEGOCIO #${ticket}]: Consultando entrega -> "${textoEstandar}"`, estructura);

            const logEl = document.getElementById("geo-log-negocio");
            if (logEl) {
                logEl.textContent = "🧭 Calculando distancia real al comercio...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.NEGOCIO) return;

            if (coords) {
                estadoCliente.coordsNegocioCliente = { lat: coords.lat, lon: coords.lon };
                console.log(`✅ [GEO_BUILDER_NEGOCIO #${ticket}]: Ubicado vía ${coords.fuente} -> (${coords.lat}, ${coords.lon})`);
                if (logEl) {
                    logEl.textContent = `🌿 Entrega ubicada (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
            } else {
                ultimaFirmaConsulta.NEGOCIO = "";
                console.warn(`⚠️ [GEO_BUILDER_NEGOCIO #${ticket}]: No se pudo geocodificar "${textoEstandar}".`);
            }
            await actualizarResumenPedidoNegocio();
        }
    });
}

export async function capturarGeolocalizacion(campo) {
    const logElemento = document.getElementById(`geo-log-${campo}`);
    const inputElemento = document.getElementById(`comun-${campo}`);
    if (!logElemento || !inputElemento) return;

    console.log(`🛰️ [GPS_SENSOR]: Solicitando coordenadas satelitales para '${campo}'...`);
    logElemento.textContent = "🛰️ Sincronizando coordenadas satelitales...";
    logElemento.style.color = "var(--solar-amber)";

    try {
        const coords = await obtenerCoordenadasGPS();
        if (campo === "origen") {
            secuenciaGeocoding.ORIGEN++;
            ultimaFirmaConsulta.ORIGEN = "";
            estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
        }
        if (campo === "destino") {
            secuenciaGeocoding.DESTINO++;
            ultimaFirmaConsulta.DESTINO = "";
            estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };
        }

        inputElemento.value = `${coords.lat}, ${coords.lon}`;
        sincronizarValorEnConstructor(`comun-${campo}`, inputElemento.value);
        console.log(`✅ [GPS_SENSOR]: '${campo}' fijado -> (${coords.lat}, ${coords.lon}) +/- ${coords.precision}m`);

        logElemento.textContent = `🌿 Ubicación fijada (+/- ${coords.precision} m)`;
        logElemento.style.color = "var(--chlorophyll)";
        await actualizarMapaVerificacionCliente();
        recalcularSiActivo();
    } catch (err) {
        console.warn(`⚠️ [GPS_SENSOR]: Error capturando GPS para '${campo}':`, err);
        logElemento.textContent = "⚠️ No se obtuvo señal GPS. Escribe la dirección manualmente.";
        logElemento.style.color = "var(--danger-coral)";
    }
}

export async function calcularTarifaSoberanaReal() {
    console.log("🧮 [TARIFA_SOBERANA]: Iniciando cálculo de tarifa...");
    const remNombre = document.getElementById("remitente-nombre")?.value.trim() || "";
    const remTel = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const origen = document.getElementById("comun-origen")?.value.trim() || "";
    const destNombre = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const destTel = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    const destino = document.getElementById("comun-destino")?.value.trim() || "";
    const carga = document.getElementById("comun-carga")?.value.trim() || "";
    const tipoEnvio = document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno";

    if (!remNombre || !remTel || !origen || !destNombre || !destTel || !destino || !carga) {
        console.warn("⚠️ [TARIFA_SOBERANA]: Campos obligatorios incompletos en formulario.", {
            remNombre: Boolean(remNombre),
            remTel: Boolean(remTel),
            origen: Boolean(origen),
            destNombre: Boolean(destNombre),
            destTel: Boolean(destTel),
            destino: Boolean(destino),
            carga: Boolean(carga)
        });
        alert("🌿 Completa los datos de recogida, entrega y descripción del paquete para calcular tu envío.");
        return;
    }

    if (!esCelularColombiaValido(remTel) || !esCelularColombiaValido(destTel)) {
        console.warn("⚠️ [TARIFA_SOBERANA]: Número de WhatsApp inválido.", { remTel, destTel });
        alert("📱 Verifica los números de WhatsApp: deben tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    if (!estadoCliente.coordsOrigen || !estadoCliente.coordsDestino) {
        console.log("🗺️ [TARIFA_SOBERANA]: Sincronizando coordenadas faltantes antes de liquidar...");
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

    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : tipoEnvio === "diligencia" ? 2000 : 0;
    const cot = calcularLiquidacionTrayecto(distanciaKm, recargoTipo);
    estadoCliente.ultimaCotizacion = cot;

    console.log("💚 [TARIFA_SOBERANA]: Liquidación calculada ->", {
        distanciaKm,
        fuenteTelemetria,
        totalClienteCop: cot.totalClienteCop,
        honorarioMensajeroCop: cot.honorarioMensajeroCop,
        ahorroReal: cot.ahorroReal
    });

    setTextoSeguro("badge-telemetria-ruta", `${fuenteTelemetria} · ~${cot.minutosEstimados} min`);
    setTextoSeguro("precio-corpo", `$${cot.tarifaCorporativa.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-macondo", `$${cot.totalClienteCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-ahorro", `$${cot.ahorroReal.toLocaleString("es-CO")} COP (${cot.porcentajeAhorro}%)`);

    setTextoSeguro("calc-rodamiento", `$${cot.costoRodamiento.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-tiempo", `$${cot.costoTiempo.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-honorario", `$${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-dev", `$${cot.aporteDesarrolladorCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-arca", `$${cot.aporteArcaComunCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-servicio", `$${cot.tarifaServicioCop.toLocaleString("es-CO")} COP`);

    const modulo = document.getElementById("modulo-contra-monopolio");
    const btnLanzar = document.getElementById("btn-comun-lanzar");
    if (modulo) modulo.style.display = "block";

    // Habilitar publicación únicamente si el Remitente posee Carné PGP activo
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

export async function lanzarPedidoComun(onPedidoCreado) {
    if (despachandoContrato) {
        console.warn("⏳ [POOL_TX]: Despacho en curso, ignorando doble envío.");
        return;
    }

    const carneRemitente = obtenerCarnePGPLocal();
    if (!carneRemitente) {
        verificarRequisitosRemitentePGP(null);
        alert("⚠️ Como Remitente debes crear o activar primero tu Carné Digital PGP en 'Mi Perfil y Carné'.");
        window.navegarVista?.("vista-perfil");
        return;
    }

    if (!estadoCliente.ultimaCotizacion) {
        await calcularTarifaSoberanaReal();
        if (!estadoCliente.ultimaCotizacion) return;
    }

    const remTelLimpio = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const destTelLimpio = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    if (!esCelularColombiaValido(remTelLimpio) || !esCelularColombiaValido(destTelLimpio)) {
        console.warn("⚠️ [POOL_TX]: Teléfono inválido al lanzar pedido.", { remTelLimpio, destTelLimpio });
        alert("📱 Verifica los números de WhatsApp antes de lanzar el pedido (10 dígitos empezando en 3).");
        return;
    }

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
        metodoPago: document.getElementById("comun-pago")?.value || "EFECTIVO_ORIGEN",
        lat: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lat : null,
        lng: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lon : null,
        coordsDestino: estadoCliente.coordsDestino
            ? { lat: estadoCliente.coordsDestino.lat, lng: estadoCliente.coordsDestino.lon }
            : null,
        ahorroEstimadoCop: cot.ahorroReal,
        liquidacion: {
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

    // Firmar criptográficamente el contrato con el Carné PGP del Remitente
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

    console.log(`🚀 [POOL_TX]: Despachando contrato firmado ${idContrato} ->`, payloadPedido);

    if (estadoCliente.coordsOrigen) {
        guardarAprendizajePinMapa("ORIGEN", estadoCliente.coordsOrigen.lat, estadoCliente.coordsOrigen.lon, true);
    }
    if (estadoCliente.coordsDestino) {
        guardarAprendizajePinMapa("DESTINO", estadoCliente.coordsDestino.lat, estadoCliente.coordsDestino.lon, true);
    }

    const logs = [
        `🔐 [CARNÉ_PGP]: Emisor verificado ${carneRemitente.codigo}`,
        `🌱 [CONTRATO]: Identificador generado ${idContrato}`,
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
                console.log(`✅ [POOL_SYNC]: Contrato ${idContrato} sincronizado en Pool.`);
                if (consolaLogs) consolaLogs.textContent += "✅ [POOL_SYNC]: Contrato firmado visible para mensajeros.\n";
            } catch (err) {
                console.warn(`⚠️ [OFFLINE_LOCAL]: Fallo sync nube para ${idContrato}:`, err);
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
    console.log("🎉 [POOL_TX]: Mostrando panel de confirmación para contrato ->", pedido.id);
    const panel = document.getElementById("panel-contrato-activo");
    const btnWaMensajero = document.getElementById("btn-whatsapp-directo");
    const btnWaDestinatario = document.getElementById("btn-whatsapp-destinatario");
    const tarifaRed = pedido.liquidacion?.tarifa_servicio_cop ?? 500;

    setTextoSeguro("contrato-id-badge", pedido.id);
    setTextoSeguro(
        "contrato-resumen-texto",
        `Recogida en ${pedido.puntoRecogida} hacia ${pedido.direccion}. ` +
            `Total a pagar al mensajero: $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString("es-CO")} COP ` +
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
    console.log("🧹 [CLIENTE_FORM]: Reiniciando formulario de envío...");
    ["comun-origen", "destinatario-nombre", "destinatario-tel", "comun-destino", "comun-carga"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    sincronizarValorEnConstructor("comun-origen", "");
    sincronizarValorEnConstructor("comun-destino", "");

    secuenciaGeocoding.ORIGEN++;
    secuenciaGeocoding.DESTINO++;
    ultimaFirmaConsulta.ORIGEN = "";
    ultimaFirmaConsulta.DESTINO = "";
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