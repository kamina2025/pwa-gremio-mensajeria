/**
 * PROTOCOLO MACONDO - MANEJADOR DE CARGA MANUAL Y ENLACES
 * Ubicación: pwa-mensajero/modulos/importer/carga-manual-handler.js
 */

import { cargarRutaDesdeTextoOEnlace } from "../mensajero-importer.js";
import {
    determinarSiguientePedidoActivo,
    refrescarUI,
    obtenerListaPedidosGlobal
} from "../rutas/rutas-orquestador-flujo.js";
import { notificarResultadoImportacion } from "./ui-bridge.js";

export async function procesarCargaManualEnlace() {
    const inputTxt = document.getElementById("txt-payload-manual");
    const valorPayload = inputTxt?.value?.trim() || "";

    if (!valorPayload) {
        notificarResultadoImportacion(
            "Entrada Vacía",
            "Por favor ingrese un texto, JSON o enlace de payload válido antes de importar.",
            true
        );
        return false;
    }

    console.log("📝 [OPERACION]: Cargando enlace/payload manual...");
    const toastId = "carga-manual";

    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso({
            id: toastId,
            titulo: "Procesando Enlace",
            mensaje: "Decodificando paradas de la ruta...",
            estado: "procesando",
            progreso: 30
        });
    }

    let callbackEjecutado = false;

    try {
        const resultado = await cargarRutaDesdeTextoOEnlace(valorPayload, async (nuevasParadas) => {
            callbackEjecutado = true;

            if (typeof window.actualizarProgresoProceso === "function") {
                window.actualizarProgresoProceso(toastId, 80, "Actualizando consola y mapa...");
            }

            const lista = obtenerListaPedidosGlobal();
            if (Array.isArray(lista)) {
                lista.length = 0;
                lista.push(...nuevasParadas);
            }

            await determinarSiguientePedidoActivo();
            refrescarUI();
        });

        if (resultado === false && !callbackEjecutado) {
            throw new Error("No se pudieron extraer paradas válidas del texto o enlace proporcionado.");
        }

        if (typeof window.actualizarProgresoProceso === "function") {
            window.actualizarProgresoProceso(toastId, 100, "¡Ruta cargada exitosamente!", "exito");
        }
        if (typeof window.cerrarAvisoProceso === "function") {
            window.cerrarAvisoProceso(toastId, 1500);
        }

        return true;
    } catch (error) {
        console.error("❌ [CARGA_MANUAL_ERROR]:", error);
        if (typeof window.actualizarProgresoProceso === "function") {
            window.actualizarProgresoProceso(toastId, 100, error.message || "Error al procesar payload", "error");
        }
        if (typeof window.cerrarAvisoProceso === "function") {
            window.cerrarAvisoProceso(toastId, 2800);
        } else {
            notificarResultadoImportacion("Error de Importación", error.message || "Payload inválido.", true);
        }
        return false;
    }
}