/**
 * PROTOCOLO MACONDO - CONTROLADOR DE INSTALACIÓN Y CICLO DE VIDA PWA
 * Ubicación: pwa-mensajero/modulos/mensajero-pwa.js
 * Soporte: Android / Desktop Chromium (beforeinstallprompt) + iOS Safari + Standalone Detection
 */

let deferredPrompt = null;
let pwaEventosInicializados = false;
let promptConsumido = false;

/**
 * Detecta si la PWA ya se está ejecutando como aplicación instalada (PC o Móvil)
 */
export function esAplicacionInstalada() {
    if (typeof window === "undefined") return false;

    const esStandaloneMedia =
        window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: fullscreen)").matches ||
        window.matchMedia("(display-mode: minimal-ui)").matches;

    const esStandaloneIOS = window.navigator?.standalone === true;
    const esReferrerAndroidApp = document.referrer?.startsWith("android-app://");

    return Boolean(esStandaloneMedia || esStandaloneIOS || esReferrerAndroidApp);
}

/**
 * Detecta dispositivos Apple iOS / iPadOS (incluyendo iPadOS 13+ con userAgent Macintosh táctil)
 */
function esDispositivoIOS() {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    const esIOSClasico = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    const esIPadOSModerno = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    return esIOSClasico || esIPadOSModerno;
}

/**
 * Actualiza la visibilidad del botón #install-btn según plataforma y disponibilidad del prompt
 */
function sincronizarBotonInstalacionUI() {
    const installBtn = document.getElementById("install-btn");
    if (!installBtn) return;

    if (esAplicacionInstalada()) {
        installBtn.style.display = "none";
        installBtn.setAttribute("aria-hidden", "true");
        return;
    }

    if ((deferredPrompt && !promptConsumido) || esDispositivoIOS()) {
        installBtn.style.display = "inline-flex";
        installBtn.removeAttribute("aria-hidden");
        installBtn.title = esDispositivoIOS()
            ? "Ver instrucciones de instalación en iPhone / iPad"
            : "Instalar Macondo Runner en este dispositivo";
    } else {
        installBtn.style.display = "none";
        installBtn.setAttribute("aria-hidden", "true");
    }
}

/**
 * Muestra guía modal táctica para instalación manual en Safari (iOS / iPadOS)
 */
function mostrarGuiaInstalacionIOS() {
    const overlay = document.getElementById("cyber-modal-overlay");
    const card = document.getElementById("cyber-modal-card");

    if (overlay && card) {
        card.innerHTML = `
            <div style="padding: 18px; font-family: monospace; color: #e6edf3; max-width: 420px;">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #00e5ff; padding-bottom:8px; margin-bottom:12px;">
                    <strong style="color:#00e5ff;">📲 INSTALAR RUNNER EN iOS / iPAD</strong>
                    <button type="button" id="btn-cerrar-guia-ios" style="background:none; border:1px solid #ff3b5c; color:#ff3b5c; padding:4px 10px; cursor:pointer; min-height:36px;">✕</button>
                </div>
                <p style="font-size:0.85rem; line-height:1.5; margin-bottom:12px;">
                    Para instalar la terminal offline en tu iPhone o iPad desde Safari:
                </p>
                <ol style="font-size:0.84rem; line-height:1.7; padding-left:20px; margin:0 0 14px 0;">
                    <li>Toca el botón <strong>Compartir</strong> (<span style="color:#00e5ff;">⍗</span>) en la barra de Safari.</li>
                    <li>Desliza hacia abajo y selecciona <strong>"Añadir a pantalla de inicio"</strong>.</li>
                    <li>Confirma tocando <strong>"Añadir"</strong> en la esquina superior derecha.</li>
                </ol>
                <button type="button" id="btn-entendido-guia-ios" class="nav-btn" style="width:100%; justify-content:center; min-height:44px;">
                    ENTENDIDO
                </button>
            </div>
        `;
        overlay.classList.remove("hidden");

        const cerrar = () => {
            overlay.classList.add("hidden");
            card.innerHTML = "";
        };
        document.getElementById("btn-cerrar-guia-ios")?.addEventListener("click", cerrar, { once: true });
        document.getElementById("btn-entendido-guia-ios")?.addEventListener("click", cerrar, { once: true });
        return;
    }

    alert(
        "📲 INSTALAR EN iPHONE / iPAD:\n\n" +
        "1. Toca el ícono Compartir (⍗) en Safari.\n" +
        "2. Selecciona 'Añadir a pantalla de inicio'.\n" +
        "3. Toca 'Añadir'."
    );
}

/**
 * Ejecuta el flujo de instalación correspondiente al dispositivo
 */
export async function solicitarInstalacionPWA() {
    if (esAplicacionInstalada()) {
        sincronizarBotonInstalacionUI();
        return false;
    }

    if (deferredPrompt && !promptConsumido) {
        try {
            promptConsumido = true;
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            console.log(`👤 [PWA]: Elección del usuario en instalación: ${outcome}`);

            deferredPrompt = null;
            if (outcome !== "accepted") {
                promptConsumido = false;
            }
            sincronizarBotonInstalacionUI();
            return outcome === "accepted";
        } catch (err) {
            console.warn("⚠️ [PWA]: Error al invocar prompt nativo:", err);
            deferredPrompt = null;
            promptConsumido = false;
            sincronizarBotonInstalacionUI();
            return false;
        }
    }

    if (esDispositivoIOS()) {
        mostrarGuiaInstalacionIOS();
        return true;
    }

    console.info("ℹ️ [PWA]: El navegador aún no ha habilitado el prompt nativo o la app ya está instalada.");
    return false;
}

if (typeof window !== "undefined") {
    window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferredPrompt = e;
        promptConsumido = false;
        console.log("📲 [PWA]: Evento 'beforeinstallprompt' capturado y listo.");
        sincronizarBotonInstalacionUI();
    });

    window.addEventListener("appinstalled", () => {
        console.log("🎉 [PWA]: Aplicación instalada con éxito en el dispositivo.");
        deferredPrompt = null;
        promptConsumido = true;
        sincronizarBotonInstalacionUI();
    });
}

/**
 * Inicializa los enlaces de UI y listeners de ciclo de vida PWA (idempotente)
 */
export function inicializarEventosPWA() {
    if (typeof window === "undefined") return;

    sincronizarBotonInstalacionUI();

    const installBtn = document.getElementById("install-btn");
    if (installBtn && !installBtn.dataset.pwaBound) {
        installBtn.dataset.pwaBound = "true";
        installBtn.addEventListener("click", async (e) => {
            e.preventDefault();
            await solicitarInstalacionPWA();
        });
    }

    if (pwaEventosInicializados) return;
    pwaEventosInicializados = true;

    const mediaStandalone = window.matchMedia("(display-mode: standalone)");
    if (mediaStandalone && typeof mediaStandalone.addEventListener === "function") {
        mediaStandalone.addEventListener("change", sincronizarBotonInstalacionUI);
    }

    document.addEventListener("modulosCargados", () => {
        sincronizarBotonInstalacionUI();
        const btnDinamico = document.getElementById("install-btn");
        if (btnDinamico && !btnDinamico.dataset.pwaBound) {
            btnDinamico.dataset.pwaBound = "true";
            btnDinamico.addEventListener("click", async (e) => {
                e.preventDefault();
                await solicitarInstalacionPWA();
            });
        }
    });

    document.addEventListener("swActualizado", (e) => {
        const reg = e.detail?.registration;
        if (reg && reg.waiting) {
            console.log("🔄 [PWA_UPDATE]: Activando nueva versión de caché Local-First...");
            reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
    });

    window.solicitarInstalacionPWA = solicitarInstalacionPWA;
    window.esAplicacionInstalada = esAplicacionInstalada;
}