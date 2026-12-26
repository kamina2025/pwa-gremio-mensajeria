/**
 * PROTOCOLO MACONDO - GEOCERCA GPS (<= 80m) Y NOTIFICACIÓN DE PRESENCIA
 * Ubicación: pwa-mensajero/modulos/persistencia/geocerca-presencia-sync.js
 */
import {
    sanitizarClaveFirebase,
    guardarRegistroFirebase,
    actualizarRegistroFirebase,
    leerRegistroFirebase
} from "../firebase-pool-config.js";
import { capturarCoordenadasGPS } from "./ruta-local-store.js";

export const RADIO_GEOCERCA_METROS = 80;
const NODO_TRANSITO = "transito_pedidos";
const NODO_NOTIFICACIONES_PEDIDOS = "notificaciones_pedidos";

/**
 * Normaliza variantes de ID ("SOL-KHF335", "#SOL-KHF335", "_SOL-KHF335-P02")
 * al formato canónico "#SOL-KHF335" antes de sanitizar -> "_SOL-KHF335".
 */
export function obtenerClaveContratoFirebase(idCrudo) {
    const limpio = String(idCrudo || "")
        .trim()
        .replace(/-(INICIO|FINAL|RETORNO|DEST|REC|ENT|P\d+)$/i, "")
        .replace(/^[#_]+/, "")
        .toUpperCase();
    return limpio ? sanitizarClaveFirebase(`#${limpio}`) : "";
}

function normalizarIdParadaComparable(id) {
    return String(id || "")
        .trim()
        .replace(/^#+/, "")
        .toUpperCase();
}

export function calcularDistanciaMetrosHaversine(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function extraerCoordenadasParadaNormalizadas(parada, etapaUpper = "") {
    if (!parada || typeof parada !== "object") return null;

    const esRecogida =
        etapaUpper === "RECOGIENDO" ||
        String(parada.tipoParada || "").toUpperCase() === "RECOGIDA";

    const origenObj = parada.coordsOrigen || parada.origenCoords || null;
    const destinoObj = parada.coordsDestino || parada.destinoCoords || null;

    // Priorizar SIEMPRE las coordenadas propias de la parada (lat/lng del pin en secuencia)
    // antes de los campos heredados del contrato (latOrigen/latDestino).
    const candidatosPropios = [
        { lat: parada.lat, lng: parada.lng ?? parada.lon },
        { lat: parada.latitud, lng: parada.longitud },
        { lat: parada.coordenadas?.lat, lng: parada.coordenadas?.lng ?? parada.coordenadas?.lon }
    ];

    const candidatosRespaldoContrato = esRecogida
        ? [
              { lat: parada.latOrigen, lng: parada.lngOrigen ?? parada.lonOrigen },
              { lat: origenObj?.lat, lng: origenObj?.lng ?? origenObj?.lon }
          ]
        : [
              { lat: parada.latDestino, lng: parada.lngDestino ?? parada.lonDestino },
              { lat: destinoObj?.lat, lng: destinoObj?.lng ?? destinoObj?.lon }
          ];

    for (const c of [...candidatosPropios, ...candidatosRespaldoContrato]) {
        const lat = Number(c.lat);
        const lng = Number(c.lng);
        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1
        ) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6))
            };
        }
    }
    return null;
}

export async function obtenerGpsMensajeroActual(opciones = {}) {
    const { rechazarFallback = false } = opciones;
    const fuentesMemoria = [window.posicionActualMensajero, window.ultimaUbicacionGpsMensajero];

    for (const pos of fuentesMemoria) {
        if (!pos) continue;
        const esEstimado = Boolean(pos.esFallback || pos.esEstimado || window.gpsEsEstimado === true);
        if (rechazarFallback && esEstimado) continue;

        const lat = Number(pos.lat);
        const lng = Number(pos.lng ?? pos.lon);
        const antiguedadMs = pos.timestamp ? Date.now() - Number(pos.timestamp) : 0;

        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1 &&
            (!rechazarFallback || antiguedadMs < 60000)
        ) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                accuracy: Number(pos.accuracy || 15),
                fuente: pos.fuente || (esEstimado ? "MAPA_FALLBACK" : "MAPA_LIVE")
            };
        }
    }

    const raw = await capturarCoordenadasGPS().catch(() => null);
    if (raw) {
        const esEstimadoRaw = Boolean(raw.esFallback || raw.esEstimado);
        if (rechazarFallback && esEstimadoRaw) return null;

        const lat = Number(raw.lat);
        const lng = Number(raw.lng ?? raw.lon);
        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1
        ) {
            const lectura = {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                accuracy: Number(raw.accuracy || 20),
                esEstimado: false,
                esFallback: false,
                timestamp: Date.now(),
                fuente: "SENSOR_GPS"
            };
            window.ultimaUbicacionGpsMensajero = lectura;
            window.posicionActualMensajero = lectura;
            if (typeof window.dibujarAnillosRadarEnMapa === "function") {
                window.dibujarAnillosRadarEnMapa({ lat: lectura.lat, lng: lectura.lng });
            }
            return lectura;
        }
    }
    return null;
}

export function anclarPosicionGpsDeCierre(gpsCierre) {
    if (!gpsCierre) return;
    const lat = Number(gpsCierre.lat);
    const lng = Number(gpsCierre.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) <= 0.1 || Math.abs(lng) <= 0.1) return;

    if (typeof window.renderizarUbicacionGpsEnMapa === "function") {
        window.renderizarUbicacionGpsEnMapa(lat, lng, 0, false, gpsCierre.accuracy || 10);
    } else {
        const lectura = {
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            accuracy: Number(gpsCierre.accuracy || 10),
            esEstimado: false,
            esFallback: false,
            timestamp: Date.now(),
            fuente: "CIERRE_ENTREGA"
        };
        window.posicionActualMensajero = lectura;
        window.ultimaUbicacionGpsMensajero = lectura;
        window.gpsEsEstimado = false;
        if (typeof window.dibujarAnillosRadarEnMapa === "function") {
            window.dibujarAnillosRadarEnMapa({ lat: lectura.lat, lng: lectura.lng });
        }
    }
}

export async function validarGeocercaYNotificarPresencia(parada, nuevaEtapa) {
    const etapaUpper = String(nuevaEtapa || "").toUpperCase();
    if (!["RECOGIENDO", "LLEGANDO"].includes(etapaUpper)) return { ok: true };

    const idBase = parada?.contratoId || parada?.ssc || parada?.id || "";
    const claveContrato = obtenerClaveContratoFirebase(idBase);
    if (!claveContrato) return { ok: false, motivo: "SIN_ID_CONTRATO" };

    const idLegible = `#${claveContrato.replace(/^_+/, "")}`;
    const idParadaActiva = String(parada?.idParada || parada?.id || "").trim() || null;
    const ordenParadaActiva = Number.isFinite(Number(parada?.orden)) ? Number(parada.orden) : null;
    const tipoParadaActiva = String(parada?.tipoParada || "").toUpperCase() || null;
    const esParadaIntermedia = Boolean(idParadaActiva && /-P\d+$/i.test(idParadaActiva));

    const coordsObjetivo = extraerCoordenadasParadaNormalizadas(parada, etapaUpper);
    const gpsActual = await obtenerGpsMensajeroActual({ rechazarFallback: true });

    let distanciaMetros = null;
    let overrideGpsManual = false;
    let motivoOverride = null;

    if (coordsObjetivo && gpsActual) {
        distanciaMetros = Math.round(
            calcularDistanciaMetrosHaversine(
                gpsActual.lat,
                gpsActual.lng,
                coordsObjetivo.lat,
                coordsObjetivo.lng
            )
        );

        if (distanciaMetros > RADIO_GEOCERCA_METROS) {
            const nombrePunto = etapaUpper === "RECOGIENDO" ? "punto de recogida" : "punto de entrega";
            const msgBloqueo =
                `⛔ RESTRICCIÓN DE PROXIMIDAD (${distanciaMetros} m)\n\n` +
                `Debes estar a máximo ${RADIO_GEOCERCA_METROS} metros del ${nombrePunto} para marcar [${etapaUpper}].\n` +
                `Distancia actual detectada: ${distanciaMetros} m.`;

            window.notificarMensajeroUI?.(`⛔ ${etapaUpper} bloqueada (${distanciaMetros} m > ${RADIO_GEOCERCA_METROS} m)`, "error");
            alert(msgBloqueo);
            return {
                ok: false,
                motivo: "FUERA_DE_RANGO",
                distanciaMetros,
                radioPermitido: RADIO_GEOCERCA_METROS
            };
        }
    } else {
        const causa = !gpsActual
            ? "No se detectó señal GPS satelital activa (modo escritorio o sensor sin fijación)."
            : "La parada no tiene coordenadas geográficas verificadas.";

        const justificacion = prompt(
            `📡 RESTRICCIÓN DE GEOCERCA GPS (${etapaUpper} - máx. ${RADIO_GEOCERCA_METROS} m):\n\n` +
                `${causa}\n\n` +
                `Si ya estás físicamente en el sitio, escribe el motivo de campo (mín. 8 caracteres) para auditar el avance o pulsa Cancelar:`
        );

        if (!justificacion || justificacion.trim().length < 8) {
            window.notificarMensajeroUI?.(`⛔ ${etapaUpper} cancelada: validación de proximidad requerida.`, "error");
            return {
                ok: false,
                motivo: !gpsActual ? "SIN_SENAL_GPS" : "SIN_COORDS_PARADA"
            };
        }

        overrideGpsManual = true;
        motivoOverride = justificacion.trim();
    }

    const ahoraIso = new Date().toISOString();
    const etiquetaRef = idParadaActiva || idLegible;

    const mensajeRemitente =
        etapaUpper === "RECOGIENDO"
            ? `🛵 El mensajero ya está en el punto de recogida de tu envío ${idLegible}.`
            : `📍 El mensajero va llegando al punto ${etiquetaRef} de tu envío ${idLegible}.`;

    const mensajeDestinatario =
        etapaUpper === "RECOGIENDO"
            ? `📦 El mensajero está recogiendo tu paquete (${idLegible}). Pronto irá en camino.`
            : `🔔 ¡Tu mensajero está llegando con el pedido ${etiquetaRef}! Ten lista tu Llave Token.`;

    const payloadNotificacion = {
        contratoId: idLegible,
        ...(idParadaActiva ? { idParada: idParadaActiva } : {}),
        ...(ordenParadaActiva !== null ? { ordenParada: ordenParadaActiva } : {}),
        ...(tipoParadaActiva ? { tipoParada: tipoParadaActiva } : {}),
        etapa: etapaUpper,
        distanciaMetros,
        overrideGpsManual,
        motivoOverride,
        gpsMensajero: gpsActual ? { lat: gpsActual.lat, lng: gpsActual.lng, fuente: gpsActual.fuente } : null,
        mensajeRemitente,
        mensajeDestinatario,
        timestamp: ahoraIso
    };

    const patchTransito = {
        presenciaMensajero: payloadNotificacion,
        ultimaActualizacion: ahoraIso
    };

    if (etapaUpper === "LLEGANDO" && esParadaIntermedia) {
        patchTransito.faseActual = "ENTREGA_PARADA";
        try {
            const remoto =
                typeof leerRegistroFirebase === "function"
                    ? await leerRegistroFirebase(NODO_TRANSITO, claveContrato)
                    : null;
            if (remoto && Array.isArray(remoto.paradasAdicionales)) {
                const targetNorm = normalizarIdParadaComparable(idParadaActiva);
                patchTransito.paradasAdicionales = remoto.paradasAdicionales.map((p) => {
                    if (!p || typeof p !== "object") return p;
                    const esLaParada =
                        normalizarIdParadaComparable(p.idParada) === targetNorm ||
                        (ordenParadaActiva !== null && Number(p.orden) === ordenParadaActiva);
                    if (!esLaParada) return p;

                    const estadoPrev = String(p.estado || "").toUpperCase();
                    if (["ENTREGADO", "FINALIZADO", "FINALIZADA"].includes(estadoPrev)) {
                        return p;
                    }
                    return {
                        ...p,
                        estado: "LLEGANDO",
                        fechaLlegadaMensajero: ahoraIso
                    };
                });
            }
        } catch (errLee) {
            console.warn("⚠️ [PRESENCIA_SYNC_WARN]: No se pudo hidratar paradasAdicionales al marcar LLEGANDO:", errLee);
        }
    }

    if (etapaUpper === "RECOGIENDO" && typeof document !== "undefined") {
        document.dispatchEvent(
            new CustomEvent("macondo:etapa-recogiendo", {
                detail: { contratoId: idLegible, parada, distanciaMetros }
            })
        );
    }

    try {
        await Promise.all([
            actualizarRegistroFirebase(NODO_TRANSITO, claveContrato, patchTransito),
            guardarRegistroFirebase(NODO_NOTIFICACIONES_PEDIDOS, claveContrato, payloadNotificacion).catch(() => null)
        ]);
        console.log(
            `📡 [PRESENCIA_SYNC_OK]: Aviso ${etapaUpper} emitido en /transito_pedidos/${claveContrato}` +
                (idParadaActiva ? ` [${idParadaActiva}]` : "") +
                ` (${distanciaMetros !== null ? `${distanciaMetros} m` : "OVERRIDE_AUDITADO"})`
        );
        return { ok: true, distanciaMetros, overrideGpsManual, gpsMensajero: gpsActual };
    } catch (err) {
        console.warn("⚠️ [PRESENCIA_SYNC_WARN]: No se pudo emitir notificación remota:", err);
        return { ok: true, offline: true, distanciaMetros, overrideGpsManual, error: err };
    }
}