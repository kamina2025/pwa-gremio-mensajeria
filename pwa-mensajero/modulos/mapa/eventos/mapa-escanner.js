/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE ESCÁNER DE CÓDIGOS SCC POR CÁMARA
 * Ubicación: pwa-mensajero/modulos/mapa/eventos/mapa-escanner.js
 * Arquitectura: BarcodeDetector API / MediaDevices / WebRTC Fallback
 */

let mediaStreamCamara = null;
let animFrameScanner = null;
let listenerVisibilidadRegistrado = false;

export const mapaEscanner = {
    inicializar(callbackCodigoDetectado) {
        const btnEscanear = document.getElementById("btn-escanear-scc");
        const btnCerrarScanner = document.getElementById("btn-cerrar-escanner");

        if (btnEscanear) {
            btnEscanear.onclick = (e) => {
                e.preventDefault();
                this.iniciarEscanerCamaraSCC(callbackCodigoDetectado);
            };
        }

        if (btnCerrarScanner) {
            btnCerrarScanner.onclick = (e) => {
                if (e) e.preventDefault();
                this.detenerEscanerCamaraSCC();
            };
        }

        if (!listenerVisibilidadRegistrado && typeof document !== "undefined") {
            document.addEventListener("visibilitychange", () => {
                if (document.hidden && mediaStreamCamara) {
                    this.detenerEscanerCamaraSCC();
                }
            });
            listenerVisibilidadRegistrado = true;
        }
    },

    async iniciarEscanerCamaraSCC(callbackCodigoDetectado) {
        const modal = document.getElementById("contenedor-escanner-modal");
        const video = document.getElementById("video-preview-escanner");
        const txtStatus = document.getElementById("status-escanner-texto");

        if (!modal || !video) return;

        // Asegurar limpieza previa si había una sesión abierta
        this.detenerEscanerCamaraSCC();
        modal.style.display = "flex";

        const esContextoSeguro =
            window.isSecureContext ||
            window.location.protocol === "https:" ||
            window.location.hostname === "localhost" ||
            window.location.hostname === "127.0.0.1";

        if (!esContextoSeguro) {
            console.warn("⚠️ [ESCÁNER_WARN]: Acceso a cámara restringido por contexto HTTP inseguro.");
            if (txtStatus) {
                txtStatus.innerHTML = "⚠️ <b>Contexto HTTP Inseguro</b><br>El navegador requiere HTTPS para acceder a la cámara.";
            }
            return;
        }

        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
            if (txtStatus) txtStatus.textContent = "❌ Navegador no soporta captura de video.";
            return;
        }

        if (txtStatus) txtStatus.textContent = "⏳ Solicitando acceso a la cámara...";

        const perfilesCamara = [
            { video: { facingMode: { ideal: "environment" } }, audio: false },
            { video: { facingMode: "environment" }, audio: false },
            { video: true, audio: false }
        ];

        let streamObtenido = null;
        let ultimoError = null;

        for (const constraints of perfilesCamara) {
            try {
                streamObtenido = await navigator.mediaDevices.getUserMedia(constraints);
                if (streamObtenido) break;
            } catch (err) {
                ultimoError = err;
            }
        }

        if (!streamObtenido) {
            if (txtStatus) {
                txtStatus.textContent = `❌ ERROR DE ACCESO A CÁMARA (${ultimoError?.name || "Desconocido"}).`;
            }
            return;
        }

        mediaStreamCamara = streamObtenido;
        video.srcObject = mediaStreamCamara;
        video.setAttribute("playsinline", "true");
        video.muted = true;

        try {
            await video.play();
        } catch (errPlay) {
            console.warn("⚠️ [ESCÁNER_SCC]: Error iniciando reproducción de video:", errPlay);
        }

        if (txtStatus) txtStatus.textContent = "🔍 Apunte la cámara hacia el código de barras o QR...";

        if ("BarcodeDetector" in window) {
            try {
                const detector = new window.BarcodeDetector({
                    formats: ["code_128", "qr_code", "ean_13", "code_39"]
                });

                const escaneoLoop = async () => {
                    if (!mediaStreamCamara) return;

                    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                        try {
                            const barcodes = await detector.detect(video);
                            if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                                const codigoEscaneado = String(barcodes[0].rawValue).trim();
                                console.log("📷 [ESCÁNER_SCC_OK]: Código capturado:", codigoEscaneado);

                                this.detenerEscanerCamaraSCC();

                                if (typeof callbackCodigoDetectado === "function") {
                                    callbackCodigoDetectado(codigoEscaneado);
                                }
                                return;
                            }
                        } catch (_) {
                            // Reintento silencioso en el siguiente cuadro disponible
                        }
                    }

                    animFrameScanner = requestAnimationFrame(escaneoLoop);
                };

                animFrameScanner = requestAnimationFrame(escaneoLoop);
            } catch (errDet) {
                console.warn("⚠️ [ESCÁNER_SCC]: BarcodeDetector no pudo instanciarse:", errDet);
                if (txtStatus) txtStatus.textContent = "⚠️ Detector de códigos no disponible en este dispositivo.";
            }
        } else {
            if (txtStatus) {
                txtStatus.textContent = "⚠️ Escáner óptico nativo no soportado en este navegador. Ingrese el código SCC manualmente.";
            }
        }
    },

    detenerEscanerCamaraSCC() {
        const modal = document.getElementById("contenedor-escanner-modal");
        const video = document.getElementById("video-preview-escanner");

        if (modal) modal.style.display = "none";

        if (animFrameScanner !== null) {
            cancelAnimationFrame(animFrameScanner);
            animFrameScanner = null;
        }

        if (mediaStreamCamara) {
            mediaStreamCamara.getTracks().forEach((track) => {
                track.stop();
                console.log("📷 [ESCÁNER_SCC]: Track de cámara liberado.");
            });
            mediaStreamCamara = null;
        }

        if (video) {
            video.pause();
            video.srcObject = null;
        }
    }
};

if (typeof window !== "undefined") {
    window.mapaEscanner = mapaEscanner;
}