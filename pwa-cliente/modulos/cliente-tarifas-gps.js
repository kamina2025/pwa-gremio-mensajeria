/**
 * PROTOCOLO MACONDO SOLAR - MOTOR DE TARIFAS JUSTAS, GPS Y GEOCODIFICACIÓN ($0 COP)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-tarifas-gps.js
 */

import { TARIFAS_CONFIG } from "./cliente-config.js";

const GEOCODE_CACHE_KEY = "macondo_geocode_cache_v1";
const MAX_CACHE_ENTRIES = 300;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const NOMINATIM_TIMEOUT_MS = 6000;
const FALLO_CACHE_TTL_MS = 30000;

export const TARIFA_MODELO_CALLE = {
    PISO_BASE_COP: 3000,
    KM_PISO_BASE: 3.0,
    VALOR_KM_COP: 1000,
    REDONDEO_COP: 100,
    SERVICIO_RED_COP: 500,
    PARADA_EXTRA_COP: 500,
    PARADAS_INCLUIDAS_SIN_RECARGO: 2, // Cobra desde la 3ra parada total
    UMBRAL_EXENCION_ALIADO_NIVEL: 2
};

export const SHOPPER_TARIFAS = {
    BASE_GESTION_COP: 2000,
    UMBRAL_BONO_MEDIO_ARTICULOS: 5,
    BONO_MEDIO_COP: 500,
    UMBRAL_BONO_MERCADO_ARTICULOS: 10,
    BONO_MERCADO_COP: 1000,
    TOPE_ADELANTO_EFECTIVO_COP: 30000
};

export const ETIQUETAS_PUNTO_BASE = {
    TIENDA_ORIGEN: "Tienda / Origen",
    CLIENTE_DESTINO: "Cliente / Destino",
    PUNTO_INTERMEDIO: "Parada intermedia"
};

const peticionesEnVuelo = new Map();
const fallosRecientes = new Map();
let colaNominatim = Promise.resolve();
let ultimoRequestNominatimMs = 0;

function redondearA100(valor) {
    return Math.round(Number(valor || 0) / TARIFA_MODELO_CALLE.REDONDEO_COP) * TARIFA_MODELO_CALLE.REDONDEO_COP;
}

function esCoordenadaValida(lat, lon) {
    const nLat = Number(lat);
    const nLon = Number(lon);
    return (
        Number.isFinite(nLat) &&
        Number.isFinite(nLon) &&
        nLat >= -90 &&
        nLat <= 90 &&
        nLon >= -180 &&
        nLon <= 180 &&
        (nLat !== 0 || nLon !== 0)
    );
}

function parsearCoordenadasTextuales(texto) {
    if (typeof texto !== "string") return null;
    const match = texto.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const lat = Number(parseFloat(match[1]).toFixed(6));
    const lon = Number(parseFloat(match[2]).toFixed(6));
    return esCoordenadaValida(lat, lon) ? { lat, lon, lng: lon } : null;
}

function obtenerCacheGeocode() {
    try {
        return JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY)) || {};
    } catch {
        return {};
    }
}

function guardarCacheGeocode(cache) {
    try {
        const keys = Object.keys(cache);
        if (keys.length > MAX_CACHE_ENTRIES) {
            const recortado = {};
            keys.slice(keys.length - MAX_CACHE_ENTRIES).forEach((k) => {
                recortado[k] = cache[k];
            });
            cache = recortado;
        }
        localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
        console.warn("⚠️ [GEOCODE_CLIENTE]: No se pudo guardar en caché local:", e);
    }
}

function construirQueryNormalizada(direccion, ciudad = "Cali, Colombia") {
    const ciudadSegura =
        typeof ciudad === "string" && ciudad.trim() ? ciudad.trim().toLowerCase() : "cali, colombia";

    const dirLimpia = direccion
        .trim()
        .replace(/#/g, " ")
        .replace(/\s+/g, " ")
        .toLowerCase();

    if (
        dirLimpia.includes("cali") ||
        dirLimpia.includes("jamundi") ||
        dirLimpia.includes("jamundí") ||
        dirLimpia.includes("yumbo") ||
        dirLimpia.includes("palmira")
    ) {
        return dirLimpia.includes("colombia") ? dirLimpia : `${dirLimpia}, colombia`;
    }

    return `${dirLimpia}, ${ciudadSegura}`;
}

function tieneFalloReciente(clave) {
    const ts = fallosRecientes.get(clave);
    if (!ts) return false;
    if (Date.now() - ts > FALLO_CACHE_TTL_MS) {
        fallosRecientes.delete(clave);
        return false;
    }
    return true;
}

function encolarPeticionNominatim(tareaFn) {
    const ejecucion = colaNominatim.then(async () => {
        const ahora = Date.now();
        const espera = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (ahora - ultimoRequestNominatimMs));
        if (espera > 0) {
            await new Promise((r) => setTimeout(r, espera));
        }
        ultimoRequestNominatimMs = Date.now();
        return tareaFn();
    });

    colaNominatim = ejecucion.catch(() => {});
    return ejecucion;
}

async function fetchJsonConTimeout(url, timeoutMs = NOMINATIM_TIMEOUT_MS) {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: "application/json" }
        });
        if (!response.ok) throw new Error(`HTTP Error ${response.status}`);
        return await response.json();
    } finally {
        clearTimeout(timerId);
    }
}

export async function geocodificarDireccionGratis(direccion, ciudad = "Cali, Colombia") {
    if (!direccion || typeof direccion !== "string" || !direccion.trim()) return null;

    const coordsDirectas = parsearCoordenadasTextuales(direccion);
    if (coordsDirectas) return coordsDirectas;

    const queryLimpia = construirQueryNormalizada(direccion, ciudad);
    const cache = obtenerCacheGeocode();

    if (
        cache[queryLimpia] &&
        esCoordenadaValida(cache[queryLimpia].lat, cache[queryLimpia].lng ?? cache[queryLimpia].lon)
    ) {
        const lat = Number(cache[queryLimpia].lat);
        const lon = Number(cache[queryLimpia].lng ?? cache[queryLimpia].lon);
        return { lat, lon, lng: lon };
    }

    if (tieneFalloReciente(queryLimpia)) return null;
    if (peticionesEnVuelo.has(queryLimpia)) return peticionesEnVuelo.get(queryLimpia);

    const promesa = encolarPeticionNominatim(async () => {
        try {
            const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=co&accept-language=es&q=${encodeURIComponent(queryLimpia)}&limit=1`;
            const data = await fetchJsonConTimeout(url);

            if (Array.isArray(data) && data.length > 0) {
                const lat = Number(parseFloat(data[0].lat).toFixed(6));
                const lon = Number(parseFloat(data[0].lon).toFixed(6));

                if (esCoordenadaValida(lat, lon)) {
                    const coords = { lat, lon, lng: lon };
                    const cacheActual = obtenerCacheGeocode();
                    cacheActual[queryLimpia] = { lat, lng: lon };
                    guardarCacheGeocode(cacheActual);
                    fallosRecientes.delete(queryLimpia);
                    return coords;
                }
            }

            fallosRecientes.set(queryLimpia, Date.now());
            return null;
        } catch (error) {
            fallosRecientes.set(queryLimpia, Date.now());
            console.warn("⚠️ [GEOCODE_CLIENTE]: Error consultando Nominatim:", error);
            return null;
        } finally {
            peticionesEnVuelo.delete(queryLimpia);
        }
    });

    peticionesEnVuelo.set(queryLimpia, promesa);
    return promesa;
}

export async function geocodificarInversaGratis(lat, lon) {
    const numLat = parseFloat(lat);
    const numLon = parseFloat(lon);
    if (!esCoordenadaValida(numLat, numLon)) return null;

    const cacheKey = `rev_${numLat.toFixed(5)}_${numLon.toFixed(5)}`;
    const cache = obtenerCacheGeocode();
    if (typeof cache[cacheKey] === "string" && cache[cacheKey].length > 0) {
        return cache[cacheKey];
    }

    if (tieneFalloReciente(cacheKey)) return null;
    if (peticionesEnVuelo.has(cacheKey)) return peticionesEnVuelo.get(cacheKey);

    const promesa = encolarPeticionNominatim(async () => {
        try {
            const url = `https://nominatim.openstreetmap.org/reverse?format=json&accept-language=es&lat=${numLat}&lon=${numLon}`;
            const data = await fetchJsonConTimeout(url);

            if (data && data.display_name) {
                const direccionCorta = data.display_name.split(",").slice(0, 3).join(",").trim();
                const cacheActual = obtenerCacheGeocode();
                cacheActual[cacheKey] = direccionCorta;
                guardarCacheGeocode(cacheActual);
                fallosRecientes.delete(cacheKey);
                return direccionCorta;
            }

            fallosRecientes.set(cacheKey, Date.now());
            return null;
        } catch (error) {
            fallosRecientes.set(cacheKey, Date.now());
            console.warn("⚠️ [GEOCODE_REVERSE_CLIENTE]: Fallo en Nominatim:", error);
            return null;
        } finally {
            peticionesEnVuelo.delete(cacheKey);
        }
    });

    peticionesEnVuelo.set(cacheKey, promesa);
    return promesa;
}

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
    if (!coordA || !coordB) return 0;
    const lonA = coordA.lon ?? coordA.lng;
    const lonB = coordB.lon ?? coordB.lng;
    if (!esCoordenadaValida(coordA.lat, lonA) || !esCoordenadaValida(coordB.lat, lonB)) return 0;

    const R = 6371;
    const dLat = ((coordB.lat - coordA.lat) * Math.PI) / 180;
    const dLon = ((lonB - lonA) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((coordA.lat * Math.PI) / 180) *
            Math.cos((coordB.lat * Math.PI) / 180) *
            Math.sin(dLon / 2) *
            Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c * 1.32).toFixed(1));
}

export function calcularTarifaServicioRed(opciones = {}) {
    const solicitadoPorNegocioAliado = Boolean(opciones?.solicitadoPorNegocioAliado);
    const nivelAliado = Number(opciones?.nivelAliado ?? 0);
    const tarifaBase = Number(TARIFAS_CONFIG?.SERVICIO_RED_COP ?? TARIFA_MODELO_CALLE.SERVICIO_RED_COP) || 0;

    if (solicitadoPorNegocioAliado && nivelAliado >= TARIFA_MODELO_CALLE.UMBRAL_EXENCION_ALIADO_NIVEL) {
        return 0;
    }
    return tarifaBase;
}

export function calcularRecargoShopperPorArticulos(cantidadArticulos = 0) {
    const total = Math.max(0, Number(cantidadArticulos) || 0);
    let bonificacionCop = 0;

    if (total > SHOPPER_TARIFAS.UMBRAL_BONO_MERCADO_ARTICULOS) {
        bonificacionCop = SHOPPER_TARIFAS.BONO_MERCADO_COP;
    } else if (total > SHOPPER_TARIFAS.UMBRAL_BONO_MEDIO_ARTICULOS) {
        bonificacionCop = SHOPPER_TARIFAS.BONO_MEDIO_COP;
    }

    return {
        cantidadArticulos: total,
        baseShopperCop: SHOPPER_TARIFAS.BASE_GESTION_COP,
        bonificacionShopperCop: bonificacionCop,
        recargoShopperTotalCop: SHOPPER_TARIFAS.BASE_GESTION_COP + bonificacionCop
    };
}

/**
 * Motor unificado Macondo:
 * - Fusiona EXPRES y RUTA_EXPRES en un solo tipo EXPRES con paradas opcionales y retorno al inicio.
 * - Evita doble conteo si opciones.distanciaYaIncluyeRetorno === true (OSRM o Haversine con retorno).
 * - Soporta tarifaModo: "BASE_RED" (por defecto) o "TARIFA_ESPECIAL" (oferta cliente/negocio >= piso base).
 * - Preserva baseEfectivo ({ exigida, valorCop, puntoPago }) separada del honorario.
 */
export function calcularLiquidacionTrayecto(distanciaKm, recargoTipo = 0, opciones = {}) {
    const distBaseKm = Math.max(0, Number(distanciaKm) || 0);
    const retornoAlInicio = Boolean(opciones?.retornoAlInicio);
    const distanciaYaIncluyeRetorno = Boolean(opciones?.distanciaYaIncluyeRetorno);
    const distEfectivaKm =
        retornoAlInicio && !distanciaYaIncluyeRetorno
            ? Number((distBaseKm * 2).toFixed(1))
            : distBaseKm;

    const recargoSeguro = Number.isFinite(Number(recargoTipo)) ? Number(recargoTipo) : 0;
    const esShopper =
        opciones?.subModalidad === "SHOPPER_TAREAS" || opciones?.tipoContrato === "SHOPPER";
    const tareas = Array.isArray(opciones?.tareas) ? opciones.tareas : [];
    const numArticulos = Number(opciones?.cantidadArticulos ?? tareas.length) || 0;

    const paradasAdicionales = Math.max(0, Number(opciones?.paradasAdicionales ?? 0) || 0);
    const numParadasTotales = Math.max(
        1,
        Number(opciones?.paradas ?? 1 + paradasAdicionales + (retornoAlInicio ? 1 : 0)) || 1
    );
    const paradasCobrables = Math.max(0, numParadasTotales - TARIFA_MODELO_CALLE.PARADAS_INCLUIDAS_SIN_RECARGO);
    const recargoParadasCop = paradasCobrables * TARIFA_MODELO_CALLE.PARADA_EXTRA_COP;

    const detalleShopper = esShopper
        ? calcularRecargoShopperPorArticulos(numArticulos)
        : { cantidadArticulos: 0, baseShopperCop: 0, bonificacionShopperCop: 0, recargoShopperTotalCop: 0 };

    const baseCruda =
        distEfectivaKm <= TARIFA_MODELO_CALLE.KM_PISO_BASE
            ? TARIFA_MODELO_CALLE.PISO_BASE_COP
            : TARIFA_MODELO_CALLE.PISO_BASE_COP +
              (distEfectivaKm - TARIFA_MODELO_CALLE.KM_PISO_BASE) * TARIFA_MODELO_CALLE.VALOR_KM_COP;
    const honorarioDistanciaCop = redondearA100(baseCruda + recargoSeguro);

    const honorarioBaseRedCop = redondearA100(
        honorarioDistanciaCop + detalleShopper.recargoShopperTotalCop + recargoParadasCop
    );

    const modoSolicitado = opciones?.tarifaModo === "TARIFA_ESPECIAL" ? "TARIFA_ESPECIAL" : "BASE_RED";
    const ofertaRaw = Math.round(Number(opciones?.tarifaEspecialCop || 0));
    const tarifaEspecialValida = modoSolicitado === "TARIFA_ESPECIAL" && ofertaRaw >= honorarioBaseRedCop;
    const tarifaEspecialBajoPiso = modoSolicitado === "TARIFA_ESPECIAL" && ofertaRaw > 0 && ofertaRaw < honorarioBaseRedCop;

    const honorarioMensajeroCop = tarifaEspecialValida ? redondearA100(ofertaRaw) : honorarioBaseRedCop;
    const esTarifaEspecial = tarifaEspecialValida;

    const tarifaServicioCop = calcularTarifaServicioRed({
        solicitadoPorNegocioAliado: Boolean(opciones?.solicitadoPorNegocioAliado),
        nivelAliado: Number(opciones?.nivelAliado ?? 0)
    });

    const mitadRed = Math.round(tarifaServicioCop / 2);
    const aporteDesarrolladorCop = tarifaServicioCop > 0 ? mitadRed : 0;
    const aporteArcaComunCop = Math.max(0, tarifaServicioCop - aporteDesarrolladorCop);

    const totalDomicilioCop = honorarioMensajeroCop + tarifaServicioCop;
    const tarifaCorporativa = Math.round((totalDomicilioCop * 1.42) / 100) * 100;
    const ahorroReal = Math.max(0, tarifaCorporativa - totalDomicilioCop);
    const porcentajeAhorro = tarifaCorporativa > 0 ? Math.round((ahorroReal / tarifaCorporativa) * 100) : 0;

    const minutosExtraShopper = esShopper ? 8 + Math.max(0, numArticulos - 1) * 2 : 0;
    const minutosEstimados = Math.round(distEfectivaKm * 2.8 + 6 + minutosExtraShopper + paradasCobrables * 3);

    const tipoContrato = esShopper ? "SHOPPER" : opciones?.tipoContrato === "BODEGA" ? "BODEGA" : "EXPRES";

    const baseInfo = opciones?.baseEfectivo || {};
    const exigeBase = Boolean(baseInfo.exigida && Number(baseInfo.valorCop) > 0);
    const valorBaseCop = exigeBase ? Math.round(Number(baseInfo.valorCop) || 0) : 0;
    const puntoPagoBase = exigeBase ? String(baseInfo.puntoPago || "TIENDA_ORIGEN") : "";

    return {
        tipoContrato,
        subModalidad: esShopper ? "SHOPPER_TAREAS" : "ENVIO_DIRECTO",
        tarifaModo: esTarifaEspecial ? "TARIFA_ESPECIAL" : "BASE_RED",
        esTarifaEspecial,
        tarifaEspecialBajoPiso,
        tarifaEspecialOfertadaCop: ofertaRaw,
        honorarioBaseRedCop,
        distanciaKm: Number(distEfectivaKm.toFixed(1)),
        retornoAlInicio,
        minutosEstimados,
        paradas: numParadasTotales,
        paradasAdicionales,
        paradasCobrables,
        recargoParadasCop,
        honorarioDistanciaCop,
        baseShopperCop: detalleShopper.baseShopperCop,
        bonificacionShopperCop: detalleShopper.bonificacionShopperCop,
        recargoShopperCop: detalleShopper.recargoShopperTotalCop,
        costoRodamiento: honorarioDistanciaCop,
        costoTiempo: 0,
        honorarioMensajeroCop,
        tarifaServicioCop,
        aporteDesarrolladorCop,
        aporteArcaComunCop,
        totalClienteCop: totalDomicilioCop,
        tarifaSugeridaCop: honorarioBaseRedCop,
        tarifaCorporativa,
        ahorroReal,
        porcentajeAhorro,
        baseEfectivo: {
            exigida: exigeBase,
            valorCop: valorBaseCop,
            puntoPago: puntoPagoBase
        }
    };
}

/**
 * Genera un token determinista único por contrato o parada (FNV-1a 32-bit con avalancha).
 * Evita colisiones entre paradas consecutivas (-P02, -P03, -P04, -FINAL).
 */
export function generarTokenDeterminista(idContrato) {
    const limpio = String(idContrato || "").toUpperCase().trim();
    let hash = 0x811c9dc5; // FNV offset basis 32-bit
    for (let i = 0; i < limpio.length; i++) {
        hash ^= limpio.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193); // FNV prime 32-bit
    }
    // Mezcla final (avalancha) para que cambios mínimos en el sufijo alteren todo el código
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2b2ae35);
    hash ^= hash >>> 16;

    const codigo = (hash >>> 0).toString(36).toUpperCase().padStart(5, "0").slice(-5);
    return `MCD-${codigo}-SIG`;
}

export function construirUrlWhatsAppMensajero(pedido = {}) {
    const id = pedido.id || "#SOL";
    const esAliado = pedido.origenTipo === "NEGOCIO_ALIADO";
    const esShopper = pedido.subModalidad === "SHOPPER_TAREAS";

    const encabezado = esAliado
        ? `🏪 *¡Nuevo domicilio aliado! ${id}*`
        : esShopper
          ? `🛒 *¡Nuevo encargo Shopper! ${id}*`
          : `🚀 *¡Nuevo envío Exprés! ${id}*`;

    const cobroTotal = Number(pedido.liquidacion?.cobro_total_cliente_cop || 0);
    const honorarioMensajero = Number(pedido.liquidacion?.honorario_mensajero_cop || 0);
    const tarifaRed = Number(pedido.liquidacion?.tarifa_servicio_cop ?? 500);
    const esTarifaEspecial =
        Boolean(pedido.esTarifaEspecial) || pedido.tarifaModo === "TARIFA_ESPECIAL";

    const baseInfo = pedido.baseEfectivo || {};
    const exigeBase = Boolean(baseInfo.exigida && Number(baseInfo.valorCop) > 0);
    const lineaBase = exigeBase
        ? `💵 *EXIGE BASE:* $${Number(baseInfo.valorCop).toLocaleString("es-CO")} COP _(${ETIQUETAS_PUNTO_BASE[baseInfo.puntoPago] || "Punto acordado"})_\n`
        : "";

    const extrasRuta = [];
    if (Array.isArray(pedido.paradasAdicionales) && pedido.paradasAdicionales.length > 0) {
        extrasRuta.push(`+${pedido.paradasAdicionales.length} parada(s)`);
    }
    if (pedido.retornoAlInicio) extrasRuta.push("↩️ Retorno al inicio");
    const lineaExtrasRuta = extrasRuta.length > 0 ? `🗺️ *Ruta:* ${extrasRuta.join(" · ")}\n` : "";

    const bloqueTareas =
        esShopper && Array.isArray(pedido.shopper?.tareas) && pedido.shopper.tareas.length > 0
            ? `📝 *Lista (${pedido.shopper.tareas.length}):*\n` +
              pedido.shopper.tareas.map((t, idx) => `  ${idx + 1}. ${t.descripcion}`).join("\n") +
              `\n\n`
            : "";

    const fin = pedido.finanzasExternas || {};
    const notaMercancia =
        fin.estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE"
            ? `🧾 *Mercancía:* Ya pagada (${fin.canalPagoMercancia || "Externo"})\n`
            : "";

    const metodoPago = String(fin.metodoPagoMensajero || pedido.metodoPago || "").toUpperCase();
    const lineaPago =
        metodoPago === "TRANSFERENCIA_AL_ENTREGAR"
            ? "📲 *Pago:* Transferencia al entregar _(revisa tu banco antes de cerrar)_"
            : metodoPago === "EFECTIVO_DESTINO"
              ? "💵 *Pago:* Efectivo al entregar"
              : metodoPago === "EFECTIVO_ORIGEN"
                ? "💵 *Pago:* Efectivo al recoger"
                : "💳 *Pago:* Ya acordado en origen";

    const urlPwaMensajero = `https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-mensajero/?track=${encodeURIComponent(id)}`;
    const etiquetaTarifa = esTarifaEspecial ? " ⭐ *TARIFA ESPECIAL*" : "";

    const texto =
        `${encabezado}${etiquetaTarifa}\n\n` +
        `📦 *¿Qué va?* ${pedido.carga || "Paquete"}\n` +
        `📍 *Recoge en:* ${pedido.puntoRecogida || "Origen"}\n` +
        `🏁 *Entrega en:* ${pedido.direccion || "Destino"}\n` +
        lineaExtrasRuta +
        `\n` +
        bloqueTareas +
        `👤 *Envía:* ${pedido.remitente || "Cliente"} · ${pedido.telefonoRemitente || "N/A"}\n` +
        `🙋 *Recibe:* ${pedido.destinatario || "Destinatario"} · ${pedido.telefono || "N/A"}\n\n` +
        `💰 *Te ganas:* *$${honorarioMensajero.toLocaleString("es-CO")} COP* _(Total: $${cobroTotal.toLocaleString("es-CO")} · Red: $${tarifaRed.toLocaleString("es-CO")})_\n` +
        lineaBase +
        `${notaMercancia}${lineaPago}\n\n` +
        `👉 *Tómalo aquí:*\n${urlPwaMensajero}`;

    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
}

export function construirUrlWhatsAppDestinatario(pedido = {}) {
    const baseUrl = window.location.href.split("?")[0].split("#")[0];
    const urlObj = new URL(baseUrl);
    urlObj.searchParams.set("rol", "destinatario");
    urlObj.searchParams.set("track", pedido.id || "");

    const nombreDestino = pedido.destinatario ? ` ${pedido.destinatario}` : "";
    const remitente = pedido.remitente || "Alguien";
    const carga = pedido.carga || "un paquete";
    const token = pedido.tokenCierre || "Pendiente";

    const texto =
        `🎉 *¡Hola${nombreDestino}! Tu paquete va en camino*\n\n` +
        `${remitente} te envió: *${carga}* 📦\n` +
        `🔑 *Tu código de entrega:* *${token}*\n` +
        `_(Dáselo al mensajero cuando te lo entregue)_\n\n` +
        `👀 *Mira por dónde va aquí (sin crear cuenta):*\n${urlObj.toString()}`;

    const telLimpio = String(pedido.telefono || "").replace(/\D/g, "");
    const prefijoTel = telLimpio.length === 10 ? `57${telLimpio}` : telLimpio;
    return `https://wa.me/${prefijoTel}?text=${encodeURIComponent(texto)}`;
}

export function construirUrlWhatsAppComercio(negocio, pedido = {}, resumenComanda, notaComanda, subtotalProductos = 0) {
    const id = pedido.id || "#SOL";
    const subtotalSeguro = Number(subtotalProductos || 0);

    const msgComercio =
        `🏪 *¡Nuevo pedido Macondo (0% comisión)! ${id}*\n\n` +
        `🍽️ *Comanda:* ${resumenComanda || "Sin detalle"}\n` +
        `${notaComanda ? `📝 *Nota:* ${notaComanda}\n` : ""}` +
        `👤 *Cliente:* ${pedido.destinatario || "Cliente"} · ${pedido.telefono || "N/A"}\n` +
        `📍 *Entregar en:* ${pedido.direccion || "Destino"}\n\n` +
        `💰 *Valor limpio para tu negocio:* *$${subtotalSeguro.toLocaleString("es-CO")} COP*\n` +
        `🔑 *Código de entrega:* *${pedido.tokenCierre || "Pendiente"}*`;

    const telComercio = String(negocio?.telefono || "").replace(/\D/g, "");
    const telComercioCO = telComercio.length === 10 ? `57${telComercio}` : telComercio;
    return `https://wa.me/${telComercioCO}?text=${encodeURIComponent(msgComercio)}`;
}

export { encolarPeticionNominatim };

export function generarIdContratoPrefijo(prefijo = "SOL") {
    const tiempoBase36 = Date.now().toString(36).slice(-4).toUpperCase();
    const aleatorio = Math.floor(100 + Math.random() * 900);
    return `#${prefijo}-${tiempoBase36}${aleatorio}`;
}