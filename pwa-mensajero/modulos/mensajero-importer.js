/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: FACHADA Y ORQUESTADOR DE IMPORTACIÓN
 * Ubicación: pwa-mensajero/modulos/mensajero-importer.js
 */

import { procesarArchivoTextoCSV } from "./procesamiento-datos/base-de-datos.js";
import { procesarImagenConGemini } from "./procesamiento-datos/ia-gemini.js";
import { fusionarYGuardarParadas } from "./importer/fusionador.js";
import { parsearTextoPlanoWhatsApp, parsearPayloadODocumento } from "./importer/parser-payload.js";
import { optimizarImagenParaGemini } from "./image-processor.js";
import { 
    dispararRefrescoUI, 
    actualizarEstadoIngestionUI, 
    notificarResultadoImportacion 
} from "./importer/ui-bridge.js";

// Re-exportar para retrocompatibilidad
export { parsearTextoPlanoWhatsApp, parsearPayloadODocumento };

// Buffer local en memoria para acumular fotos del Modo 1
let loteFotosAcumuladas = [];
// Mapa de URLs binarias para liberar memoria posteriormente
const mapaUrlsBinarias = new Map();

/**
 * Emitir vibración háptica en dispositivos móviles
 */
function emitirHaptico(pattern = 30) {
    if ('vibrate' in navigator) {
        try { navigator.vibrate(pattern); } catch (e) {}
    }
}

/**
 * Carga e importa paradas desde un enlace o texto plano.
 */
export async function cargarRutaDesdeTextoOEnlace(textoEntrada, callbackRefresco) {
    if (!textoEntrada || !textoEntrada.trim()) {
        notificarResultadoImportacion("ALERTA MENSAJERO", "Ingrese un enlace válido o texto de payload.", true);
        return false;
    }

    try {
        const listaParadas = parsearPayloadODocumento(textoEntrada);
        if (!listaParadas || listaParadas.length === 0) {
            throw new Error("No se detectaron paradas o direcciones procesables.");
        }

        const paradasAcumuladas = await fusionarYGuardarParadas(listaParadas);

        // 1. Refrescar UI y cerrar toasts de progreso primero
        dispararRefrescoUI(paradasAcumuladas, callbackRefresco);
        // 2. Notificar solo si no hubo callback externo que ya maneje su propio toast
        if (typeof callbackRefresco !== "function") {
            notificarResultadoImportacion("RUTA ACTUALIZADA EXITOSAMENTE", `Total de paradas en Hoja de Ruta: ${paradasAcumuladas.length}`);
        }
        return true;
    } catch (error) {
        notificarResultadoImportacion("ERROR DE IMPORTACIÓN", error.message, true);
        return false;
    }
}

/**
 * ORQUESTADOR DE IMPORTACIÓN MASIVA
 */
export class ImportadorMasivoMensajero {
    constructor() {
        this.isProcessing = false; // Flag de control para evitar ejecuciones duplicadas
        this._onProcesarIAClick = null;
        this._onProcesarLocalClick = null;
        this._onFotoChange = null;
        console.log(">>> [IMPORTADOR_MENSAJERO_INIT]: Instanciando subsistema de ingestión masiva Acumulativa...");
    }

    /**
     * Alterna la disponibilidad visual y lógica de los botones de importación
     */
    toggleEstadoBotonesUI(bloquear) {
        const btnIaCloud = document.getElementById("btn-procesar-archivo-masivo");
        const btnLocal = document.getElementById("btn-procesar-archivo-masivo-local");

        if (btnIaCloud) btnIaCloud.disabled = bloquear;
        if (btnLocal) btnLocal.disabled = bloquear;
    }

    vincularEscuchas() {
        const btnProcesarIA = document.getElementById("btn-procesar-archivo-masivo");
        if (btnProcesarIA) {
            if (this._onProcesarIAClick) {
                btnProcesarIA.removeEventListener("click", this._onProcesarIAClick);
            }
            this._onProcesarIAClick = (e) => {
                if (e) e.preventDefault();
                this.ejecutarImportacionArchivo(null, true);
            };
            btnProcesarIA.addEventListener("click", this._onProcesarIAClick);
            console.log(">>> [IMPORTADOR_LISTENERS]: Botón #btn-procesar-archivo-masivo (IA Cloud) enlazado de forma segura.");
        }

        const btnProcesarLocal = document.getElementById("btn-procesar-archivo-masivo-local");
        if (btnProcesarLocal) {
            if (this._onProcesarLocalClick) {
                btnProcesarLocal.removeEventListener("click", this._onProcesarLocalClick);
            }
            this._onProcesarLocalClick = (e) => {
                if (e) e.preventDefault();
                this.ejecutarImportacionArchivoLocal();
            };
            btnProcesarLocal.addEventListener("click", this._onProcesarLocalClick);
            console.log(">>> [IMPORTADOR_LISTENERS]: Botón #btn-procesar-archivo-masivo-local (Sin IA) enlazado de forma segura.");
        }

        // Vincular el acumulador multifoto
        this.inicializarGestorLoteFotos();
    }

    /**
     * Escucha los eventos del input file del Modo 1 y acumula en loteFotosAcumuladas
     */
    inicializarGestorLoteFotos() {
        const inputFoto = document.getElementById("archivo-base-datos");
        if (!inputFoto) return;

        if (this._onFotoChange) {
            inputFoto.removeEventListener("change", this._onFotoChange);
        }

        this._onFotoChange = (e) => {
            const archivosNuevos = Array.from(e.target.files || []);
            if (archivosNuevos.length === 0) return;

            console.log(`📸 [LOTE_FOTOS]: Agregando ${archivosNuevos.length} archivo(s) al lote actual (${loteFotosAcumuladas.length}).`);

            archivosNuevos.forEach(archivo => loteFotosAcumuladas.push(archivo));

            // Resetear el valor del input para permitir tomar otra foto con la cámara inmediatamente
            inputFoto.value = "";

            this.renderizarGaleriaLote();
        };

        inputFoto.addEventListener("change", this._onFotoChange);
    }

    /**
     * Renderiza las miniaturas e indicadores del lote liberando URLs huérfanas
     */
    renderizarGaleriaLote() {
        const contenedorGaleria = document.getElementById("galeria-fotos-lote");
        const badgeConteo = document.getElementById("badge-conteo-fotos");

        if (badgeConteo) {
            badgeConteo.innerText = `${loteFotosAcumuladas.length} Foto(s) Acumulada(s)`;
        }

        if (!contenedorGaleria) return;

        if (loteFotosAcumuladas.length === 0) {
            contenedorGaleria.innerHTML = `<span id="galeria-vacia-msg" style="font-size: 0.7rem; color: #666; font-style: italic;">No hay fotos capturadas aún.</span>`;
            return;
        }

        contenedorGaleria.innerHTML = "";

        loteFotosAcumuladas.forEach((file, index) => {
            const thumbDiv = document.createElement("div");
            thumbDiv.style.cssText = "position: relative; width: 55px; height: 55px; min-width: 55px; border: 1px solid #00f3ff; border-radius: 4px; overflow: hidden; background: #000;";

            if (file.type.startsWith("image/")) {
                let urlVisual = mapaUrlsBinarias.get(file);
                if (!urlVisual) {
                    urlVisual = URL.createObjectURL(file);
                    mapaUrlsBinarias.set(file, urlVisual);
                }

                const img = document.createElement("img");
                img.src = urlVisual;
                img.style.cssText = "width: 100%; height: 100%; object-fit: cover;";
                thumbDiv.appendChild(img);
            } else {
                thumbDiv.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:100%; font-size:0.6rem; color:#00f3ff; text-align:center; padding:2px;">${file.name.substring(0, 8)}...</div>`;
            }

            const btnDelete = document.createElement("button");
            btnDelete.innerHTML = "×";
            btnDelete.style.cssText = "position: absolute; top: 0; right: 0; background: rgba(255,51,102,0.85); color: #fff; border: none; font-size: 10px; width: 16px; height: 16px; cursor: pointer; display: flex; align-items: center; justify-content: center;";
            btnDelete.onclick = (e) => {
                e.stopPropagation();
                this.eliminarFotoDelLote(index);
            };

            thumbDiv.appendChild(btnDelete);
            contenedorGaleria.appendChild(thumbDiv);
        });
    }

    eliminarFotoDelLote(index) {
        console.log(`🗑️ [LOTE_FOTOS]: Eliminando foto índice ${index}`);
        const archivoEliminado = loteFotosAcumuladas[index];
        
        if (archivoEliminado && mapaUrlsBinarias.has(archivoEliminado)) {
            URL.revokeObjectURL(mapaUrlsBinarias.get(archivoEliminado));
            mapaUrlsBinarias.delete(archivoEliminado);
        }

        loteFotosAcumuladas.splice(index, 1);
        this.renderizarGaleriaLote();
    }

    limpiarLoteFotos() {
        console.log("🧹 [LOTE_FOTOS]: Vaciando lote completo y liberando memoria.");
        mapaUrlsBinarias.forEach((url) => URL.revokeObjectURL(url));
        mapaUrlsBinarias.clear();
        loteFotosAcumuladas = [];
        this.renderizarGaleriaLote();
    }

    /**
     * MODO 3: Extracción heurística local sin IA (CSV, Excel, TXT)
     */
    async ejecutarImportacionArchivoLocal(callbackRefresco) {
        if (this.isProcessing) {
            console.warn("⚠️ [IMPORTADOR_LOCAL]: Procesamiento en curso. Solicitud omitida para prevenir duplicación.");
            return;
        }

        console.log(">>> [IMPORTADOR_EXEC_LOCAL]: Disparando extracción local MODO 3...");
        emitirHaptico(30);

        const inputArchivo = document.getElementById("archivo-base-datos-local") || document.getElementById("archivo-base-datos");
        let listaArchivos = [];

        if (loteFotosAcumuladas.length > 0) {
            listaArchivos = loteFotosAcumuladas;
        } else if (inputArchivo && inputArchivo.files && inputArchivo.files.length > 0) {
            listaArchivos = Array.from(inputArchivo.files);
        }

        if (listaArchivos.length === 0) {
            notificarResultadoImportacion("ALERTA MENSAJERO", "Seleccione uno o varios archivos para la extracción local.", true);
            return;
        }

        this.isProcessing = true;
        this.toggleEstadoBotonesUI(true);

        const todasLasParadasNuevas = [];

        if (window.visorAnimaciones && typeof window.visorAnimaciones.mostrarModal === "function") {
            window.visorAnimaciones.mostrarModal("EXTRAYENDO DATOS LOCALMENTE", `Procesando ${listaArchivos.length} archivo(s)...`);
        }

        actualizarEstadoIngestionUI(`>>> EXTRAYENDO DATOS LOCALMENTE (0/${listaArchivos.length})...`, "var(--neon-green, #3eb84a)");

        try {
            for (let i = 0; i < listaArchivos.length; i++) {
                const archivo = listaArchivos[i];

                if (window.visorAnimaciones && typeof window.visorAnimaciones.actualizarProgreso === "function") {
                    window.visorAnimaciones.actualizarProgreso(i + 1, listaArchivos.length, `Analizando: ${archivo.name}`);
                }

                try {
                    const puntosExtraidos = await procesarArchivoTextoCSV(archivo);
                    if (puntosExtraidos && puntosExtraidos.length > 0) {
                        puntosExtraidos.forEach((p) => todasLasParadasNuevas.push(p));
                    }
                } catch (errArchivo) {
                    console.warn(`⚠️ [FILE_FAIL_LOCAL]: Error en "${archivo.name}":`, errArchivo.message || errArchivo);
                }
            }

            if (todasLasParadasNuevas.length === 0) {
                actualizarEstadoIngestionUI(">>> ERROR LOCAL: No se extrajeron datos válidos.", "#ff3366");
                throw new Error("No se lograron extraer datos válidos mediante heurística local.");
            }

            const listaTotal = await fusionarYGuardarParadas(todasLasParadasNuevas);

            actualizarEstadoIngestionUI(`>>> ÉXITO LOCAL: ${listaTotal.length} PARADAS EN HOJA DE RUTA`, "var(--neon-green, #00ff66)");

            if (inputArchivo) inputArchivo.value = "";
            this.limpiarLoteFotos();

            emitirHaptico(50);
            dispararRefrescoUI(listaTotal, callbackRefresco);

            notificarResultadoImportacion("EXTRACCIÓN COMPLETA", `Se agregaron paradas localmente. Total en ruta: ${listaTotal.length}`);

        } catch (error) {
            console.error(">>> [IMPORTADOR_LOCAL_FAIL]:", error);
            notificarResultadoImportacion("ERROR PROCESANDO ARCHIVOS LOCALES", error.message, true);
        } finally {
            this.isProcessing = false;
            this.toggleEstadoBotonesUI(false);
            if (window.visorAnimaciones && typeof window.visorAnimaciones.ocultarModal === "function") {
                window.visorAnimaciones.ocultarModal();
            }
        }
    }

    /**
     * MODO 1: Procesamiento por Lote Acumulado con Preprocesamiento OCR & IA Cloud (Gemini)
     */
    async ejecutarImportacionArchivo(callbackRefresco, forzarIA = true) {
        if (this.isProcessing) {
            console.warn("⚠️ [IMPORTADOR_IA]: Procesamiento en curso. Solicitud omitida para prevenir duplicación.");
            return;
        }

        console.log(">>> [IMPORTADOR_EXEC_IA]: Disparando proceso acumulativo MODO 1 (IA Cloud con Preprocesamiento)...");
        emitirHaptico(30);

        const inputArchivo = document.getElementById("archivo-base-datos") || document.getElementById("archivo-base-datos-local");
        let listaArchivos = [];

        if (loteFotosAcumuladas.length > 0) {
            listaArchivos = loteFotosAcumuladas;
            console.log(`📸 [IMPORTADOR_IA]: Procesando lote acumulado de ${listaArchivos.length} foto(s).`);
        } else if (inputArchivo && inputArchivo.files && inputArchivo.files.length > 0) {
            listaArchivos = Array.from(inputArchivo.files);
        }

        if (listaArchivos.length === 0) {
            notificarResultadoImportacion("ALERTA MENSAJERO", "Seleccione o tome al menos una fotografía de la tirilla.", true);
            return;
        }

        this.isProcessing = true;
        this.toggleEstadoBotonesUI(true);

        const paradasNuevasLote = [];

        if (window.visorAnimaciones && typeof window.visorAnimaciones.mostrarModal === "function") {
            window.visorAnimaciones.mostrarModal("EXTRAYENDO CON IA CLOUD", `Analizando lote de ${listaArchivos.length} foto(s)...`);
        }

        try {
            for (let i = 0; i < listaArchivos.length; i++) {
                const archivo = listaArchivos[i];

                if (window.visorAnimaciones && typeof window.visorAnimaciones.actualizarProgreso === "function") {
                    window.visorAnimaciones.actualizarProgreso(i, listaArchivos.length, `Procesando tirilla ${i + 1} de ${listaArchivos.length}: ${archivo.name}`);
                }

                try {
                    let puntosExtraidos = [];
                    const esPDF = archivo.type === "application/pdf" || archivo.name.toLowerCase().endsWith(".pdf");
                    const esImagen = archivo.type.startsWith("image/");

                    if (!esPDF && !esImagen && !forzarIA) {
                        puntosExtraidos = await procesarArchivoTextoCSV(archivo);
                    }

                    if (!puntosExtraidos || puntosExtraidos.length === 0) {
                        let archivoAProcesar = archivo;

                        // Preprocesar fotos a escala de grises / alto contraste tipo escáner antes del envío a Gemini
                        if (esImagen) {
                            console.log(`📷 [IMPORTER_PREPROC]: Binarizando imagen "${archivo.name}" a escala de grises...`);
                            try {
                                const blobOptimizada = await optimizarImagenParaGemini(archivo, {
                                    maxDimension: 1024,
                                    contraste: 1.4
                                });
                                archivoAProcesar = new File([blobOptimizada], archivo.name, { type: "image/jpeg" });
                                console.log(`✅ [IMPORTER_PREPROC_OK]: Imagen optimizada. Tamaño: ${(archivoAProcesar.size / 1024).toFixed(1)} KB`);
                            } catch (errPreproc) {
                                console.warn(`⚠️ [IMPORTER_PREPROC_WARN]: Falló preprocesamiento visual. Enviando original:`, errPreproc);
                            }
                        }

                        puntosExtraidos = await procesarImagenConGemini(archivoAProcesar);
                    }

                    if (Array.isArray(puntosExtraidos) && puntosExtraidos.length > 0) {
                        puntosExtraidos.forEach((p) => paradasNuevasLote.push(p));
                    }
                } catch (errArchivo) {
                    console.error(`❌ Error procesando archivo "${archivo.name}":`, errArchivo);
                }
            }

            if (paradasNuevasLote.length === 0) {
                throw new Error("No se lograron extraer datos válidos de las fotografías seleccionadas.");
            }

            if (window.visorAnimaciones && typeof window.visorAnimaciones.actualizarProgreso === "function") {
                window.visorAnimaciones.actualizarProgreso(listaArchivos.length, listaArchivos.length, "Fusionando paradas en la Hoja de Ruta...");
            }

            const listaTotalActualizada = await fusionarYGuardarParadas(paradasNuevasLote);

            actualizarEstadoIngestionUI(`>>> ÉXITO: ${listaTotalActualizada.length} PARADA(S) EN HOJA DE RUTA`, "var(--neon-green, #00ff66)");

            if (inputArchivo) inputArchivo.value = "";
            this.limpiarLoteFotos();

            emitirHaptico([40, 30, 40]);
            dispararRefrescoUI(listaTotalActualizada, callbackRefresco);

            notificarResultadoImportacion("PROCESO DE IA COMPLETADO", `Se extrajeron ${paradasNuevasLote.length} datos. Total en ruta: ${listaTotalActualizada.length}`);

        } catch (error) {
            console.error(">>> [IMPORTADOR_FAIL]: Error en importación acumulativa:", error);
            actualizarEstadoIngestionUI(`>>> ERROR: ${error.message}`, "#ff3366");
            notificarResultadoImportacion("ERROR AGREGANDO PARADAS", error.message, true);
        } finally {
            this.isProcessing = false;
            this.toggleEstadoBotonesUI(false);
            if (window.visorAnimaciones && typeof window.visorAnimaciones.ocultarModal === "function") {
                window.visorAnimaciones.ocultarModal();
            }
        }
    }
}

// BINDINGS AL OBJETO GLOBAL WINDOW
const importadorMensajero = new ImportadorMasivoMensajero();

if (typeof window !== "undefined") {
    console.log(">>> [IMPORTER_BINDINGS]: Exponiendo funciones del importador acumulativo al objeto window global.");
    window.cargarRutaDesdeTextoOEnlace = cargarRutaDesdeTextoOEnlace;
    window.parsearTextoPlanoWhatsApp = parsearTextoPlanoWhatsApp;
    window.parsearPayloadODocumento = parsearPayloadODocumento;
    window.ImportadorMasivoMensajero = importadorMensajero;
    window.ejecutarProcesamientoIaCloud = (cb) => importadorMensajero.ejecutarImportacionArchivo(cb, true);
    window.ejecutarProcesamientoLocalSinIa = (cb) => importadorMensajero.ejecutarImportacionArchivoLocal(cb);
    window.limpiarLoteFotos = () => importadorMensajero.limpiarLoteFotos();
    window.obtenerLoteFotosActual = () => loteFotosAcumuladas;
}