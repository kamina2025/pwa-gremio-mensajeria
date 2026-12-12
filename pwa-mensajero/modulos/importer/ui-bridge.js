/**
 * PROTOCOLO MACONDO - ESPECIALIDAD: UI BRIDGE & NOTIFICACIONES
 * Ubicación: pwa-mensajero/modulos/importer/ui-bridge.js
 */

export function dispararRefrescoUI(listaParadasActualizada, callbackRefresco) {
    console.log(`>>> [UI_BRIDGE]: Disparando refresco visual con ${listaParadasActualizada?.length || 0} parada(s)...`);

    if (typeof callbackRefresco === "function") {
        callbackRefresco(listaParadasActualizada);
        if (window.actualizarPuntosEnMapa && Array.isArray(listaParadasActualizada)) {
            window.actualizarPuntosEnMapa(listaParadasActualizada);
        }
        return;
    }

    if (typeof window.renderizarConsolaOperaciones === "function") {
        window.renderizarConsolaOperaciones(listaParadasActualizada, 0, 0);
    } else if (typeof window.refrescarConsolaOperaciones === "function") {
        window.refrescarConsolaOperaciones(listaParadasActualizada);
    } else if (typeof window.refrescarUI === "function") {
        window.refrescarUI();
    }

    if (window.actualizarPuntosEnMapa && Array.isArray(listaParadasActualizada)) {
        window.actualizarPuntosEnMapa(listaParadasActualizada);
    }
}

export function actualizarEstadoIngestionUI(mensaje, colorHex = "var(--neon-green, #00ff66)") {
    const lblEstado = document.getElementById("txt-estado-ingestion");
    if (lblEstado) {
        lblEstado.innerText = mensaje;
        lblEstado.style.color = colorHex;
    }
}

export function notificarResultadoImportacion(titulo, detalle, esError = false) {
    console.log(esError ? `❌ [UI_BRIDGE_ALERT]: ${titulo} - ${detalle}` : `✅ [UI_BRIDGE_ALERT]: ${titulo} - ${detalle}`);

    if (typeof window.mostrarAvisoProceso === "function") {
        const toastId = `import-toast-${Date.now()}`;
        window.mostrarAvisoProceso({
            id: toastId,
            titulo: titulo,
            mensaje: detalle,
            estado: esError ? "error" : "exito",
            progreso: 100
        });
        if (typeof window.cerrarAvisoProceso === "function") {
            window.cerrarAvisoProceso(toastId, esError ? 3500 : 2200);
        }
        return;
    }

    actualizarEstadoIngestionUI(
        `${esError ? "ERROR" : "OK"}: ${titulo} — ${detalle}`,
        esError ? "#ff3b5c" : "var(--neon-green, #00ff66)"
    );
}