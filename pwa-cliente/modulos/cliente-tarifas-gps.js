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

const peticionesEnVuelo = new Map();
const fallosRecientes = new Map();
let colaNominatim = Promise.resolve();
let ultimoRequestNominatimMs = 0;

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

/**
 * Geocodificación directa gratuita con OpenStreetMap Nominatim ($0 COP)
 * @returns {Promise<{lat: number, lon: number, lng: number}|null>}
 */
export async function geocodificarDireccionGratis(direccion, ciudad = "Cali, Colombia") {
    if (!direccion || typeof direccion !== "string" || !direccion.trim()) return null;

    const coordsDirectas = parsearCoordenadasTextuales(direccion);
    if (coordsDirectas) return coordsDirectas;

    const queryLimpia = construirQueryNormalizada(direccion, ciudad);
    const cache = obtenerCacheGeocode();

    if (cache[queryLimpia] && esCoordenadaValida(cache[queryLimpia].lat, cache[queryLimpia].lng ?? cache[queryLimpia].lon)) {
        const lat = Number(cache[queryLimpia].lat);
        const lon = Number(cache[queryLimpia].lng ?? cache[queryLimpia].lon);
        return { lat, lon, lng: lon };
    }

    if (tieneFalloReciente(queryLimpia)) {
        return null;
    }

    if (peticionesEnVuelo.has(queryLimpia)) {
        return peticionesEnVuelo.get(queryLimpia);
    }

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

/**
 * Geocodificación inversa gratuita con OpenStreetMap Nominatim ($0 COP)
 * @returns {Promise<string|null>}
 */
export async function geocodificarInversaGratis(lat, lon) {
    const numLat = parseFloat(lat);
    const numLon = parseFloat(lon);
    if (!esCoordenadaValida(numLat, numLon)) return null;

    const cacheKey = `rev_${numLat.toFixed(5)}_${numLon.toFixed(5)}`;
    const cache = obtenerCacheGeocode();
    if (typeof cache[cacheKey] === "string" && cache[cacheKey].length > 0) {
        return cache[cacheKey];
    }

    if (tieneFalloReciente(cacheKey)) {
        return null;
    }

    if (peticionesEnVuelo.has(cacheKey)) {
        return peticionesEnVuelo.get(cacheKey);
    }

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
// Exportar la cola serializada para que cliente-mapa-verificacion.js respete el límite de 1 req/s de OSM
export { encolarPeticionNominatim };

export function generarIdContratoPrefijo(prefijo = "SOL") {
    const tiempoBase36 = Date.now().toString(36).slice(-4).toUpperCase();
    const aleatorio = Math.floor(100 + Math.random() * 900);
    return `#${prefijo}-${tiempoBase36}${aleatorio}`;
}