/**
 * PROTOCOLO MACONDO - CONTROLADOR DE FLUJO, LLAMADAS AUDITADAS Y NOVEDADES CON EVIDENCIA SHA-256
 * Ubicación: pwa-mensajero/modulos/mensajero-flujo.js
 */

import {
    actualizarEstadoPedido,
    capturarCoordenadasGPS,
    convertirArchivoBase64,
    calcularHashEvidenciaSHA256,
    procesarCustodiaEnServidor,
    sincronizarYRenderizarPool
} from "./mensajero-persistencia.js";

const bitacoraLlamadasPorParada = new Map();

export function obtenerBitacoraLlamadasParada(idParada) {
    const clave = String(idParada || "GLOBAL").trim();
    return bitacoraLlamadasPorParada.get(clave) || [];
}

export function registrarIntentoLlamada(getLlamadas, setLlamadas, callbackRender, meta = {}) {
    const total = (typeof getLlamadas === "function" ? getLlamadas() : 0) + 1;
    if (typeof setLlamadas === "function") setLlamadas(total);

    const clave = String(meta.idParada || (typeof window !== "undefined" && window.__PARADA_ACTIVA_ID__) || "GLOBAL").trim();
    const historial = bitacoraLlamadasPorParada.get(clave) || [];
    historial.push({
        intento: total,
        telefono: meta.telefono || "NO_ESPECIFICADO",
        fase: meta.fase || "CONTACTO_CLIENTE",
        timestamp: new Date().toISOString()
    });
    bitacoraLlamadasPorParada.set(clave, historial);

    if (typeof callbackRender === "function") callbackRender();
    return total;
}

export function abrirModalNovedad(paradaContexto = null) {
    const idParada = paradaContexto?.id || (typeof window !== "undefined" && window.__PARADA_ACTIVA_ID__) || "GLOBAL";
    const intentos = obtenerBitacoraLlamadasParada(idParada).length;

    if (intentos < 1) {
        const continuarSinLlamar = confirm(
            "⚠️ AUDITORÍA DE CONTACTO MACONDO:\n\n" +
                "No has registrado ninguna llamada telefónica al cliente en esta etapa.\n" +
                "Se recomienda llamar antes de reportar una novedad.\n\n¿Deseas continuar de todos modos?"
        );
        if (!continuarSinLlamar) return false;
    }

    const modal = document.getElementById("modal-novedad");
    if (modal) modal.style.display = "flex";
    return true;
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
        if (formNovedad.dataset.enviando === "true") return;

        const pedidoActual = typeof getPedidoActivo === "function" ? getPedidoActivo() : null;
        if (!pedidoActual) return;

        const fileTirilla = document.getElementById("foto-tirilla")?.files?.[0] || null;
        const fileFachada = document.getElementById("foto-fachada")?.files?.[0] || null;
        const motivo = document.getElementById("txt-motivo-novedad")?.value.trim() || "";

        if (!fileTirilla || !fileFachada) {
            alert("❌ EVIDENCIA INCOMPLETA:\n\nDebes adjuntar tanto la foto de la tirilla/paquete como la foto de la fachada para certificar la novedad.");
            return;
        }

        if (motivo.length < 6) {
            alert("❌ MOTIVO INSUFICIENTE:\n\nDescribe claramente la novedad ocurrida en el punto.");
            return;
        }

        const btnSubmit = formNovedad.querySelector('button[type="submit"], input[type="submit"]');
        formNovedad.dataset.enviando = "true";
        if (btnSubmit) btnSubmit.disabled = true;

        const toastId = `novedad-${pedidoActual.id}`;
        window.mostrarAvisoProceso?.({
            id: toastId,
            titulo: "Certificando Novedad",
            mensaje: "Generando hashes SHA-256, GPS y firma PGP...",
            estado: "procesando",
            progreso: 35
        });

        try {
            const [base64Tirilla, base64Fachada, coords] = await Promise.all([
                convertirArchivoBase64(fileTirilla),
                convertirArchivoBase64(fileFachada),
                capturarCoordenadasGPS()
            ]);

            const [hashTirilla, hashFachada] = await Promise.all([
                calcularHashEvidenciaSHA256(base64Tirilla),
                calcularHashEvidenciaSHA256(base64Fachada)
            ]);

            const historialLlamadas = obtenerBitacoraLlamadasParada(pedidoActual.id);
            const totalLlamadas = Math.max(typeof getLlamadas === "function" ? getLlamadas() : 0, historialLlamadas.length);

            let firmaPGPNovedad = null;
            if (window.MacondoIdentidad?.firmarHitoServicioPGP) {
                firmaPGPNovedad = await window.MacondoIdentidad.firmarHitoServicioPGP({
                    contratoId: pedidoActual.contratoId || pedidoActual.id,
                    fase: "NOVEDAD_CERTIFICADA",
                    gps: coords,
                    hashFoto: `${hashTirilla}|${hashFachada}`,
                    llamadasRegistradas: totalLlamadas
                });
            }

            const reporteNovedadPayload = {
                idPedido: pedidoActual.id,
                coordinadorNotificado: true,
                motivo,
                intentosLlamadas: totalLlamadas,
                bitacoraLlamadas: historialLlamadas,
                coordenadasGPS: coords,
                fotoTirilla: base64Tirilla,
                hashTirillaSHA256: hashTirilla,
                fotoFachada: base64Fachada,
                hashFachadaSHA256: hashFachada,
                actaPGP: firmaPGPNovedad,
                fechaReporte: new Date().toISOString()
            };

            await actualizarEstadoPedido(pedidoActual.id, "NOVEDAD", { novedad: reporteNovedadPayload });

            formNovedad.reset();
            cerrarModalNovedad();

            window.actualizarProgresoProceso?.(toastId, 100, "Novedad certificada con SHA-256 y PGP.", "exito");
            window.cerrarAvisoProceso?.(toastId, 1500);

            if (typeof callbackAvanzar === "function") {
                await callbackAvanzar();
            }
        } catch (err) {
            console.error("❌ [FLUJO_NOVEDAD]: Error al registrar novedad:", err);
            window.actualizarProgresoProceso?.(toastId, 100, "Error al guardar la novedad.", "error");
            window.cerrarAvisoProceso?.(toastId, 2500);
        } finally {
            formNovedad.dataset.enviando = "false";
            if (btnSubmit) btnSubmit.disabled = false;
        }
    });
}

export async function ejecutarCustodia(idPedido) {
    let poolCached = {};
    try {
        poolCached = JSON.parse(localStorage.getItem("MACONDO_POOL") || "{}") || {};
    } catch (error) {
        console.error("❌ [FLUJO_CUSTODIA]: MACONDO_POOL corrupto en localStorage:", error);
        return;
    }

    if (poolCached[idPedido]) {
        await procesarCustodiaEnServidor(idPedido, poolCached[idPedido]);
        await sincronizarYRenderizarPool();
    }
}

if (typeof window !== "undefined") {
    window.abrirModalNovedad = abrirModalNovedad;
    window.cerrarModalNovedad = cerrarModalNovedad;
    window.ejecutarCustodia = ejecutarCustodia;
    window.obtenerBitacoraLlamadasParada = obtenerBitacoraLlamadasParada;
}