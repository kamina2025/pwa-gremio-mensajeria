/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: AGENTE DE INTELIGENCIA DE TRIPLE CAPA
 * Ubicación: pwa-mensajero/modulos/ai-agent.js
 * Arquitectura: Edge AI Local (Gemini Nano) -> Cloud Nodal Proxy (Gemini API) -> Trinchera Heurística
 */

function reconstruirLoteDesdeRespuesta(loteOptimizado, datosRutaRaw) {
    if (!Array.isArray(loteOptimizado) || loteOptimizado.length === 0) return null;

    const indicesUsados = new Set();
    const resultado = [];

    for (const item of loteOptimizado) {
        if (!item || typeof item !== "object") continue;

        let original = null;
        if (Number.isInteger(item._idx) && item._idx >= 0 && item._idx < datosRutaRaw.length) {
            if (!indicesUsados.has(item._idx)) {
                original = datosRutaRaw[item._idx];
                indicesUsados.add(item._idx);
            }
        }

        if (!original && item.ssc && String(item.ssc).trim() !== "") {
            const idxPorSsc = datosRutaRaw.findIndex(
                (r, idx) => !indicesUsados.has(idx) && String(r.ssc || "").trim() === String(item.ssc).trim()
            );
            if (idxPorSsc !== -1) {
                original = datosRutaRaw[idxPorSsc];
                indicesUsados.add(idxPorSsc);
            }
        }

        if (original) {
            resultado.push(original);
        }
    }

    // Si el modelo omitió alguna parada, se anexan al final sin perder datos
    if (resultado.length < datosRutaRaw.length) {
        datosRutaRaw.forEach((parada, idx) => {
            if (!indicesUsados.has(idx)) {
                resultado.push(parada);
            }
        });
    }

    return resultado.length === datosRutaRaw.length ? resultado : null;
}

/**
 * Optimiza la secuencia de la ruta de entregas reduciendo los tokens del payload.
 *
 * @param {Array<Object>} datosRutaRaw - Arreglo de paradas con los datos de las tirillas médicas.
 * @returns {Promise<Array<Object>>} Arreglo de paradas optimizado secuencialmente.
 */
export async function procesarCargaConAI(datosRutaRaw) {
    console.log(">>> [AI_MENSAJERO_INIT]: Evaluando arquitectura de niveles de inteligencia táctica...");

    if (!Array.isArray(datosRutaRaw) || datosRutaRaw.length <= 1) {
        console.log(">>> [AI_MENSAJERO_SKIP]: Lote insuficiente para optimización. Devolviendo sin cambios.");
        return datosRutaRaw;
    }

    const payloadMinificado = datosRutaRaw.map((p, idx) => ({
        _idx: idx,
        ssc: p.ssc || "",
        dir: p.direccion || "",
        origen: p.puntoOrigen || ""
    }));

    // --- PRIORIDAD 1: EDGE AI LOCAL NATIVO (Gemini Nano) ---
    const windowAI = typeof window !== "undefined" ? (window.ai?.languageModel || window.ai) : null;

    if (windowAI) {
        try {
            console.log(">>> [AI_LOCAL]: Intentando procesar ruta en chip local con Gemini Nano...");

            let session;
            if (window.ai.languageModel && typeof window.ai.languageModel.create === "function") {
                session = await window.ai.languageModel.create();
            } else if (typeof window.ai.createTextSession === "function") {
                session = await window.ai.createTextSession();
            }

            if (session) {
                const promptLocal = `Eres un copiloto telemático de entregas en Cali, Colombia. ` +
                    `Ordena la siguiente lista para optimizar el recorrido vial: ` +
                    `${JSON.stringify(payloadMinificado)}. ` +
                    `Responde EXCLUSIVAMENTE un JSON plano (un array de objetos con las mismas llaves y orden óptimo). Sin markdown.`;

                let respuestaTexto = await session.prompt(promptLocal);
                respuestaTexto = respuestaTexto.replace(/```json/gi, "").replace(/```/g, "").trim();

                const indicesOptimizados = JSON.parse(respuestaTexto);
                const loteReconstruido = reconstruirLoteDesdeRespuesta(indicesOptimizados, datosRutaRaw);

                if (loteReconstruido) {
                    console.log(">>> [AI_LOCAL_OK]: Secuencia de ruta optimizada localmente con éxito.");
                    return loteReconstruido;
                }
            }
        } catch (e) {
            console.warn(">>> [AI_LOCAL_FAIL]: Gemini Nano local no disponible o respuesta no parseable.", e);
        }
    }

    // --- PRIORIDAD 2: ENLACE SATELITAL / CLOUD (Vía Backend REST API PHP) ---
    try {
        console.log(">>> [AI_CLOUD]: Conectando con Google Gemini API REST vía Nodal Proxy...");

        const baseUrl = typeof window !== "undefined" && window.ENDPOINT_API_PHP
            ? window.ENDPOINT_API_PHP
            : "../api.php";
        const targetUrl = `${baseUrl}?action=optimizar_ia_cloud`;

        const res = await fetch(targetUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lote: payloadMinificado })
        });

        if (!res.ok) {
            throw new Error(`Servidor HTTP error status ${res.status}`);
        }

        const data = await res.json();

        if (data.status === "success" && Array.isArray(data.lote_optimizado)) {
            const loteReconstruido = reconstruirLoteDesdeRespuesta(data.lote_optimizado, datosRutaRaw);
            if (loteReconstruido) {
                console.log(">>> [AI_CLOUD_OK]: Vector de optimización satelital recibido exitosamente.");
                return loteReconstruido;
            }
            throw new Error("Respuesta Cloud inconsistente al reconstruir el lote");
        }
        throw new Error(data.message || "Respuesta Cloud no estructurada");
    } catch (err) {
        console.warn(">>> [AI_CLOUD_FAIL]: Enlace satelital no disponible. Conmutando a Trinchera.", err);
    }

    // --- PRIORIDAD 3: MODO TRINCHERA (HEURÍSTICA GEOMÉTRICA LOCAL OFFLINE) ---
    console.log(">>> [AI_TRINCHERA]: Activando motor de ordenamiento determinista offline...");
    return ejecutarHeuristicaTrinchera(datosRutaRaw);
}

/**
 * MOTOR DE RESPALDO: Ordenamiento lineal determinista por SSC / ID de Parada
 *
 * @param {Array<Object>} lote - Arreglo de paradas a ordenar.
 * @returns {Array<Object>} Arreglo ordenado por heurística local.
 */
export function ejecutarHeuristicaTrinchera(lote) {
    if (!Array.isArray(lote) || lote.length <= 1) return lote;

    return [...lote].sort((a, b) => {
        const idA = String(a.ssc || a.id_pedido || a.id || "");
        const idB = String(b.ssc || b.id_pedido || b.id || "");
        return idA.localeCompare(idB, undefined, { numeric: true, sensitivity: "base" });
    });
}

if (typeof window !== "undefined") {
    window.procesarCargaConAI = procesarCargaConAI;
    window.ejecutarHeuristicaTrinchera = ejecutarHeuristicaTrinchera;
}