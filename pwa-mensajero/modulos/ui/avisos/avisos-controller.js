/**
 * CONTROLLER FACHADA PARA ALERTAS RÁPIDAS Y NOTIFICACIONES
 * Ubicación: pwa-mensajero/modulos/ui/avisos/avisos-controller.js
 */

import { visorAnimaciones } from "./visor-animaciones.js";

let secuenciaAvisoId = 0;

function generarIdUnico(prefijo) {
    secuenciaAvisoId += 1;
    return `${prefijo}-${Date.now()}-${secuenciaAvisoId}`;
}

/**
 * Muestra una alerta rápida de éxito.
 */
export function notificarExito(titulo, mensaje, tiempoMs = 2500) {
    const id = generarIdUnico("exito");
    console.log(`🟢 [AvisosController] Notificando Éxito: "${titulo}"`);
    visorAnimaciones.mostrarAvisoProceso({
        id,
        titulo,
        mensaje,
        estado: "exito",
        progreso: 100
    });
    if (tiempoMs > 0) {
        visorAnimaciones.cerrarAvisoProceso(id, tiempoMs);
    }
    return id;
}

/**
 * Muestra una alerta de advertencia.
 */
export function notificarAdvertencia(titulo, mensaje, tiempoMs = 4000) {
    const id = generarIdUnico("warn");
    console.log(`🟡 [AvisosController] Notificando Advertencia: "${titulo}"`);
    visorAnimaciones.mostrarAvisoProceso({
        id,
        titulo,
        mensaje,
        estado: "advertencia",
        progreso: 100,
        acciones: [
            {
                texto: "Entendido",
                clase: "cyber-btn-touch",
                accion: (toastId) => visorAnimaciones.cerrarAvisoProceso(toastId)
            }
        ]
    });
    if (tiempoMs > 0) {
        visorAnimaciones.cerrarAvisoProceso(id, tiempoMs);
    }
    return id;
}

/**
 * Muestra una alerta de error con botón explícito de cierre.
 */
export function notificarError(titulo, mensaje) {
    const id = generarIdUnico("err");
    console.warn(`🔴 [AvisosController] Notificando Error: "${titulo}" - ${mensaje}`);
    visorAnimaciones.mostrarAvisoProceso({
        id,
        titulo,
        mensaje,
        estado: "error",
        progreso: 100,
        acciones: [
            {
                texto: "Cerrar",
                clase: "danger",
                accion: (toastId) => visorAnimaciones.cerrarAvisoProceso(toastId)
            }
        ]
    });
    return id;
}

if (typeof window !== "undefined") {
    window.notificarExito = notificarExito;
    window.notificarAdvertencia = notificarAdvertencia;
    window.notificarError = notificarError;
}