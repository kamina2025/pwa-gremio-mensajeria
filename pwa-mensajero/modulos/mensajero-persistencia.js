/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: FACHADA DE PERSISTENCIA LOCAL-FIRST & RELEVO FIREBASE
 * Ubicación: pwa-mensajero/modulos/mensajero-persistencia.js
 */

import { guardarUltimoEstadoNavegacion, obtenerUltimoEstadoNavegacion } from "./db/indexed-store.js";
import {
    normalizarContratoMacondo,
    convertirContratoAParadasRuta,
    obtenerIdentidadCustodioActivo
} from "./persistencia/contrato-normalizador.js";
import {
    guardarRutaZonificada,
    obtenerParadasGuardadas,
    obtenerParadasLocalStorage,
    obtenerRutaZonificada,
    eliminarParadaLocal,
    borrarRutaCompletaLocal,
    capturarCoordenadasGPS,
    convertirArchivoBase64
} from "./persistencia/ruta-local-store.js";
import {
    sincronizarYRenderizarPool,
    inyectarContratoEnRutaActiva,
    procesarCustodiaPorId,
    procesarCustodiaEnServidor,
    actualizarEstadoPedido,
    sincronizarYRenderizarTransito,
    liquidarEntregaEnAsfalto,
    sincronizarYRenderizarFinalizados
} from "./persistencia/pool-transito-sync.js";

/**
 * Calcula la huella criptográfica SHA-256 de una imagen Base64 o archivo
 * para actuar como Testigo Óptico inmutable del servicio.
 */
export async function calcularHashEvidenciaSHA256(contenidoBase64) {
    const limpio = String(contenidoBase64 || "").trim();
    if (!limpio) return null;

    if (typeof window !== "undefined" && window.MacondoIdentidad?.calcularDigestSeguro) {
        return await window.MacondoIdentidad.calcularDigestSeguro(limpio);
    }

    if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(limpio));
        return Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
    }

    return `sha256_local_${limpio.length}_${Date.now().toString(16)}`;
}

/**
 * Solicita captura fotográfica inmediata desde la cámara del dispositivo
 * y retorna tanto el Base64 comprimido como su sello SHA-256.
 */
export function capturarTestigoOpticoCampo(titulo = "Capturar Evidencia Fotográfica") {
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.capture = "environment";
        input.style.display = "none";

        let resuelto = false;
        const finalizar = (resultado) => {
            if (resuelto) return;
            resuelto = true;
            if (input.parentNode) input.parentNode.removeChild(input);
            resolve(resultado);
        };

        input.addEventListener("change", async () => {
            const archivo = input.files?.[0];
            if (!archivo) {
                finalizar(null);
                return;
            }
            try {
                const base64 = await convertirArchivoBase64(archivo);
                const sha256 = await calcularHashEvidenciaSHA256(base64);
                finalizar({
                    base64,
                    sha256,
                    nombreArchivo: archivo.name || "evidencia.jpg",
                    capturadoEn: new Date().toISOString(),
                    titulo
                });
            } catch (err) {
                console.error("❌ [TESTIGO_OPTICO]: Error procesando captura:", err);
                finalizar(null);
            }
        });

        window.addEventListener(
            "focus",
            () => {
                setTimeout(() => {
                    if (!resuelto && (!input.files || input.files.length === 0)) {
                        finalizar(null);
                    }
                }, 1800);
            },
            { once: true }
        );

        document.body.appendChild(input);
        input.click();
    });
}

export {
    normalizarContratoMacondo,
    convertirContratoAParadasRuta,
    obtenerIdentidadCustodioActivo,
    inyectarContratoEnRutaActiva,
    guardarRutaZonificada,
    obtenerParadasGuardadas,
    obtenerParadasLocalStorage,
    obtenerRutaZonificada,
    actualizarEstadoPedido,
    capturarCoordenadasGPS,
    convertirArchivoBase64,
    eliminarParadaLocal,
    borrarRutaCompletaLocal,
    sincronizarYRenderizarPool,
    procesarCustodiaPorId,
    procesarCustodiaEnServidor,
    sincronizarYRenderizarTransito,
    liquidarEntregaEnAsfalto,
    sincronizarYRenderizarFinalizados,
    guardarUltimoEstadoNavegacion,
    obtenerUltimoEstadoNavegacion
};

if (typeof window !== "undefined") {
    let intervaloPoolActivo = null;

    const iniciarMonitorPool = () => {
        sincronizarYRenderizarPool();
        sincronizarYRenderizarFinalizados();

        if (intervaloPoolActivo) clearInterval(intervaloPoolActivo);
        // Sondeo continuo en primer plano (incluso en mapa/ruta activa) para disparar el radar y notificador forzoso
        intervaloPoolActivo = setInterval(() => {
            if (navigator.onLine && document.visibilityState === "visible") {
                sincronizarYRenderizarPool();
            }
        }, 10000);
    };

    document.addEventListener("modulosCargados", iniciarMonitorPool);

    document.addEventListener("click", (e) => {
        const trigger = e.target.closest("[data-vista], [data-target], .nav-item, .menu-item");
        if (trigger) {
            setTimeout(() => {
                if (document.getElementById("pool-pedidos-dinamico")) {
                    sincronizarYRenderizarPool();
                }
                if (document.getElementById("finalizados-pedidos-dinamico")) {
                    sincronizarYRenderizarFinalizados();
                }
            }, 80);
        }
    });

    Object.assign(window, {
        normalizarContratoMacondo,
        convertirContratoAParadasRuta,
        obtenerIdentidadCustodioActivo,
        inyectarContratoEnRutaActiva,
        guardarRutaZonificada,
        obtenerParadasGuardadas,
        obtenerParadasLocalStorage,
        obtenerRutaZonificada,
        actualizarEstadoPedido,
        capturarCoordenadasGPS,
        convertirArchivoBase64,
        calcularHashEvidenciaSHA256,
        capturarTestigoOpticoCampo,
        eliminarParadaLocal,
        borrarRutaCompletaLocal,
        sincronizarYRenderizarPool,
        procesarCustodiaPorId,
        procesarCustodiaEnServidor,
        sincronizarYRenderizarTransito,
        liquidarEntregaEnAsfalto,
        sincronizarYRenderizarFinalizados,
        guardarUltimoEstadoNavegacion,
        obtenerUltimoEstadoNavegacion
    });
}