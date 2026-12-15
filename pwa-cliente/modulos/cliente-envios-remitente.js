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

export function completarPasoSolicitar(elemento) {
    const pasoActual = Number(elemento?.dataset?.pasoActual || 1);
    const pasoSiguiente = Number(elemento?.dataset?.pasoSiguiente || pasoActual + 1);
    const detailsActual = document.getElementById(`paso-solicitar-${pasoActual}`);
    if (!detailsActual) return;

    const campos = Array.from(detailsActual.querySelectorAll("input, select, textarea"));
    for (const campo of campos) {
        if (!campo.checkValidity()) {
            campo.reportValidity();
            return;
        }
    }

    const resumenEl = document.getElementById(`resumen-paso-${pasoActual}`);
    const badgeEl = document.getElementById(`badge-paso-${pasoActual}`);

    if (pasoActual === 1 && resumenEl) {
        const nom = document.getElementById("remitente-nombre")?.value.trim() || "";
        const dir = document.getElementById("comun-origen")?.value.trim() || "";
        resumenEl.textContent = `${nom} · ${dir}`;
    } else if (pasoActual === 2 && resumenEl) {
        const nom = document.getElementById("destinatario-nombre")?.value.trim() || "";
        const dir = document.getElementById("comun-destino")?.value.trim() || "";
        resumenEl.textContent = `${nom} · ${dir}`;
    } else if (pasoActual === 3 && resumenEl) {
        resumenEl.textContent = "Coordenadas A → B verificadas en mapa";
    }

    if (badgeEl) {
        badgeEl.textContent = "✓ Guardado";
        badgeEl.classList.remove("pendiente");
        badgeEl.classList.add("completado");
    }

    detailsActual.open = false;
    const detailsSiguiente = document.getElementById(`paso-solicitar-${pasoSiguiente}`);
    if (detailsSiguiente) {
        detailsSiguiente.open = true;
        const badgeSig = document.getElementById(`badge-paso-${pasoSiguiente}`);
        if (badgeSig && !badgeSig.classList.contains("completado")) {
            badgeSig.textContent = "En curso";
            badgeSig.classList.add("pendiente");
        }

        if (pasoSiguiente === 3) {
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
                window.mapaVerificacionCliente?.invalidateSize?.();
            });
        }

        detailsSiguiente.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
}

export function reiniciarAcordeonesSolicitar() {
    const textosDefault = {
        1: "Completa los datos de origen",
        2: "Pendiente de registro",
        3: "OpenStreetMap · Cali",
        4: "Carga, pago y publicación"
    };
    const badgesDefault = { 1: "En curso", 2: "Paso 2", 3: "Mapa", 4: "Final" };

    [1, 2, 3, 4].forEach((n) => {
        const det = document.getElementById(`paso-solicitar-${n}`);
        const res = document.getElementById(`resumen-paso-${n}`);
        const bdg = document.getElementById(`badge-paso-${n}`);
        if (det) det.open = n === 1;
        if (res) res.textContent = textosDefault[n];
        if (bdg) {
            bdg.textContent = badgesDefault[n];
            bdg.className = `acordeon-estado-badge${n === 1 ? " pendiente" : ""}`;
        }
    });
}

export function guardarAprendizajePinMapa(tipoPunto, lat, lng, inmediato = false) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const inputEl = document.getElementById(inputId);
    const direccion = inputEl?.value?.trim();
    if (!direccion || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const latFixed = Number(lat.toFixed(6));
    const lngFixed = Number(lng.toFixed(6));
    const firmaActual = `${direccion.toLowerCase()}|${latFixed},${lngFixed}`;

    if (ultimasCoordsAprendidas[tipoPunto] === firmaActual) return;

    const persistir = () => {
        ultimasCoordsAprendidas[tipoPunto] = firmaActual;
        const estructura = obtenerEstructuraDesdeInput(inputEl) || {};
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
    montarConstructorDireccion({
        contenedorId: "builder-comun-origen",
        inputDestinoId: "comun-origen",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.ORIGEN && estadoCliente.coordsOrigen) return;
            ultimaFirmaConsulta.ORIGEN = firma;

            const ticket = ++secuenciaGeocoding.ORIGEN;
            const logEl = document.getElementById("geo-log-origen");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.ORIGEN) return;

            if (coords) {
                estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Origen fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                recalcularSiActivo();
            } else {
                ultimaFirmaConsulta.ORIGEN = "";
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
            const logEl = document.getElementById("geo-log-destino");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.DESTINO) return;

            if (coords) {
                estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Destino fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                recalcularSiActivo();
            } else {
                ultimaFirmaConsulta.DESTINO = "";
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
            const logEl = document.getElementById("geo-log-negocio");
            if (logEl) {
                logEl.textContent = "🧭 Calculando distancia real al comercio...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.NEGOCIO) return;

            if (coords) {
                estadoCliente.coordsNegocioCliente = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Entrega ubicada (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
            } else {
                ultimaFirmaConsulta.NEGOCIO = "";
            }
            await actualizarResumenPedidoNegocio();
        }
    });

    // Asegurar recálculo de Leaflet si el usuario abre manualmente el acordeón Paso 03
    document.getElementById("paso-solicitar-3")?.addEventListener("toggle", (e) => {
        if (e.target.open) {
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
                window.mapaVerificacionCliente?.invalidateSize?.();
            });
        }
    });
}

export async function capturarGeolocalizacion(campo) {
    const logElemento = document.getElementById(`geo-log-${campo}`);
    const inputElemento = document.getElementById(`comun-${campo}`);
    if (!logElemento || !inputElemento) return;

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

        logElemento.textContent = `🌿 Ubicación fijada (+/- ${coords.precision} m)`;
        logElemento.style.color = "var(--chlorophyll)";
        await actualizarMapaVerificacionCliente();
        recalcularSiActivo();
    } catch {
        logElemento.textContent = "⚠️ No se obtuvo señal GPS. Escribe la dirección manualmente.";
        logElemento.style.color = "var(--danger-coral)";
    }
}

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
        alert("🌿 Completa los datos de recogida, entrega y descripción del paquete para calcular tu envío.");
        return;
    }

    if (!esCelularColombiaValido(remTel) || !esCelularColombiaValido(destTel)) {
        alert("📱 Verifica los números de WhatsApp: deben tener 10 dígitos y empezar en 3 (ej. 3001234567).");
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

    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : tipoEnvio === "diligencia" ? 2000 : 0;
    const cot = calcularLiquidacionTrayecto(distanciaKm, recargoTipo);
    estadoCliente.ultimaCotizacion = cot;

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
    ["comun-origen", "destinatario-nombre", "destinatario-tel", "comun-destino", "comun-carga"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    sincronizarValorEnConstructor("comun-origen", "");
    sincronizarValorEnConstructor("comun-destino", "");
    reiniciarAcordeonesSolicitar();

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