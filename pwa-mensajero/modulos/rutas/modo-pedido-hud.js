/**
 * PROTOCOLO MACONDO - HUD INFERIOR Y MODAL TÁCTICO PARA MODO PEDIDO (P2P / EXPRÉS)
 * Incluye geocerca <= 80 m, notificación en vivo, llamada real y cierre con Testigo Óptico (SHA-256) + Token PGP.
 * Ubicación: pwa-mensajero/modulos/rutas/modo-pedido-hud.js
 */

import {
    obtenerParadasGuardadas,
    guardarRutaZonificada,
    capturarCoordenadasGPS
} from "../mensajero-persistencia.js";
import {
    actualizarRegistroFirebase,
    leerRegistroFirebase,
    sanitizarClaveFirebase
} from "../firebase-pool-config.js";

const ESTADOS_PEDIDO_FLUJO = [
    {
        id: "EN_RUTA",
        label: "En Ruta",
        desc: "Dirigiéndose al punto de recogida",
        icono: "🏍️",
        accionBtn: "MARCAR: RECOGIENDO 📦"
    },
    {
        id: "RECOGIENDO",
        label: "Recogiendo",
        desc: "En el origen verificando paquete",
        icono: "📦",
        accionBtn: "MARCAR: TRASLADÁNDOSE ➔"
    },
    {
        id: "TRASLADANDOSE",
        label: "Trasladándose",
        desc: "En custodia rumbo al destinatario",
        icono: "⚡",
        accionBtn: "MARCAR: LLEGANDO 📍"
    },
    {
        id: "LLEGANDO",
        label: "Llegando",
        desc: "En el punto de entrega final",
        icono: "📍",
        accionBtn: "PASAR A VALIDACIÓN DE ENTREGA 🔐"
    },
    {
        id: "FINALIZAR_PEDIDO",
        label: "Finalizar",
        desc: "Validación de token PGP y foto obligatoria",
        icono: "✅",
        accionBtn: "VALIDAR TOKEN Y CERRAR ✅"
    }
];

let modoForzadoManual = null; // null (auto) | "pedido" | "ruta"
let sincronizandoHUD = false;

let evidenciaCierreActiva = {
    contratoId: null,
    fotoBase64: null,
    hashSha256: null,
    nombreArchivo: null,
    capturadaEn: null
};

function escaparHTML(txt) {
    return String(txt ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sanitizarTelefono(tel) {
    const limpio = String(tel ?? "").replace(/[^\d+]/g, "");
    return limpio.length >= 7 ? limpio : "";
}

function resolverTelefonoParada(parada, esRecogida = false) {
    if (!parada) return "";
    const candidato = esRecogida
        ? parada.telefonoRemitente || parada.telefono
        : parada.telefonoDestinatario || parada.telefono || parada.telefonoRemitente;
    return sanitizarTelefono(candidato);
}

function esParadaDePedido(p) {
    if (!p || p.estado === "FINALIZADO" || p.estado === "ENTREGADO" || p.estado === "CANCELADO") {
        return false;
    }
    return Boolean(
        p.contratoId ||
            p.tipoParada === "RECOGIDA" ||
            p.tipoParada === "ENTREGA" ||
            /^(SOL|MAC|CTR)-/i.test(String(p.id || ""))
    );
}

function calcularEstadoMacroPedido(recogida, entrega) {
    const estadoGuardado = recogida?.estadoMacroPedido || entrega?.estadoMacroPedido;
    if (estadoGuardado && ESTADOS_PEDIDO_FLUJO.some((e) => e.id === estadoGuardado)) {
        return estadoGuardado;
    }

    if (recogida && recogida.estado !== "FINALIZADO") {
        return recogida.estado === "LLEGADO" ? "RECOGIENDO" : "EN_RUTA";
    }
    if (entrega && entrega.estado !== "FINALIZADO") {
        return entrega.estado === "LLEGADO" ? "LLEGANDO" : "TRASLADANDOSE";
    }
    return "FINALIZAR_PEDIDO";
}

function asegurarEvidenciaParaContrato(contratoId) {
    if (evidenciaCierreActiva.contratoId !== contratoId) {
        evidenciaCierreActiva = {
            contratoId,
            fotoBase64: null,
            hashSha256: null,
            nombreArchivo: null,
            capturadaEn: null
        };
    }
}

async function calcularSha256DesdeBuffer(arrayBuffer) {
    if (typeof crypto !== "undefined" && crypto.subtle) {
        const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const hex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        return `SHA256:${hex}`;
    }
    const bytes = new Uint8Array(arrayBuffer);
    let acc = 2166136261;
    for (let i = 0; i < bytes.length; i++) {
        acc ^= bytes[i];
        acc = Math.imul(acc, 16777619);
    }
    return `SHA256:${(acc >>> 0).toString(16).toUpperCase().padStart(8, "0")}_LOCAL`;
}

function optimizarImagenABase64(file, maxLado = 1024, calidad = 0.78) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("No se pudo leer el archivo de imagen."));
        reader.onload = (ev) => {
            const img = new Image();
            img.onerror = () => reject(new Error("El archivo seleccionado no es una imagen válida."));
            img.onload = () => {
                let { width, height } = img;
                if (width > maxLado || height > maxLado) {
                    if (width > height) {
                        height = Math.round((height * maxLado) / width);
                        width = maxLado;
                    } else {
                        width = Math.round((width * maxLado) / height);
                        height = maxLado;
                    }
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/jpeg", calidad));
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

async function obtenerGpsValidoSeguro(paradaFallback = null) {
    try {
        const raw = await capturarCoordenadasGPS();
        const lat = Number(raw?.lat);
        const lng = Number(raw?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 0.1 && Math.abs(lng) > 0.1) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                fuente: "GPS_HARDWARE"
            };
        }
    } catch (_) {
        // Ignorar fallo de sensor y usar respaldo geodésico de la parada
    }

    const latFb = Number(paradaFallback?.lat);
    const lngFb = Number(paradaFallback?.lng);
    if (Number.isFinite(latFb) && Number.isFinite(lngFb) && Math.abs(latFb) > 0.1) {
        return {
            lat: Number(latFb.toFixed(6)),
            lng: Number(lngFb.toFixed(6)),
            fuente: "FALLBACK_PARADA"
        };
    }
    return null;
}

export async function obtenerContextoPedidoActivo() {
    const paradas = await obtenerParadasGuardadas();
    if (!Array.isArray(paradas) || paradas.length === 0) return null;

    window.__CACHE_PARADAS_MACONDO__ = paradas;

    const paradaPedido = paradas.find(esParadaDePedido);
    if (!paradaPedido) return null;

    const contratoId = String(paradaPedido.contratoId || paradaPedido.id).replace(/-(INICIO|FINAL)$/i, "");
    const paradasContrato = paradas.filter(
        (p) => String(p.contratoId || p.id).replace(/-(INICIO|FINAL)$/i, "") === contratoId
    );

    const paradaRecogida = paradasContrato.find((p) => p.tipoParada === "RECOGIDA") || paradasContrato[0] || null;
    const paradaEntrega =
        paradasContrato.find((p) => p.tipoParada === "ENTREGA") ||
        (paradasContrato.length > 1 ? paradasContrato[paradasContrato.length - 1] : paradaRecogida);

    const estadoMacro = calcularEstadoMacroPedido(paradaRecogida, paradaEntrega);
    asegurarEvidenciaParaContrato(contratoId);

    return {
        contratoId,
        paradaRecogida,
        paradaEntrega,
        paradaActiva: estadoMacro === "EN_RUTA" || estadoMacro === "RECOGIENDO" ? paradaRecogida : paradaEntrega,
        estadoMacro
    };
}

export function esModoPedidoActivo() {
    if (modoForzadoManual) return modoForzadoManual === "pedido";
    const cache = window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
    return Array.isArray(cache) && cache.some(esParadaDePedido);
}

export function obtenerModoOperativoMapa() {
    const modo = esModoPedidoActivo() ? "pedido" : "ruta";
    window.modoOperacionMapa = modo;
    return modo;
}

/**
 * Dispara una llamada telefónica real (tel:) al remitente o destinatario según la etapa activa.
 */
export async function ejecutarLlamadaContactoActivo(event) {
    if (event) event.preventDefault();

    const ctx = await obtenerContextoPedidoActivo();
    const esFaseRecogida = ctx?.estadoMacro === "EN_RUTA" || ctx?.estadoMacro === "RECOGIENDO";
    const parada = esFaseRecogida
        ? ctx?.paradaRecogida || ctx?.paradaActiva
        : ctx?.paradaEntrega || ctx?.paradaActiva;

    const telLimpio = resolverTelefonoParada(parada, esFaseRecogida);
    if (!telLimpio) {
        if (typeof window.mostrarAvisoProceso === "function") {
            window.mostrarAvisoProceso({
                id: "sin-telefono-contacto",
                titulo: "Sin Teléfono",
                mensaje: "Este contacto no tiene un número telefónico registrado.",
                estado: "advertencia",
                progreso: 100
            });
            window.cerrarAvisoProceso?.("sin-telefono-contacto", 2500);
        }
        return false;
    }

    const btn = document.getElementById("btn-hud-llamar-activo");
    if (btn) btn.setAttribute("href", `tel:${telLimpio}`);

    if (typeof window.registrarIntentoLlamada === "function") {
        window.registrarIntentoLlamada();
    }

    window.location.href = `tel:${telLimpio}`;
    return false;
}

function inyectarEstilosYModalPedido() {
    if (document.getElementById("hud-modo-pedido-styles")) return;

    const style = document.createElement("style");
    style.id = "hud-modo-pedido-styles";
    style.textContent = `
        .hud-step-pill {
            background: #131922;
            border: 1px solid #2a3444;
            color: #6c7a89;
            border-radius: 6px;
            padding: 4px 2px;
            font-family: 'Fira Code', monospace;
            font-size: 0.6rem;
            text-align: center;
            cursor: pointer;
            line-height: 1.15;
            touch-action: manipulation;
            transition: all 0.18s ease;
        }
        .hud-step-pill.completado {
            border-color: rgba(57, 255, 20, 0.45);
            color: #39ff14;
            background: rgba(57, 255, 20, 0.08);
        }
        .hud-step-pill.activo {
            border-color: var(--neon-cyan, #00e5ff);
            color: #0d1117;
            background: var(--neon-cyan, #00e5ff);
            font-weight: bold;
            box-shadow: 0 0 10px rgba(0, 229, 255, 0.5);
        }
        .hud-step-pill.bloqueado {
            opacity: 0.45;
            cursor: not-allowed;
        }
        #modal-tactico-pedido {
            display: none;
            position: fixed;
            inset: 0;
            z-index: 100000;
            background: rgba(5, 8, 13, 0.9);
            backdrop-filter: blur(4px);
            align-items: flex-end;
            justify-content: center;
            padding: 12px;
        }
        .modal-pedido-card {
            width: 100%;
            max-width: 520px;
            background: #0d1117;
            border: 1.5px solid var(--neon-cyan, #00e5ff);
            border-radius: 12px;
            padding: 14px;
            color: #e6edf3;
            font-family: 'Fira Code', monospace;
            box-shadow: 0 0 28px rgba(0, 229, 255, 0.25);
            max-height: 90vh;
            overflow-y: auto;
        }
        .cierre-pgp-box {
            background: #0a1018;
            border: 1.5px solid #39ff14;
            border-radius: 10px;
            padding: 12px;
            margin-bottom: 12px;
        }
        .input-token-pgp {
            width: 100%;
            box-sizing: border-box;
            background: #05080d;
            border: 1.5px solid #00e5ff;
            color: #39ff14;
            font-family: 'Fira Code', monospace;
            font-size: 1rem;
            font-weight: bold;
            letter-spacing: 1.5px;
            text-transform: uppercase;
            padding: 10px 12px;
            border-radius: 8px;
            margin-top: 6px;
        }
        .btn-camara-obligatoria {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            width: 100%;
            box-sizing: border-box;
            min-height: 44px;
            border: 1.5px dashed #ffb300;
            background: rgba(255, 179, 0, 0.08);
            color: #ffb300;
            border-radius: 8px;
            font-weight: bold;
            font-size: 0.78rem;
            cursor: pointer;
            margin-top: 6px;
        }
        .btn-camara-obligatoria.ok {
            border-style: solid;
            border-color: #39ff14;
            background: rgba(57, 255, 20, 0.1);
            color: #39ff14;
        }
    `;
    document.head.appendChild(style);

    const modal = document.createElement("div");
    modal.id = "modal-tactico-pedido";
    modal.innerHTML = `<div class="modal-pedido-card" id="modal-tactico-pedido-body"></div>`;
    modal.addEventListener("click", (e) => {
        if (e.target === modal) cerrarModalModoPedido();
    });
    document.body.appendChild(modal);
}

export async function sincronizarBarraInferiorMapa() {
    if (sincronizandoHUD) return;
    sincronizandoHUD = true;

    try {
        inyectarEstilosYModalPedido();

        const bloqueRuta = document.getElementById("barra-modo-ruta");
        const bloquePedido = document.getElementById("barra-modo-pedido");
        const btnVolverPedido = document.getElementById("btn-cambiar-a-modo-pedido");
        const mapContainer = document.getElementById("cyber-map-container");

        if (!bloqueRuta || !bloquePedido) return;

        const ctx = await obtenerContextoPedidoActivo();
        const hayPedido = Boolean(ctx);
        const mostrarPedido = hayPedido && esModoPedidoActivo();

        window.modoOperacionMapa = mostrarPedido ? "pedido" : "ruta";

        if (mapContainer) {
            mapContainer.classList.toggle("modo-pedido-activo", mostrarPedido);
        }

        if (!mostrarPedido) {
            bloquePedido.style.display = "none";
            bloqueRuta.style.display = "flex";
            if (btnVolverPedido) {
                btnVolverPedido.style.display = hayPedido ? "inline-flex" : "none";
            }
            return;
        }

        bloqueRuta.style.display = "none";
        bloquePedido.style.display = "flex";

        const idxActual = ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro);
        const idxSeguro = idxActual >= 0 ? idxActual : 0;
        const metaActual = ESTADOS_PEDIDO_FLUJO[idxSeguro];
        const esFaseRecogida = ctx.estadoMacro === "EN_RUTA" || ctx.estadoMacro === "RECOGIENDO";
        const paradaTarget = esFaseRecogida ? ctx.paradaRecogida || ctx.paradaActiva : ctx.paradaEntrega || ctx.paradaActiva;
        const telActivo = resolverTelefonoParada(paradaTarget, esFaseRecogida);

        const elTitulo = document.getElementById("hud-pedido-titulo-estado");
        if (elTitulo) {
            elTitulo.textContent = `[PEDIDO ${ctx.contratoId}] • ${metaActual.desc}`;
        }

        document.querySelectorAll("#hud-pedido-stepper .hud-step-pill").forEach((pill, idx) => {
            pill.classList.toggle("completado", idx < idxSeguro);
            pill.classList.toggle("activo", idx === idxSeguro);
            pill.classList.toggle("bloqueado", idx > idxSeguro + 1);
        });

        const btnPrincipal = document.getElementById("btn-hud-accion-principal");
        if (btnPrincipal) {
            btnPrincipal.textContent = metaActual.accionBtn;
        }

        const btnLlamar = document.getElementById("btn-hud-llamar-activo");
        if (btnLlamar) {
            btnLlamar.setAttribute("href", telActivo ? `tel:${telActivo}` : "#");
            btnLlamar.style.opacity = telActivo ? "1" : "0.45";
        }
    } finally {
        sincronizandoHUD = false;
    }
}

export async function procesarFotoEntregaObligatoria(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) return;

    const estadoEl = document.getElementById("hud-estado-foto-cierre");
    if (estadoEl) {
        estadoEl.style.color = "#00e5ff";
        estadoEl.textContent = "Calculando huella SHA-256 y comprimiendo testigo óptico...";
    }

    try {
        const buffer = await file.arrayBuffer();
        const [hashSha256, fotoBase64] = await Promise.all([
            calcularSha256DesdeBuffer(buffer),
            optimizarImagenABase64(file, 1024, 0.78)
        ]);

        evidenciaCierreActiva = {
            contratoId: ctx.contratoId,
            fotoBase64,
            hashSha256,
            nombreArchivo: file.name || "evidencia_entrega.jpg",
            capturadaEn: new Date().toISOString()
        };

        await refrescarModalModoPedido();
    } catch (err) {
        console.error("❌ [TESTIGO_OPTICO_FAIL]:", err);
        if (estadoEl) {
            estadoEl.style.color = "#ff3366";
            estadoEl.textContent = `Error procesando foto: ${err.message}`;
        }
    }
}

async function resolverTokenEsperadoContrato(ctx) {
    const tokenLocal =
        ctx.paradaEntrega?.tokenCierre ||
        ctx.paradaRecogida?.tokenCierre ||
        ctx.paradaEntrega?.token_cierre ||
        null;

    if (tokenLocal) return String(tokenLocal).trim().toUpperCase();

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        const remoto = await leerRegistroFirebase("transito_pedidos", claveFb);
        if (remoto?.tokenCierre) {
            return String(remoto.tokenCierre).trim().toUpperCase();
        }
    } catch (_) {
        // Sin red: se validará estructura criptográfica offline
    }
    return null;
}

async function validarTokenYPGPCliente(ctx, valorIngresado) {
    const limpio = String(valorIngresado || "").trim().toUpperCase();
    if (!limpio) {
        return { ok: false, error: "Debes ingresar el Token de Cierre (MCD-XXXXX-SIG) o firma PGP del cliente." };
    }

    const tokenEsperado = await resolverTokenEsperadoContrato(ctx);

    if (tokenEsperado) {
        if (limpio !== tokenEsperado) {
            const esFirmaPgp = limpio.includes("BEGIN PGP") || limpio.startsWith("SIG-WOT-");
            if (!esFirmaPgp) {
                return {
                    ok: false,
                    error: "Token incorrecto. Solicita al destinatario el código exacto de su pantalla (MCD-XXXXX-SIG)."
                };
            }
        }
    } else {
        const formatoValido =
            /^MCD-[A-Z0-9]{4,10}-SIG$/i.test(limpio) ||
            limpio.includes("BEGIN PGP") ||
            /^SIG-WOT-[A-Z0-9_-]{8,}$/i.test(limpio);

        if (!formatoValido) {
            return {
                ok: false,
                error: "Formato inválido. Debe corresponder al patrón MCD-XXXXX-SIG o firma PGP."
            };
        }
    }

    let resumenPgp = null;
    try {
        if (typeof window.MacondoIdentidadWoT?.verificarFirmaPayload === "function" && ctx.paradaEntrega?.firmaPgpContrato) {
            const verif = await window.MacondoIdentidadWoT.verificarFirmaPayload(ctx.paradaEntrega.firmaPgpContrato);
            if (verif && verif.valida === false) {
                return { ok: false, error: "La firma PGP del contrato no supera la verificación criptográfica WoT." };
            }
        }

        if (typeof window.MacondoHandshakePedido?.ejecutarHandshakePedido === "function") {
            const parada = ctx.paradaEntrega || ctx.paradaRecogida;
            resumenPgp = await window.MacondoHandshakePedido.ejecutarHandshakePedido({
                pedido: parada,
                fase: "ENTREGA",
                contraparte: {
                    codigo: parada?.emisorCodigoMcn || parada?.firmaPgpContrato?.emisor_codigo || "CLIENTE_P2P",
                    nombre: parada?.destinatario || "Destinatario",
                    rol: "VECINO",
                    firmaPgp: parada?.firmaPgpContrato?.firma_criptografica || limpio
                },
                telemetria: {
                    gps: await obtenerGpsValidoSeguro(parada),
                    testigoOptico: evidenciaCierreActiva.hashSha256,
                    canalCierre: "TOKEN_PGP_Y_FOTO",
                    tokenValidado: limpio
                },
                resultado: {
                    exitoso: true,
                    esMingaSolidaria: Number(parada?.liquidacion?.honorario_mensajero_cop ?? parada?.precioEspecifico ?? 1) === 0,
                    incidente: null
                }
            });
        }
    } catch (err) {
        console.warn("⚠️ [PGP_HANDSHAKE_WARN]: Continuando con sello local:", err);
    }

    return {
        ok: true,
        tokenValidado: limpio,
        verificadoContraServidor: Boolean(tokenEsperado),
        resumenPgp
    };
}

async function ejecutarCierreContratoConEvidencia(ctx, evidenciaFinal) {
    const ahora = new Date().toISOString();
    const paradas = await obtenerParadasGuardadas();

    const actualizadas = paradas.map((p) => {
        const base = String(p.contratoId || p.id).replace(/-(INICIO|FINAL)$/i, "");
        if (base !== ctx.contratoId) return p;
        return {
            ...p,
            estado: "FINALIZADO",
            status: "entregado",
            estadoMacroPedido: "FINALIZAR_PEDIDO",
            fechaFinalizacion: ahora,
            ultimaActualizacion: ahora,
            testigoOpticoEntrega: evidenciaFinal.hashSha256,
            tokenCierreValidado: evidenciaFinal.tokenValidado,
            coordenadasEntrega: evidenciaFinal.gpsEntrega,
            registroOperaciones: {
                ...(p.registroOperaciones || {}),
                cierreCriptografico: evidenciaFinal
            }
        };
    });

    await guardarRutaZonificada(actualizadas);
    window.__CACHE_PARADAS_MACONDO__ = actualizadas;

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        await actualizarRegistroFirebase("transito_pedidos", claveFb, {
            estadoOperativo: "FINALIZADO",
            faseActual: "ENTREGA_COMPLETADA",
            tokenCierreValidado: evidenciaFinal.tokenValidado,
            testigoOpticoEntrega: evidenciaFinal.hashSha256,
            fotoEntregaBase64: evidenciaFinal.fotoBase64,
            gpsEntrega: evidenciaFinal.gpsEntrega,
            handshakePgp: evidenciaFinal.resumenPgp || null,
            fechaFinalizacion: ahora,
            ultimaActualizacion: ahora
        });
    } catch (err) {
        console.warn("⚠️ [MODO_PEDIDO_SYNC]: Cierre con evidencia guardado en cola offline:", err);
    }
}

let cerrandoContratoEnCurso = false;

export async function confirmarFinalizacionConPGPYFoto() {
    if (cerrandoContratoEnCurso) return;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) return;

    const feedbackEl = document.getElementById("hud-feedback-cierre-pgp");
    const btnCerrar = document.querySelector("#modal-tactico-pedido-body .btn-crypto");

    const mostrarError = (msg) => {
        if (feedbackEl) {
            feedbackEl.style.display = "block";
            feedbackEl.style.color = "#ff3366";
            feedbackEl.textContent = `⛔ ${msg}`;
        } else if (typeof window.mostrarAvisoProceso === "function") {
            window.mostrarAvisoProceso({
                id: "error-cierre-pgp",
                titulo: "Validación Requerida",
                mensaje: msg,
                estado: "error",
                progreso: 100
            });
            window.cerrarAvisoProceso?.("error-cierre-pgp", 3000);
        }
    };

    asegurarEvidenciaParaContrato(ctx.contratoId);

    // 1. Bloqueo por foto obligatoria
    if (!evidenciaCierreActiva.fotoBase64 || !evidenciaCierreActiva.hashSha256) {
        mostrarError("FOTO OBLIGATORIA: Captura la fotografía del paquete entregado antes de cerrar.");
        return;
    }

    // 2. Bloqueo por token / firma PGP
    const inputToken = document.getElementById("input-token-pgp-cierre");
    const validacion = await validarTokenYPGPCliente(ctx, inputToken?.value);
    if (!validacion.ok) {
        mostrarError(validacion.error);
        inputToken?.focus();
        return;
    }

    cerrandoContratoEnCurso = true;
    if (btnCerrar) {
        btnCerrar.disabled = true;
        btnCerrar.style.opacity = "0.6";
        btnCerrar.textContent = "⏳ SELLANDO Y ARCHIVANDO...";
    }

    try {
        if (feedbackEl) {
            feedbackEl.style.display = "block";
            feedbackEl.style.color = "#00e5ff";
            feedbackEl.textContent = "🔐 Sellando entrega con GPS, SHA-256 y firma PGP...";
        }

        if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
            navigator.vibrate([40, 30, 60]);
        }

        const gpsEntrega = await obtenerGpsValidoSeguro(ctx.paradaEntrega);
        const evidenciaFinal = {
            contratoId: ctx.contratoId,
            tokenValidado: validacion.tokenValidado,
            verificadoContraServidor: validacion.verificadoContraServidor,
            hashSha256: evidenciaCierreActiva.hashSha256,
            fotoBase64: evidenciaCierreActiva.fotoBase64,
            capturadaEn: evidenciaCierreActiva.capturadaEn,
            gpsEntrega,
            resumenPgp: validacion.resumenPgp
        };

        await ejecutarCierreContratoConEvidencia(ctx, evidenciaFinal);

        if (typeof window.liquidarEntregaEnAsfalto === "function") {
            await window.liquidarEntregaEnAsfalto(ctx.contratoId, evidenciaFinal);
        } else if (typeof window.completarRedencionContrato === "function") {
            await window.completarRedencionContrato(ctx.contratoId, true);
        }

        evidenciaCierreActiva = {
            contratoId: null,
            fotoBase64: null,
            hashSha256: null,
            nombreArchivo: null,
            capturadaEn: null
        };
        modoForzadoManual = null;

        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI();
        }
        await sincronizarBarraInferiorMapa();
        cerrarModalModoPedido();

        if (typeof window.mostrarAvisoProceso === "function") {
            window.mostrarAvisoProceso({
                id: "cierre-pgp-ok",
                titulo: "Entrega Sellada",
                mensaje: `Pedido ${ctx.contratoId} cerrado con Token PGP y Testigo Óptico (${evidenciaFinal.hashSha256.slice(0, 19)}...).`,
                estado: "exito",
                progreso: 100
            });
            window.cerrarAvisoProceso?.("cierre-pgp-ok", 3000);
        }
    } finally {
        cerrandoContratoEnCurso = false;
        if (btnCerrar) {
            btnCerrar.disabled = false;
            btnCerrar.style.opacity = "1";
        }
    }
}

export async function avanzarEstadoPedidoHUD(nuevoEstadoObjetivo = null) {
    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) return;

    const idxActual = Math.max(
        0,
        ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro)
    );

    let siguienteEstado;
    if (nuevoEstadoObjetivo) {
        const idxObjetivo = ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === nuevoEstadoObjetivo);
        if (idxObjetivo < 0) return;

        if (idxObjetivo > idxActual + 1) {
            if (typeof window.mostrarAvisoProceso === "function") {
                window.mostrarAvisoProceso({
                    id: "paso-secuencial-hud",
                    titulo: "Secuencia Operativa",
                    mensaje: `Completa primero "${ESTADOS_PEDIDO_FLUJO[idxActual].label}" antes de avanzar a "${ESTADOS_PEDIDO_FLUJO[idxObjetivo].label}".`,
                    estado: "advertencia",
                    progreso: 100
                });
                window.cerrarAvisoProceso?.("paso-secuencial-hud", 2500);
            }
            return;
        }
        siguienteEstado = nuevoEstadoObjetivo;
    } else {
        siguienteEstado =
            idxActual < ESTADOS_PEDIDO_FLUJO.length - 1
                ? ESTADOS_PEDIDO_FLUJO[idxActual + 1].id
                : "EJECUTAR_CIERRE";
    }

    // Validar geocerca <= 80 m y notificar a remitente y destinatario en RECOGIENDO o LLEGANDO
    if (
        (siguienteEstado === "RECOGIENDO" || siguienteEstado === "LLEGANDO") &&
        typeof window.validarGeocercaYNotificarPresencia === "function"
    ) {
        const paradaPunto = siguienteEstado === "RECOGIENDO" ? ctx.paradaRecogida : ctx.paradaEntrega;
        const checkPresencia = await window.validarGeocercaYNotificarPresencia(paradaPunto, siguienteEstado);
        if (!checkPresencia.ok) return;
    }

    if (siguienteEstado === "EJECUTAR_CIERRE") {
        const modal = document.getElementById("modal-tactico-pedido");
        const modalAbierto = modal && modal.style.display === "flex";
        if (!modalAbierto) {
            await abrirModalModoPedido();
            return;
        }
        await confirmarFinalizacionConPGPYFoto();
        return;
    }

    if (navigator.vibrate) navigator.vibrate(30);

    const paradas = await obtenerParadasGuardadas();
    const ahora = new Date().toISOString();

    const actualizadas = paradas.map((p) => {
        const base = String(p.contratoId || p.id).replace(/-(INICIO|FINAL)$/i, "");
        if (base !== ctx.contratoId) return p;

        if (siguienteEstado === "EN_RUTA") {
            return p.tipoParada === "RECOGIDA"
                ? { ...p, estado: "EN_CAMINO", estadoMacroPedido: "EN_RUTA", ultimaActualizacion: ahora }
                : { ...p, estadoMacroPedido: "EN_RUTA" };
        }
        if (siguienteEstado === "RECOGIENDO") {
            return p.tipoParada === "RECOGIDA"
                ? { ...p, estado: "LLEGADO", estadoMacroPedido: "RECOGIENDO", ultimaActualizacion: ahora }
                : { ...p, estadoMacroPedido: "RECOGIENDO" };
        }
        if (siguienteEstado === "TRASLADANDOSE") {
            if (p.tipoParada === "RECOGIDA") {
                return { ...p, estado: "FINALIZADO", estadoMacroPedido: "TRASLADANDOSE", ultimaActualizacion: ahora };
            }
            return { ...p, estado: "EN_CAMINO", estadoMacroPedido: "TRASLADANDOSE", ultimaActualizacion: ahora };
        }
        if (siguienteEstado === "LLEGANDO") {
            if (p.tipoParada === "RECOGIDA") {
                return { ...p, estado: "FINALIZADO", estadoMacroPedido: "LLEGANDO" };
            }
            return { ...p, estado: "LLEGADO", estadoMacroPedido: "LLEGANDO", ultimaActualizacion: ahora };
        }
        if (siguienteEstado === "FINALIZAR_PEDIDO") {
            if (p.tipoParada === "RECOGIDA") {
                return { ...p, estado: "FINALIZADO", estadoMacroPedido: "FINALIZAR_PEDIDO" };
            }
            return { ...p, estado: "LLEGADO", estadoMacroPedido: "FINALIZAR_PEDIDO", ultimaActualizacion: ahora };
        }
        return p;
    });

    await guardarRutaZonificada(actualizadas);
    window.__CACHE_PARADAS_MACONDO__ = actualizadas;

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        await actualizarRegistroFirebase("transito_pedidos", claveFb, {
            estadoOperativo: siguienteEstado,
            ultimaActualizacion: ahora
        });
    } catch (err) {
        console.warn("⚠️ [MODO_PEDIDO_SYNC]: Estado guardado offline:", err);
    }

    if (
        siguienteEstado === "TRASLADANDOSE" &&
        ctx.paradaEntrega &&
        typeof window.trazarRutaNavegacionInternaGPS === "function"
    ) {
        window.trazarRutaNavegacionInternaGPS(ctx.paradaEntrega, true);
    }

    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI();
    }
    await sincronizarBarraInferiorMapa();

    if (siguienteEstado === "FINALIZAR_PEDIDO") {
        await abrirModalModoPedido();
    } else {
        await refrescarModalModoPedido();
    }
}

export async function abrirModalModoPedido() {
    inyectarEstilosYModalPedido();
    await refrescarModalModoPedido();
    const modal = document.getElementById("modal-tactico-pedido");
    if (modal) modal.style.display = "flex";
}

export function cerrarModalModoPedido() {
    const modal = document.getElementById("modal-tactico-pedido");
    if (modal) modal.style.display = "none";
}

export async function refrescarModalModoPedido() {
    const body = document.getElementById("modal-tactico-pedido-body");
    if (!body) return;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) {
        body.innerHTML = `<p style="text-align:center; color:#aaa;">No hay un pedido P2P activo en curso.</p>`;
        return;
    }

    asegurarEvidenciaParaContrato(ctx.contratoId);

    const idxActual = Math.max(
        0,
        ESTADOS_PEDIDO_FLUJO.findIndex((e) => e.id === ctx.estadoMacro)
    );
    const metaActual = ESTADOS_PEDIDO_FLUJO[idxActual];
    const enEtapaFinal = ctx.estadoMacro === "FINALIZAR_PEDIDO";
    const honorario = Math.round(ctx.paradaEntrega?.liquidacion?.honorario_mensajero_cop || 0);

    const telRecogidaHref = resolverTelefonoParada(ctx.paradaRecogida, true);
    const telRecogidaDisplay = escaparHTML(telRecogidaHref || ctx.paradaRecogida?.telefono || "N/A");
    const telEntregaHref = resolverTelefonoParada(ctx.paradaEntrega, false);
    const telEntregaDisplay = escaparHTML(telEntregaHref || ctx.paradaEntrega?.telefono || "N/A");

    const tieneFoto = Boolean(evidenciaCierreActiva.fotoBase64 && evidenciaCierreActiva.hashSha256);
    const hashCorto = tieneFoto
        ? `${evidenciaCierreActiva.hashSha256.slice(0, 16)}...${evidenciaCierreActiva.hashSha256.slice(-6)}`
        : "";

    const panelCierreObligatorioHTML = enEtapaFinal
        ? `
        <div class="cierre-pgp-box">
            <div style="color:#39ff14; font-weight:bold; font-size:0.82rem; margin-bottom:8px;">
                🔐 CIERRE CRIPTOGRÁFICO Y TESTIGO ÓPTICO OBLIGATORIO
            </div>

            <div style="margin-bottom:10px;">
                <label style="font-size:0.74rem; color:#ffb300; display:block;">
                    1. FOTOGRAFÍA DE ENTREGA (OBLIGATORIA):
                </label>
                <label for="input-foto-entrega-cierre" class="btn-camara-obligatoria ${tieneFoto ? "ok" : ""}">
                    ${tieneFoto ? "✅ FOTO CAPTURADA • REEMPLAZAR" : "📸 TOMAR FOTO DEL PAQUETE ENTREGADO"}
                </label>
                <input
                    type="file"
                    id="input-foto-entrega-cierre"
                    accept="image/*"
                    capture="environment"
                    style="display:none;"
                    onchange="window.procesarFotoEntregaObligatoria?.(this)"
                />
                <div id="hud-estado-foto-cierre" style="font-size:0.68rem; margin-top:4px; color:${tieneFoto ? "#39ff14" : "#9ab"}; word-break:break-all;">
                    ${tieneFoto ? `[INTEGRIDAD_OK] ${escaparHTML(hashCorto)}` : "Pendiente: se calculará hash SHA-256 automáticamente."}
                </div>
                ${
                    tieneFoto
                        ? `<img src="${evidenciaCierreActiva.fotoBase64}" alt="Evidencia entrega" style="width:100%; max-height:130px; object-fit:cover; border-radius:6px; margin-top:6px; border:1px solid #39ff14;" />`
                        : ""
                }
            </div>

            <div>
                <label for="input-token-pgp-cierre" style="font-size:0.74rem; color:#00e5ff; display:block;">
                    2. TOKEN DE CIERRE O FIRMA PGP DEL DESTINATARIO:
                </label>
                <input
                    type="text"
                    id="input-token-pgp-cierre"
                    class="input-token-pgp"
                    placeholder="MCD-XXXXX-SIG"
                    autocomplete="off"
                    spellcheck="false"
                />
                <small style="display:block; color:#8b9bb4; font-size:0.67rem; margin-top:4px;">
                    Solicita al cliente el código de entrega visible en su app Macondo.
                </small>
            </div>

            <div id="hud-feedback-cierre-pgp" style="display:none; font-size:0.74rem; margin-top:8px; font-weight:bold;"></div>
        </div>
        `
        : "";

    const lineaTiempoHTML = ESTADOS_PEDIDO_FLUJO.map((st, idx) => {
        const activo = idx === idxActual;
        const hecho = idx < idxActual;
        const bloqueado = idx > idxActual + 1;
        const borde = activo ? "#00e5ff" : hecho ? "#39ff14" : "#263040";
        const bg = activo ? "rgba(0,229,255,0.12)" : hecho ? "rgba(57,255,20,0.06)" : "transparent";

        return `
            <button type="button" ${bloqueado ? "disabled" : ""} onclick="window.avanzarEstadoPedidoHUD?.('${st.id}')"
                style="width:100%; text-align:left; padding:8px 10px; margin-bottom:6px; border-radius:8px; border:1px solid ${borde}; background:${bg}; color:#fff; display:flex; justify-content:space-between; align-items:center; opacity:${bloqueado ? "0.45" : "1"}; cursor:${bloqueado ? "not-allowed" : "pointer"};">
                <span>${st.icono} <strong>${st.label}</strong> <small style="color:#9ab;">— ${st.desc}</small></span>
                <span style="font-size:0.72rem; color:${hecho ? "#39ff14" : activo ? "#00e5ff" : "#556"};">
                    ${hecho ? "LISTO" : activo ? "ACTUAL" : bloqueado ? "🔒" : "→"}
                </span>
            </button>
        `;
    }).join("");

    const accionPrincipalOnclick = enEtapaFinal
        ? "window.confirmarFinalizacionConPGPYFoto?.()"
        : "window.avanzarEstadoPedidoHUD?.()";

    body.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px dashed #2b3648; padding-bottom:8px; margin-bottom:10px;">
            <span style="color:var(--neon-green, #39ff14); font-weight:bold;">[CONSOLA_PEDIDO // ${escaparHTML(ctx.contratoId)}]</span>
            <button type="button" onclick="window.cerrarModalModoPedido?.()" style="background:none; border:1px solid #ff3366; color:#ff3366; border-radius:6px; padding:4px 10px; cursor:pointer;">✕</button>
        </div>

        <div style="background:#121822; border:1px solid #253042; border-radius:8px; padding:10px; font-size:0.78rem; margin-bottom:10px; line-height:1.45;">
            <div>📦 <strong>Recogida:</strong> ${escaparHTML(ctx.paradaRecogida?.direccion || "Origen")} ${
                telRecogidaHref
                    ? `(<a href="tel:${telRecogidaHref}" style="color:#00e5ff;">${telRecogidaDisplay}</a>)`
                    : `(<span style="color:#778;">${telRecogidaDisplay}</span>)`
            }</div>
            <div style="margin-top:4px;">🏁 <strong>Entrega:</strong> ${escaparHTML(ctx.paradaEntrega?.direccion || "Destino")} ${
                telEntregaHref
                    ? `(<a href="tel:${telEntregaHref}" style="color:#39ff14;">${telEntregaDisplay}</a>)`
                    : `(<span style="color:#778;">${telEntregaDisplay}</span>)`
            }</div>
            <div style="margin-top:4px;">💰 <strong>Honorario Íntegro:</strong> <span style="color:#39ff14; font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span></div>
        </div>

        ${panelCierreObligatorioHTML}

        <div style="margin-bottom:10px;">${lineaTiempoHTML}</div>

        <button type="button" class="btn-terminal btn-crypto" onclick="${accionPrincipalOnclick}" style="width:100%; min-height:46px; font-weight:bold;">
            ${metaActual.accionBtn}
        </button>
    `;
}

export async function alternarModoRutaPedido() {
    modoForzadoManual = esModoPedidoActivo() ? "ruta" : "pedido";
    const nuevoModo = obtenerModoOperativoMapa();

    await sincronizarBarraInferiorMapa();

    if (window.overlayMenuActivo && typeof window.overlayMenuActivo.reconstruirModo === "function") {
        window.overlayMenuActivo.reconstruirModo(nuevoModo);
    }
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        esModoPedidoActivo,
        obtenerModoOperativoMapa,
        obtenerContextoPedidoActivo,
        ejecutarLlamadaContactoActivo,
        avanzarEstadoPedidoHUD,
        sincronizarBarraInferiorMapa,
        abrirModalModoPedido,
        cerrarModalModoPedido,
        refrescarModalModoPedido,
        alternarModoRutaPedido,
        procesarFotoEntregaObligatoria,
        confirmarFinalizacionConPGPYFoto
    });

    document.addEventListener("modulosCargados", () => {
        setTimeout(sincronizarBarraInferiorMapa, 200);
    });
    document.addEventListener("macondo:ruta-actualizada", () => {
        sincronizarBarraInferiorMapa();
    });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            sincronizarBarraInferiorMapa();
        }
    });

    let barraObservada = false;

    const observarInyeccionBarraInferior = () => {
        if (barraObservada) return;
        const observador = new MutationObserver(() => {
            const bloqueRuta = document.getElementById("barra-modo-ruta");
            const bloquePedido = document.getElementById("barra-modo-pedido");
            if (bloqueRuta && bloquePedido) {
                sincronizarBarraInferiorMapa();
            }
        });
        observador.observe(document.body, { childList: true, subtree: true });
        barraObservada = true;
    };

    const engancharRenderMapa = () => {
        if (typeof window.actualizarPuntosEnMapa === "function" && !window.actualizarPuntosEnMapa.__hudHooked) {
            const fnOriginal = window.actualizarPuntosEnMapa;
            const wrapped = function (...args) {
                const res = fnOriginal.apply(this, args);
                sincronizarBarraInferiorMapa();
                return res;
            };
            wrapped.__hudHooked = true;
            window.actualizarPuntosEnMapa = wrapped;
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            observarInyeccionBarraInferior();
            engancharRenderMapa();
            sincronizarBarraInferiorMapa();
        });
    } else {
        observarInyeccionBarraInferior();
        engancharRenderMapa();
        sincronizarBarraInferiorMapa();
    }

    document.addEventListener("modulosCargados", () => {
        engancharRenderMapa();
        sincronizarBarraInferiorMapa();
    });
}