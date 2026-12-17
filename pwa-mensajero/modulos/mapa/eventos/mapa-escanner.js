/**
 * PROTOCOLO MACONDO - SUBSISTEMA DE ESCÁNER DE CÓDIGOS SCC POR CÁMARA
 * Ubicación: pwa-mensajero/modulos/mapa/eventos/mapa-escanner.js
 * Arquitectura: BarcodeDetector API / MediaDevices / WebRTC Fallback
 */

let mediaStreamCamara = null;
let animFrameScanner = null;
let listenersGlobalesRegistrados = false;
let sesionEscanerToken = 0;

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

        if (!listenersGlobalesRegistrados && typeof document !== "undefined") {
            document.addEventListener("visibilitychange", () => {
                if (document.hidden && (mediaStreamCamara || animFrameScanner !== null)) {
                    this.detenerEscanerCamaraSCC();
                }
            });

            if (typeof window !== "undefined") {
                window.addEventListener("pagehide", () => {
                    this.detenerEscanerCamaraSCC();
                });
            }

            listenersGlobalesRegistrados = true;
        }
    },

    async iniciarEscanerCamaraSCC(callbackCodigoDetectado) {
        const modal = document.getElementById("contenedor-escanner-modal");
        const video = document.getElementById("video-preview-escanner");
        const txtStatus = document.getElementById("status-escanner-texto");

        if (!modal || !video) return;

        this.detenerEscanerCamaraSCC();
        const tokenActual = ++sesionEscanerToken;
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
            { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
            { video: { facingMode: "environment" }, audio: false },
            { video: true, audio: false }
        ];

        let streamObtenido = null;
        let ultimoError = null;

        for (const constraints of perfilesCamara) {
            if (tokenActual !== sesionEscanerToken) return;
            try {
                streamObtenido = await navigator.mediaDevices.getUserMedia(constraints);
                if (streamObtenido) break;
            } catch (err) {
                ultimoError = err;
            }
        }

        if (tokenActual !== sesionEscanerToken) {
            if (streamObtenido) {
                streamObtenido.getTracks().forEach((track) => track.stop());
            }
            return;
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

        // Activar enfoque continuo si la cámara móvil lo soporta
        const track = mediaStreamCamara.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === "function") {
            const caps = track.getCapabilities();
            if (caps.focusMode?.includes("continuous")) {
                await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
            }
        }

        try {
            await video.play();
        } catch (errPlay) {
            console.warn("⚠️ [ESCÁNER_SCC]: Error iniciando reproducción de video:", errPlay);
        }

        if (tokenActual !== sesionEscanerToken) {
            this.detenerEscanerCamaraSCC();
            return;
        }

        if (txtStatus) txtStatus.textContent = "🔍 Apunte la cámara hacia el código de barras o QR...";

        if ("BarcodeDetector" in window) {
            try {
                const formatosDeseados = ["code_128", "qr_code", "ean_13", "code_39"];
                let opcionesDetector = { formats: formatosDeseados };

                if (typeof window.BarcodeDetector.getSupportedFormats === "function") {
                    const soportados = await window.BarcodeDetector.getSupportedFormats().catch(() => formatosDeseados);
                    const filtrados = formatosDeseados.filter((f) => soportados.includes(f));
                    if (filtrados.length > 0) {
                        opcionesDetector = { formats: filtrados };
                    }
                }

                const detector = new window.BarcodeDetector(opcionesDetector);

                const escaneoLoop = async () => {
                    if (tokenActual !== sesionEscanerToken || !mediaStreamCamara || modal.style.display === "none") {
                        return;
                    }

                    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                        try {
                            const barcodes = await detector.detect(video);
                            if (tokenActual !== sesionEscanerToken) return;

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

                    if (tokenActual === sesionEscanerToken && mediaStreamCamara) {
                        animFrameScanner = requestAnimationFrame(escaneoLoop);
                    }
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
        sesionEscanerToken++;

        const modal = document.getElementById("contenedor-escanner-modal");
        const video = document.getElementById("video-preview-escanner");

        if (modal) modal.style.display = "none";

        if (animFrameScanner !== null) {
            cancelAnimationFrame(animFrameScanner);
            animFrameScanner = null;
        }

        if (mediaStreamCamara) {
            mediaStreamCamara.getTracks().forEach((track) => {
                try {
                    track.stop();
                    console.log("📷 [ESCÁNER_SCC]: Track de cámara liberado.");
                } catch {}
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