/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE ORQUESTACIÓN DE RUTAS Y PEDIDOS
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-orquestador-flujo.js
 */

import {
    obtenerRutaZonificada,
    guardarRutaZonificada,
    capturarCoordenadasGPS,
    borrarRutaCompletaLocal
} from "../mensajero-persistencia.js";
import { procesarPayloadOStorage, buscarIndiceActivo, obtenerIdUnicoParada, recalcularSecuenciasGlobales } from "./rutas-normalizador.js";
import { renderizarConsolaOperaciones } from "../mensajero-ui.js";
import { indexedStore } from "../db/indexed-store.js";

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

let listaPedidosGlobal = [];
let indicePedidoActivo = 0;
let llamadasRealizadas = 0;

function esEntornoEstatico() {
    if (typeof window === "undefined") return false;
    return window.location.hostname.includes("github.io") || window.location.protocol === "file:";
}

function sanitizarClaveFirebase(id) {
    return String(id || "").trim().replace(/[.#$\[\]\/]/g, "_");
}

async function registrarOperacionPendienteDefensivo(accion, payload) {
    try {
        await indexedStore.encolarSincronizacion({ tipo: accion, payload });
    } catch (err) {
        console.warn("⚠️ [OFFLINE_QUEUE]: Fallo al encolar operación offline:", err);
    }
}

/**
 * Propaga el progreso operativo de la parada hacia Firebase RTDB (transito_pedidos)
 * para que pwa-cliente visualice en tiempo real el avance del mensajero.
 */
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

async function sincronizarAtomicamenteRAM(nuevaLista = []) {
    listaPedidosGlobal = Array.isArray(nuevaLista) ? structuredClone(nuevaLista) : [];

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaPedidosGlobal);
    window.paradasMemoriaLocal = structuredClone(listaPedidosGlobal);
    window.paradasRutaActiva = structuredClone(listaPedidosGlobal);
    window.pedidosGlobales = structuredClone(listaPedidosGlobal);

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
        titulo: "Aceptando Pedido",
        mensaje: "Actualizando estado en base local y red...",
        estado: "procesando",
        progreso: 50
    });

    try {
        const cleanTargetId = obtenerIdUnicoParada(idPedido);
        let paradaAfectada = null;

        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaAfectada = { ...p, estado: "EN_CAMINO", status: "en-camino", updated_at: new Date().toISOString() };
                return paradaAfectada;
            }
            return p;
        });

        await sincronizarAtomicamenteRAM(listaActualizada);
        await determinarSiguientePedidoActivo();
        refrescarUI();

        if (paradaAfectada) {
            await sincronizarEstadoContratoEnFirebase(paradaAfectada, "EN_CAMINO");
        }

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("aceptar_pedido", { id: idPedido, estado: "EN_CAMINO" });
        }

        window.actualizarProgresoProceso?.(toastId, 100, "¡Pedido En Camino!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1200);
    } catch (err) {
        console.error("❌ Error aceptando pedido:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al aceptar pedido", "error");
        window.cerrarAvisoProceso?.(toastId, 2000);
    }
}

export async function ejecutarPasoNotificarLlegada(idPedido) {
    const toastId = `llegada-${idPedido}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Notificando Llegada",
        mensaje: "Registrando estado de arribo...",
        estado: "procesando",
        progreso: 50
    });

    try {
        llamadasRealizadas = 0;
        const cleanTargetId = obtenerIdUnicoParada(idPedido);
        let paradaAfectada = null;

        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaAfectada = { ...p, estado: "LLEGADO", status: "llegado", updated_at: new Date().toISOString() };
                return paradaAfectada;
            }
            return p;
        });

        await sincronizarAtomicamenteRAM(listaActualizada);
        refrescarUI();

        if (paradaAfectada) {
            await sincronizarEstadoContratoEnFirebase(paradaAfectada, "LLEGADO");
        }

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("notificar_llegada", { id: idPedido, estado: "LLEGADO" });
        }

        window.actualizarProgresoProceso?.(toastId, 100, "¡Arribo Registrado!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1200);
    } catch (err) {
        console.error("❌ Error notificando llegada:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al notificar llegada", "error");
        window.cerrarAvisoProceso?.(toastId, 2000);
    }
}

export async function ejecutarPasoFinalizarPedido(idPedido) {
    const cleanTargetId = obtenerIdUnicoParada(idPedido);
    const paradaObjetivo = listaPedidosGlobal.find((p) => p && obtenerIdUnicoParada(p) === cleanTargetId);

    // Validación de Llave Token Macondo (MCD-XXXXX-SIG) en la entrega final de pedidos pwa-cliente
    const esEntregaFinalCliente =
        paradaObjetivo?.contratoId &&
        (!paradaObjetivo.tipoParada || String(paradaObjetivo.tipoParada).toUpperCase() === "ENTREGA");

    if (esEntregaFinalCliente && paradaObjetivo.tokenCierre) {
        const tokenIngresado = prompt(
            `>>> PROTOCOLO DE CIERRE MACONDO (${paradaObjetivo.contratoId}):\n\n` +
            `Solicite al destinatario (${paradaObjetivo.destinatario}) su LLAVE TOKEN de entrega (Ej: MCD-XXXXX-SIG):`
        );

        if (tokenIngresado === null) return;

        if (tokenIngresado.trim().toUpperCase() !== String(paradaObjetivo.tokenCierre).trim().toUpperCase()) {
            alert(`❌ LLAVE TOKEN INVÁLIDA.\n\nEl código ingresado no coincide con el sello del contrato ${paradaObjetivo.contratoId}.`);
            return;
        }
    }

    const toastId = `fin-${idPedido}`;
    window.mostrarAvisoProceso?.({
        id: toastId,
        titulo: "Finalizando Pedido",
        mensaje: "Obteniendo coordenadas GPS de entrega...",
        estado: "procesando",
        progreso: 30
    });

    try {
       const coordsRaw = await capturarCoordenadasGPS().catch(() => null);
        const gpsValido =
            coordsRaw &&
            Number.isFinite(Number(coordsRaw.lat)) &&
            Number.isFinite(Number(coordsRaw.lng)) &&
            Math.abs(Number(coordsRaw.lat)) > 0.1 &&
            Math.abs(Number(coordsRaw.lng)) > 0.1
                ? { lat: Number(Number(coordsRaw.lat).toFixed(6)), lng: Number(Number(coordsRaw.lng).toFixed(6)) }
                : null;
        window.actualizarProgresoProceso?.(toastId, 70, "Guardando evidencia y sincronizando...");

        let paradaCerrada = null;
        const listaActualizada = listaPedidosGlobal.map((p) => {
            if (p && obtenerIdUnicoParada(p) === cleanTargetId) {
                paradaCerrada = {
                    ...p,
                    estado: "FINALIZADO",
                    status: "entregado",
                    coordenadasEntrega: gpsValido,
                    updated_at: new Date().toISOString()
                };
                return paradaCerrada;
            }
            return p;
        });

        await sincronizarAtomicamenteRAM(listaActualizada);

        if (paradaCerrada?.contratoId) {
            if (esEntregaFinalCliente && typeof window.completarRedencionContrato === "function") {
                await window.completarRedencionContrato(paradaCerrada.contratoId, true);
            } else {
                const gpsRecogidaSeguro = gpsValido || (
                    Number.isFinite(Number(paradaCerrada.lat)) && Number.isFinite(Number(paradaCerrada.lng))
                        ? { lat: Number(paradaCerrada.lat), lng: Number(paradaCerrada.lng), fuente: "FALLBACK_ORIGEN" }
                        : null
                );
                await sincronizarEstadoContratoEnFirebase(paradaCerrada, "RECOGIDO_EN_RUTA", {
                    gpsRecogida: gpsRecogidaSeguro
                });
            }
        }

        await avanzarAlSiguientePedido();

        if (esEntornoEstatico()) {
            await registrarOperacionPendienteDefensivo("finalizar_pedido", {
                id: idPedido,
                contratoId: paradaCerrada?.contratoId || null,
                coords: gpsValido,
                estado: "FINALIZADO"
            });
        }

        window.actualizarProgresoProceso?.(toastId, 100, "¡Entrega registrada con éxito!", "exito");
        window.cerrarAvisoProceso?.(toastId, 1500);
    } catch (err) {
        console.error("❌ Error finalizando pedido:", err);
        window.actualizarProgresoProceso?.(toastId, 100, "Error al procesar la entrega", "error");
        window.cerrarAvisoProceso?.(toastId, 2500);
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
    listaPedidosGlobal = Array.isArray(paradasStorage) && paradasStorage.length > 0 ? paradasStorage : listaPedidosGlobal;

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