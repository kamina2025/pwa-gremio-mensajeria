/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: PARSER MULTIMODAL DE ARCHIVOS Y BASE DE DATOS LOCAL
 * Ubicación: pwa-mensajero/modulos/procesamiento-datos/base-de-datos.js
 * Arquitectura: Async Local-First (Modo 3 Sin IA) / PDF.js Vectorial + OCR Fallback / Tesseract WASM / SheetJS
 */

import { procesarTextoHeuristico } from "./heuristico.js";

function preprocesarImagenCanvas(archivoImagen) {
    return new Promise((resolve) => {
        if (archivoImagen instanceof HTMLCanvasElement) {
            archivoImagen.toBlob((blob) => resolve(blob || archivoImagen), "image/jpeg", 0.9);
            return;
        }

        const img = new Image();
        const url = URL.createObjectURL(archivoImagen);

        img.onload = () => {
            URL.revokeObjectURL(url);
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            canvas.width = img.width;
            canvas.height = img.height;

            ctx.drawImage(img, 0, 0);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const data = imgData.data;

            for (let i = 0; i < data.length; i += 4) {
                const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
                const v = avg > 135 ? 255 : 0;
                data[i] = v;
                data[i + 1] = v;
                data[i + 2] = v;
            }

            ctx.putImageData(imgData, 0, 0);
            canvas.toBlob((blob) => resolve(blob || archivoImagen), "image/jpeg", 0.9);
        };

        img.onerror = () => {
            URL.revokeObjectURL(url);
            resolve(archivoImagen);
        };

        img.src = url;
    });
}

/**
 * Crea un worker de Tesseract compatible con v4 y v5+ configurado en español.
 */
async function crearWorkerTesseractEspanol() {
    if (typeof Tesseract === "undefined") {
        throw new Error("La librería de OCR Local (Tesseract.js) no está disponible en el ámbito global.");
    }

    const worker = await Tesseract.createWorker("spa");
    // Retrocompatibilidad con Tesseract.js v4 si createWorker ignoró el parámetro
    if (typeof worker.loadLanguage === "function" && typeof worker.initialize === "function") {
        await worker.loadLanguage("spa");
        await worker.initialize("spa");
    }
    return worker;
}

/**
 * Reconocimiento óptico de caracteres (OCR) local mediante Tesseract WASM.
 * Permite recibir un worker externo para reutilizarlo en documentos multipágina.
 */
async function convertirImagenATextoLocal(archivoImagen, workerExterno = null) {
    const nombreArchivo = archivoImagen.name || "imagen_canvas";
    console.log(`>>> [OCR_LOCAL_INIT]: Preprocesando imagen -> ${nombreArchivo}`);

    let worker = workerExterno;
    const debeCerrarWorker = !workerExterno;

    try {
        const imagenBinarizada = await preprocesarImagenCanvas(archivoImagen);
        if (!worker) {
            worker = await crearWorkerTesseractEspanol();
        }

        const result = await worker.recognize(imagenBinarizada);
        console.log(">>> [OCR_LOCAL_SUCCESS]: Texto extraído ópticamente.");
        return result.data && result.data.text ? result.data.text : "";
    } catch (err) {
        console.error(">>> [OCR_LOCAL_FAIL]: Error durante la ejecución de Tesseract WASM:", err);
        return "";
    } finally {
        if (debeCerrarWorker && worker && typeof worker.terminate === "function") {
            await worker.terminate();
        }
    }
}

/**
 * Renderiza páginas de PDF en Canvas reutilizando un único worker Tesseract para evitar fugas de memoria.
 */
async function realizarOcrEnPaginasPdf(pdfDoc) {
    console.log("⚠️ [PROCESADOR_BD_PDF_OCR]: Texto vectorial insuficiente. Activando renderizado Canvas y OCR WASM...");
    let textoOcrTotal = "";
    let workerCompartido = null;

    try {
        workerCompartido = await crearWorkerTesseractEspanol();

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
            const page = await pdfDoc.getPage(pageNum);
            const viewport = page.getViewport({ scale: 1.8 });

            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            canvas.width = viewport.width;
            canvas.height = viewport.height;

            await page.render({ canvasContext: ctx, viewport: viewport }).promise;
            console.log(`📸 [PROCESADOR_BD_PDF_OCR]: Página ${pageNum}/${pdfDoc.numPages} renderizada (${canvas.width}x${canvas.height}).`);

            const textoPagina = await convertirImagenATextoLocal(canvas, workerCompartido);
            textoOcrTotal += textoPagina + "\n";
        }
    } finally {
        if (workerCompartido && typeof workerCompartido.terminate === "function") {
            await workerCompartido.terminate();
        }
    }

    return textoOcrTotal;
}

export async function convertirPdfATextoLocal(archivoPdf) {
    const pdfLib = window.pdfjsLib || window["pdfjs-dist/build/pdf"];
    if (!pdfLib) {
        throw new Error("La librería PDF.js no está disponible en el ámbito global para procesar PDFs sin IA.");
    }

    const nombreArchivo = archivoPdf.name || "documento.pdf";
    console.log(`>>> [PROCESADOR_BD_PDF]: Leyendo buffer binario de PDF -> ${nombreArchivo}`);

    let arrayBuffer = archivoPdf;
    if (archivoPdf instanceof File || archivoPdf instanceof Blob) {
        arrayBuffer = await archivoPdf.arrayBuffer();
    }

    let pdfDoc = null;
    try {
        pdfDoc = await pdfLib.getDocument({ data: arrayBuffer }).promise;
    } catch (pdfErr) {
        console.warn("⚠️ [PROCESADOR_BD_PDF_WARN]: Reintentando apertura defensiva...", pdfErr);
        pdfDoc = await pdfLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
    }

    let textoCompleto = "";
    console.log(`>>> [PROCESADOR_BD_PDF]: Páginas detectadas -> ${pdfDoc.numPages}`);

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();

        let lastY = null;
        let pageText = "";

        textContent.items.forEach((item) => {
            if (!item || typeof item.str !== "string") return;

            const str = item.str;
            const currentY = item.transform && item.transform.length >= 6 ? item.transform[5] : null;

            if (currentY !== null && lastY !== null && Math.abs(currentY - lastY) > 4) {
                pageText += "\n";
            } else if (pageText.length > 0 && !pageText.endsWith("\n") && !pageText.endsWith(" ")) {
                pageText += " ";
            }

            pageText += str;
            if (currentY !== null) lastY = currentY;
        });

        if (pageText.trim().length === 0 && textContent.items.length > 0) {
            pageText = textContent.items.map((it) => it.str || "").join(" ");
        }

        textoCompleto += pageText + "\n";
    }

    if (textoCompleto.trim().length < 20) {
        console.warn(`⚠️ [PROCESADOR_BD_PDF_WARN]: Extracción vectorial incompleta (${textoCompleto.trim().length} caracteres). Ejecutando Fallback a OCR...`);
        textoCompleto = await realizarOcrEnPaginasPdf(pdfDoc);
    }

    console.log(`>>> [PROCESADOR_BD_PDF_SUCCESS]: ${textoCompleto.trim().length} caracteres extraídos del PDF.`);
    return textoCompleto;
}

function procesarWorkbookExcel(arrayBuffer) {
    if (typeof XLSX === "undefined") {
        throw new Error("La librería SheetJS (XLSX) no está disponible en el ámbito global.");
    }

    const workbook = XLSX.read(arrayBuffer, { type: "array" });
    const primeraHojaNombre = workbook.SheetNames[0];
    const hoja = workbook.Sheets[primeraHojaNombre];

    const filasJson = XLSX.utils.sheet_to_json(hoja, { defval: "" });
    console.log(`>>> [PROCESADOR_BD_XLSX]: ${filasJson.length} fila(s) extraída(s) desde la hoja de cálculo.`);

    if (filasJson.length === 0) return [];

    const paradasExtraidas = [];

    filasJson.forEach((fila, idx) => {
        const filaLimpia = {};
        Object.keys(fila).forEach((key) => {
            const keyNorm = key.toString().trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            filaLimpia[keyNorm] = String(fila[key] || "").trim();
        });

        const ssc = filaLimpia.ssc || filaLimpia.scc || filaLimpia["ssc_no"] || filaLimpia.id || `PNT-${idx + 1}`;
        const nombre = filaLimpia.nombre || filaLimpia.destinatario || filaLimpia.afiliado || filaLimpia.cliente || filaLimpia.usuario || "";
        const direccion = filaLimpia.direccion || filaLimpia["direccion_entrega"] || filaLimpia.dir || "";
        const telefono = filaLimpia.telefono || filaLimpia.tel || filaLimpia.celular || "";
        const origen = filaLimpia.origen || filaLimpia.punto || "Cafam Tequendama";
        const cuota = filaLimpia.cuota || filaLimpia["cuota_moderadora"] || filaLimpia.copago || "$0";

        const lat = parseFloat(filaLimpia.lat || filaLimpia.latitud || 0);
        const lng = parseFloat(filaLimpia.lng || filaLimpia.longitud || 0);

        if (nombre || direccion || telefono) {
            paradasExtraidas.push({
                id: ssc,
                ssc: ssc,
                scc: ssc,
                orden: idx + 1,
                secuencia: idx + 1,
                destinatario: nombre || `Cliente ${idx + 1}`,
                cliente: nombre || `Cliente ${idx + 1}`,
                direccion: direccion || "Dirección no especificada",
                dir: direccion || "Dirección no especificada",
                telefono: telefono || "3000000000",
                puntoOrigen: origen,
                cuotaModeradora: cuota,
                lat: !isNaN(lat) && lat !== 0 ? lat : null,
                lng: !isNaN(lng) && lng !== 0 ? lng : null,
                estado: "ASIGNADO",
                status: "asignado"
            });
        }
    });

    if (paradasExtraidas.length === 0) {
        console.log(">>> [PROCESADOR_BD_XLSX_FALLBACK]: No se hallaron cabeceras estándar. Procesando como texto tabulado...");
        const textoTabular = XLSX.utils.sheet_to_txt(hoja);
        return procesarTextoHeuristico(textoTabular);
    }

    return paradasExtraidas;
}

export async function procesarArchivoTextoCSV(archivo) {
    if (!archivo) return [];

    console.log(`>>> [PROCESADOR_BD]: Leyendo contenido de archivo -> ${archivo.name} (${archivo.type})`);

    try {
        let paradas = [];
        const nombreLower = (archivo.name || "").toLowerCase();

        const esExcelBinario =
            nombreLower.endsWith(".xlsx") ||
            nombreLower.endsWith(".xls") ||
            archivo.type.includes("spreadsheetml") ||
            archivo.type.includes("excel");

        const esCsv = nombreLower.endsWith(".csv") || archivo.type === "text/csv";
        const esHojaCalculoOCsv = esExcelBinario || esCsv;
        const esPdf = nombreLower.endsWith(".pdf") || archivo.type === "application/pdf";
        const esImagen = archivo.type.startsWith("image/");

        if (esHojaCalculoOCsv && typeof XLSX !== "undefined") {
            console.log(">>> [PROCESADOR_BD_XLSX]: Invocando parser SheetJS (XLSX/CSV)...");
            const buffer = await archivo.arrayBuffer();
            paradas = procesarWorkbookExcel(buffer);
        } else if (esExcelBinario && typeof XLSX === "undefined") {
            throw new Error("SheetJS (XLSX) no está cargado; no se puede leer un archivo binario .xlsx/.xls como texto plano.");
        } else if (esPdf) {
            console.log(">>> [PROCESADOR_BD_PDF]: PDF detectado en MODO 3. Decodificando con PDF.js local...");
            const textoPdf = await convertirPdfATextoLocal(archivo);
            paradas = procesarTextoHeuristico(textoPdf);
        } else if (esImagen) {
            console.log(">>> [PROCESADOR_BD_IMG]: Fotografía detectada en MODO 3. Ejecutando OCR WASM local...");
            const textoExtraido = await convertirImagenATextoLocal(archivo);
            paradas = procesarTextoHeuristico(textoExtraido);
        } else {
            console.log(">>> [PROCESADOR_BD_TXT]: Leyendo archivo de texto plano...");
            const textoBruto = await archivo.text();

            if (textoBruto.includes("%PDF-") || textoBruto.includes("/Root")) {
                console.warn(">>> [PROCESADOR_BD_WARN]: Firma PDF binaria detectada en lectura plana. Redirigiendo a parser PDF...");
                const textoPdf = await convertirPdfATextoLocal(archivo);
                paradas = procesarTextoHeuristico(textoPdf);
            } else {
                paradas = procesarTextoHeuristico(textoBruto);
            }
        }

        console.log(`>>> [PROCESADOR_BD_SUCCESS]: ${paradas.length} registro(s) procesado(s) exitosamente desde ${archivo.name}.`);
        return paradas;
    } catch (error) {
        console.error(">>> [PROCESADOR_BD_FAIL]: Error crítico al procesar archivo de datos:", error);
        throw error;
    }
}

const NOMBRE_DB = "PWA_Gremio_Mensajeria_DB";
const VERSION_DB = 2;

export function obtenerDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(NOMBRE_DB, VERSION_DB);

        request.onupgradeneeded = (event) => {
            const db = event.target.result;

            if (!db.objectStoreNames.contains("planillas")) {
                db.createObjectStore("planillas", { keyPath: "id", autoIncrement: true });
            }

            if (!db.objectStoreNames.contains("rutas")) {
                db.createObjectStore("rutas", { keyPath: "id" });
            }

            if (!db.objectStoreNames.contains("perfil_conductor")) {
                db.createObjectStore("perfil_conductor", { keyPath: "id" });
            }
        };

        request.onsuccess = (event) => resolve(event.target.result);

        request.onerror = (event) => {
            console.error("❌ [IndexedDB]: Error abriendo la base de datos:", event.target.error);
            reject(event.target.error);
        };
    });
}

if (typeof window !== "undefined") {
    window.convertirPdfATextoLocal = convertirPdfATextoLocal;
    window.procesarArchivoTextoCSV = procesarArchivoTextoCSV;
    window.obtenerDB = obtenerDB;
}