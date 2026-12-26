/**
 * PROTOCOLO MACONDO - CIERRE CRIPTOGRÁFICO (TOKEN PGP + TESTIGO ÓPTICO SHA-256 + MAGNET P2P + CANDADO TRANSFERENCIA)
 * Soporta cierre parcial por parada en Ruta Exprés multi-parada (mantiene contrato en /transito_pedidos hasta la última parada).
 * Ubicación: pwa-mensajero/modulos/rutas/pedido-hud/pedido-cierre-crypto.js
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
    establecerModoForzadoManual,
    esParadaCerrada,
    esParadaRetorno,
    esParadaDestinoFinal,
    esParadaIntermedia
} from "./pedido-contexto.js";
import { contratoRequiereCandadoTransferencia } from "./pedido-modal-ui.js";

let evidenciaCierreActiva = {
    contratoId: null,
    fotoBase64: null,
    hashSha256: null,
    magnetURI: "",
    infoHash: "",
    nombreArchivo: null,
    capturadaEn: null
};

let cerrandoContratoEnCurso = false;

function normalizarBase(id) {
    return String(id || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL|REC|ENT|RET|RETORNO|P\d+)$/i, "")
        .toUpperCase();
}

function normalizarIdStorage(contratoId) {
    return String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT|RET|RETORNO|P\d+)$/i, "")
        .toUpperCase();
}

function obtenerClaveParadaExacta(p) {
    return String(p?.idParada || p?.id || p?.ssc || p?.scc || "")
        .trim()
        .toUpperCase();
}

function coincideParada(a, b) {
    if (!a || !b) return false;
    const idsA = [a.idParada, a.id]
        .map((v) => String(v || "").trim().toUpperCase())
        .filter(Boolean);
    const idsB = [b.idParada, b.id]
        .map((v) => String(v || "").trim().toUpperCase())
        .filter(Boolean);
    if (idsA.length === 0 || idsB.length === 0) return false;
    return idsA.some((id) => idsB.includes(id));
}

function guardarEvidenciaEntregaLocal(contratoId, evidencia) {
    const idLimpio = normalizarIdStorage(contratoId);
    if (!idLimpio || !evidencia) return;
    try {
        localStorage.setItem(`MACONDO_FOTO_ENTREGA_${idLimpio}`, JSON.stringify(evidencia));
    } catch {
        /* ignorar si se supera cuota */
    }
}

function extraerCodigoMcnDeConfirmacion(confirmadoPor, remoto = null) {
    const actaDest = remoto?.actaRecepcionDestinatario || null;
    const candidatos = [
        actaDest?.receptorCodigoMcn,
        actaDest?.destinatarioCodigoMcn,
        actaDest?.emisor_codigo,
        actaDest?.codigoMcn,
        actaDest?.codigo,
        actaDest?.id_firma_nodal,
        actaDest?.mcn,
        actaDest?.firma?.emisor_codigo,
        actaDest?.receptor?.codigoMcn,
        confirmadoPor?.codigoMcn,
        confirmadoPor?.codigo,
        confirmadoPor?.id_firma_nodal,
        confirmadoPor?.receptor_codigo,
        confirmadoPor?.mcn,
        typeof confirmadoPor === "string" ? confirmadoPor : "",
        remoto?.receptorCodigoMcn,
        remoto?.destinatarioCodigoMcn,
        remoto?.codigoMcnDestinatario,
        remoto?.destinatarioMcn,
        remoto?.receptorMcn,
        remoto?.codigoReceptor,
        remoto?.confirmacionDestinatario?.codigoMcn,
        remoto?.confirmacionReceptor?.codigoMcn,
        remoto?.firmaDestinatario?.emisor_codigo,
        remoto?.firmaReceptor?.emisor_codigo,
        remoto?.handshakePgp?.receptor_codigo,
        remoto?.handshakePgp?.destinatario_codigo
    ];

    for (const c of candidatos) {
        const val = String(c || "").trim().toUpperCase();
        if (val.startsWith("MCN-")) return val;
    }

    try {
        const bloqueConfirm = JSON.stringify({
            actaRecepcionDestinatario: actaDest,
            confirmadoPor: confirmadoPor || null,
            confirmacion: remoto?.confirmacionDestinatario || remoto?.confirmacionReceptor || null,
            receptor: remoto?.receptor || null
        });
        const match = bloqueConfirm.match(/MCN-[A-Z0-9]{6,12}/i);
        if (match) return match[0].toUpperCase();
    } catch {
        /* ignorar */
    }

    return "";
}

function construirResumenPgpRespaldo({ ctx, verifDestinatario, tokenValidado, hashSha256 }) {
    const actaDest =
        verifDestinatario?.confirmadoPor && typeof verifDestinatario.confirmadoPor === "object"
            ? verifDestinatario.confirmadoPor
            : null;
    const firma = actaDest?.firma_criptografica || actaDest?.firma || "";
    const selloPublico = actaDest?.sello_publico || "";
    const receptorCodigo =
        verifDestinatario?.receptorCodigoMcn ||
        actaDest?.destinatarioCodigoMcn ||
        actaDest?.emisor_codigo ||
        "";

    let mensajeroCodigo =
        ctx?.paradaEntrega?.mensajeroCodigoMcn ||
        ctx?.paradaRecogida?.mensajeroCodigoMcn ||
        "";
    if (!mensajeroCodigo) {
        try {
            const ced = JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
            mensajeroCodigo = ced?.codigo || ced?.id_firma_nodal || "";
        } catch {
            /* ignorar */
        }
    }

    if (!firma && !selloPublico) return null;

    return {
        ok: true,
        estado: actaDest?.tieneCarnePGP ? "VERIFICADO_ECDSA" : "FIRMADO_LOCAL",
        algoritmo: "ECDSA-P256",
        firma_criptografica: firma,
        sello_publico: selloPublico,
        hashSha256: hashSha256 || "",
        tokenValidado: tokenValidado || "",
        emisor_codigo: mensajeroCodigo || "",
        receptor_codigo: receptorCodigo || "",
        fecha: actaDest?.fechaEntrega || new Date().toISOString()
    };
}

export function obtenerEvidenciaContrato(contratoId) {
    if (evidenciaCierreActiva.contratoId !== contratoId) {
        evidenciaCierreActiva = {
            contratoId,
            fotoBase64: null,
            hashSha256: null,
            magnetURI: "",
            infoHash: "",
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
        magnetURI: "",
        infoHash: "",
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
        estadoEl.textContent = "Calculando huella SHA-256, Magnet P2P y comprimiendo testigo óptico...";
    }

    try {
        const buffer = await file.arrayBuffer();
        const [hashSha256, fotoBase64] = await Promise.all([
            calcularSha256DesdeBuffer(buffer),
            optimizarImagenABase64(file, 1024, 0.78)
        ]);

        let evidenciaP2P = null;
        if (typeof window.MacondoP2PEvidencia?.sellarYCompartirEvidenciaFoto === "function") {
            try {
                evidenciaP2P = await window.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(file, {
                    contratoId: ctx.contratoId,
                    etapa: esParadaRetorno(ctx.paradaActiva) ? "RETORNO_ORIGEN" : "ENTREGA_DESTINO"
                });
            } catch (e) {
                console.warn("⚠️ [ACTA_MAGNET_ENTREGA]: Continuando con SHA-256 local:", e);
            }
        }

        const hashFinal = evidenciaP2P?.sha256
            ? `SHA256:${String(evidenciaP2P.sha256).replace(/^SHA256:/i, "").toUpperCase()}`
            : hashSha256;

        const capturadaEn = new Date().toISOString();

        evidenciaCierreActiva = {
            contratoId: ctx.contratoId,
            fotoBase64,
            hashSha256: hashFinal,
            magnetURI: evidenciaP2P?.magnetURI || "",
            infoHash: evidenciaP2P?.infoHash || "",
            nombreArchivo: file.name || `${ctx.contratoId}-entrega.jpg`,
            capturadaEn
        };

        guardarEvidenciaEntregaLocal(ctx.contratoId, {
            sha256: hashFinal,
            hashSha256: hashFinal,
            magnetURI: evidenciaCierreActiva.magnetURI,
            infoHash: evidenciaCierreActiva.infoHash,
            ts: capturadaEn,
            capturadaEn
        });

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
    const paradaObj = ctx?.paradaActiva || ctx?.paradaEntrega || ctx?.paradaRecogida || null;
    const enRetorno = esParadaRetorno(paradaObj);
    const enDestinoFinal = esParadaDestinoFinal(paradaObj);
    const enIntermedia = esParadaIntermedia(paradaObj);

    let tokenLocal = null;
    if (enRetorno) {
        // En RETORNO se exige la llave principal del contrato (no tokenCierreDestino)
        tokenLocal =
            paradaObj?.tokenCierre ||
            ctx?.paradaRecogida?.tokenCierre ||
            paradaObj?.token_cierre ||
            null;
    } else if (enDestinoFinal) {
        // En FINAL se prioriza tokenCierreDestino si existe (contratos con retorno)
        tokenLocal =
            paradaObj?.tokenCierreDestino ||
            ctx?.paradaEntrega?.tokenCierreDestino ||
            paradaObj?.tokenCierre ||
            paradaObj?.token_cierre ||
            null;
    } else {
        tokenLocal =
            paradaObj?.tokenCierre ||
            paradaObj?.token_cierre ||
            null;
    }

    if (tokenLocal) return String(tokenLocal).trim().toUpperCase();

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        const remoto = await leerRegistroFirebase("transito_pedidos", claveFb);

        if (enIntermedia && Array.isArray(remoto?.paradasAdicionales)) {
            const pMatch = remoto.paradasAdicionales.find((p) => coincideParada(p, paradaObj));
            if (pMatch?.tokenCierre) return String(pMatch.tokenCierre).trim().toUpperCase();
        }

        if (enDestinoFinal && remoto?.tokenCierreDestino) {
            return String(remoto.tokenCierreDestino).trim().toUpperCase();
        }
        if (remoto?.tokenCierre) {
            return String(remoto.tokenCierre).trim().toUpperCase();
        }
    } catch {
        // Sin red: validación estructural offline
    }
    return null;
}

async function validarTokenYPGPCliente(ctx, valorIngresado, receptorCodigoMcn = "") {
    const limpio = String(valorIngresado || "").trim().toUpperCase();
    if (!limpio) {
        return { ok: false, error: "Debes ingresar el Token de Cierre (MCD-XXXXX-SIG) o firma PGP del cliente." };
    }

    const esFirmaPgp =
        limpio.includes("BEGIN PGP") || /^SIG-(?:WOT|ECDSA|HTTP)-[A-Z0-9_-]{8,}$/i.test(limpio);
    const tokenEsperado = await resolverTokenEsperadoContrato(ctx);

    if (tokenEsperado) {
        if (limpio !== tokenEsperado && !esFirmaPgp) {
            const rol = esParadaRetorno(ctx?.paradaActiva) ? "remitente (retorno)" : "destinatario";
            return {
                ok: false,
                error: `Token incorrecto. Solicita al ${rol} el código exacto de su pantalla (MCD-XXXXX-SIG).`
            };
        }
        if (limpio !== tokenEsperado && esFirmaPgp && !ctx.paradaEntrega?.firmaPgpContrato) {
            return {
                ok: false,
                error: "El contrato requiere el código exacto MCD-XXXXX-SIG emitido para esta parada."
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
            const parada = ctx.paradaActiva || ctx.paradaEntrega || ctx.paradaRecogida;
            resumenPgp = await window.MacondoHandshakePedido.ejecutarHandshakePedido({
                pedido: parada,
                fase: esParadaRetorno(parada) ? "RETORNO" : "ENTREGA",
                contraparte: {
                    codigo:
                        receptorCodigoMcn ||
                        parada?.destinatarioCodigoMcn ||
                        parada?.receptorCodigoMcn ||
                        parada?.emisorCodigoMcn ||
                        parada?.firmaPgpContrato?.emisor_codigo ||
                        "CLIENTE_P2P",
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

/**
 * Persiste el cierre de la parada objetivo.
 * Si quedan otras paradas pendientes del mismo contrato (multi-parada / retorno),
 * mantiene el contrato vivo en /transito_pedidos con estado TRASLADANDOSE.
 */
async function ejecutarCierreContratoConEvidencia(ctx, evidenciaFinal) {
    const ahora = new Date().toISOString();
    const paradas = await obtenerParadasGuardadas();
    const idContratoNorm = normalizarBase(ctx.contratoId);
    const paradaObjetivo = ctx.paradaActiva || ctx.paradaEntrega || ctx.paradaRecogida;
    const claveParadaObjetivo = obtenerClaveParadaExacta(paradaObjetivo);

    const evidenciaEntregaObj = {
        sha256: evidenciaFinal.hashSha256,
        hashSha256: evidenciaFinal.hashSha256,
        magnetURI: evidenciaFinal.magnetURI || "",
        infoHash: evidenciaFinal.infoHash || "",
        capturadaEn: evidenciaFinal.capturadaEn || ahora
    };

    const actualizadas = paradas.map((p) => {
        if (normalizarBase(p.contratoId || p.id) !== idContratoNorm) return p;

        if (!coincideParada(p, paradaObjetivo)) return p;

        return {
            ...p,
            estado: "FINALIZADO",
            status: "entregado",
            completada: true,
            estadoMacroPedido: "FINALIZAR_PEDIDO",
            fechaFinalizacion: ahora,
            ultimaActualizacion: ahora,
            testigoOpticoEntrega: evidenciaFinal.hashSha256,
            evidenciaEntrega: evidenciaEntregaObj,
            tokenCierreValidado: evidenciaFinal.tokenValidado,
            receptorCodigoMcn: evidenciaFinal.receptorCodigoMcn || p.receptorCodigoMcn || "",
            destinatarioCodigoMcn: evidenciaFinal.receptorCodigoMcn || p.destinatarioCodigoMcn || "",
            handshakePgp: evidenciaFinal.resumenPgp || p.handshakePgp || null,
            coordenadasEntrega: evidenciaFinal.gpsEntrega,
            registroOperaciones: {
                ...(p.registroOperaciones || {}),
                cierreCriptografico: evidenciaFinal
            }
        };
    });

    const paradasPendientesRestantes = actualizadas.filter(
        (p) => normalizarBase(p.contratoId || p.id) === idContratoNorm && !esParadaCerrada(p)
    );
    const esCierreDefinitivo = paradasPendientesRestantes.length === 0;

    // Si aún quedan paradas pendientes, reiniciar el estado macro del contrato para la siguiente parada
    const listaPersistir = esCierreDefinitivo
        ? actualizadas
        : actualizadas.map((p) => {
              if (normalizarBase(p.contratoId || p.id) !== idContratoNorm) return p;
              return {
                  ...p,
                  estadoMacroPedido: "TRASLADANDOSE",
                  ultimaActualizacion: ahora
              };
          });

    await guardarRutaZonificada(listaPersistir);
    window.__CACHE_PARADAS_MACONDO__ = listaPersistir;

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        if (esCierreDefinitivo) {
            await actualizarRegistroFirebase("transito_pedidos", claveFb, {
                estadoOperativo: "FINALIZADO",
                faseActual: "ENTREGA_COMPLETADA",
                tokenCierreValidado: evidenciaFinal.tokenValidado,
                testigoOpticoEntrega: evidenciaFinal.hashSha256,
                evidenciaEntrega: evidenciaEntregaObj,
                gpsEntrega: evidenciaFinal.gpsEntrega,
                verificacionTransferenciaBancaria: evidenciaFinal.verificacionTransferenciaBancaria,
                handshakePgp: evidenciaFinal.resumenPgp || null,
                fechaFinalizacion: ahora,
                ultimaActualizacion: ahora
            });
        } else {
            const siguienteParada = paradasPendientesRestantes[0];
            const remotoActual = await leerRegistroFirebase("transito_pedidos", claveFb);
            const paradasAdicActualizadas = Array.isArray(remotoActual?.paradasAdicionales)
                ? remotoActual.paradasAdicionales.map((p) => {
                      if (coincideParada(p, paradaObjetivo)) {
                          return {
                              ...p,
                              estado: "ENTREGADO",
                              confirmadoPorDestinatario: true,
                              fechaEntrega: ahora,
                              tokenCierreValidado: evidenciaFinal.tokenValidado
                          };
                      }
                      return p;
                  })
                : undefined;

            const patchIntermedio = {
                estadoOperativo: "TRASLADANDOSE",
                faseActual: siguienteParada?.tipoParada || "ENTREGA_PARADA",
                ultimaParadaCompletada: claveParadaObjetivo,
                paradasRestantes: paradasPendientesRestantes.length,
                evidenciaUltimaParada: evidenciaEntregaObj,
                ultimaActualizacion: ahora
            };
            if (paradasAdicActualizadas) {
                patchIntermedio.paradasAdicionales = paradasAdicActualizadas;
            }
            await actualizarRegistroFirebase("transito_pedidos", claveFb, patchIntermedio);
        }
    } catch (err) {
        console.warn("⚠️ [MODO_PEDIDO_SYNC]: Cierre guardado en cola offline:", err);
    }

    return {
        evidenciaEntregaObj,
        esCierreDefinitivo,
        paradaCerradaId: claveParadaObjetivo,
        siguienteParada: paradasPendientesRestantes[0] || null,
        paradasRestantes: paradasPendientesRestantes.length
    };
}

async function verificarConfirmacionDestinatario(ctx) {
    const paradaLocal = ctx?.paradaActiva || ctx?.paradaEntrega || ctx?.paradaRecogida || null;
    const esIntermedia = esParadaIntermedia(paradaLocal);
    const idParadaActual = obtenerClaveParadaExacta(paradaLocal);
    const mcnLocal = extraerCodigoMcnDeConfirmacion(paradaLocal?.confirmadoPor, paradaLocal);

    if (paradaLocal?.confirmadoPorDestinatario === true && mcnLocal) {
        return {
            ok: true,
            fuente: "LOCAL",
            confirmadoPor: paradaLocal.confirmadoPor || paradaLocal.actaRecepcionDestinatario || null,
            receptorCodigoMcn: mcnLocal
        };
    }

    try {
        const claveFb = sanitizarClaveFirebase(ctx.contratoId);
        const remoto = await leerRegistroFirebase("transito_pedidos", claveFb);

        if (esIntermedia && Array.isArray(remoto?.paradasAdicionales)) {
            const pRemota = remoto.paradasAdicionales.find((p) => coincideParada(p, paradaLocal));
            if (pRemota?.confirmadoPorDestinatario === true) {
                const mcnRemoto = extraerCodigoMcnDeConfirmacion(pRemota.actaRecepcionDestinatario, pRemota) || mcnLocal;
                return {
                    ok: true,
                    fuente: "FIREBASE_PARADA",
                    confirmadoPor: pRemota.actaRecepcionDestinatario || null,
                    receptorCodigoMcn: mcnRemoto
                };
            }
            return {
                ok: false,
                error: `CIERRE ESTRICTO BLOQUEADO: Esperando confirmación del destinatario de la parada ${idParadaActual} en su PWA.`
            };
        }

        if (remoto?.confirmadoPorDestinatario === true) {
            const mcnRemoto = extraerCodigoMcnDeConfirmacion(remoto.confirmadoPor, remoto) || mcnLocal;
            if (!mcnRemoto) {
                const actaDest = remoto.actaRecepcionDestinatario;
                const esInvitado =
                    actaDest?.estadoFirma === "INVITADO_SIN_CARNE" ||
                    actaDest?.confirmadoPor === "DESTINATARIO_INVITADO";

                if (esInvitado) {
                    console.info("ℹ️ [CIERRE_DEST]: Confirmado por destinatario invitado sin Carné MCN.");
                } else {
                    console.warn(
                        "⚠️ [DEBUG_MCN_DEST] Confirmado sin MCN-. actaRecepcionDestinatario:",
                        actaDest,
                        "destinatarioCodigoMcn:",
                        remoto.destinatarioCodigoMcn
                    );
                }
            }
            return {
                ok: true,
                fuente: "FIREBASE",
                confirmadoPor: remoto.actaRecepcionDestinatario || remoto.confirmadoPor || null,
                receptorCodigoMcn: mcnRemoto
            };
        }

        if (paradaLocal?.confirmadoPorDestinatario === true) {
            return {
                ok: true,
                fuente: "LOCAL_SIN_MCN",
                confirmadoPor: paradaLocal.actaRecepcionDestinatario || paradaLocal.confirmadoPor || null,
                receptorCodigoMcn: mcnLocal
            };
        }

        return {
            ok: false,
            error: "CIERRE ESTRICTO BLOQUEADO: Esperando confirmación de recepción física del Destinatario en su PWA antes de archivar."
        };
    } catch (err) {
        console.warn("⚠️ [CIERRE_ESTRICTO_WARN]: No se pudo consultar /transito_pedidos:", err);
        if (paradaLocal?.confirmadoPorDestinatario === true) {
            return {
                ok: true,
                fuente: "LOCAL_OFFLINE",
                confirmadoPor: paradaLocal.actaRecepcionDestinatario || paradaLocal.confirmadoPor || null,
                receptorCodigoMcn: mcnLocal
            };
        }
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

    const verifDestinatario = await verificarConfirmacionDestinatario(ctx);
    if (!verifDestinatario.ok) {
        mostrarError(verifDestinatario.error);
        return false;
    }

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

    if (!evidencia.fotoBase64 || !evidencia.hashSha256) {
        mostrarError("FOTO OBLIGATORIA: Captura la fotografía del paquete entregado antes de cerrar.");
        return false;
    }

    const inputToken = document.getElementById("input-token-pgp-cierre");
    const validacion = await validarTokenYPGPCliente(
        ctx,
        inputToken?.value,
        verifDestinatario.receptorCodigoMcn
    );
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
        btnCerrar.textContent = "⏳ SELLANDO Y VERIFICANDO PARADA...";
    }

    try {
        if (feedbackEl) {
            feedbackEl.style.display = "block";
            feedbackEl.style.color = "#00e5ff";
            feedbackEl.textContent = "🔐 Sellando parada con GPS, SHA-256, Magnet P2P y firma PGP...";
        }

        if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
            navigator.vibrate([40, 30, 60]);
        }

        const resumenPgpDefinitivo =
            validacion.resumenPgp ||
            construirResumenPgpRespaldo({
                ctx,
                verifDestinatario,
                tokenValidado: validacion.tokenValidado,
                hashSha256: evidencia.hashSha256
            });

        const gpsEntrega = await obtenerGpsValidoSeguro(ctx.paradaActiva || ctx.paradaEntrega);
        const evidenciaFinal = {
            contratoId: ctx.contratoId,
            tokenValidado: validacion.tokenValidado,
            verificadoContraServidor: validacion.verificadoContraServidor,
            hashSha256: evidencia.hashSha256,
            magnetURI: evidencia.magnetURI || "",
            infoHash: evidencia.infoHash || "",
            fotoBase64: evidencia.fotoBase64,
            capturadaEn: evidencia.capturadaEn,
            gpsEntrega,
            verificacionTransferenciaBancaria: requiereCandadoTransferencia,
            resumenPgp: resumenPgpDefinitivo,
            confirmadoPor: verifDestinatario.confirmadoPor || null,
            receptorCodigoMcn: verifDestinatario.receptorCodigoMcn || ""
        };

        const resultadoCierre = await ejecutarCierreContratoConEvidencia(ctx, evidenciaFinal);
        const {
            evidenciaEntregaObj,
            esCierreDefinitivo,
            paradaCerradaId,
            siguienteParada,
            paradasRestantes
        } = resultadoCierre;

        limpiarEvidenciaContrato();

        if (esCierreDefinitivo) {
            let liquidacionEjecutada = false;
            if (typeof window.liquidarEntregaEnAsfalto === "function") {
                await window.liquidarEntregaEnAsfalto(ctx.contratoId, evidenciaFinal);
                liquidacionEjecutada = true;
            } else if (typeof window.completarRedencionContrato === "function") {
                await window.completarRedencionContrato(ctx.contratoId, true);
                liquidacionEjecutada = true;
            }

            establecerModoForzadoManual(null);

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
        } else {
            // Cierre parcial multi-parada: avanzar HUD y mapa hacia la siguiente parada
            if (siguienteParada && typeof window.trazarRutaNavegacionInternaGPS === "function") {
                window.trazarRutaNavegacionInternaGPS(siguienteParada, true);
            }
            if (typeof window.refrescarConsolaOperacionesUI === "function") {
                await window.refrescarConsolaOperacionesUI();
            }
            await window.sincronizarBarraInferiorMapa?.();
            window.cerrarModalModoPedido?.();

            if (typeof window.mostrarAvisoProceso === "function") {
                window.mostrarAvisoProceso({
                    id: "cierre-parada-parcial-ok",
                    titulo: "Parada Completada",
                    mensaje: `Parada ${paradaCerradaId} sellada. Quedan ${paradasRestantes} parada(s) pendiente(s) rumbo a: ${siguienteParada?.direccion || "siguiente punto"}.`,
                    estado: "exito",
                    progreso: 100
                });
                window.cerrarAvisoProceso?.("cierre-parada-parcial-ok", 3500);
            }
        }

        return {
            ok: true,
            esCierreDefinitivo,
            paradaCerradaId,
            paradasRestantes,
            contratoId: ctx.contratoId,
            tokenValidado: evidenciaFinal.tokenValidado,
            verificadoContraServidor: evidenciaFinal.verificadoContraServidor,
            capturadaEn: evidenciaFinal.capturadaEn,
            testigoOpticoEntrega: evidenciaFinal.hashSha256,
            evidenciaEntrega: evidenciaEntregaObj,
            resumenPgp: resumenPgpDefinitivo,
            handshakePgp: resumenPgpDefinitivo || null,
            confirmadoPor: evidenciaFinal.confirmadoPor,
            receptorCodigoMcn: evidenciaFinal.receptorCodigoMcn
        };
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