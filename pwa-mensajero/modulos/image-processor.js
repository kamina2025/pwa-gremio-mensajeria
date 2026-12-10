/**
 * PREPROCESADOR DE IMÁGENES PARA CAPTURA Y OCR EN GEMINI
 * Ubicación: pwa-mensajero/modulos/image-processor.js
 */

/**
 * Convierte una foto capturada por la cámara a formato de "Escáner" (escala de grises, alto contraste)
 * y ajusta la resolución preservando la legibilidad de tirillas verticales.
 *
 * @param {HTMLImageElement | Blob | File | string} fuenteImagen
 * @param {Object} opciones
 * @param {number} [opciones.maxDimension=1536] Resolución máxima del lado mayor
 * @param {number} [opciones.contraste=1.35] Factor de contraste (1.2 a 1.5 recomendado)
 * @param {number} [opciones.calidad=0.85] Calidad de compresión JPEG (0.1 a 1.0)
 * @returns {Promise<Blob>} Imagen optimizada en formato JPEG comprimido.
 */
export async function optimizarImagenParaGemini(fuenteImagen, opciones = {}) {
    const {
        maxDimension = 1536,
        contraste = 1.35,
        calidad = 0.85
    } = opciones;

    console.log(">>> [IMG_PROC_INIT]: Iniciando preprocesamiento de imagen para Gemini...");

    const img = await cargarImagenHtml(fuenteImagen);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    if (!ctx) {
        throw new Error("No se pudo inicializar el contexto Canvas 2D para preprocesar la imagen.");
    }

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (!width || !height) {
        throw new Error("La imagen cargada tiene dimensiones inválidas (0x0).");
    }

    // Protección para tirillas térmicas verticales alargadas (evita que el ancho quede ilegible)
    const esTirillaVertical = height / width > 2.2;
    const limiteEfectivo = esTirillaVertical ? Math.max(maxDimension, 1600) : maxDimension;

    if (width > limiteEfectivo || height > limiteEfectivo) {
        if (width > height) {
            height = Math.round((height * limiteEfectivo) / width);
            width = limiteEfectivo;
        } else {
            width = Math.round((width * limiteEfectivo) / height);
            height = limiteEfectivo;
        }
    }

    canvas.width = width;
    canvas.height = height;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);

    // Aplicar transformación a escala de grises y ajuste de contraste (Efecto Escáner)
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    for (let i = 0; i < data.length; i += 4) {
        // Luminancia relativa (ITU-R BT.601)
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];

        // Ajuste de contraste lineal acotado a [0, 255]
        const grayContrasted = Math.min(255, Math.max(0, (gray - 128) * contraste + 128));

        data[i] = grayContrasted;
        data[i + 1] = grayContrasted;
        data[i + 2] = grayContrasted;
    }

    ctx.putImageData(imgData, 0, 0);
    console.log(`>>> [IMG_PROC_OK]: Imagen optimizada. Dimensiones: ${width}x${height}px.`);

    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                // Liberar memoria del buffer gráfico inmediatamente
                canvas.width = 0;
                canvas.height = 0;

                if (!blob) {
                    reject(new Error("Fallo al codificar el canvas preprocesado a JPEG."));
                    return;
                }
                resolve(blob);
            },
            "image/jpeg",
            calidad
        );
    });
}

function cargarImagenHtml(fuente) {
    return new Promise((resolve, reject) => {
        if (!fuente) {
            reject(new Error("Fuente de imagen nula o indefinida."));
            return;
        }

        if (fuente instanceof HTMLImageElement) {
            if (fuente.complete && fuente.naturalWidth > 0) {
                resolve(fuente);
            } else {
                fuente.onload = () => resolve(fuente);
                fuente.onerror = (e) => reject(e);
            }
            return;
        }

        const img = new Image();
        const esBlob = fuente instanceof Blob;
        const objectUrl = esBlob ? URL.createObjectURL(fuente) : null;

        img.onload = () => {
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            resolve(img);
        };

        img.onerror = (e) => {
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            reject(e);
        };

        img.src = objectUrl || fuente;
    });
}