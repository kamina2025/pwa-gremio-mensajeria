/**
 * PROTOCOLO MACONDO - EVIDENCIA FOTOGRÁFICA (CÁMARA EN VIVO + ARCHIVO)
 * Reutilizable para RECOGIDA_ORIGEN y ENTREGA_DESTINO con WebTorrent + SHA-256.
 * Ubicación: pwa-mensajero/modulos/rutas/evidencias-recogida-ui.js
 */

function escaparHTMLSeguro(txt) {
    return String(txt ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function obtenerKeyFotoRecogida(contratoId) {
    const idLimpio = String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
    return idLimpio ? `MACONDO_FOTO_RECOGIDA_${idLimpio}` : "";
}

function leerEvidenciaRecogidaGuardada(contratoId) {
    const key = obtenerKeyFotoRecogida(contratoId);
    if (!key) return null;
    try {
        const data = JSON.parse(localStorage.getItem(key) || "null");
        return data?.sha256 || data?.hashSha256 ? data : null;
    } catch {
        return null;
    }
}

function guardarEvidenciaRecogidaLocal(contratoId, evidencia) {
    const key = obtenerKeyFotoRecogida(contratoId);
    if (!key || !evidencia) return;
    try {
        localStorage.setItem(key, JSON.stringify(evidencia));
    } catch {
        /* ignorar si se excede la cuota */
    }
}

export function obtenerAvisosSeguridadRecogida(contrato = {}) {
    const subModalidad = String(contrato.subModalidad || contrato.modalidad || "ENVIO_DIRECTO").toUpperCase();
    const avisosBase = [
        "Verifica que el empaque esté sellado (sin rasgaduras, humedad ni cintas rotas).",
        "Toma la foto con buena luz: el paquete completo debe ser visible.",
        "Evita enfocar rostros, cédulas, tarjetas bancarias o el interior de viviendas."
    ];

    if (subModalidad === "SHOPPER" || contrato.shopper?.habilitado) {
        return [
            "Acomoda todos los artículos para que sean visibles en una sola toma.",
            "Incluye la tirilla o factura de compra (fecha y monto legibles).",
            ...avisosBase
        ];
    }

    if (subModalidad === "NEGOCIO_ALIADO" || subModalidad === "BODEGA") {
        return [
            "Incluye el sello de seguridad o etiqueta del lote/bultos.",
            "Si ya existe un daño previo en la caja, fotografíalo antes de aceptar custodia.",
            ...avisosBase
        ];
    }

    return [
        "Si son varios artículos sueltos, tómalos juntos antes de sellar el empaque.",
        "Si es frágil o presenta daño previo, deja evidencia clara antes de salir.",
        ...avisosBase
    ];
}

/**
 * Comprime la foto en canvas (<= 1024px, JPEG 0.78), calcula SHA-256
 * y genera el magnetURI vía WebTorrent sin guardar Base64 en Firebase.
 */
export async function sellarEvidenciaP2P(fileFoto, contratoId, etapa = "RECOGIDA_ORIGEN") {
    if (!fileFoto) throw new Error("Debes capturar o subir la fotografía de evidencia.");

    const blobOptimizado = await comprimirImagenABlob(fileFoto, 1024, 0.78);
    const sufijo = etapa === "ENTREGA_DESTINO" ? "entrega" : "recogida";
    const fileOptimizado = new File([blobOptimizado], `${contratoId}-${sufijo}.jpg`, {
        type: "image/jpeg"
    });

    if (window.MacondoP2PEvidencia?.sellarYCompartirEvidenciaFoto) {
        const res = await window.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(fileOptimizado, {
            contratoId,
            etapa
        });
        const hash = res.sha256 || "";
        return {
            ok: true,
            magnetURI: res.magnetURI || "",
            infoHash: res.infoHash || "",
            sha256: hash,
            hashSha256: hash,
            capturadaMs: Date.now(),
            ts: res.ts || Date.now(),
            etapa
        };
    }

    const buffer = await blobOptimizado.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase();

    return {
        ok: true,
        magnetURI: "",
        infoHash: "",
        sha256: hex,
        hashSha256: `SHA256:${hex}`,
        capturadaMs: Date.now(),
        ts: Date.now(),
        etapa
    };
}

export function sellarEvidenciaRecogidaP2P(fileFoto, contratoId) {
    return sellarEvidenciaP2P(fileFoto, contratoId, "RECOGIDA_ORIGEN");
}

/**
 * Abre un modal con soporte para:
 *  1) Tomar fotografía directamente con la cámara en vivo (getUserMedia + canvas)
 *  2) Subir archivo desde galería/explorador
 */
export function abrirModalCamaraOArchivo({
    titulo = "📸 Fotografía de Evidencia",
    descripcion = "Toma una foto con la cámara o sube un archivo.",
    avisos = [],
    textoConfirmar = "Enviar y Continuar"
} = {}) {
    return new Promise((resolve) => {
        document.getElementById("modal-foto-recogida-p2p")?.remove();

        let streamActivo = null;
        let fileSeleccionado = null;

        const detenerCamara = () => {
            if (streamActivo) {
                streamActivo.getTracks().forEach((t) => {
                    try { t.stop(); } catch { /* ignorar */ }
                });
                streamActivo = null;
            }
        };

        const listaAvisosHtml = avisos.length
            ? `<ul style="margin:0 0 10px 16px;padding:0;font-size:0.74rem;color:#ffe699;line-height:1.35;">
                 ${avisos.map((a) => `<li style="margin-bottom:3px;">${escaparHTMLSeguro(a)}</li>`).join("")}
               </ul>`
            : "";

        const modal = document.createElement("div");
        modal.id = "modal-foto-recogida-p2p";
        modal.style.cssText =
            "position:fixed;inset:0;z-index:100110;background:rgba(4,6,12,0.92);" +
            "display:flex;align-items:center;justify-content:center;padding:14px;";

        modal.innerHTML = `
            <div style="width:min(95vw,440px);background:#0f0914;border:1.5px solid #ffaa00;border-radius:10px;padding:16px;color:#fff;font-family:monospace;max-height:92vh;overflow:auto;">
                <h3 style="margin:0 0 6px 0;color:#ffaa00;font-size:0.96rem;">${escaparHTMLSeguro(titulo)}</h3>
                <p style="margin:0 0 8px 0;font-size:0.76rem;color:#ccc;line-height:1.4;">${escaparHTMLSeguro(descripcion)}</p>
                ${listaAvisosHtml}

                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
                    <button type="button" id="btn-abrir-camara-viva" style="border:1px solid #00e5ff;color:#00e5ff;background:rgba(0,229,255,0.08);border-radius:6px;min-height:40px;cursor:pointer;font-weight:bold;">📷 Usar Cámara</button>
                    <label for="inp-foto-recogida-obligatoria" style="display:flex;align-items:center;justify-content:center;border:1px solid #aaa;color:#fff;background:rgba(255,255,255,0.06);border-radius:6px;min-height:40px;cursor:pointer;font-weight:bold;">📁 Subir Archivo</label>
                </div>

                <input type="file" id="inp-foto-recogida-obligatoria" accept="image/*" style="display:none;" />

                <div id="zona-camara-viva" style="display:none;margin-bottom:10px;">
                    <video id="video-camara-evidencia" autoplay playsinline muted style="width:100%;max-height:260px;object-fit:cover;border-radius:8px;border:1px solid #00e5ff;background:#000;"></video>
                    <button type="button" id="btn-capturar-frame-camara" style="width:100%;margin-top:8px;border:none;background:#00e5ff;color:#000;border-radius:6px;min-height:42px;cursor:pointer;font-weight:bold;">📸 Capturar Foto</button>
                </div>

                <div id="zona-preview-evidencia" style="display:none;margin-bottom:10px;text-align:center;">
                    <img id="img-preview-evidencia" alt="Vista previa" style="width:100%;max-height:240px;object-fit:contain;border-radius:8px;border:1px solid #00ff66;background:#000;" />
                    <button type="button" id="btn-repetir-foto" style="margin-top:6px;background:transparent;border:1px dashed #ffaa00;color:#ffaa00;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:0.75rem;">🔄 Tomar / Elegir otra</button>
                </div>

                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <button type="button" id="btn-cancelar-foto-recogida" style="border:1px solid #ff3366;color:#ff3366;background:transparent;border-radius:6px;min-height:42px;cursor:pointer;font-weight:bold;">Cancelar</button>
                    <button type="button" id="btn-confirmar-foto-recogida" style="border:1px solid #00ff66;background:#00ff66;color:#000;border-radius:6px;min-height:42px;cursor:pointer;font-weight:bold;">${escaparHTMLSeguro(textoConfirmar)}</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        const inp = modal.querySelector("#inp-foto-recogida-obligatoria");
        const zonaCamara = modal.querySelector("#zona-camara-viva");
        const videoEl = modal.querySelector("#video-camara-evidencia");
        const zonaPreview = modal.querySelector("#zona-preview-evidencia");
        const imgPreview = modal.querySelector("#img-preview-evidencia");

        const mostrarPreview = (file) => {
            fileSeleccionado = file;
            const objUrl = URL.createObjectURL(file);
            imgPreview.onload = () => URL.revokeObjectURL(objUrl);
            imgPreview.src = objUrl;
            zonaCamara.style.display = "none";
            zonaPreview.style.display = "block";
            detenerCamara();
        };

        modal.querySelector("#btn-abrir-camara-viva").onclick = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
        alert("Este navegador no permite abrir la cámara en vivo. Usa 'Subir Archivo'.");
        return;
    }
    try {
        detenerCamara();

        // Liberar la cámara si el escáner del mapa la mantiene activa
        const videoEscaner = document.getElementById("video-preview-escanner");
        if (videoEscaner?.srcObject?.getTracks) {
            videoEscaner.srcObject.getTracks().forEach((t) => {
                try { t.stop(); } catch { /* ignorar */ }
            });
            videoEscaner.srcObject = null;
        }

        streamActivo = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false
        });
        videoEl.srcObject = streamActivo;
        zonaPreview.style.display = "none";
        zonaCamara.style.display = "block";
    } catch (err) {
        console.warn(
            `⚠️ [CAMARA_EVIDENCIA]: ${err?.name || "Error"} - ${err?.message || err}`
        );
        alert(
            `No se pudo acceder a la cámara (${err?.name || "sin permiso"}). Verifica permisos o usa 'Subir Archivo'.`
        );
    }
};
        modal.querySelector("#btn-capturar-frame-camara").onclick = () => {
            if (!videoEl.videoWidth || !videoEl.videoHeight) return;
            const canvas = document.createElement("canvas");
            canvas.width = videoEl.videoWidth;
            canvas.height = videoEl.videoHeight;
            canvas.getContext("2d").drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
                (blob) => {
                    if (!blob) return;
                    const fotoFile = new File([blob], `evidencia-${Date.now()}.jpg`, { type: "image/jpeg" });
                    mostrarPreview(fotoFile);
                },
                "image/jpeg",
                0.85
            );
        };

        inp.onchange = () => {
            const file = inp.files?.[0];
            if (file) mostrarPreview(file);
        };

        modal.querySelector("#btn-repetir-foto").onclick = () => {
            fileSeleccionado = null;
            inp.value = "";
            zonaPreview.style.display = "none";
            modal.querySelector("#btn-abrir-camara-viva").click();
        };

        modal.querySelector("#btn-cancelar-foto-recogida").onclick = () => {
            detenerCamara();
            modal.remove();
            resolve(null);
        };

        modal.querySelector("#btn-confirmar-foto-recogida").onclick = () => {
            if (!fileSeleccionado) {
                alert("Debes tomar una foto con la cámara o subir un archivo antes de continuar.");
                return;
            }
            detenerCamara();
            modal.remove();
            resolve(fileSeleccionado);
        };
    });
}

export function solicitarEvidenciaRecogidaConAvisos(contrato = {}) {
    return abrirModalCamaraOArchivo({
        titulo: "📸 Fotografía de Recogida Obligatoria",
        descripcion:
            "Antes de pasar a Traslado, toma la foto del paquete o sube un archivo. Se generará el enlace magnet P2P y se enviará al Remitente y al Destinatario.",
        avisos: obtenerAvisosSeguridadRecogida(contrato),
        textoConfirmar: "Enviar y Continuar"
    });
}

export async function asegurarEvidenciaRecogidaYDifundir(pedido = {}, contratoId = "") {
    const idLimpio = String(contratoId || pedido?.contratoId || pedido?.id || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "");

    const evidenciaMemoria =
        pedido?.evidenciaRecogida?.sha256 || pedido?.evidenciaRecogida?.hashSha256
            ? pedido.evidenciaRecogida
            : null;
    const evidenciaGuardada = evidenciaMemoria || leerEvidenciaRecogidaGuardada(idLimpio);

    if (evidenciaGuardada) {
        if (pedido && typeof pedido === "object" && !pedido.evidenciaRecogida) {
            pedido.evidenciaRecogida = evidenciaGuardada;
        }
        return true;
    }

    const fileFoto = await solicitarEvidenciaRecogidaConAvisos(pedido);
    if (!fileFoto) {
        console.warn("⛔ [EVIDENCIA_RECOGIDA]: Avance a traslado bloqueado (sin fotografía).");
        return false;
    }

    const evidencia = await sellarEvidenciaP2P(fileFoto, idLimpio, "RECOGIDA_ORIGEN");
    const registroEvidencia = {
        sha256: evidencia.sha256,
        hashSha256: evidencia.hashSha256,
        magnetURI: evidencia.magnetURI,
        infoHash: evidencia.infoHash,
        ts: evidencia.ts,
        etapa: evidencia.etapa
    };

    if (pedido && typeof pedido === "object") {
        pedido.evidenciaRecogida = registroEvidencia;
    }
    guardarEvidenciaRecogidaLocal(idLimpio, registroEvidencia);

    if (typeof window.MacondoP2PChatUI?.difundirEvidenciaATodos === "function") {
        window.MacondoP2PChatUI.difundirEvidenciaATodos(
            idLimpio,
            `📸 Evidencia de recogida verificada en origen (${idLimpio}).`,
            evidencia
        );
    }

    return true;
}

function comprimirImagenABlob(file, maxDim = 1024, calidad = 0.78) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
                const ratio = Math.min(maxDim / width, maxDim / height);
                width = Math.round(width * ratio);
                height = Math.round(height * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            canvas.getContext("2d").drawImage(img, 0, 0, width, height);
            canvas.toBlob(
                (blob) => (blob ? resolve(blob) : reject(new Error("No se pudo comprimir la foto"))),
                "image/jpeg",
                calidad
            );
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("Imagen inválida"));
        };
        img.src = url;
    });
}