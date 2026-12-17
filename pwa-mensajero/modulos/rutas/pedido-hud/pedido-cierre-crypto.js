/**
 * PROTOCOLO MACONDO - CIERRE CRIPTOGRÁFICO (TOKEN PGP + TESTIGO ÓPTICO SHA-256 + CANDADO TRANSFERENCIA)
 * Ubicación: D:\Proyectos Kevin\Nueva carpeta\htdocs\pwa-gremio-mensajeria\pwa-mensajero\modulos\rutas\pedido-hud\pedido-cierre-crypto.js
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../../mensajero-persistencia.js";
import {
    actualizarRegistroFirebase,
    leerRegistroFirebase,
    sanitizarClaveFirebase
} from "../../firebase-pool-config.js";
import {
    obtenerContextoPedidoActivo,
    obtenerGpsValidoSeguro,
    establecerModoForzadoManual
} from "./pedido-contexto.js";
import { contratoRequiereCandadoTransferencia } from "./pedido-modal-ui.js";

let evidenciaCierreActiva = {
    contratoId: null,
    fotoBase64: null,
    hashSha256: null,
    nombreArchivo: null,
    capturadaEn: null
};

let cerrandoContratoEnCurso = false;

function normalizarBase(id) {
    return String(id || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
}

export function obtenerEvidenciaContrato(contratoId) {
    if (evidenciaCierreActiva.contratoId !== contratoId) {
        evidenciaCierreActiva = {
            contratoId,
            fotoBase64: null,
            hashSha256: null,
            nombreArchivo: null,
            capturadaEn: null
        };
    }
    return evidenciaCierreActiva;
}

export function limpiarEvidenciaContrato() {
    evidenciaCierreActiva = {
        contratoId: null,
        fotoBase64: null,
        hashSha256: null,
        nombreArchivo: null,
        capturadaEn: null
    };
}

async function calcularSha256DesdeBuffer(arrayBuffer) {
    if (typeof crypto !== "undefined" && crypto.subtle) {
        const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
        const hex = Array.from(new Uint8Array(hashBuffer))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();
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
                canvas.getContext("2d").drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/jpeg", calidad));
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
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

        await window.refrescarModalModoPedido?.();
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
    } catch {
        // Sin red: validación estructural offline
    }
    return null;
}

async function validarTokenYPGPCliente(ctx, valorIngresado) {
    const limpio = String(valorIngresado || "").trim().toUpperCase();
    if (!limpio) {
        return { ok: false, error: "Debes ingresar el Token de Cierre (MCD-XXXXX-SIG) o firma PGP del cliente." };
    }

    const esFirmaPgp =
        limpio.includes("BEGIN PGP") || /^SIG-(?:WOT|ECDSA|HTTP)-[A-Z0-9_-]{8,}$/i.test(limpio);
    const tokenEsperado = await resolverTokenEsperadoContrato(ctx);

    if (tokenEsperado) {
        if (limpio !== tokenEsperado && !esFirmaPgp) {
            return {
                ok: false,
                error: "Token incorrecto. Solicita al destinatario el código exacto de su pantalla (MCD-XXXXX-SIG)."
            };
        }
        if (limpio !== tokenEsperado && esFirmaPgp && !ctx.paradaEntrega?.firmaPgpContrato) {
            return {
                ok: false,
                error: "El contrato requiere el código exacto MCD-XXXXX-SIG emitido al destinatario."
            };
        }
    } else {
        const formatoValido = /^MCD-[A-Z0-9]{4,10}-SIG$/i.test(limpio) || esFirmaPgp;
        if (!formatoValido) {
            return {
                ok: false,
                error: "Formato inválido. Debe corresponder al patrón MCD-XXXXX-SIG o firma PGP."
            };
        }
    }

    let resumenPgp = null;
    try {
        if (
            typeof window.MacondoIdentidadWoT?.verificarFirmaPayload === "function" &&
            ctx.paradaEntrega?.firmaPgpContrato
        ) {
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
                    esMingaSolidaria:
                        Number(parada?.liquidacion?.honorario_mensajero_cop ?? parada?.precioEspecifico ?? 1) === 0,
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
    const idContratoNorm = normalizarBase(ctx.contratoId);

    const actualizadas = paradas.map((p) => {
        if (normalizarBase(p.contratoId || p.id) !== idContratoNorm) return p;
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
            verificacionTransferenciaBancaria: evidenciaFinal.verificacionTransferenciaBancaria,
            handshakePgp: evidenciaFinal.resumenPgp || null,
            fechaFinalizacion: ahora,
            ultimaActualizacion: ahora
        });
    } catch (err) {
        console.warn("⚠️ [MODO_PEDIDO_SYNC]: Cierre guardado en cola offline:", err);
    }
}

/**
 * Verifica que el destinatario haya co-firmado la recepción física en Firebase
 * antes de permitir que el mensajero archive el contrato (Cierre Bilateral Estricto).
 */
async function verificarConfirmacionDestinatario(ctx) {
    const paradaLocal = ctx?.paradaEntrega || ctx?.paradaRecogida || null;
    if (paradaLocal?.confirmadoPorDestinatario === true) {
        return { ok: true, fuente: "LOCAL" };
    }

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        const remoto = await leerRegistroFirebase("transito_pedidos", claveFb);
        if (remoto?.confirmadoPorDestinatario === true) {
            return { ok: true, fuente: "FIREBASE", confirmadoPor: remoto.confirmadoPor || null };
        }
        return {
            ok: false,
            error: "CIERRE ESTRICTO BLOQUEADO: Esperando confirmación de recepción física del Destinatario en su PWA antes de archivar."
        };
    } catch (err) {
        console.warn("⚠️ [CIERRE_ESTRICTO_WARN]: No se pudo consultar /transito_pedidos:", err);
        return {
            ok: false,
            error: "No se pudo verificar la confirmación del Destinatario en red. Reintenta con conexión."
        };
    }
}

export async function confirmarFinalizacionConPGPYFoto() {
    if (cerrandoContratoEnCurso) return false;

    const ctx = await obtenerContextoPedidoActivo();
    if (!ctx) return false;

    const feedbackEl = document.getElementById("hud-feedback-cierre-pgp");
    const btnCerrar =
        document.getElementById("btn-confirmar-cierre-pgp") ||
        document.querySelector("#modal-tactico-pedido-body .btn-crypto");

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

    // 0. Candado de Cierre Bilateral Estricto: exigir confirmación previa del Destinatario
    const verifDestinatario = await verificarConfirmacionDestinatario(ctx);
    if (!verifDestinatario.ok) {
        mostrarError(verifDestinatario.error);
        return false;
    }

    // 1. Candado Antifraude para cobros por transferencia al entregar
    const requiereCandadoTransferencia = contratoRequiereCandadoTransferencia(ctx);
    const chkAntifraude = document.getElementById("chk-antifraude-transferencia-ok");
    if (requiereCandadoTransferencia && !chkAntifraude?.checked) {
        mostrarError(
            "CANDADO ANTIFRAUDE: Marca la casilla confirmando el ingreso real de la transferencia en tu app bancaria antes de cerrar."
        );
        chkAntifraude?.focus();
        return false;
    }

    const evidencia = obtenerEvidenciaContrato(ctx.contratoId);

    // 2. Bloqueo por fotografía obligatoria
    if (!evidencia.fotoBase64 || !evidencia.hashSha256) {
        mostrarError("FOTO OBLIGATORIA: Captura la fotografía del paquete entregado antes de cerrar.");
        return false;
    }

    // 3. Bloqueo por token / firma PGP
    const inputToken = document.getElementById("input-token-pgp-cierre");
    const validacion = await validarTokenYPGPCliente(ctx, inputToken?.value);
    if (!validacion.ok) {
        mostrarError(validacion.error);
        inputToken?.focus();
        return false;
    }

    cerrandoContratoEnCurso = true;
    const textoOriginalBtn = btnCerrar ? btnCerrar.textContent : "";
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
            hashSha256: evidencia.hashSha256,
            fotoBase64: evidencia.fotoBase64,
            capturadaEn: evidencia.capturadaEn,
            gpsEntrega,
            verificacionTransferenciaBancaria: requiereCandadoTransferencia,
            resumenPgp: validacion.resumenPgp
        };

        await ejecutarCierreContratoConEvidencia(ctx, evidenciaFinal);

        let liquidacionEjecutada = false;
        if (typeof window.liquidarEntregaEnAsfalto === "function") {
            await window.liquidarEntregaEnAsfalto(ctx.contratoId, evidenciaFinal);
            liquidacionEjecutada = true;
        } else if (typeof window.completarRedencionContrato === "function") {
            await window.completarRedencionContrato(ctx.contratoId, true);
            liquidacionEjecutada = true;
        }

        limpiarEvidenciaContrato();
        establecerModoForzadoManual(null);

        // Evita doble renderizado: liquidarEntregaEnAsfalto ya invoca refrescarSuperficiesPostCierre()
        if (!liquidacionEjecutada) {
            if (typeof window.refrescarConsolaOperacionesUI === "function") {
                await window.refrescarConsolaOperacionesUI();
            }
            await window.sincronizarBarraInferiorMapa?.();
        }

        window.cerrarModalModoPedido?.();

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
        return true;
    } finally {
        cerrandoContratoEnCurso = false;
        if (btnCerrar) {
            btnCerrar.disabled = false;
            btnCerrar.style.opacity = "1";
            if (textoOriginalBtn) {
                btnCerrar.textContent = textoOriginalBtn;
            }
        }
    }
}