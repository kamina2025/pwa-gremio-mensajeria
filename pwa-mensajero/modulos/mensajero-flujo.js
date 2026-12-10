/**
 * PROTOCOLO MACONDO - CONTROLADOR DE FLUJO Y NOVEDADES
 * Ubicación: pwa-mensajero/modulos/mensajero-flujo.js
 */

import {
    actualizarEstadoPedido,
    capturarCoordenadasGPS,
    convertirArchivoBase64,
    procesarCustodiaEnServidor,
    sincronizarYRenderizarPool
} from "./mensajero-persistencia.js";

export function registrarIntentoLlamada(getLlamadas, setLlamadas, callbackRender) {
    const total = getLlamadas() + 1;
    setLlamadas(total);
    callbackRender();
}

export function abrirModalNovedad() {
    const modal = document.getElementById("modal-novedad");
    if (modal) modal.style.display = "flex";
}

export function cerrarModalNovedad() {
    const modal = document.getElementById("modal-novedad");
    if (modal) modal.style.display = "none";
}

export function configurarEventosFormularioNovedad(getPedidoActivo, getLlamadas, callbackAvanzar) {
    const formNovedad = document.getElementById("form-novedad-coordinador");
    if (!formNovedad || formNovedad.dataset.listenerVinculado === "true") return;

    formNovedad.dataset.listenerVinculado = "true";

    formNovedad.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pedidoActual = getPedidoActivo();
        if (!pedidoActual) return;

        const toastId = `novedad-${pedidoActual.id}`;
        window.mostrarAvisoProceso?.({
            id: toastId,
            titulo: "Registrando Novedad",
            mensaje: "Comprimiendo evidencias y capturando GPS...",
            estado: "procesando",
            progreso: 35
        });

        try {
            const fileTirilla = document.getElementById("foto-tirilla")?.files?.[0] || null;
            const fileFachada = document.getElementById("foto-fachada")?.files?.[0] || null;
            const motivo = document.getElementById("txt-motivo-novedad")?.value.trim() || "Sin motivo especificado";

            const [base64Tirilla, base64Fachada, coords] = await Promise.all([
                convertirArchivoBase64(fileTirilla),
                convertirArchivoBase64(fileFachada),
                capturarCoordenadasGPS()
            ]);

            const reporteNovedadPayload = {
                idPedido: pedidoActual.id,
                coordinadorNotificado: true,
                motivo,
                intentosLlamadas: getLlamadas(),
                coordenadasGPS: coords,
                fotoTirilla: base64Tirilla,
                fotoFachada: base64Fachada,
                fechaReporte: new Date().toISOString()
            };

            // Await obligatorio para evitar leer estado desactualizado al avanzar
            await actualizarEstadoPedido(pedidoActual.id, "NOVEDAD", { novedad: reporteNovedadPayload });

            formNovedad.reset();
            cerrarModalNovedad();

            window.actualizarProgresoProceso?.(toastId, 100, "Novedad guardada y encolada.", "exito");
            window.cerrarAvisoProceso?.(toastId, 1500);

            if (typeof callbackAvanzar === "function") {
                await callbackAvanzar();
            }
        } catch (err) {
            console.error("❌ [FLUJO_NOVEDAD]: Error al registrar novedad:", err);
            window.actualizarProgresoProceso?.(toastId, 100, "Error al guardar la novedad.", "error");
            window.cerrarAvisoProceso?.(toastId, 2500);
        }
    });
}

export async function ejecutarCustodia(idPedido) {
    const poolCached = JSON.parse(localStorage.getItem("MACONDO_POOL")) || {};
    if (poolCached[idPedido]) {
        await procesarCustodiaEnServidor(idPedido, poolCached[idPedido]);
        await sincronizarYRenderizarPool();
    }
}

window.abrirModalNovedad = abrirModalNovedad;
window.cerrarModalNovedad = cerrarModalNovedad;
window.ejecutarCustodia = ejecutarCustodia;