/**
 * PROTOCOLO MACONDO - RADAR DE PROXIMIDAD (3 NIVELES) Y NOTIFICADOR FORZOSO
 * Ubicación: pwa-mensajero/modulos/rutas/radar-pedidos.js
 * Tipos activos en producción: EXPRES (A -> B) y SHOPPER.
 * Pausados temporalmente: BODEGA y RUTA_EXPRES (multi-parada / retorno).
 */

import { calcularDistanciaHaversine } from "../mapa/zonificacion/geo-utils.js";
import { esCoordenadaValida } from "../mapa/utils/mapa-coordenadas.js";
import { hablarAlertaGps } from "../mapa/gps/mapa-gps.js";

// Cambiar a false cuando el cierre multi-parada esté listo en pwa-mensajero
const PAUSAR_RUTA_EXPRES_MULTIPARADA = false;

export const NIVELES_RADAR = [
    {
        nivel: 1,
        codigo: "VERDE",
        etiqueta: "NIVEL 1 • VERDE",
        minKm: 0,
        maxKm: 1.0,
        tiempoAproxMin: 10,
        color: "#00ff66",
        bg: "rgba(0, 255, 102, 0.14)"
    },
    {
        nivel: 2,
        codigo: "AMBAR",
        etiqueta: "NIVEL 2 • ÁMBAR",
        minKm: 1.0,
        maxKm: 3.0,
        tiempoAproxMin: 15,
        color: "#ffaa00",
        bg: "rgba(255, 170, 0, 0.14)"
    },
    {
        nivel: 3,
        codigo: "ROJO",
        etiqueta: "NIVEL 3 • ROJO",
        minKm: 3.0,
        maxKm: 6.0,
        tiempoAproxMin: 30,
        color: "#ff3366",
        bg: "rgba(255, 51, 102, 0.14)"
    }
];

const ETIQUETAS_PUNTO_BASE = {
    TIENDA_ORIGEN: "Tienda / Origen",
    CLIENTE_DESTINO: "Cliente / Destino",
    PUNTO_INTERMEDIO: "Parada intermedia"
};

const RADIO_MAXIMO_VISIBLE_KM = 6.0;
const pedidosYaNotificadosForzoso = new Set();
let capasAnillosRadarLeaflet = [];

function escaparHTMLSeguro(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function tieneParadasAdicionalesORetorno(pedido) {
    if (!pedido || typeof pedido !== "object") return false;
    const explicito = String(pedido.tipoContrato || "")
        .trim()
        .toUpperCase();
    const subMod = String(pedido.subModalidad || pedido.modalidad || "")
        .trim()
        .toUpperCase();
    const extras = Array.isArray(pedido.paradasAdicionales) ? pedido.paradasAdicionales.length : 0;
    const numParadas = Number(pedido.paradas || 0);
    return (
        explicito === "RUTA_EXPRES" ||
        subMod === "RUTA_EXPRES" ||
        extras > 0 ||
        numParadas > 2 ||
        pedido.retornoAlInicio === true
    );
}

/**
 * Clasifica el tipo de contrato para mostrar en radar y modal forzoso.
 */
export function clasificarTipoContrato(pedido) {
    if (!pedido || typeof pedido !== "object") {
        return {
            codigo: "EXPRES",
            etiqueta: "⚡ EXPRÉS",
            detalle: "Cliente",
            color: "#00e5ff",
            bg: "rgba(0,229,255,0.16)"
        };
    }

    const explicito = String(pedido.tipoContrato || "")
        .trim()
        .toUpperCase();
    const idUpper = String(pedido.id || pedido.contratoId || "")
        .trim()
        .toUpperCase();
    const textos = [pedido.tipoServicio, pedido.modalidad, pedido.subModalidad, pedido.categoria, pedido.origenTipo]
        .map((v) =>
            String(v || "")
                .trim()
                .toUpperCase()
        )
        .filter(Boolean);

    const numParadas = Number(
        pedido.paradas || 1 + (Array.isArray(pedido.paradasAdicionales) ? pedido.paradasAdicionales.length : 0)
    );
    const numArticulos = Array.isArray(pedido.shopper?.tareas) ? pedido.shopper.tareas.length : 0;
    const retornoTxt = pedido.retornoAlInicio ? " · ↩️ Ida y vuelta" : "";

    if (
        explicito === "BODEGA" ||
        /^#?(BOD)-/.test(idUpper) ||
        textos.some((t) => t.includes("BODEGA") || t.includes("CARGA_MASIVA"))
    ) {
        return {
            codigo: "BODEGA",
            etiqueta: "🏭 BODEGA",
            detalle: `${numParadas} punto(s) · Acopio`,
            color: "#ff9900",
            bg: "rgba(255,153,0,0.18)"
        };
    }

    if (
        explicito === "SHOPPER" ||
        pedido.subModalidad === "SHOPPER_TAREAS" ||
        Boolean(pedido.shopper?.habilitado) ||
        numArticulos > 0
    ) {
        const cant = numArticulos || 1;
        return {
            codigo: "SHOPPER",
            etiqueta: "🛒 SHOPPER",
            detalle: `${cant} artículo(s)${cant > 10 ? " · Mercado" : ""}${retornoTxt}`,
            color: "#d966ff",
            bg: "rgba(217,102,255,0.18)"
        };
    }

    const esAliado = textos.some((t) => t.includes("NEGOCIO_ALIADO") || t.includes("ALIADO"));
    const detalleBase = esAliado ? "Negocio Aliado" : numParadas > 2 ? `${numParadas} paradas` : "Directo A → B";

    return {
        codigo: "EXPRES",
        etiqueta: "⚡ EXPRÉS",
        detalle: `${detalleBase}${retornoTxt}`,
        color: "#00e5ff",
        bg: "rgba(0,229,255,0.16)"
    };
}

export function esServicioTipoRuta(pedido) {
    if (!pedido || typeof pedido !== "object") return false;
    if (clasificarTipoContrato(pedido).codigo === "BODEGA") return true;
    if (PAUSAR_RUTA_EXPRES_MULTIPARADA && tieneParadasAdicionalesORetorno(pedido)) return true;
    return false;
}

function normalizarIdClaveRadar(idRaw) {
    return String(idRaw || "")
        .trim()
        .replace(/^#+/, "")
        .toUpperCase();
}

function extraerParCoordenadas(obj, candidatos) {
    if (!obj || typeof obj !== "object") return null;
    for (const [latKey, lngKey] of candidatos) {
        const lat = Number(obj[latKey]);
        const lng = Number(obj[lngKey]);
        if (esCoordenadaValida(lat, lng)) return { lat, lng };
    }
    return null;
}

function obtenerCoordenadasRecogida(lote) {
    const directo = extraerParCoordenadas(lote, [
        ["latRecogida", "lngRecogida"],
        ["latOrigen", "lngOrigen"],
        ["origenLat", "origenLng"],
        ["lat", "lng"]
    ]);
    if (directo) return directo;

    const anidado =
        lote?.coordsRecogida ||
        lote?.coordenadasRecogida ||
        lote?.coordsOrigen ||
        lote?.origenCoords ||
        lote?.coordenadasOrigen ||
        lote?.origen;

    return extraerParCoordenadas(anidado, [
        ["lat", "lng"],
        ["lat", "lon"],
        ["latitude", "longitude"]
    ]);
}

function obtenerCoordenadasEntrega(lote) {
    const directo = extraerParCoordenadas(lote, [
        ["latEntrega", "lngEntrega"],
        ["latDestino", "lngDestino"],
        ["destinoLat", "destinoLng"],
        ["latFinal", "lngFinal"]
    ]);
    if (directo) return directo;

    const anidado =
        lote?.coordsEntrega ||
        lote?.coordenadasEntrega ||
        lote?.coordsDestino ||
        lote?.destinoCoords ||
        lote?.coordenadasDestino ||
        lote?.destino;

    return extraerParCoordenadas(anidado, [
        ["lat", "lng"],
        ["lat", "lon"],
        ["latitude", "longitude"]
    ]);
}

async function resolverPosicionMensajero() {
    const fuentes = [window.ultimaUbicacionGpsMensajero, window.posicionActualMensajero];
    for (const pos of fuentes) {
        if (pos && esCoordenadaValida(pos.lat, pos.lng)) {
            return { lat: Number(pos.lat), lng: Number(pos.lng) };
        }
    }

    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
        try {
            const pos = await new Promise((resolve, reject) => {
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    enableHighAccuracy: true,
                    timeout: 3500,
                    maximumAge: 15000
                });
            });
            const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            if (esCoordenadaValida(coords.lat, coords.lng)) {
                window.posicionActualMensajero = coords;
                return coords;
            }
        } catch {
            // Sin bloqueo si el sensor GPS tarda en responder
        }
    }

    return null;
}

export function clasificarNivelRadar(distanciaKm) {
    if (!Number.isFinite(distanciaKm) || distanciaKm < 0 || distanciaKm > RADIO_MAXIMO_VISIBLE_KM) {
        return null;
    }
    if (distanciaKm <= 1.0) return NIVELES_RADAR[0];
    if (distanciaKm <= 3.0) return NIVELES_RADAR[1];
    return NIVELES_RADAR[2];
}

export function evaluarPedidoEnRadar(pedido, posMensajero = window.posicionActualMensajero) {
    const tipoContratoInfo = clasificarTipoContrato(pedido);

    if (tipoContratoInfo.codigo === "BODEGA" && pedido?.permitirBodegaEnRadar !== true) {
        return {
            visible: false,
            tipoContratoInfo,
            distanciaMensajeroKm: Infinity,
            motivo: "TIPO_BODEGA_PAUSADO"
        };
    }

    if (PAUSAR_RUTA_EXPRES_MULTIPARADA && tieneParadasAdicionalesORetorno(pedido)) {
        return {
            visible: false,
            tipoContratoInfo,
            distanciaMensajeroKm: Infinity,
            motivo: "RUTA_EXPRES_MULTIPARADA_PAUSADA"
        };
    }

    const coordsRecogida = obtenerCoordenadasRecogida(pedido);
    const coordsEntrega = obtenerCoordenadasEntrega(pedido);

    let kilometrajeRecorridoKm = Number(
        pedido?.distanciaKm || pedido?.kmEspecifico || pedido?.liquidacion?.distancia_km || 0
    );
    if (kilometrajeRecorridoKm <= 0 && coordsRecogida && coordsEntrega) {
        const lineaRecta = calcularDistanciaHaversine(
            coordsRecogida.lat,
            coordsRecogida.lng,
            coordsEntrega.lat,
            coordsEntrega.lng
        );
        kilometrajeRecorridoKm = Number((lineaRecta * 1.25).toFixed(2));
    }

    const tiempoRutaMin =
        Number(pedido?.tiempoEstimadoMin || pedido?.liquidacion?.tiempo_estimado_min) > 0
            ? Math.round(Number(pedido?.tiempoEstimadoMin || pedido?.liquidacion?.tiempo_estimado_min))
            : Math.max(8, Math.round((kilometrajeRecorridoKm / 22) * 60 + 4));

    const precio = Math.round(
        Number(pedido?.liquidacion?.honorario_mensajero_cop ?? pedido?.tarifa ?? pedido?.precio ?? pedido?.valor ?? 0)
    );

    const direccionOrigen =
        pedido?.puntoRecogida || pedido?.direccionOrigen || pedido?.origen || "Origen por confirmar";
    const direccionDestino =
        pedido?.direccion || pedido?.direccionDestino || pedido?.destino || "Destino por confirmar";

    if (!posMensajero || !esCoordenadaValida(posMensajero.lat, posMensajero.lng) || !coordsRecogida) {
        return {
            visible: true,
            pedido,
            tipoContratoInfo,
            nivelRadar: NIVELES_RADAR[0],
            distanciaMensajeroKm: 0,
            sinTelemetriaExacta: true,
            kilometrajeRecorridoKm,
            tiempoRutaMin,
            precio,
            direccionOrigen,
            direccionDestino
        };
    }

    const distanciaMensajeroKm = Number(
        calcularDistanciaHaversine(posMensajero.lat, posMensajero.lng, coordsRecogida.lat, coordsRecogida.lng).toFixed(
            2
        )
    );

    const nivelRadar = clasificarNivelRadar(distanciaMensajeroKm);
    if (!nivelRadar) {
        return {
            visible: false,
            tipoContratoInfo,
            distanciaMensajeroKm,
            motivo: "FUERA_DE_RANGO_6KM"
        };
    }

    return {
        visible: true,
        pedido,
        tipoContratoInfo,
        nivelRadar,
        distanciaMensajeroKm,
        sinTelemetriaExacta: false,
        kilometrajeRecorridoKm,
        tiempoRutaMin,
        precio,
        direccionOrigen,
        direccionDestino
    };
}

export async function filtrarPedidosVisiblesEnRadar(listaPedidos = [], posOverride = null) {
    if (!Array.isArray(listaPedidos)) return [];

    const posMensajero = posOverride || (await resolverPosicionMensajero());

    const evaluados = listaPedidos
        .map((p) => evaluarPedidoEnRadar(p, posMensajero))
        .filter((item) => item.visible)
        .sort((a, b) => a.distanciaMensajeroKm - b.distanciaMensajeroKm);

    actualizarResumenRadarUI(evaluados);
    if (posMensajero) dibujarAnillosRadarEnMapa(posMensajero);

    const nuevoEntrante = evaluados.find((item) => {
        const clave = normalizarIdClaveRadar(item.pedido?.id || item.pedido?.contratoId);
        return clave && !pedidosYaNotificadosForzoso.has(clave);
    });

    if (nuevoEntrante) {
        const clave = normalizarIdClaveRadar(nuevoEntrante.pedido?.id || nuevoEntrante.pedido?.contratoId);
        pedidosYaNotificadosForzoso.add(clave);
        mostrarNotificadorForzosoPedido(nuevoEntrante);
    }

    return evaluados;
}

export function limpiarNotificacionForzosoPedido(idPedido = null) {
    if (!idPedido) {
        pedidosYaNotificadosForzoso.clear();
        return;
    }
    pedidosYaNotificadosForzoso.delete(normalizarIdClaveRadar(idPedido));
}

export function dibujarAnillosRadarEnMapa(posMensajero = window.posicionActualMensajero) {
    const mapa = window.mapaMensajero || window.mapaInstancia || window.mapaVisorInstancia || null;
    if (!mapa || typeof L === "undefined" || !posMensajero || !esCoordenadaValida(posMensajero.lat, posMensajero.lng)) {
        return;
    }

    capasAnillosRadarLeaflet.forEach((capa) => {
        if (mapa.hasLayer(capa)) mapa.removeLayer(capa);
    });
    capasAnillosRadarLeaflet = [];

    [...NIVELES_RADAR].reverse().forEach((niv) => {
        const circulo = L.circle([posMensajero.lat, posMensajero.lng], {
            radius: niv.maxKm * 1000,
            color: niv.color,
            weight: 1.5,
            opacity: 0.65,
            fillColor: niv.color,
            fillOpacity: 0.04,
            dashArray: niv.nivel === 1 ? null : "6, 6",
            interactive: false
        }).addTo(mapa);

        capasAnillosRadarLeaflet.push(circulo);
    });
}

function actualizarResumenRadarUI(evaluados = []) {
    const c1 = evaluados.filter((e) => e.nivelRadar.nivel === 1).length;
    const c2 = evaluados.filter((e) => e.nivelRadar.nivel === 2).length;
    const c3 = evaluados.filter((e) => e.nivelRadar.nivel === 3).length;

    const contenedor = document.getElementById("radar-pedidos-resumen");
    if (!contenedor) return;

    contenedor.innerHTML = `
        <div class="radar-niveles-grid" style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">
            <div class="radar-pill nivel-1" style="padding:6px; border-radius:6px; border:1px solid #00ff66; background:rgba(0,255,102,0.12); color:#00ff66; text-align:center; font-family:monospace; font-size:0.72rem;">
                <div><strong>NIVEL 1 (0–1 km)</strong></div>
                <small>~10 min • ${c1} visible(s)</small>
            </div>
            <div class="radar-pill nivel-2" style="padding:6px; border-radius:6px; border:1px solid #ffaa00; background:rgba(255,170,0,0.12); color:#ffaa00; text-align:center; font-family:monospace; font-size:0.72rem;">
                <div><strong>NIVEL 2 (1–3 km)</strong></div>
                <small>~15 min • ${c2} visible(s)</small>
            </div>
            <div class="radar-pill nivel-3" style="padding:6px; border-radius:6px; border:1px solid #ff3366; background:rgba(255,51,102,0.12); color:#ff3366; text-align:center; font-family:monospace; font-size:0.72rem;">
                <div><strong>NIVEL 3 (3–6 km)</strong></div>
                <small>~30 min • ${c3} visible(s)</small>
            </div>
        </div>
    `;
}

function inyectarEstilosNotificadorForzoso() {
    if (document.getElementById("radar-notificador-forzoso-styles")) return;
    const style = document.createElement("style");
    style.id = "radar-notificador-forzoso-styles";
    style.textContent = `
        .notificador-forzoso-overlay {
            position: fixed;
            inset: 0;
            z-index: 100050;
            background: rgba(4, 7, 12, 0.88);
            backdrop-filter: blur(5px);
            align-items: center;
            justify-content: center;
            padding: 14px;
        }
        .notificador-forzoso-card {
            width: 100%;
            max-width: 460px;
            background: #0d1117;
            border: 2px solid #00ff66;
            border-radius: 14px;
            overflow: hidden;
            color: #e6edf3;
            font-family: 'Fira Code', monospace;
        }
        .nf-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 14px;
            font-size: 0.78rem;
            font-weight: bold;
        }
        .nf-badge {
            padding: 3px 8px;
            border-radius: 6px;
        }
        .nf-contrato-bar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 8px 14px;
            font-size: 0.78rem;
            font-weight: bold;
            border-bottom: 1px solid #253042;
        }
        .nf-tarifa-especial-pill {
            display: inline-block;
            margin-bottom: 4px;
            padding: 2px 10px;
            border-radius: 999px;
            background: rgba(255, 200, 0, 0.18);
            border: 1px solid #ffcc00;
            color: #ffcc00;
            font-size: 0.72rem;
            font-weight: bold;
        }
        .nf-base-efectivo-box {
            margin: 0 14px 10px;
            padding: 8px 10px;
            border-radius: 8px;
            background: rgba(255, 170, 0, 0.14);
            border: 1px solid #ffaa00;
            color: #ffcc66;
            font-size: 0.76rem;
            text-align: center;
        }
        .nf-precio-hero {
            text-align: center;
            padding: 14px 12px 10px;
            border-bottom: 1px dashed #253042;
        }
        .nf-label {
            display: block;
            font-size: 0.7rem;
            color: #8b949e;
        }
        .nf-valor-precio {
            font-size: 1.75rem;
            color: #00ff66;
        }
        .nf-metricas-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 8px;
            padding: 10px 14px;
            text-align: center;
            background: #121822;
        }
        .nf-m-titulo {
            display: block;
            font-size: 0.65rem;
            color: #9aa4b2;
        }
        .nf-m-dato {
            font-size: 0.9rem;
        }
        .nf-direcciones {
            padding: 12px 14px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            font-size: 0.8rem;
        }
        .nf-dir-item p {
            margin: 3px 0 0;
            color: #fff;
        }
        .nf-dir-tag {
            font-size: 0.68rem;
            font-weight: bold;
            padding: 2px 6px;
            border-radius: 4px;
        }
        .nf-dir-tag.origen { background: rgba(0,229,255,0.15); color: #00e5ff; }
        .nf-dir-tag.destino { background: rgba(0,255,102,0.15); color: #00ff66; }
        .nf-acciones {
            display: grid;
            grid-template-columns: 1fr 1.6fr;
            gap: 10px;
            padding: 12px 14px 14px;
        }
        .btn-nf-secundario {
            min-height: 46px;
            background: #1b222c;
            border: 1px solid #3a4556;
            color: #c9d1d9;
            border-radius: 8px;
            font-family: inherit;
            font-weight: bold;
            cursor: pointer;
        }
        .btn-nf-primario {
            min-height: 46px;
            border: none;
            color: #05070a;
            border-radius: 8px;
            font-family: inherit;
            font-weight: bold;
            cursor: pointer;
        }
    `;
    document.head.appendChild(style);
}

function asegurarModalNotificadorForzoso() {
    inyectarEstilosNotificadorForzoso();
    let modal = document.getElementById("modal-notificador-forzoso-pedido");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "modal-notificador-forzoso-pedido";
    modal.className = "notificador-forzoso-overlay";
    modal.style.display = "none";
    modal.setAttribute("role", "alertdialog");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);
    return modal;
}

export function mostrarNotificadorForzosoPedido(datosEvaluados) {
    if (!datosEvaluados) return;

    const evaluacion = datosEvaluados.nivelRadar ? datosEvaluados : evaluarPedidoEnRadar(datosEvaluados);

    if (!evaluacion || !evaluacion.visible) return;

    const {
        pedido,
        nivelRadar,
        distanciaMensajeroKm,
        sinTelemetriaExacta,
        kilometrajeRecorridoKm,
        tiempoRutaMin,
        precio,
        direccionOrigen,
        direccionDestino
    } = evaluacion;

    const contrato = evaluacion.tipoContratoInfo || clasificarTipoContrato(pedido);
    const idLimpio = normalizarIdClaveRadar(pedido?.id || pedido?.contratoId || "SOL-NUEVO");
    const idConNumeral = `#${idLimpio}`;
    const idSeguro = escaparHTMLSeguro(idConNumeral);
    const origenSeguro = escaparHTMLSeguro(direccionOrigen);
    const destinoSeguro = escaparHTMLSeguro(direccionDestino);

    const formatearCOP = (val) =>
        new Intl.NumberFormat("es-CO", {
            style: "currency",
            currency: "COP",
            maximumFractionDigits: 0
        }).format(Number(val || 0));

    const esTarifaEspecial =
        Boolean(pedido?.esTarifaEspecial) ||
        pedido?.tarifaModo === "TARIFA_ESPECIAL" ||
        Boolean(pedido?.liquidacion?.es_tarifa_especial) ||
        pedido?.liquidacion?.tarifa_modo === "TARIFA_ESPECIAL";

    const baseInfo = pedido?.baseEfectivo || {};
    const exigeBase =
        Boolean(baseInfo.exigida && Number(baseInfo.valorCop) > 0) ||
        Boolean(pedido?.shopper?.requiereAdelantoMensajero && Number(pedido?.shopper?.topeAdelantoCop) > 0);
    const valorBaseCop = exigeBase ? Number(baseInfo.valorCop || pedido?.shopper?.topeAdelantoCop || 0) : 0;
    const puntoBaseTexto = ETIQUETAS_PUNTO_BASE[baseInfo.puntoPago] || "Tienda / Origen";

    const precioFormateado = formatearCOP(precio);
    const distTexto = sinTelemetriaExacta ? "Cercano (GPS)" : `${distanciaMensajeroKm} km`;
    const kmRutaTexto = kilometrajeRecorridoKm > 0 ? `${kilometrajeRecorridoKm} km` : "Calculando";

    const modal = asegurarModalNotificadorForzoso();
    modal.innerHTML = `
        <div class="notificador-forzoso-card" style="border-color: ${nivelRadar.color}; box-shadow: 0 0 28px ${nivelRadar.bg};">
            <div class="nf-header" style="background: ${nivelRadar.bg}; border-bottom: 1px solid ${nivelRadar.color};">
                <span class="nf-badge" style="background: ${nivelRadar.color}; color: #05070a;">
                    📡 ${nivelRadar.etiqueta} (~${nivelRadar.tiempoAproxMin} MIN)
                </span>
                <span class="nf-id">${idSeguro}</span>
            </div>

            <div class="nf-contrato-bar" style="background: ${contrato.bg}; color: ${contrato.color};">
                <span>CONTRATO: ${escaparHTMLSeguro(contrato.etiqueta)}</span>
                <span>${escaparHTMLSeguro(contrato.detalle)}</span>
            </div>

            <div class="nf-precio-hero">
                ${esTarifaEspecial ? `<span class="nf-tarifa-especial-pill">⭐ TARIFA ESPECIAL</span>` : ""}
                <span class="nf-label">HONORARIO DEL MENSAJERO</span>
                <strong class="nf-valor-precio">${precioFormateado}</strong>
            </div>

            ${
                exigeBase
                    ? `<div class="nf-base-efectivo-box">
                           💵 <strong>EXIGE BASE: ${formatearCOP(valorBaseCop)}</strong><br/>
                           <span>Pagar en: ${escaparHTMLSeguro(puntoBaseTexto)}</span>
                       </div>`
                    : ""
            }

            <div class="nf-metricas-grid">
                <div class="nf-metrica">
                    <span class="nf-m-titulo">📍 DIST. AL MENSAJERO</span>
                    <strong class="nf-m-dato" style="color: ${nivelRadar.color};">${distTexto}</strong>
                </div>
                <div class="nf-metrica">
                    <span class="nf-m-titulo">🛣️ KM RECORRIDO</span>
                    <strong class="nf-m-dato">${kmRutaTexto}</strong>
                </div>
                <div class="nf-metrica">
                    <span class="nf-m-titulo">⏱️ TIEMPO RUTA</span>
                    <strong class="nf-m-dato">${tiempoRutaMin} min</strong>
                </div>
            </div>

            <div class="nf-direcciones">
                <div class="nf-dir-item">
                    <span class="nf-dir-tag origen">RECOGIDA</span>
                    <p>${origenSeguro}</p>
                </div>
                <div class="nf-dir-item">
                    <span class="nf-dir-tag destino">ENTREGA</span>
                    <p>${destinoSeguro}</p>
                </div>
            </div>

            <div class="nf-acciones">
                <button type="button" id="btn-nf-ignorar" class="btn-nf-secundario">
                    POSPONER
                </button>
                <button type="button" id="btn-nf-aceptar" class="btn-nf-primario" style="background: ${nivelRadar.color};">
                    ⚡ ACEPTAR PEDIDO
                </button>
            </div>
        </div>
    `;

    modal.style.display = "flex";

    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([250, 120, 250, 120, 400]);
    }
    const vozDistancia = sinTelemetriaExacta ? "cercano a tu zona" : `a ${distanciaMensajeroKm} kilómetros`;
    const vozEspecial = esTarifaEspecial ? "tarifa especial," : "";
    const vozBase = exigeBase ? `Exige base de ${valorBaseCop} pesos.` : "";
    hablarAlertaGps(
        `Nuevo contrato ${contrato.codigo}, ${vozEspecial} ${vozDistancia}. Honorario ${precio} pesos. ${vozBase}`
    );

    const btnIgnorar = document.getElementById("btn-nf-ignorar");
    const btnAceptar = document.getElementById("btn-nf-aceptar");

    if (btnIgnorar) {
        btnIgnorar.onclick = () => {
            modal.style.display = "none";
        };
    }

    if (btnAceptar) {
        btnAceptar.onclick = async () => {
            btnAceptar.disabled = true;
            modal.style.display = "none";
            if (typeof window.procesarCustodiaPorId === "function") {
                await window.procesarCustodiaPorId(idConNumeral);
            }
        };
    }
}

if (typeof window !== "undefined") {
    window.clasificarTipoContrato = clasificarTipoContrato;
    window.esServicioTipoRuta = esServicioTipoRuta;
    window.evaluarPedidoEnRadar = evaluarPedidoEnRadar;
    window.filtrarPedidosVisiblesEnRadar = filtrarPedidosVisiblesEnRadar;
    window.mostrarNotificadorForzosoPedido = mostrarNotificadorForzosoPedido;
    window.limpiarNotificacionForzosoPedido = limpiarNotificacionForzosoPedido;
    window.dibujarAnillosRadarEnMapa = dibujarAnillosRadarEnMapa;

    window.addEventListener("macondo:gps-telemetria", (ev) => {
        const pos = ev?.detail?.posicion || window.posicionActualMensajero;
        if (pos) dibujarAnillosRadarEnMapa(pos);
    });
}
