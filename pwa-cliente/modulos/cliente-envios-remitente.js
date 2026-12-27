/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR REMITENTE DUAL (EXPRÉS UNIFICADO + SHOPPER),
 * TARIFA BASE / ESPECIAL, BASE EN EFECTIVO, TOKENS POR PARADA, VISTA DE CIERRE
 * Y EMISIÓN DE CONTRATO PGP
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-envios-remitente.js
 */

import { estadoCliente } from "./cliente-config.js";
import { guardarPedidoEnPool } from "./cliente-persistencia.js";
import {
    ETIQUETAS_PUNTO_BASE,
    calcularDistanciaHaversineKm,
    calcularLiquidacionTrayecto,
    generarTokenDeterminista,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppDestinatario
} from "./cliente-tarifas-gps.js";
import {
    actualizarMapaVerificacionCliente,
    sincronizarDireccionesConMapa,
    reiniciarEstadoMapaVerificacion
} from "./cliente-mapa-verificacion.js";
import { sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { agregarParadaAdicionalUI } from "./cliente-paradas-ui.js";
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
let controlesExtrasEnlazados = false;
let timerRecalculoInput = null;

function limpiarTelefonoColombia(telRaw) {
    let digitos = String(telRaw || "").replace(/\D/g, "");
    if (digitos.length === 12 && digitos.startsWith("573")) {
        digitos = digitos.slice(2);
    }
    return digitos;
}

function esCelularColombiaValido(telLimpio) {
    return /^3\d{9}$/.test(telLimpio);
}

/**
 * Regla comercial unificada de paradas:
 * - Origen (1) + Destino (1) = 2 paradas base.
 * - La 1ra parada adicional es GRATUITA (tenga o no retorno al inicio).
 * - A partir de la 2da parada adicional aplica +$500 COP por cada parada extra.
 * - El retorno al inicio ya se cobra por kilometraje en la distancia total.
 */
function calcularReglaParadas(cantidadExtras = 0, retornoAlInicio = false) {
    const extras = Math.max(0, Number(cantidadExtras) || 0);
    const totalParadas = 2 + extras + (retornoAlInicio ? 1 : 0);
    const paradasCobrables = Math.max(0, extras - 1);
    const recargoParadasCop = paradasCobrables * 500;
    return { totalParadas, paradasCobrables, recargoParadasCop };
}

function programarRecalculoSuave(delayMs = 180) {
    if (timerRecalculoInput) clearTimeout(timerRecalculoInput);
    timerRecalculoInput = setTimeout(() => {
        timerRecalculoInput = null;
        recalcularSiActivo();
    }, delayMs);
}

function calcularDistanciaRutaHaversine(origen, paradasValidas, destino, retornoAlInicio) {
    const puntos = [];
    if (origen && Number.isFinite(Number(origen.lat)) && Number.isFinite(Number(origen.lon ?? origen.lng))) {
        puntos.push({ lat: Number(origen.lat), lon: Number(origen.lon ?? origen.lng) });
    }
    paradasValidas.forEach((p) => {
        if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
            puntos.push({ lat: p.lat, lon: p.lon });
        }
    });
    if (destino && Number.isFinite(Number(destino.lat)) && Number.isFinite(Number(destino.lon ?? destino.lng))) {
        puntos.push({ lat: Number(destino.lat), lon: Number(destino.lon ?? destino.lng) });
    }
    if (puntos.length < 2) return 0;

    let totalKm = 0;
    for (let i = 0; i < puntos.length - 1; i++) {
        totalKm += calcularDistanciaHaversineKm(puntos[i], puntos[i + 1]);
    }
    if (retornoAlInicio && puntos.length >= 2) {
        totalKm += calcularDistanciaHaversineKm(puntos[puntos.length - 1], puntos[0]);
    }
    return Number(totalKm.toFixed(1));
}

// ============================================================================
// PARADAS ADICIONALES (ÚNICA FUENTE: estadoCliente.paradasAdicionales),
// RETORNO, TARIFA ESPECIAL Y BASE EN EFECTIVO
// ============================================================================
export function agregarParadaAdicional() {
    return agregarParadaAdicionalUI({
        contenedorListaId: "lista-paradas-adicionales",
        onParadasActualizadas: async () => {
            estadoCliente.distanciaOsrmKm = null;
            await actualizarMapaVerificacionCliente({ mantenerZoom: false });
            recalcularSiActivo();
        }
    });
}

function obtenerParadasAdicionalesValidas() {
    const lista = Array.isArray(estadoCliente.paradasAdicionales)
        ? estadoCliente.paradasAdicionales
        : [];

    return lista
        .map((p, idx) => {
            const latVal = Number(p.lat);
            const lonVal = Number(p.lon ?? p.lng);
            return {
                id: p.id || `parada_${idx + 1}`,
                orden: idx + 1,
                direccion: String(p.direccion || "").trim(),
                nombre: String(p.nombre || "").trim(),
                telefono: limpiarTelefonoColombia(p.telefono),
                nota: String(p.nota || "").trim(),
                estructura: p.estructura || null,
                lat: Number.isFinite(latVal) ? latVal : null,
                lng: Number.isFinite(lonVal) ? lonVal : null,
                lon: Number.isFinite(lonVal) ? lonVal : null,
                verificado: Boolean(p.verificado)
            };
        })
        .filter((p) => p.direccion.length > 0 || (p.lat !== null && p.lng !== null));
}

function enriquecerParadasConTokens(idContrato, paradasBase) {
    return (paradasBase || []).map((parada, idx) => {
        const numParada = idx + 2; // 01 es recogida, 02+ son paradas adicionales
        const idParada = `${idContrato}-P${String(numParada).padStart(2, "0")}`;
        return {
            ...parada,
            idParada,
            orden: numParada,
            tokenCierre: generarTokenDeterminista(idParada),
            estado: "PENDIENTE",
            confirmadoPorDestinatario: false
        };
    });
}

function leerConfigBaseEfectivo() {
    const check = document.getElementById("exige-base-check");
    const valorEl = document.getElementById("exige-base-valor");
    const puntoEl = document.getElementById("exige-base-punto");

    const exigida = Boolean(check?.checked);
    const valorCop = exigida ? Math.max(0, Math.round(Number(valorEl?.value || 0))) : 0;
    const puntoPago = exigida ? String(puntoEl?.value || "TIENDA_ORIGEN") : "";

    return { exigida, valorCop, puntoPago };
}

function leerConfigTarifaModo() {
    const modoEl = document.getElementById("comun-tarifa-modo");
    const valorEl = document.getElementById("comun-tarifa-especial-valor");
    const tarifaModo = modoEl?.value === "TARIFA_ESPECIAL" ? "TARIFA_ESPECIAL" : "BASE_RED";
    const tarifaEspecialCop =
        tarifaModo === "TARIFA_ESPECIAL" ? Math.max(0, Math.round(Number(valorEl?.value || 0))) : 0;

    return { tarifaModo, tarifaEspecialCop };
}

export function enlazarControlesExprésUnificado() {
    if (controlesExtrasEnlazados) return;
    const chkRetorno = document.getElementById("comun-retorno-inicio");
    const chkBase = document.getElementById("exige-base-check");
    const grupoBase = document.getElementById("grupo-exige-base");
    const inputBase = document.getElementById("exige-base-valor");
    const selPuntoBase = document.getElementById("exige-base-punto");
    const selTarifa = document.getElementById("comun-tarifa-modo");
    const grupoTarifa = document.getElementById("grupo-tarifa-especial");
    const inputTarifa = document.getElementById("comun-tarifa-especial-valor");

    if (!chkRetorno && !chkBase && !selTarifa) return;
    controlesExtrasEnlazados = true;

    // NOTA: #btn-agregar-parada-extra se delega exclusivamente vía cliente-ui-router.js
    // hacia cliente-paradas-ui.js para evitar formularios duplicados.
    if (chkRetorno && chkRetorno.dataset.mapaRetornoBound !== "1") {
        chkRetorno.addEventListener("change", () => {
            estadoCliente.incluirRetorno = Boolean(chkRetorno.checked);
            estadoCliente.distanciaOsrmKm = null;
            if (chkRetorno.dataset.mapaRetornoBound !== "1") {
                recalcularSiActivo();
            }
        });
    }

    chkBase?.addEventListener("change", () => {
        if (grupoBase) grupoBase.style.display = chkBase.checked ? "grid" : "none";
        recalcularSiActivo();
    });
    inputBase?.addEventListener("input", () => programarRecalculoSuave());
    selPuntoBase?.addEventListener("change", () => recalcularSiActivo());

    selTarifa?.addEventListener("change", () => {
        if (grupoTarifa) {
            grupoTarifa.style.display = selTarifa.value === "TARIFA_ESPECIAL" ? "block" : "none";
        }
        recalcularSiActivo();
    });
    inputTarifa?.addEventListener("input", () => programarRecalculoSuave());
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
    enlazarControlesExprésUnificado();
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
export async function calcularTarifaSoberanaReal({ silencioso = false } = {}) {
    enlazarControlesExprésUnificado();

    const remNombre = document.getElementById("remitente-nombre")?.value.trim() || "";
    const remTel = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const origen = document.getElementById("comun-origen")?.value.trim() || "";
    const destNombre = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const destTel = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    const destino = document.getElementById("comun-destino")?.value.trim() || "";
    const carga = document.getElementById("comun-carga")?.value.trim() || "";
    const tipoEnvio = document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno";

    if (!remNombre || !remTel || !origen || !destNombre || !destTel || !destino || !carga) {
        if (!silencioso) {
            alert("🌿 Completa los datos de origen, entrega y descripción del envío/encargo para calcular.");
        }
        return false;
    }

    if (!esCelularColombiaValido(remTel) || !esCelularColombiaValido(destTel)) {
        if (!silencioso) {
            alert("📱 Verifica los números de WhatsApp: deben tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        }
        return false;
    }

    const paradasValidas = obtenerParadasAdicionalesValidas();
    const paradaTelInvalido = paradasValidas.find(
        (p) => p.telefono && !esCelularColombiaValido(p.telefono)
    );
    if (paradaTelInvalido) {
        if (!silencioso) {
            alert(
                `📱 El teléfono de la parada "${paradaTelInvalido.nombre || paradaTelInvalido.direccion}" debe tener exactamente 10 dígitos y empezar en 3.`
            );
        }
        return false;
    }

    const estadoPagoMercancia = document.getElementById("comun-estado-pago-mercancia")?.value || "NO_APLICA";
    const reglas = validarReglasShopperYFinanzas(estadoPagoMercancia);
    if (!reglas.ok) {
        if (!silencioso) alert(reglas.error);
        return false;
    }

    const baseEfectivo = leerConfigBaseEfectivo();
    if (baseEfectivo.exigida && baseEfectivo.valorCop < 1000) {
        if (!silencioso) {
            alert("💵 Indica el valor de la base en efectivo (mínimo $1.000 COP).");
        }
        return false;
    }

    if (!estadoCliente.coordsOrigen || !estadoCliente.coordsDestino) {
        await sincronizarDireccionesConMapa(false);
    }

    const subModalidad = obtenerSubModalidadActiva();
    const chkRetorno = document.getElementById("comun-retorno-inicio");
    const retornoAlInicio = chkRetorno ? Boolean(chkRetorno.checked) : Boolean(estadoCliente.incluirRetorno);
    estadoCliente.incluirRetorno = retornoAlInicio;

    const { tarifaModo, tarifaEspecialCop } = leerConfigTarifaModo();

    let distanciaKm = parseFloat(document.getElementById("comun-distancia-est")?.value || "5.0");
    if (Number.isNaN(distanciaKm) || distanciaKm <= 0) distanciaKm = 5.0;
    let fuenteTelemetria = "Estimación urbana";
    let distanciaYaIncluyeRetorno = false;

    const osrmKm = Number(estadoCliente.distanciaOsrmKm);
    if (Number.isFinite(osrmKm) && osrmKm >= 0.3) {
        distanciaKm = Number(osrmKm.toFixed(1));
        distanciaYaIncluyeRetorno = retornoAlInicio;
        fuenteTelemetria = `OSRM / Mapa verificado (${distanciaKm} km${retornoAlInicio ? " ida y vuelta" : ""})`;
    } else if (estadoCliente.coordsOrigen && estadoCliente.coordsDestino) {
        const kmGps = calcularDistanciaRutaHaversine(
            estadoCliente.coordsOrigen,
            paradasValidas,
            estadoCliente.coordsDestino,
            retornoAlInicio
        );
        if (kmGps >= 0.3) {
            distanciaKm = kmGps;
            distanciaYaIncluyeRetorno = retornoAlInicio;
            fuenteTelemetria = `GPS / Haversine (${distanciaKm} km${retornoAlInicio ? " ida y vuelta" : ""})`;
        }
    }

    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : tipoEnvio === "diligencia" ? 2000 : 0;
    const cotBase = calcularLiquidacionTrayecto(distanciaKm, recargoTipo, {
        subModalidad,
        tareas: reglas.tareasValidas,
        paradasAdicionales: paradasValidas.length,
        retornoAlInicio,
        distanciaYaIncluyeRetorno,
        tarifaModo,
        tarifaEspecialCop,
        baseEfectivo
    });

    // Ajuste explícito: 1ra parada adicional gratis (tenga o no retorno al inicio;
    // cobro de +$500 COP desde la 2da parada adicional).
    const { totalParadas, recargoParadasCop } = calcularReglaParadas(paradasValidas.length, retornoAlInicio);
    const deltaRecargo = recargoParadasCop - Number(cotBase.recargoParadasCop || 0);
    const honorarioBaseRedCop = Math.max(0, Number(cotBase.honorarioBaseRedCop || 0) + deltaRecargo);
    const honorarioMensajeroCop = cotBase.esTarifaEspecial
        ? Math.max(honorarioBaseRedCop, Number(cotBase.honorarioMensajeroCop || 0))
        : Math.max(0, Number(cotBase.honorarioMensajeroCop || 0) + deltaRecargo);
    const tarifaServicioCop = Number(cotBase.tarifaServicioCop ?? 500);
    const totalClienteCop = honorarioMensajeroCop + tarifaServicioCop;

    const cot = {
        ...cotBase,
        paradas: totalParadas,
        recargoParadasCop,
        honorarioBaseRedCop,
        honorarioMensajeroCop,
        tarifaServicioCop,
        totalClienteCop
    };

    estadoCliente.ultimaCotizacion = cot;

    const ayudaEspecial = document.getElementById("tarifa-especial-ayuda");
    if (ayudaEspecial) {
        if (cot.tarifaEspecialBajoPiso) {
            ayudaEspecial.textContent = `⚠️ Tu oferta ($${cot.tarifaEspecialOfertadaCop.toLocaleString("es-CO")}) es menor al piso de red ($${cot.honorarioBaseRedCop.toLocaleString("es-CO")}). Se aplicará el piso de red.`;
        } else if (cot.esTarifaEspecial) {
            ayudaEspecial.textContent = `⭐ Se publicará como TARIFA ESPECIAL por $${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP.`;
        } else {
            ayudaEspecial.textContent = `Piso mínimo sugerido: $${cot.honorarioBaseRedCop.toLocaleString("es-CO")} COP.`;
        }
    }

    const badgeModoCot = document.getElementById("badge-tarifa-modo-cot");
    if (badgeModoCot) {
        badgeModoCot.textContent = cot.esTarifaEspecial ? "⭐ TARIFA ESPECIAL" : "⚡ Tarifa base red";
    }

    const badgeBaseCot = document.getElementById("badge-base-efectivo-cot");
    if (badgeBaseCot) {
        if (cot.baseEfectivo?.exigida) {
            badgeBaseCot.style.display = "inline-block";
            badgeBaseCot.textContent = `💵 Base: $${cot.baseEfectivo.valorCop.toLocaleString("es-CO")} (${ETIQUETAS_PUNTO_BASE[cot.baseEfectivo.puntoPago] || "Punto"})`;
        } else {
            badgeBaseCot.style.display = "none";
        }
    }

    setTextoSeguro("badge-telemetria-ruta", `${fuenteTelemetria} · ~${cot.minutosEstimados} min`);
    setTextoSeguro("precio-corpo", `$${cot.tarifaCorporativa.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-macondo", `$${cot.totalClienteCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("precio-ahorro", `$${cot.ahorroReal.toLocaleString("es-CO")} COP (${cot.porcentajeAhorro}%)`);

    setTextoSeguro("calc-rodamiento", `$${cot.costoRodamiento.toLocaleString("es-CO")} COP`);
    setTextoSeguro("calc-tiempo", `$${cot.costoTiempo.toLocaleString("es-CO")} COP`);

    const filaParadas = document.getElementById("fila-calc-paradas");
    if (filaParadas) filaParadas.style.display = cot.recargoParadasCop > 0 ? "inline" : "none";
    setTextoSeguro("calc-paradas", `$${cot.recargoParadasCop.toLocaleString("es-CO")} COP`);

    const filaRetorno = document.getElementById("fila-calc-retorno");
    if (filaRetorno) filaRetorno.style.display = cot.retornoAlInicio ? "inline" : "none";

    const filaShopper = document.getElementById("fila-calc-shopper");
    if (filaShopper) filaShopper.style.display = cot.recargoShopperCop > 0 ? "inline" : "none";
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

    return true;
}

export function recalcularSiActivo() {
    const modulo = document.getElementById("modulo-contra-monopolio");
    const subTarifaActivo = document.getElementById("sub-3-6")?.classList.contains("activo-horiz");
    if ((modulo && modulo.style.display === "block") || subTarifaActivo) {
        calcularTarifaSoberanaReal({ silencioso: true });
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
        const okCot = await calcularTarifaSoberanaReal({ silencioso: false });
        if (!okCot || !estadoCliente.ultimaCotizacion) return;
    }

    const remTelLimpio = limpiarTelefonoColombia(document.getElementById("remitente-tel")?.value);
    const destTelLimpio = limpiarTelefonoColombia(document.getElementById("destinatario-tel")?.value);
    if (!esCelularColombiaValido(remTelLimpio) || !esCelularColombiaValido(destTelLimpio)) {
        alert("📱 Verifica los números de WhatsApp antes de lanzar el pedido (10 dígitos empezando en 3).");
        return;
    }

    const paradasBase = obtenerParadasAdicionalesValidas();
    const paradaTelInvalido = paradasBase.find(
        (p) => p.telefono && !esCelularColombiaValido(p.telefono)
    );
    if (paradaTelInvalido) {
        alert(
            `📱 El teléfono de la parada "${paradaTelInvalido.nombre || paradaTelInvalido.direccion}" debe tener exactamente 10 dígitos y empezar en 3.`
        );
        return;
    }

    const estadoPagoMercancia = document.getElementById("comun-estado-pago-mercancia")?.value || "NO_APLICA";
    const reglas = validarReglasShopperYFinanzas(estadoPagoMercancia);
    if (!reglas.ok) {
        alert(reglas.error);
        return;
    }

    const subModalidad = obtenerSubModalidadActiva();
    const chkRetorno = document.getElementById("comun-retorno-inicio");
    const retornoAlInicio = chkRetorno ? Boolean(chkRetorno.checked) : Boolean(estadoCliente.incluirRetorno);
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
    const idParadaDestino = `${idContrato}-FINAL`;
    const tokenCierreDestino = generarTokenDeterminista(idParadaDestino);
    const idParadaRetorno = retornoAlInicio ? `${idContrato}-RETORNO` : null;
    const paradasAdicionales = enriquecerParadasConTokens(idContrato, paradasBase);
    const cot = estadoCliente.ultimaCotizacion;
    const { totalParadas, recargoParadasCop } = calcularReglaParadas(paradasAdicionales.length, retornoAlInicio);

    const latOrig = estadoCliente.coordsOrigen ? Number(estadoCliente.coordsOrigen.lat) : null;
    const lonOrig = estadoCliente.coordsOrigen ? Number(estadoCliente.coordsOrigen.lon ?? estadoCliente.coordsOrigen.lng) : null;
    const latDest = estadoCliente.coordsDestino ? Number(estadoCliente.coordsDestino.lat) : null;
    const lonDest = estadoCliente.coordsDestino ? Number(estadoCliente.coordsDestino.lon ?? estadoCliente.coordsDestino.lng) : null;

    let payloadPedido = {
        id: idContrato,
        tokenCierre,
        idParadaDestino,
        tokenCierreDestino,
        ...(idParadaRetorno ? { idParadaRetorno } : {}),
        origenTipo: "CLIENTE_PARTICULAR",
        tipoContrato: cot.tipoContrato || (subModalidad === "SHOPPER_TAREAS" ? "SHOPPER" : "EXPRES"),
        subModalidad,
        paradas: totalParadas,
        paradasAdicionales,
        retornoAlInicio,
        tarifaModo: cot.tarifaModo || "BASE_RED",
        esTarifaEspecial: Boolean(cot.esTarifaEspecial),
        tarifaEspecialCop: cot.esTarifaEspecial ? cot.honorarioMensajeroCop : 0,
        baseEfectivo: cot.baseEfectivo || { exigida: false, valorCop: 0, puntoPago: "" },
        emisorCodigoMcn: carneRemitente.codigo,
        remitente: document.getElementById("remitente-nombre")?.value.trim() || carneRemitente.nombre || "",
        telefonoRemitente: remTelLimpio,
        puntoRecogida: document.getElementById("comun-origen")?.value.trim() || "",
        latOrigen: latOrig,
        lngOrigen: lonOrig,
        coordsOrigen: latOrig !== null && lonOrig !== null ? { lat: latOrig, lng: lonOrig } : null,
        destinatario: document.getElementById("destinatario-nombre")?.value.trim() || "",
        telefono: destTelLimpio,
        direccion: document.getElementById("comun-destino")?.value.trim() || "",
        tipoEnvio: document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno",
        carga: document.getElementById("comun-carga")?.value.trim() || "",
        metodoPago: metodoPagoMensajero,
        lat: latDest,
        lng: lonDest,
        coordsDestino: latDest !== null && lonDest !== null ? { lat: latDest, lng: lonDest } : null,
        shopper: {
            habilitado: subModalidad === "SHOPPER_TAREAS",
            tareas: reglas.tareasValidas,
            requiereAdelantoMensajero: reglas.requiereAdelanto || Boolean(cot.baseEfectivo?.exigida),
            topeAdelantoCop: Math.max(Number(reglas.topeAdelantoCop || 0), Number(cot.baseEfectivo?.valorCop || 0))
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
            tarifa_modo: cot.tarifaModo || "BASE_RED",
            es_tarifa_especial: Boolean(cot.esTarifaEspecial),
            distancia_km: cot.distanciaKm,
            minutos_estimados: cot.minutosEstimados,
            paradas: totalParadas,
            retorno_al_inicio: retornoAlInicio,
            recargo_paradas_cop: recargoParadasCop,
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
            const firmado = await window.MacondoHandshakePedido.firmarContratoPedidoMacondo(payloadPedido);
            if (firmado && typeof firmado === "object") {
                payloadPedido = {
                    ...firmado,
                    tokenCierre: firmado.tokenCierre || tokenCierre,
                    idParadaDestino: firmado.idParadaDestino || idParadaDestino,
                    tokenCierreDestino: firmado.tokenCierreDestino || tokenCierreDestino,
                    ...(idParadaRetorno ? { idParadaRetorno: firmado.idParadaRetorno || idParadaRetorno } : {}),
                    paradasAdicionales
                };
            }
        } catch (err) {
            console.warn("⚠️ [HANDSHAKE_FIRMA_PEDIDO]:", err);
        }
    }

    if (latOrig !== null && lonOrig !== null) {
        guardarAprendizajePinMapa("ORIGEN", latOrig, lonOrig, true);
    }
    if (latDest !== null && lonDest !== null) {
        guardarAprendizajePinMapa("DESTINO", latDest, lonDest, true);
    }

    const logs = [
        `🔐 [CARNÉ_PGP]: Emisor verificado ${carneRemitente.codigo}`,
        `🌱 [CONTRATO_${payloadPedido.tipoContrato}]: Identificador generado ${idContrato}`,
        `📍 [VECTORES_GPS]: Origen (${payloadPedido.latOrigen ?? "N/A"}, ${payloadPedido.lngOrigen ?? "N/A"}) -> Destino (${payloadPedido.lat ?? "N/A"}, ${payloadPedido.lng ?? "N/A"})`,
        `🔑 [LLAVE_RECEPTOR]: Principal ${tokenCierre} | ${idParadaDestino}: ${tokenCierreDestino} (${paradasAdicionales.length} parada(s) extra)`,
        `💚 [HONORARIO]: $${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP ${cot.esTarifaEspecial ? "(TARIFA ESPECIAL)" : "(BASE RED)"}`,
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

// ============================================================================
// VISTA DE CIERRE: COMPROBANTE, TIMELINE DE TOKENS Y WHATSAPP POR PARADA
// ============================================================================
function construirUrlWhatsAppParada(pedido, parada) {
    const tel = limpiarTelefonoColombia(parada.telefono);
    if (!esCelularColombiaValido(tel)) return null;
    const mensaje =
        `Hola ${parada.nombre || ""}, te compartimos tu entrega del pedido ${pedido.id} (${parada.idParada}).\n` +
        `📍 Dirección: ${parada.direccion}\n` +
        `🔑 Tu llave token para recibir: ${parada.tokenCierre}`;
    return `https://wa.me/57${tel}?text=${encodeURIComponent(mensaje)}`;
}

function crearNodoParadaTimeline(etiqueta, badgeClase, nombre, direccion, token, telefono = "") {
    const row = document.createElement("div");
    row.className = "cierre-stop";

    const dot = document.createElement("span");
    dot.className = `cierre-dot ${badgeClase}`;
    dot.textContent = etiqueta;

    const body = document.createElement("div");
    body.className = "cierre-stop-body";

    const title = document.createElement("strong");
    title.textContent = nombre || direccion || "Punto de ruta";

    const dir = document.createElement("span");
    dir.className = "cierre-stop-dir";
    dir.textContent = direccion || "";

    body.appendChild(title);
    if (direccion) body.appendChild(dir);

    if (telefono) {
        const telEl = document.createElement("span");
        telEl.className = "cierre-stop-meta";
        telEl.textContent = `📱 ${telefono}`;
        body.appendChild(telEl);
    }

    if (token) {
        const tokWrap = document.createElement("div");
        tokWrap.className = "cierre-token-row";

        const tok = document.createElement("code");
        tok.className = "cierre-token-pill";
        tok.textContent = token;

        const btnCopy = document.createElement("button");
        btnCopy.type = "button";
        btnCopy.className = "cierre-btn-copy";
        btnCopy.textContent = "Copiar";
        btnCopy.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(token);
                btnCopy.textContent = "✓ Copiado";
                setTimeout(() => { btnCopy.textContent = "Copiar"; }, 1400);
            } catch {
                btnCopy.textContent = token;
            }
        });

        tokWrap.appendChild(tok);
        tokWrap.appendChild(btnCopy);
        body.appendChild(tokWrap);
    }

    row.appendChild(dot);
    row.appendChild(body);
    return row;
}

function mostrarConfirmacionEnvio(pedido) {
    const form = document.getElementById("form-solicitar-envio");
    const stepper = document.querySelector(".stepper-3");
    const panel = document.getElementById("panel-contrato-activo");
    const btnWaMensajero = document.getElementById("btn-whatsapp-directo");
    const btnWaDestinatario = document.getElementById("btn-whatsapp-destinatario");
    const contDest = document.getElementById("cierre-botones-destinatarios");
    const listaRuta = document.getElementById("cierre-lista-ruta");
    const badgesMeta = document.getElementById("cierre-badges-meta");

    const totalCop = Number(pedido.liquidacion?.cobro_total_cliente_cop || 0);
    const honorarioCop = Number(pedido.liquidacion?.honorario_mensajero_cop || 0);
    const tarifaRed = Number(pedido.liquidacion?.tarifa_servicio_cop ?? 500);
    const distKm = Number(pedido.liquidacion?.distancia_km || 0);
    const mins = Number(pedido.liquidacion?.minutos_estimados || 0);

    if (form) form.style.display = "none";
    if (stepper) stepper.style.display = "none";

    setTextoSeguro("contrato-id-badge", `${pedido.id} ↗`);
    setTextoSeguro("cierre-total-cop", `$${totalCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("cierre-honorario-cop", `$${honorarioCop.toLocaleString("es-CO")} COP`);
    setTextoSeguro("cierre-red-cop", `$${tarifaRed.toLocaleString("es-CO")} COP`);
    setTextoSeguro(
        "cierre-resumen-distancia",
        `${distKm} km${pedido.retornoAlInicio ? " ida y vuelta" : ""}${mins > 0 ? ` · ~${mins} min` : ""}`
    );

    if (badgesMeta) {
        badgesMeta.replaceChildren();
        const chips = [
            pedido.subModalidad === "SHOPPER_TAREAS" ? "🛒 Shopper" : "📦 Exprés",
            pedido.esTarifaEspecial ? "⭐ Tarifa especial" : "⚡ Tarifa base red",
            pedido.metodoPago ? `💵 ${pedido.metodoPago.replaceAll("_", " ")}` : "",
            pedido.carga ? `📌 ${pedido.carga}` : ""
        ].filter(Boolean);

        if (pedido.baseEfectivo?.exigida) {
            chips.push(`💵 Base: $${Number(pedido.baseEfectivo.valorCop).toLocaleString("es-CO")} COP`);
        }

        chips.forEach((txt) => {
            const span = document.createElement("span");
            span.className = "pill-telemetria";
            span.textContent = txt;
            badgesMeta.appendChild(span);
        });
    }

    if (listaRuta) {
        listaRuta.replaceChildren();
        listaRuta.appendChild(
            crearNodoParadaTimeline(
                "A",
                "dot-origen",
                `Origen · ${pedido.remitente || "Remitente"}`,
                pedido.puntoRecogida,
                pedido.tokenCierre,
                pedido.telefonoRemitente
            )
        );

        const extras = Array.isArray(pedido.paradasAdicionales) ? pedido.paradasAdicionales : [];
        extras.forEach((p, idx) => {
            listaRuta.appendChild(
                crearNodoParadaTimeline(
                    `P${idx + 1}`,
                    "dot-parada",
                    `Parada ${idx + 1} · ${p.nombre || "Destinatario"}`,
                    p.direccion,
                    p.tokenCierre,
                    p.telefono
                )
            );
        });

        listaRuta.appendChild(
            crearNodoParadaTimeline(
                "B",
                "dot-destino",
                `Entrega final · ${pedido.destinatario || "Destinatario"}`,
                pedido.direccion,
                pedido.tokenCierreDestino || pedido.tokenCierre,
                pedido.telefono
            )
        );

        if (pedido.retornoAlInicio) {
            listaRuta.appendChild(
                crearNodoParadaTimeline(
                    "↩",
                    "dot-retorno",
                    "Retorno al inicio",
                    pedido.puntoRecogida,
                    "",
                    ""
                )
            );
        }
    }

    // Texto de compatibilidad con versiones anteriores
    setTextoSeguro(
        "contrato-resumen-texto",
        `${pedido.id} · ${pedido.puntoRecogida} → ${pedido.direccion}. Total: $${totalCop.toLocaleString("es-CO")} COP.`
    );

    if (btnWaMensajero) btnWaMensajero.href = construirUrlWhatsAppMensajero(pedido);

    if (contDest) {
        contDest.replaceChildren();

        const btnFinal = document.createElement("a");
        btnFinal.href = construirUrlWhatsAppDestinatario(pedido);
        btnFinal.target = "_blank";
        btnFinal.rel = "noopener noreferrer";
        btnFinal.className = "btn-solar btn-solar-secundario btn-onb-grande";
        btnFinal.textContent = `📬 Enviar token a ${pedido.destinatario || "destinatario final"} (B)`;
        contDest.appendChild(btnFinal);

        const extras = Array.isArray(pedido.paradasAdicionales) ? pedido.paradasAdicionales : [];
        extras.forEach((p, idx) => {
            const urlParada = construirUrlWhatsAppParada(pedido, p);
            if (!urlParada) return;
            const btnP = document.createElement("a");
            btnP.href = urlParada;
            btnP.target = "_blank";
            btnP.rel = "noopener noreferrer";
            btnP.className = "btn-solar btn-solar-secundario btn-onb-grande";
            btnP.textContent = `📬 Enviar token a ${p.nombre || `parada ${idx + 1}`} (P${idx + 1})`;
            contDest.appendChild(btnP);
        });
    }

    if (btnWaDestinatario) {
        btnWaDestinatario.href = construirUrlWhatsAppDestinatario(pedido);
    }

    if (panel) {
        panel.style.display = "block";
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
}

export function reiniciarFormularioCliente(onPostReinicio) {
    if (timerRecalculoInput) {
        clearTimeout(timerRecalculoInput);
        timerRecalculoInput = null;
    }

    [
        "comun-origen",
        "destinatario-nombre",
        "destinatario-tel",
        "comun-destino",
        "comun-carga",
        "comun-voucher-ref",
        "shopper-monto-adelanto",
        "exige-base-valor",
        "comun-tarifa-especial-valor"
    ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    estadoCliente.paradasAdicionales = [];
    estadoCliente.incluirRetorno = false;
    estadoCliente.distanciaOsrmKm = null;

    const listaParadasDOM = document.getElementById("lista-paradas-adicionales");
    if (listaParadasDOM) listaParadasDOM.replaceChildren();

    const chkRetorno = document.getElementById("comun-retorno-inicio");
    if (chkRetorno) chkRetorno.checked = false;

    const chkBase = document.getElementById("exige-base-check");
    if (chkBase) chkBase.checked = false;
    const grupoBase = document.getElementById("grupo-exige-base");
    if (grupoBase) grupoBase.style.display = "none";

    const selTarifa = document.getElementById("comun-tarifa-modo");
    if (selTarifa) selTarifa.value = "BASE_RED";
    const grupoTarifa = document.getElementById("grupo-tarifa-especial");
    if (grupoTarifa) grupoTarifa.style.display = "none";

    reiniciarEstadoShopperYFinanzas(recalcularSiActivo);

    sincronizarValorEnConstructor("comun-origen", "");
    sincronizarValorEnConstructor("comun-destino", "");
    reiniciarAcordeonesSolicitar();

    invalidarCacheGeocoding();
    reiniciarEstadoMapaVerificacion();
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

    const form = document.getElementById("form-solicitar-envio");
    const stepper = document.querySelector(".stepper-3");
    if (form) form.style.display = "";
    if (stepper) stepper.style.display = "";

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

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => enlazarControlesExprésUnificado());
}