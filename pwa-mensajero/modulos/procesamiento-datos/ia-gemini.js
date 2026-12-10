/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: EXTRACTOR MULTIMODAL IA (GEMINI / VERCEL / PHP)
 * Ubicación: pwa-mensajero/modulos/procesamiento-datos/ia-gemini.js
 */

import { procesarRutaHeuristica } from './heuristico.js';
import { procesarArchivoTextoCSV } from './base-de-datos.js';
import { optimizarImagenParaGemini } from '../image-processor.js';

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result || "";
            const base64Data = result.includes(",") ? result.split(",")[1] : result;
            resolve(base64Data);
        };
        reader.onerror = (error) => reject(error);
        reader.readAsDataURL(blob);
    });
}

function determinarConfiguracionEntorno() {
    const hostActual = window.location.hostname;
    const esLocal = hostActual === "localhost" || hostActual === "127.0.0.1" || hostActual.startsWith("192.168.");

    if (esLocal) {
        let baseApi = window.ENDPOINT_API_PHP;

        if (!baseApi) {
            try {
                baseApi = new URL('../api.php', window.location.href).href;
            } catch (e) {
                baseApi = "../api.php";
            }
        }

        if (baseApi.includes("?")) {
            baseApi = baseApi.split("?")[0];
        }

        const endpointFinalPhp = `${baseApi}?action=extraer_puntos_documento`;
        console.log(`🖥️ [ENTORNO_LOCAL_XAMPP]: PWA operando en local. Apuntando API local -> [${endpointFinalPhp}]`);

        return {
            endpoint: endpointFinalPhp,
            endpointFallback: "../api.php?action=extraer_puntos_documento",
            timeoutMs: 30000,
            modoLocal: true
        };
    }

    const endpointVercel = window.ENDPOINT_API_VERCEL || "https://pwa-gremio-mensajeria.vercel.app/api/extraer-puntos";
    console.log(`🌐 [ENTORNO_NUBE_PROD]: PWA operando en Producción. Apuntando Vercel Cloud -> [${endpointVercel}]`);

    return {
        endpoint: endpointVercel,
        endpointFallback: null,
        timeoutMs: 28000,
        modoLocal: false
    };
}

export async function procesarImagenConGemini(archivoBlob, opciones = {}) {
    if (!archivoBlob) return [];

    const configEntorno = determinarConfiguracionEntorno();
    const tiempoLimite = opciones.timeoutMs || configEntorno.timeoutMs;

    let archivoAProcesar = archivoBlob;
    const yaPreprocesado = Boolean(opciones.yaOptimizada || archivoBlob._preprocesadoMacondo);

    if (!yaPreprocesado && archivoBlob.type && archivoBlob.type.startsWith("image/")) {
        try {
            console.log(`📷 [IA_GEMINI_PREPROC]: Binarizando "${archivoBlob.name || 'foto'}" para optimizar tokens OCR...`);
            const blobOpt = await optimizarImagenParaGemini(archivoBlob, { maxDimension: 1024, contraste: 1.4 });
            archivoAProcesar = new File([blobOpt], archivoBlob.name || "tirilla.jpg", { type: "image/jpeg" });
            archivoAProcesar._preprocesadoMacondo = true;
        } catch (e) {
            console.warn("⚠️ [IA_GEMINI_PREPROC_WARN]: Error en binarización visual. Usando archivo original:", e);
        }
    }

    console.log(">>> [IA_GEMINI_PREP]: Convirtiendo archivo procesado a Base64 para consumo multimodal...");

    let base64Data;
    try {
        base64Data = await blobToBase64(archivoAProcesar);
    } catch (err) {
        console.error(">>> [IA_GEMINI_FILEREADER_ERROR]: Fallo al convertir archivo en Base64:", err);
        return await ejecutarFallbackLocal(archivoBlob);
    }

    const mimeType = archivoAProcesar.type || (archivoAProcesar.name?.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg");

    const enviarSolicitudFetch = async (targetEndpoint) => {
        console.log(`>>> [IA_GEMINI_FETCH]: Solicitando análisis a -> [${targetEndpoint}] [MIME: ${mimeType}] [Timeout: ${tiempoLimite}ms]`);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), tiempoLimite);

        try {
            return await fetch(targetEndpoint, {
                method: "POST",
                cache: "no-store",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                signal: controller.signal,
                body: JSON.stringify({
                    action: "extraer_puntos_documento",
                    mime_type: mimeType,
                    file_data: base64Data
                })
            });
        } finally {
            clearTimeout(timeoutId);
        }
    };

    try {
        let response = await enviarSolicitudFetch(configEntorno.endpoint);

        if (response.status === 404 && configEntorno.endpointFallback) {
            console.warn(`⚠️ [IA_GEMINI_404]: Endpoint [${configEntorno.endpoint}] devolvió 404. Reintentando con fallback [${configEntorno.endpointFallback}]...`);
            response = await enviarSolicitudFetch(configEntorno.endpointFallback);
        }

        if (!response.ok) {
            console.error(`>>> [IA_GEMINI_HTTP_ERR]: El servidor devolvió HTTP ${response.status}`);
            return await ejecutarFallbackLocal(archivoBlob);
        }

        const textoRespuesta = await response.text();
        let resData;

        try {
            resData = JSON.parse(textoRespuesta);
        } catch (e) {
            console.error(">>> [IA_GEMINI_SYNTAX]: Respuesta JSON no válida del servidor:", textoRespuesta);
            return await ejecutarFallbackLocal(archivoBlob);
        }

        if (resData.status === "success" && Array.isArray(resData.puntos)) {
            console.log(`>>> [IA_GEMINI_OK]: Extracción completada con [${resData.modelo || 'Gemini'}] (${resData.puntos.length} registros).`);
            return resData.puntos;
        }

        console.warn(">>> [IA_GEMINI_WARN]: Estructura inesperada devuelta por el servidor. Conmutando a motor local...");
        return await ejecutarFallbackLocal(archivoBlob);

    } catch (err) {
        if (err.name === 'AbortError') {
            console.warn(`>>> [IA_GEMINI_TIMEOUT]: Tiempo de espera agotado (${tiempoLimite}ms). Ejecutando fallback local...`);
        } else {
            console.error(">>> [IA_GEMINI_ERROR]: Error de comunicación con el servicio de IA:", err.message || err);
        }
        return await ejecutarFallbackLocal(archivoBlob);
    }
}

/**
 * Contingencia Offline: Si es archivo binario (PDF/Imagen/CSV) usa el parser multimodal local;
 * si es texto plano, invoca directamente la heurística regex.
 */
async function ejecutarFallbackLocal(entrada) {
    console.log(">>> [IA_GEMINI_FALLBACK]: Conmutando documento a motor de contingencia local...");
    try {
        if (entrada instanceof Blob) {
            const archivo = entrada instanceof File
                ? entrada
                : new File([entrada], "documento_fallback.bin", { type: entrada.type || "application/octet-stream" });
            return await procesarArchivoTextoCSV(archivo);
        }

        if (typeof procesarRutaHeuristica === 'function') {
            const resultado = procesarRutaHeuristica(entrada);
            return Array.isArray(resultado) ? resultado : [resultado];
        }
    } catch (fallbackErr) {
        console.error(">>> [IA_GEMINI_FALLBACK_FAIL]: Falló también la extracción local:", fallbackErr);
    }
    return [];
}

if (typeof window !== "undefined") {
    window.procesarImagenConGemini = procesarImagenConGemini;
}