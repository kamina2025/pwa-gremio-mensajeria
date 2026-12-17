/**
 * ECOSISTEMA MACONDO P2P - MODAL DE FIRMA PRESENCIAL POR QR (GENERADOR + CÁMARA HD)
 * Ubicación: shared/carne-ui/qr-scanner-modal.js
 */

import { escapeHTML } from "./carne-config-sanitizador.js";
import { generarQRSVG } from "./qr-svg-generator.js";

let streamQRModal = null;
let rafQRModal = null;
let timerExpiracionQR = null;
let sesionModalToken = 0;

function copiarTextoResiliente(texto) {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
        return navigator.clipboard.writeText(texto);
    }
    return new Promise((resolve, reject) => {
        const ta = document.createElement("textarea");
        ta.value = texto;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) resolve();
        else reject(new Error("No se pudo copiar al portapapeles"));
    });
}

export function cerrarModalActoQRMacondo() {
    sesionModalToken++;
    if (rafQRModal !== null) {
        cancelAnimationFrame(rafQRModal);
        rafQRModal = null;
    }
    if (timerExpiracionQR !== null) {
        clearInterval(timerExpiracionQR);
        timerExpiracionQR = null;
    }
    if (streamQRModal) {
        streamQRModal.getTracks().forEach((t) => t.stop());
        streamQRModal = null;
    }
    document.getElementById("mcn-qr-modal-overlay")?.remove();
}

export async function abrirModalActoQRMacondo(
    modoInicial = "GENERAR",
    tipoActo = "HUMANIDAD_VIVA",
    meta = {},
    onActoCompletado = null
) {
    cerrarModalActoQRMacondo();
    const tokenSesion = ++sesionModalToken;
    const tituloSeguro = escapeHTML(meta?.titulo || "Jornada Comunitaria Macondo");

    const overlay = document.createElement("div");
    overlay.id = "mcn-qr-modal-overlay";
    overlay.className = "mcn-qr-overlay";
    overlay.innerHTML = `
        <div class="mcn-qr-modal" role="dialog" aria-modal="true" aria-label="Acto de firma presencial por QR">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.14); padding-bottom:10px; margin-bottom:12px;">
                <strong style="color:#00e5ff; font-size:0.95rem;">🔐 ACTO DE FIRMA PRESENCIAL POR QR</strong>
                <button type="button" id="mcn-qr-btn-cerrar" aria-label="Cerrar" style="background:transparent; border:none; color:#ff3366; font-size:1.5rem; cursor:pointer; min-width:40px; min-height:40px;">&times;</button>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:12px;">
                <button type="button" id="mcn-qr-tab-generar" class="mcn-btn mcn-btn-primario" style="min-height:38px; font-size:0.8rem;">📱 Mostrar mi QR</button>
                <button type="button" id="mcn-qr-tab-escanear" class="mcn-btn mcn-btn-secundario" style="min-height:38px; font-size:0.8rem;">📷 Escanear QR</button>
            </div>

            <!-- PANEL A: GENERAR QR FIRMADO -->
            <div id="mcn-qr-vista-generar" style="display:none;">
                <label class="mcn-label" for="mcn-qr-select-acto">Selecciona el acto a firmar:</label>
                <select class="mcn-select" id="mcn-qr-select-acto" style="margin-bottom:10px;">
                    <option value="AVAL_ARBOL" ${tipoActo === "AVAL_ARBOL" || tipoActo === "HUMANIDAD_VIVA" ? "selected" : ""}>🌳💗 Aval en Árbol de Confianza + Humanidad Viva</option>
                    <option value="MINGA_VALIDACION" ${tipoActo === "MINGA_VALIDACION" ? "selected" : ""}>🌱 Verificación de Minga Comunitaria</option>
                    <option value="MITA_VALIDACION" ${tipoActo === "MITA_VALIDACION" ? "selected" : ""}>🛠️ Cierre / Verificación de Mita</option>
                </select>

                <div id="mcn-qr-box-titulo-extra" style="margin-bottom:10px; display:${tipoActo === "MINGA_VALIDACION" || tipoActo === "MITA_VALIDACION" ? "block" : "none"};">
                    <label class="mcn-label" for="mcn-qr-input-titulo">Detalle de la Minga o Mita:</label>
                    <input class="mcn-input" id="mcn-qr-input-titulo" value="${tituloSeguro}" />
                </div>

                <div id="mcn-qr-svg-container" style="text-align:center; padding:12px; background:rgba(255,255,255,0.06); border-radius:10px; margin-bottom:8px;"></div>
                <div id="mcn-qr-countdown" style="text-align:center; font-size:0.78rem; color:#fbbf24; margin-bottom:10px;"></div>

                <div style="display:flex; gap:8px;">
                    <button type="button" id="mcn-qr-btn-renovar" class="mcn-btn mcn-btn-secundario" style="flex:1; font-size:0.78rem;">🔄 Renovar QR</button>
                    <button type="button" id="mcn-qr-btn-copiar" class="mcn-btn mcn-btn-secundario" style="flex:1; font-size:0.78rem;">📋 Copiar Token</button>
                </div>
            </div>

            <!-- PANEL B: ESCANEAR QR CON CÁMARA O PEGAR TOKEN -->
            <div id="mcn-qr-vista-escanear" style="display:none;">
                <div style="position:relative; border-radius:10px; overflow:hidden;">
                    <video id="mcn-qr-video-cam" class="mcn-qr-video" playsinline muted></video>
                    <div style="position:absolute; inset:14%; border:2px dashed rgba(0,255,102,0.75); border-radius:10px; pointer-events:none;"></div>
                </div>
                <p id="mcn-qr-cam-status" style="font-size:0.8rem; color:#6ee7b7; text-align:center; margin:8px 0;">
                    ⏳ Iniciando cámara...
                </p>

                <details style="margin-top:10px; border-top:1px dashed rgba(255,255,255,0.2); padding-top:8px;">
                    <summary style="font-size:0.78rem; color:#9ca3af; cursor:pointer;">¿Sin cámara? Pegar código MCNQR1 manualmente</summary>
                    <textarea id="mcn-qr-input-manual" class="mcn-textarea" placeholder="Pega aquí el texto MCNQR1..." style="margin-top:8px; min-height:64px; font-size:16px;"></textarea>
                    <button type="button" id="mcn-qr-btn-validar-manual" class="mcn-btn mcn-btn-primario" style="margin-top:8px;">✅ Verificar Firma Manualmente</button>
                </details>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    document.getElementById("mcn-qr-btn-cerrar").onclick = cerrarModalActoQRMacondo;
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) cerrarModalActoQRMacondo();
    });

    let ultimoTokenGenerado = "";
    let reanudarLoopCamara = null;

    const renderizarQRActual = async () => {
        const op = document.getElementById("mcn-qr-select-acto").value;
        const boxExtra = document.getElementById("mcn-qr-box-titulo-extra");
        boxExtra.style.display = op === "MINGA_VALIDACION" || op === "MITA_VALIDACION" ? "block" : "none";

        const metaActual = {};
        if (op === "MINGA_VALIDACION" || op === "MITA_VALIDACION") {
            metaActual.titulo = document.getElementById("mcn-qr-input-titulo")?.value.trim() || "Jornada Comunitaria";
        }

        const contSvg = document.getElementById("mcn-qr-svg-container");
        const lblCount = document.getElementById("mcn-qr-countdown");
        if (timerExpiracionQR) {
            clearInterval(timerExpiracionQR);
            timerExpiracionQR = null;
        }

        try {
            const token = await window.MacondoIdentidad.generarPayloadQRMacondo(op, metaActual, 180);
            if (tokenSesion !== sesionModalToken) return;

            ultimoTokenGenerado = token;
            contSvg.innerHTML = generarQRSVG(ultimoTokenGenerado, 244);

            let restantes = 180;
            lblCount.textContent = `⏱️ Válido por ${restantes}s (firma criptográfica anti-duplicado)`;
            timerExpiracionQR = setInterval(() => {
                if (tokenSesion !== sesionModalToken) {
                    clearInterval(timerExpiracionQR);
                    return;
                }
                restantes--;
                if (restantes <= 0) {
                    clearInterval(timerExpiracionQR);
                    timerExpiracionQR = null;
                    lblCount.innerHTML = `⚠️ QR expirado. Presiona <strong>Renovar QR</strong>.`;
                } else {
                    lblCount.textContent = `⏱️ Válido por ${restantes}s (firma criptográfica anti-duplicado)`;
                }
            }, 1000);
        } catch (err) {
            if (tokenSesion === sesionModalToken && contSvg) {
                contSvg.innerHTML = `<p style="color:#ff3366; font-size:0.84rem;">❌ ${escapeHTML(err.message)}</p>`;
            }
        }
    };

    const iniciarCamaraQR = async () => {
        const video = document.getElementById("mcn-qr-video-cam");
        const status = document.getElementById("mcn-qr-cam-status");

        if (!navigator.mediaDevices?.getUserMedia) {
            status.textContent = "⚠️ Cámara no disponible. Usa el pegado manual abajo.";
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                    facingMode: { ideal: "environment" },
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                }
            });

            if (tokenSesion !== sesionModalToken) {
                stream.getTracks().forEach((t) => t.stop());
                return;
            }

            streamQRModal = stream;
            video.srcObject = stream;
            await video.play();

            const track = stream.getVideoTracks()[0];
            if (track && typeof track.getCapabilities === "function") {
                const caps = track.getCapabilities();
                const advanced = [];
                if (caps.focusMode?.includes("continuous")) advanced.push({ focusMode: "continuous" });
                if (caps.zoom && caps.zoom.max >= 1.4) advanced.push({ zoom: Math.min(1.4, caps.zoom.max) });
                if (advanced.length) await track.applyConstraints({ advanced }).catch(() => {});
            }

            const tieneDetector = "BarcodeDetector" in window;
            const tieneJsQR = typeof window.jsQR === "function";

            if (!tieneDetector && !tieneJsQR) {
                status.textContent = "⚠️ Sin lector óptico nativo. Copia y pega el código MCNQR1 abajo.";
                return;
            }

            const detector = tieneDetector ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;
            const canvasROI = document.createElement("canvas");
            const ctxROI = canvasROI.getContext("2d", { willReadFrequently: true });
            let frameCount = 0;

            status.textContent = "🔍 Encuadra el QR (si es monitor PC, baja un poco el brillo)...";

            const loop = async () => {
                if (!streamQRModal || tokenSesion !== sesionModalToken) return;

                if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
                    frameCount++;
                    if (frameCount % 3 === 0) {
                        const lado = Math.min(video.videoWidth, video.videoHeight);
                        const sx = Math.floor((video.videoWidth - lado) / 2);
                        const sy = Math.floor((video.videoHeight - lado) / 2);
                        const tam = Math.min(720, lado);

                        canvasROI.width = tam;
                        canvasROI.height = tam;
                        ctxROI.filter = "contrast(145%) grayscale(100%)";
                        ctxROI.drawImage(video, sx, sy, lado, lado, 0, 0, tam, tam);
                        ctxROI.filter = "none";

                        let leido = null;
                        if (detector) {
                            const codigos = await detector.detect(canvasROI).catch(() => []);
                            if (codigos.length > 0 && codigos[0].rawValue) leido = codigos[0].rawValue.trim();
                        }
                        if (!leido && tieneJsQR) {
                            const imgData = ctxROI.getImageData(0, 0, tam, tam);
                            const res = window.jsQR(imgData.data, tam, tam, { inversionAttempts: "dontInvert" });
                            if (res?.data) leido = res.data.trim();
                        }

                        if (leido) {
                            rafQRModal = null;
                            await procesarCodigoCapturado(leido);
                            return;
                        }
                    }
                }
                rafQRModal = requestAnimationFrame(loop);
            };

            reanudarLoopCamara = () => {
                if (streamQRModal && tokenSesion === sesionModalToken && rafQRModal === null) {
                    rafQRModal = requestAnimationFrame(loop);
                }
            };

            rafQRModal = requestAnimationFrame(loop);
        } catch (err) {
            status.textContent = `⚠️ Sin acceso a cámara (${err.name}). Usa el ingreso manual abajo.`;
        }
    };

    const procesarCodigoCapturado = async (codigoRaw) => {
        try {
            const res = await window.MacondoIdentidad.procesarYVerificarQRMacondo(codigoRaw);
            cerrarModalActoQRMacondo();
            alert(res.mensaje);
            if (typeof onActoCompletado === "function") onActoCompletado(res);
        } catch (err) {
            alert(`❌ ${err.message}`);
            setTimeout(() => {
                reanudarLoopCamara?.();
            }, 1500);
        }
    };

    const activarPestana = async (modo) => {
        const vGen = document.getElementById("mcn-qr-vista-generar");
        const vEsc = document.getElementById("mcn-qr-vista-escanear");
        const bGen = document.getElementById("mcn-qr-tab-generar");
        const bEsc = document.getElementById("mcn-qr-tab-escanear");

        if (modo === "GENERAR") {
            reanudarLoopCamara = null;
            if (rafQRModal) {
                cancelAnimationFrame(rafQRModal);
                rafQRModal = null;
            }
            if (streamQRModal) {
                streamQRModal.getTracks().forEach((t) => t.stop());
                streamQRModal = null;
            }
            vGen.style.display = "block";
            vEsc.style.display = "none";
            bGen.className = "mcn-btn mcn-btn-primario";
            bEsc.className = "mcn-btn mcn-btn-secundario";
            await renderizarQRActual();
        } else {
            if (timerExpiracionQR) {
                clearInterval(timerExpiracionQR);
                timerExpiracionQR = null;
            }
            vGen.style.display = "none";
            vEsc.style.display = "block";
            bGen.className = "mcn-btn mcn-btn-secundario";
            bEsc.className = "mcn-btn mcn-btn-primario";
            await iniciarCamaraQR();
        }
    };

    document.getElementById("mcn-qr-tab-generar").onclick = () => activarPestana("GENERAR");
    document.getElementById("mcn-qr-tab-escanear").onclick = () => activarPestana("ESCANEAR");
    document.getElementById("mcn-qr-select-acto").onchange = renderizarQRActual;
    document.getElementById("mcn-qr-btn-renovar").onclick = renderizarQRActual;
    document.getElementById("mcn-qr-btn-copiar").onclick = async () => {
        if (!ultimoTokenGenerado) return;
        try {
            await copiarTextoResiliente(ultimoTokenGenerado);
            alert("📋 Código firmado MCNQR1 copiado al portapapeles.");
        } catch {
            alert("⚠️ No se pudo copiar automáticamente. Selecciona y copia el código manualmente.");
        }
    };
    document.getElementById("mcn-qr-btn-validar-manual").onclick = () => {
        const val = document.getElementById("mcn-qr-input-manual").value.trim();
        if (val) procesarCodigoCapturado(val);
    };

    await activarPestana(modoInicial);
}

window.addEventListener("pagehide", cerrarModalActoQRMacondo);