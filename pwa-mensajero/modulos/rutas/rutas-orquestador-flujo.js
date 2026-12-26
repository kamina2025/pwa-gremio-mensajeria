/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE ORQUESTACIÓN DE RUTAS Y PEDIDOS CON CANDADOS DE CAMPO
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-orquestador-flujo.js
 */

import {
    obtenerRutaZonificada,
    guardarRutaZonificada,
    capturarCoordenadasGPS,
    borrarRutaCompletaLocal,
    capturarTestigoOpticoCampo
} from "../mensajero-persistencia.js";
import {
    procesarPayloadOStorage,
    buscarIndiceActivo,
    obtenerIdUnicoParada,
    recalcularSecuenciasGlobales
} from "./rutas-normalizador.js";
import { renderizarConsolaOperaciones } from "../mensajero-ui.js";
import { indexedStore } from "../db/indexed-store.js";
import { verificarProximidadParadaGPS } from "../mapa/gps/mapa-gps.js";
import { obtenerBitacoraLlamadasParada } from "../mensajero-flujo.js";

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
const RADIO_GEOCERCA_METROS = 80;

let listaPedidosGlobal = [];
let indicePedidoActivo = 0;
let llamadasRealizadas = 0;

function esEntornoEstatico() {
    if (typeof window === "undefined") return false;
    return window.location.hostname.includes("github.io") || window.location.protocol === "file:";
}

function sanitizarClaveFirebase(id) {
    return String(id || "")
        .trim()
        .replace(/[.#$\[\]\/]/g, "_");
}

function normalizarParadaConCoords(paradaObj) {
    if (!paradaObj || typeof paradaObj !== "object") return paradaObj;
    const lngResuelto =
        paradaObj.lng ??
        paradaObj.lon ??
        paradaObj.coordsDestino?.lng ??
        paradaObj.coordsDestino?.lon ??
        paradaObj.coordsOrigen?.lng ??
        paradaObj.coordsOrigen?.lon;
    const latResuelto = paradaObj.lat ?? paradaObj.coordsDestino?.lat ?? paradaObj.coordsOrigen?.lat;
    return {
        ...paradaObj,
        lat: latResuelto !== undefined ? Number(latResuelto) : paradaObj.lat,
        lng: lngResuelto !== undefined ? Number(lngResuelto) : paradaObj.lng
    };
}

async function registrarOperacionPendienteDefensivo(accion, payload) {
    try {
        await indexedStore.encolarSincronizacion({ tipo: accion, payload });
    } catch (err) {
        console.warn("⚠️ [OFFLINE_QUEUE]: Fallo al encolar operación offline:", err);
    }
}

async function sincronizarEstadoContratoEnFirebase(paradaObj, nuevoEstado, extra = {}) {
    if (!paradaObj?.contratoId || !navigator.onLine) return;

    const claveContrato = sanitizarClaveFirebase(paradaObj.contratoId);
    const patchPayload = {
        estadoOperativo: nuevoEstado,
        faseActual: paradaObj.tipoParada || "ENTREGA",
        ultimaActualizacion: new Date().toISOString(),
        ...extra
    };

    try {
        await fetch(`${FIREBASE_RTDB_URL}/transito_pedidos/${encodeURIComponent(claveContrato)}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patchPayload)
        });
    } catch (err) {
        console.warn(`⚠️ [RTDB_CONTRACT_SYNC]: No se pudo notificar a Firebase para ${claveContrato}:`, err);
    }
}

/**
 * Valida la geocerca GPS de la parada (<= 80 m) intentando primero una captura
 * satelital en vivo si aún no existe en memoria. Si está fuera de rango o en modo
 * estimado de escritorio, exige justificación auditada (mín. 8 caracteres).
 */
async function validarCandadoGeocercaConOverride(paradaObj, nombreEtapa) {
    const paradaNormalizada = normalizarParadaConCoords(paradaObj);

    if (!window.posicionActualMensajero || window.gpsEsEstimado === true) {
        const gpsVivo = await capturarCoordenadasGPS().catch(() => null);
        if (gpsVivo && Number.isFinite(Number(gpsVivo.lat)) && Number.isFinite(Number(gpsVivo.lng ?? gpsVivo.lon))) {
            window.posicionActualMensajero = {
                lat: Number(gpsVivo.lat),
                lng: Number(gpsVivo.lng ?? gpsVivo.lon),
                accuracy: gpsVivo.accuracy || 15,
                timestamp: Date.now()
            };
            window.gpsEsEstimado = false;
        }
    }

    const checkGps = verificarProximidadParadaGPS(paradaNormalizada, RADIO_GEOCERCA_METROS);
    if (checkGps.cumple && !checkGps.esEstimado) {
        return { aprobado: true, gps: checkGps.coordsMensajero, override: null };
    }

    const motivoDetalle = checkGps.esEstimado
        ? "La ubicación actual corresponde a un respaldo estimado de escritorio (sin señal GNSS satelital)."
        : checkGps.motivo;

    const justificacion = prompt(
        `📡 RESTRICCIÓN DE GEOCERCA GPS (${nombreEtapa} - máx. ${RADIO_GEOCERCA_METROS} m):\n\n` +
            `${motivoDetalle}\n\n` +
            `Para continuar sin coincidencia satelital exacta, escribe el motivo de campo (mín. 8 caracteres) o pulsa Cancelar:`
    );

    if (!justificacion || justificacion.trim().length < 8) {
        window.notificarMensajeroUI?.(`⛔ ${nombreEtapa} bloqueada: ${motivoDetalle}`, "error");
        return { aprobado: false, gps: null, override: null };
    }

    return {
        aprobado: true,
        gps: checkGps.coordsMensajero || window.posicionActualMensajero || null,
        override: {
            motivo: justificacion.trim(),
            distanciaMetros: checkGps.distanciaMetros,
            esEstimado: checkGps.esEstimado,
            timestamp: new Date().toISOString()
        }
    };
}

/**
 * Obtiene evidencia fotográfica verificada con SHA-256 (ya capturada o solicitando cámara en vivo).
 */
async function asegurarTestigoFotograficoEtapa(paradaObj, tipoEvidencia, tituloCamara) {
    const yaCargada = paradaObj?.evidenciasOperativas?.[tipoEvidencia];
    if (yaCargada?.sha256) {
        return yaCargada;
    }

    const captura = await capturarTestigoOpticoCampo(tituloCamara);
    if (!captura || !captura.sha256) {
        window.notificarMensajeroUI?.(
            `📷 Evidencia fotográfica obligatoria (${tituloCamara}) cancelada.`,
            "advertencia"
        );
        return null;
    }

    return captura;
}

async function sincronizarAtomicamenteRAM(nuevaLista = []) {
    listaPedidosGlobal = Array.isArray(nuevaLista) ? structuredClone(nuevaLista) : [];

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaPedidosGlobal);
    window.paradasMemoriaLocal = structuredClone(listaPedidosGlobal);
    window.paradasRutaActiva = structuredClone(listaPedidosGlobal);
    window.pedidosGlobales = structuredClone(listaPedidosGlobal);

    const paradaActiva = listaPedidosGlobal[indicePedidoActivo] || listaPedidosGlobal[0] || null;
    window.__PARADA_ACTIVA_ID__ = paradaActiva ? obtenerIdUnicoParada(paradaActiva) : null;

    try {
        await guardarRutaZonificada(listaPedidosGlobal);
    } catch (e) {
        console.warn("⚠️ [ORQUESTADOR_RAM]: Error al persistir snapshot:", e);
    }
}

export function obtenerListaPedidosGlobal() {
    return listaPedidosGlobal;
}

export function obtenerIndicePedidoActivo() {
    return indicePedidoActivo;
}

export function obtenerLlamadasRealizadas() {
    return llamadasRealizadas;
}

export function setLlamadasRealizadas(valor) {
    llamadasRealizadas = valor;
}

export function refrescarUI() {
    if (typeof renderizarConsolaOperaciones === "function") {
        renderizarConsolaOperaciones(listaPedidosGlobal, indicePedidoActivo, llamadasRealizadas);
    }

    if (typeof window.renderizarParadasZonificadasUI === "function") {
        window.renderizarParadasZonificadasUI(listaPedidosGlobal);
    }

    if (typeof window.actualizarPuntosEnMapa === "function") {
        window.actualizarPuntosEnMapa(listaPedidosGlobal, indicePedidoActivo);
    }

    if (typeof window.actualizarTarjetaCoordenadasUI === "function") {
        window.actualizarTarjetaCoordenadasUI(listaPedidosGlobal);
    }

    if (typeof window.sincronizarHUDModoPedido === "function") {
        window.sincronizarHUDModoPedido(listaPedidosGlobal, indicePedidoActivo);
    }
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        window.sincronizarBarraInferiorMapa();
    }
    window.dispatchEvent(new CustomEvent("macondo:ruta-actualizada"));
}

export async function determinarSiguientePedidoActivo() {
    indicePedidoActivo = await buscarIndiceActivo(listaPedidosGlobal);
}

export async function inicializarRutaPayload() {
    const resultado = await procesarPayloadOStorage();
    await sincronizarAtomicamenteRAM(resultado);
    await determinarSiguientePedidoActivo();
    refrescarUI();
}

export async function avanzarAlSiguientePedido() {
    const resultado = await obtenerRutaZonificada();
    await sincronizarAtomicamenteRAM(resultado || []);
    await determinarSiguientePedidoActivo();
    refrescarUI();
}

export async function ejecutarPasoAceptarPedido(idPedido) {
    const toastId = `aceptar-${idPedido}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Iniciando Desplazamiento",
        mensaje: "Firmando inicio de recorrido y vinculando telemetría GPS...",
        estado: "procesando",
        progreso: 50
    });

    try {
        const cleanTargetId = obtenerIdUnicoParada(idPedido);
        let paradaAfectada = null;

        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaAfectada = {
                    ...p,
                    estado: "EN_CAMINO",
                    status: "en-camino",
                    gpsInicioDesplazamiento: window.posicionActualMensajero || null,
                    updated_at: new Date().toISOString()
                };
                return paradaAfectada;
            }
            return p;
        });

        await sincronizarAtomicamenteRAM(listaActualizada);
        await determinarSiguientePedidoActivo();
        refrescarUI();

        if (paradaAfectada) {
            await sincronizarEstadoContratoEnFirebase(paradaAfectada, "EN_CAMINO", {
                gpsMensajero: window.posicionActualMensajero || null
            });
        }

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("aceptar_pedido", { id: idPedido, estado: "EN_CAMINO" });
        }

        window.actualizarProgresoProceso?.(toastId, 100, "¡En ruta hacia el punto!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1200);
        return true;
    } catch (err) {
        console.error("❌ Error aceptando pedido:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al iniciar ruta", "error");
        window.cerrarAvisoProceso?.(toastId, 2000);
        return false;
    }
}

export async function ejecutarPasoNotificarLlegada(idPedido) {
    const cleanTargetId = obtenerIdUnicoParada(idPedido);
    const paradaObjetivo = listaPedidosGlobal.find((p) => p && obtenerIdUnicoParada(p) === cleanTargetId);
    if (!paradaObjetivo) return false;

    const esRecogida = String(paradaObjetivo.tipoParada || "").toUpperCase() === "RECOGIDA";
    const etiquetaFase = esRecogida ? "ARRIBO A RECOGIDA" : "ARRIBO A DESTINO";

    // 1. Candado de Geocerca GPS (<= 80 m)
    const validacionGps = await validarCandadoGeocercaConOverride(paradaObjetivo, etiquetaFase);
    if (!validacionGps.aprobado) return false;

    // 2. Emitir notificación en vivo PWA al remitente y destinatario si es contrato P2P
    if (paradaObjetivo.contratoId && typeof window.validarGeocercaYNotificarPresencia === "function") {
        const etapa = esRecogida ? "RECOGIENDO" : "LLEGANDO";
        const resPresencia = await window.validarGeocercaYNotificarPresencia(paradaObjetivo, etapa).catch(() => null);
        if (resPresencia && resPresencia.ok === false) return false;
    }

    const toastId = `llegada-${idPedido}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Certificando Llegada en Sitio",
        mensaje: "Registrando coordenada GPS y sello PGP de arribo...",
        estado: "procesando",
        progreso: 50
    });

    try {
        llamadasRealizadas = 0;
        let actaLlegadaPGP = null;

        if (window.MacondoIdentidad?.firmarHitoServicioPGP) {
            actaLlegadaPGP = await window.MacondoIdentidad.firmarHitoServicioPGP({
                contratoId: paradaObjetivo.contratoId || idPedido,
                fase: esRecogida ? "LLEGADA_RECOGIDA" : "LLEGADA_ENTREGA",
                gps: validacionGps.gps,
                llamadasRegistradas: obtenerBitacoraLlamadasParada(cleanTargetId).length
            });
        }

        let paradaAfectada = null;
        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaAfectada = {
                    ...p,
                    estado: "LLEGADO",
                    status: "llegado",
                    gpsArribo: validacionGps.gps,
                    overrideGpsArribo: validacionGps.override,
                    actaLlegadaPGP,
                    updated_at: new Date().toISOString()
                };
                return paradaAfectada;
            }
            return p;
        });

        await sincronizarAtomicamenteRAM(listaActualizada);
        refrescarUI();

        if (paradaAfectada) {
            await sincronizarEstadoContratoEnFirebase(paradaAfectada, "LLEGADO", {
                gpsArribo: validacionGps.gps,
                actaLlegadaPGP
            });
        }

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("notificar_llegada", {
                id: idPedido,
                estado: "LLEGADO",
                gpsArribo: validacionGps.gps
            });
        }

        window.actualizarProgresoProceso?.(toastId, 100, "¡Arribo verificado por GPS y PGP!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1200);
        return true;
    } catch (err) {
        console.error("❌ Error notificando llegada:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al notificar llegada", "error");
        window.cerrarAvisoProceso?.(toastId, 2000);
        return false;
    }
}

export async function ejecutarPasoFinalizarPedido(idPedido) {
    const cleanTargetId = obtenerIdUnicoParada(idPedido);
    const paradaObjetivo = listaPedidosGlobal.find((p) => p && obtenerIdUnicoParada(p) === cleanTargetId);
    if (!paradaObjetivo) return false;

    const esEntregaFinalCliente =
        (paradaObjetivo?.contratoId || /-FINAL$/i.test(cleanTargetId)) &&
        (!paradaObjetivo.tipoParada || String(paradaObjetivo.tipoParada).toUpperCase() === "ENTREGA");

    const etiquetaCierre = esEntregaFinalCliente ? "ENTREGA FINAL" : "CUSTODIA DE RECOGIDA";

    // 1. Candado de Geocerca GPS (<= 80 m)
    const validacionGps = await validarCandadoGeocercaConOverride(paradaObjetivo, etiquetaCierre);
    if (!validacionGps.aprobado) return false;

    // 2. Candado de Testigo Fotográfico con SHA-256
    const tipoFoto = esEntregaFinalCliente ? "fotoEntrega" : "fotoRecogida";
    const tituloFoto = esEntregaFinalCliente
        ? "Foto del Paquete Entregado / Fachada"
        : "Foto del Paquete Recibido en Origen";

    const testigoFoto = await asegurarTestigoFotograficoEtapa(paradaObjetivo, tipoFoto, tituloFoto);
    if (!testigoFoto) return false;

    // 3. Candado de Co-Firma PGP / Token Cliente (en entrega final)
    let tokenIngresado = "";
    if (esEntregaFinalCliente && paradaObjetivo.tokenCierre) {
        const promptToken = prompt(
            `🔐 PROTOCOLO DE CO-FIRMA PGP MACONDO (${paradaObjetivo.contratoId}):\n\n` +
                `Solicita al destinatario (${paradaObjetivo.destinatario}) su LLAVE TOKEN de entrega (Ej: MCD-XXXXX-SIG):`
        );
        if (promptToken === null) return false;
        tokenIngresado = promptToken.trim().toUpperCase();

        if (tokenIngresado !== String(paradaObjetivo.tokenCierre).trim().toUpperCase()) {
            alert(
                `❌ LLAVE TOKEN PGP INVÁLIDA.\n\nEl código ingresado no coincide con el sello criptográfico del contrato ${paradaObjetivo.contratoId}.`
            );
            return false;
        }
    }

    const toastId = `fin-${idPedido}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: esEntregaFinalCliente ? "Cerrando Entrega con PGP" : "Certificando Recogida",
        mensaje: "Sellando GPS, hash SHA-256, llamada y firma WoT...",
        estado: "procesando",
        progreso: 35
    });

    try {
        const coordsRaw = validacionGps.gps || (await capturarCoordenadasGPS().catch(() => null));
        const latFinal = Number(coordsRaw?.lat);
        const lngFinal = Number(coordsRaw?.lng ?? coordsRaw?.lon);
        const gpsValido =
            coordsRaw &&
            Number.isFinite(latFinal) &&
            Number.isFinite(lngFinal) &&
            Math.abs(latFinal) > 0.1 &&
            Math.abs(lngFinal) > 0.1
                ? {
                      lat: Number(latFinal.toFixed(6)),
                      lng: Number(lngFinal.toFixed(6)),
                      timestamp: new Date().toISOString()
                  }
                : null;

        const historialLlamadas = obtenerBitacoraLlamadasParada(cleanTargetId);
        const totalLlamadas = Math.max(llamadasRealizadas, historialLlamadas.length);

        let resultadoCripto = null;
        if (window.MacondoIdentidad) {
            if (
                esEntregaFinalCliente &&
                typeof window.MacondoIdentidad.ejecutarCierreCriptograficoEntrega === "function"
            ) {
                resultadoCripto = await window.MacondoIdentidad.ejecutarCierreCriptograficoEntrega({
                    contratoId: paradaObjetivo.contratoId || idPedido,
                    tokenEsperado: paradaObjetivo.tokenCierre || "",
                    tokenIngresado,
                    gpsEntrega: gpsValido,
                    hashFotoEntrega: testigoFoto.sha256,
                    llamadasRegistradas: totalLlamadas,
                    clienteCodigo: paradaObjetivo.clienteCodigo || null,
                    clienteNombre: paradaObjetivo.destinatario || "Cliente Macondo"
                });

                if (!resultadoCripto.ok) {
                    window.actualizarProgresoProceso?.(toastId, 100, resultadoCripto.mensaje, "error");
                    window.cerrarAvisoProceso?.(toastId, 2500);
                    return false;
                }
            } else if (typeof window.MacondoIdentidad.firmarHitoServicioPGP === "function") {
                const actaRecogida = await window.MacondoIdentidad.firmarHitoServicioPGP({
                    contratoId: paradaObjetivo.contratoId || idPedido,
                    fase: "CUSTODIA_RECOGIDA_CERTIFICADA",
                    gps: gpsValido,
                    hashFoto: testigoFoto.sha256,
                    llamadasRegistradas: totalLlamadas
                });
                resultadoCripto = { ok: true, actaRecogida };
            }
        }

        window.actualizarProgresoProceso?.(toastId, 75, "Persistiendo acta en IndexedDB y Firebase...");

        let paradaCerrada = null;
        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaCerrada = {
                    ...p,
                    estado: "FINALIZADO",
                    status: "entregado",
                    coordenadasEntrega: gpsValido,
                    overrideGpsCierre: validacionGps.override,
                    evidenciasOperativas: {
                        ...(p.evidenciasOperativas || {}),
                        [tipoFoto]: {
                            sha256: testigoFoto.sha256,
                            capturadoEn: testigoFoto.capturadoEn
                        }
                    },
                    bitacoraLlamadas: historialLlamadas,
                    certificadoPGP: resultadoCripto?.actaEntrega || resultadoCripto?.actaRecogida || null,
                    updated_at: new Date().toISOString()
                };
                return paradaCerrada;
            }
            return p;
        });

        const contratoIdFinal = paradaCerrada?.contratoId || cleanTargetId.replace(/-(INICIO|FINAL)$/i, "");

        // Si es entrega final de un contrato, purgar definitivamente ambas paradas (-INICIO y -FINAL)
        const normalizarBaseLocal = (val) =>
            String(val || "")
                .trim()
                .replace(/^#+/, "")
                .replace(/-(INICIO|FINAL|REC|ENT|RET|RETORNO|P\d+)$/i, "")
                .toUpperCase();

        const quedanOtrasPendientes = listaActualizada.some((p) => {
            if (!p) return false;
            if (normalizarBaseLocal(p.contratoId || p.id) !== normalizarBaseLocal(contratoIdFinal)) return false;
            const est = String(p.estado || p.status || p.causal || "")
                .trim()
                .toUpperCase();
            return !["FINALIZADO", "COMPLETADO", "ENTREGADO", "CANCELADO"].includes(est);
        });

        // Solo purgar el contrato completo si es entrega final y NO quedan paradas adicionales o retorno pendientes
        if (
            esEntregaFinalCliente &&
            !quedanOtrasPendientes &&
            typeof window.completarRedencionContrato === "function"
        ) {
            await window.completarRedencionContrato(contratoIdFinal, true);
        } else {
            await sincronizarAtomicamenteRAM(listaActualizada);

            if (paradaCerrada?.contratoId) {
                const latRec = Number(paradaCerrada.lat);
                const lngRec = Number(paradaCerrada.lng ?? paradaCerrada.lon);
                const gpsRecogidaSeguro =
                    gpsValido ||
                    (Number.isFinite(latRec) && Number.isFinite(lngRec)
                        ? { lat: latRec, lng: lngRec, fuente: "FALLBACK_ORIGEN" }
                        : null);

                await sincronizarEstadoContratoEnFirebase(
                    paradaCerrada,
                    esEntregaFinalCliente ? "TRASLADANDOSE" : "RECOGIDO_EN_RUTA",
                    {
                        gpsRecogida: gpsRecogidaSeguro,
                        hashFotoRecogidaSHA256: testigoFoto.sha256,
                        actaRecogidaPGP: resultadoCripto?.actaRecogida || null
                    }
                );
            }
        }

        await avanzarAlSiguientePedido();

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("finalizar_pedido", {
                id: idPedido,
                contratoId: contratoIdFinal || null,
                coords: gpsValido,
                hashFotoSHA256: testigoFoto.sha256,
                estado: "FINALIZADO"
            });
        }

        window.actualizarProgresoProceso?.(
            toastId,
            100,
            esEntregaFinalCliente
                ? "¡Entrega sellada con GPS, Foto SHA-256 y PGP!"
                : "¡Recogida certificada! Inicia traslado al destino.",
            "exito"
        );
        window.cerrarAvisoProceso?.(toastId, 1600);
        return true;
    } catch (err) {
        console.error("❌ Error finalizando pedido:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al procesar la etapa", "error");
        window.cerrarAvisoProceso?.(toastId, 2500);
        return false;
    }
}

export async function borrarParadaLocalUI(idParada) {
    if (!confirm(`>>> ¿Desea borrar la parada ID: ${idParada}?`)) return;

    const cleanTargetId = obtenerIdUnicoParada(idParada);
    const listaFiltrada = listaPedidosGlobal.filter((p) => p && obtenerIdUnicoParada(p) !== cleanTargetId);

    const listaResecuenciada = recalcularSecuenciasGlobales(
        listaFiltrada.map((p) => ({ ...p, updated_at: new Date().toISOString() }))
    );

    await sincronizarAtomicamenteRAM(listaResecuenciada);
    await determinarSiguientePedidoActivo();
    refrescarUI();

    await indexedStore.eliminarParada(cleanTargetId).catch(() => {});

    if (esEntornoEstatico()) {
        await registrarOperacionPendienteDefensivo("eliminar_parada", { id: cleanTargetId });
    }
}

export async function purgarTodaLaRutaUI() {
    if (!confirm(">>> ¿Desea borrar TODAS las paradas?")) return;

    const toastId = "purgar-ruta";
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Eliminando Ruta",
        mensaje: "Limpiando IndexedDB y registros...",
        estado: "procesando",
        progreso: 50
    });

    await borrarRutaCompletaLocal();
    listaPedidosGlobal = [];
    indicePedidoActivo = 0;
    refrescarUI();

    localStorage.removeItem("ruta_zonificada");
    localStorage.removeItem("zona_activa_operacion");

    if (esEntornoEstatico()) {
        await registrarOperacionPendienteDefensivo("purgar_ruta", { timestamp: new Date().toISOString() });
    }

    window.actualizarProgresoProceso?.(toastId, 100, "¡Ruta purgada completamente!", "advertencia");
    window.cerrarAvisoProceso?.(toastId, 1500);
}

export async function iniciarRutaCompleta() {
    const paradasStorage = await obtenerRutaZonificada();
    listaPedidosGlobal =
        Array.isArray(paradasStorage) && paradasStorage.length > 0 ? paradasStorage : listaPedidosGlobal;

    if (!listaPedidosGlobal || listaPedidosGlobal.length === 0) {
        window.mostrarAvisoProceso?.({
            id: "sin-paradas",
            titulo: "Ruta Vacía",
            mensaje: "No hay paradas en la ruta para iniciar.",
            estado: "error",
            progreso: 100
        });
        return;
    }

    await sincronizarAtomicamenteRAM(listaPedidosGlobal);
    await determinarSiguientePedidoActivo();
    refrescarUI();

    if (typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña("mapa-fullscreen-container", true);
    }

    window.mostrarAvisoProceso?.({
        id: "inicio-ruta",
        titulo: "Ruta Iniciada",
        mensaje: "Navegando a la parada activa en el mapa.",
        estado: "exito",
        progreso: 100
    });
    window.cerrarAvisoProceso?.("inicio-ruta", 2000);
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        obtenerListaPedidosGlobal,
        obtenerIndicePedidoActivo,
        obtenerLlamadasRealizadas,
        setLlamadasRealizadas,
        refrescarUI,
        determinarSiguientePedidoActivo,
        inicializarRutaPayload,
        avanzarAlSiguientePedido,
        ejecutarPasoAceptarPedido,
        ejecutarPasoNotificarLlegada,
        ejecutarPasoFinalizarPedido,
        borrarParadaLocalUI,
        purgarTodaLaRutaUI,
        iniciarRutaCompleta
    });
}
