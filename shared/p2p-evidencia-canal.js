/**
 * PROTOCOLO MACONDO P2P - ORQUESTADOR / FACHADA WEBRTC + WEBTORRENT
 * Ubicación: shared/p2p-evidencia-canal.js
 * Requiere: shared/p2p/{p2p-config-utils,p2p-webtorrent,p2p-notificaciones-ui,p2p-signaling-rtdb}.js
 */
(function (global) {
    "use strict";

    const ns = global.__MACONDO_P2P_INTERNAL__ || {};
    const faltantes = ["CONFIG", "utils", "webtorrent", "ui", "signaling"].filter((k) => !ns[k]);
    if (faltantes.length > 0) {
        console.error(
            `❌ [P2P_BOOT]: Faltan en __MACONDO_P2P_INTERNAL__: ${faltantes.join(", ")}. Verifica orden de scripts y caché del SW.`
        );
        return;
    }
    const { CONFIG, utils, webtorrent, ui, signaling } = ns;
    const canalesActivos = new Map();

    async function iniciarCanalChatP2P({
        contratoId,
        rolEnPedido = "MENSAJERO",
        canalSubClave = "",
        onMensajeRecibido = null,
        onEstadoCambio = null,
        forzarReinicio = false
    }) {
        const meta = utils.resolverClaveCanal(contratoId, canalSubClave);
        if (!meta.clave) throw new Error("contratoId inválido para canal WebRTC");

        const canalExistente = canalesActivos.get(meta.claveMapa);
        if (!forzarReinicio && canalExistente && canalExistente.esReutilizable?.()) {
            canalExistente.actualizarCallbacks({ onMensajeRecibido, onEstadoCambio });
            console.debug(
                `ℹ️ [P2P_SIG][${rolEnPedido}:${meta.tagCanal}]: Reutilizando canal ${meta.claveMapa} (estado=${canalExistente.obtenerEstado()}).`
            );
            return canalExistente;
        }

        cerrarCanalChatP2P(contratoId, false, meta.subClaveNorm);

        const pc = new RTCPeerConnection({
            iceServers: CONFIG.ICE_SERVERS,
            iceTransportPolicy: "all"
        });
        const sessionId = `SIG_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const colaPendienteP2P = [];
        let cbMensaje = typeof onMensajeRecibido === "function" ? onMensajeRecibido : null;
        let cbEstado = typeof onEstadoCambio === "function" ? onEstadoCambio : null;
        let dataChannel = null;
        let pollTimer = null;
        let watcherOfferTimer = null;
        let timerReconexion = null;
        let timerDisconnect = null;
        let cerrado = false;
        let estadoActual = "INICIANDO_P2P";
        let candidatosLocales = 0;

        const ctxUi = { contratoId, ...meta, rolEnPedido };

        const detenerPolling = () => {
            if (pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
            }
        };
        const detenerWatcherOffer = () => {
            if (watcherOfferTimer) {
                clearInterval(watcherOfferTimer);
                watcherOfferTimer = null;
            }
        };
        const limpiarTimerReconexion = () => {
            if (timerReconexion) {
                clearTimeout(timerReconexion);
                timerReconexion = null;
            }
        };
        const limpiarTimerDisconnect = () => {
            if (timerDisconnect) {
                clearTimeout(timerDisconnect);
                timerDisconnect = null;
            }
        };

        const cerrarPcSeguro = () => {
            limpiarTimerDisconnect();
            if (dataChannel) {
                dataChannel.onopen = null;
                dataChannel.onclose = null;
                dataChannel.onerror = null;
                dataChannel.onmessage = null;
                try {
                    dataChannel.close();
                } catch {
                    /* ignorar */
                }
            }
            if (pc) {
                pc.oniceconnectionstatechange = null;
                pc.onicecandidate = null;
                pc.onicecandidateerror = null;
                pc.onconnectionstatechange = null;
                pc.ondatachannel = null;
                try {
                    pc.close();
                } catch {
                    /* ignorar */
                }
            }
        };

        const notificarEstado = (estado) => {
            estadoActual = estado;
            if (typeof cbEstado === "function") cbEstado(estado);
        };

        const detenerCanalPorContratoCerrado = (motivo) => {
            if (cerrado) return;
            cerrado = true;
            detenerPolling();
            detenerWatcherOffer();
            limpiarTimerReconexion();
            cerrarPcSeguro();
            if (canalesActivos.get(meta.claveMapa) === apiCanal) {
                canalesActivos.delete(meta.claveMapa);
            }
            console.info(
                `ℹ️ [P2P_SIG][${rolEnPedido}:${meta.tagCanal}]: Canal detenido (${motivo}). Contrato cerrado o sin permisos.`
            );
            notificarEstado("P2P_CERRADO_REMOTO");
        };

        const programarReconexionP2P = (motivo) => {
            if (cerrado || timerReconexion) return;
            limpiarTimerDisconnect();
            notificarEstado("P2P_RECONECTANDO");
            console.warn(
                `🔄 [P2P_RETRY][${rolEnPedido}:${meta.tagCanal}]: Reintentando en ${CONFIG.RECONNECT_DELAY_MS}ms (${motivo})...`
            );
            timerReconexion = setTimeout(async () => {
                timerReconexion = null;
                if (cerrado) return;
                try {
                    const urlEstado = `${utils.obtenerBaseUrl()}/transito_pedidos/${encodeURIComponent(meta.clave)}/estadoOperativo.json`;
                    const chk = await fetch(urlEstado, { cache: "no-store" });
                    if (chk.status === 401 || chk.status === 403) {
                        detenerCanalPorContratoCerrado(`HTTP_${chk.status}_CHECK_RETRY`);
                        return;
                    }
                    if (chk.ok) {
                        const val = await chk.json();
                        if (val === null) {
                            detenerCanalPorContratoCerrado("CONTRATO_FINALIZADO");
                            return;
                        }
                    }
                } catch {
                    /* si está offline, continúa con el reintento local */
                }
                if (cerrado) return;
                iniciarCanalChatP2P({
                    contratoId,
                    rolEnPedido,
                    canalSubClave: meta.subClaveNorm,
                    onMensajeRecibido: cbMensaje,
                    onEstadoCambio: cbEstado,
                    forzarReinicio: true
                });
            }, CONFIG.RECONNECT_DELAY_MS);
        };

        const vaciarColaPendiente = () => {
            if (!dataChannel || dataChannel.readyState !== "open" || colaPendienteP2P.length === 0) return;

            console.log(
                `📤 [P2P_COLA][${rolEnPedido}:${meta.tagCanal}]: Vaciando ${colaPendienteP2P.length} mensaje(s) pendiente(s)...`
            );
            while (colaPendienteP2P.length > 0) {
                const item = colaPendienteP2P.shift();
                try {
                    dataChannel.send(JSON.stringify(item));
                    console.log(`✅ [P2P_COLA][${rolEnPedido}:${meta.tagCanal}]: Enviado encolado ${item.id}`);
                } catch (err) {
                    console.warn(
                        `⚠️ [P2P_COLA][${rolEnPedido}:${meta.tagCanal}]: Falló envío de ${item.id}, reencolando:`,
                        err?.message || err
                    );
                    colaPendienteP2P.unshift(item);
                    break;
                }
            }
        };

        const procesarTramaEntrante = async (rawData) => {
            try {
                let texto = rawData;
                if (rawData instanceof Blob) {
                    texto = await rawData.text();
                } else if (rawData instanceof ArrayBuffer) {
                    texto = new TextDecoder().decode(rawData);
                }
                const msg = JSON.parse(texto);
                const origenLog = utils.obtenerEtiquetaEmisor(msg.rol, msg.subClave || meta.subClaveNorm);
                console.log(
                    `📥 [P2P_RX][${rolEnPedido}:${meta.tagCanal} <- ${origenLog}]: Recibido ${msg.id} ("${msg.texto || ""}")`
                );
                utils.guardarMensajeLocal(meta.historialLocalKey, msg);
                ui.notificarMensajeEntrante(msg, ctxUi);
                if (typeof cbMensaje === "function") cbMensaje(msg);
            } catch (err) {
                console.warn(`⚠️ [P2P_RX][${rolEnPedido}:${meta.tagCanal}]: Trama inválida:`, err?.message || err);
            }
        };

        const enlazarDataChannel = (dc) => {
            dataChannel = dc;
            dc.onopen = () => {
                if (cerrado) return;
                limpiarTimerDisconnect();
                limpiarTimerReconexion();
                console.log(
                    `✅ [P2P_DC][${rolEnPedido}:${meta.tagCanal}]: DataChannel abierto. Cola=${colaPendienteP2P.length}`
                );
                notificarEstado("P2P_CONECTADO");
                vaciarColaPendiente();
            };
            dc.onclose = () => {
                if (!cerrado) notificarEstado("P2P_CERRADO");
            };
            dc.onerror = (err) => {
                if (cerrado) return;
                const msgErr = String(err?.error?.message || err?.message || "");
                if (/User-Initiated Abort|Close called/i.test(msgErr)) return;
                console.warn(`⚠️ [P2P_DC][${rolEnPedido}:${meta.tagCanal}]: Error en DataChannel:`, msgErr || err);
                programarReconexionP2P("DC_ERROR");
            };
            dc.onmessage = (ev) => procesarTramaEntrante(ev.data);

            if (dc.readyState === "open") {
                limpiarTimerDisconnect();
                limpiarTimerReconexion();
                console.log(
                    `✅ [P2P_DC][${rolEnPedido}:${meta.tagCanal}]: DataChannel ya estaba abierto al enlazar. Cola=${colaPendienteP2P.length}`
                );
                notificarEstado("P2P_CONECTADO");
                vaciarColaPendiente();
            }
        };

        pc.oniceconnectionstatechange = () => {
            if (cerrado) return;
            console.log(`🧊 [P2P_ICE][${rolEnPedido}:${meta.tagCanal}]: ${pc.iceConnectionState}`);
            if (pc.iceConnectionState === "failed") {
                limpiarTimerDisconnect();
                programarReconexionP2P("ICE_FAILED");
            } else if (pc.iceConnectionState === "disconnected") {
                limpiarTimerDisconnect();
                timerDisconnect = setTimeout(() => {
                    timerDisconnect = null;
                    if (
                        !cerrado &&
                        (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed")
                    ) {
                        programarReconexionP2P("ICE_DISCONNECTED");
                    }
                }, CONFIG.DISCONNECT_GRACE_MS);
            } else if (
                (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") &&
                dataChannel?.readyState === "open"
            ) {
                limpiarTimerDisconnect();
                limpiarTimerReconexion();
                notificarEstado("P2P_CONECTADO");
                vaciarColaPendiente();
            }
        };

        pc.onicecandidate = (ev) => {
            if (cerrado) return;
            if (ev.candidate) {
                candidatosLocales++;
                console.log(
                    `🛰️ [P2P_CAND][${rolEnPedido}:${meta.tagCanal}] #${candidatosLocales}: ${ev.candidate.type} ${ev.candidate.protocol}`
                );
            } else {
                console.log(
                    `🏁 [P2P_CAND][${rolEnPedido}:${meta.tagCanal}]: recolección ICE finalizada (${candidatosLocales} candidatos).`
                );
            }
        };

        pc.onicecandidateerror = (ev) => {
            if (cerrado) return;
            if (ev.errorCode === 701) {
                console.debug(
                    `ℹ️ [P2P_CAND_STUN][${rolEnPedido}:${meta.tagCanal}]: 701 ${ev.errorText || ""} (${ev.url || ""})`
                );
                return;
            }
            console.warn(
                `⚠️ [P2P_CAND_ERR][${rolEnPedido}:${meta.tagCanal}]: ${ev.errorCode} ${ev.errorText || ""} (${ev.url || ""})`
            );
        };

        pc.onconnectionstatechange = () => {
            if (cerrado) return;
            console.log(`🔌 [P2P_CONN][${rolEnPedido}:${meta.tagCanal}]: ${pc.connectionState}`);
        };

        const obtenerInstanciaVigente = () => canalesActivos.get(meta.claveMapa) || apiCanal;

        const apiCanal = {
            enviarTexto(texto, adjuntoEvidencia = null) {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.enviarTexto(texto, adjuntoEvidencia);

                const limpio = String(texto || "").trim();
                if (!limpio && !adjuntoEvidencia) return { ok: false, motivo: "MENSAJE_VACIO" };

                const paquete = {
                    id: `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    emisor: utils.obtenerCodigoLocal(),
                    rol: rolEnPedido,
                    subClave: meta.subClaveNorm,
                    texto: limpio,
                    evidencia: adjuntoEvidencia,
                    ts: Date.now()
                };

                utils.guardarMensajeLocal(meta.historialLocalKey, paquete);

                if (dataChannel && dataChannel.readyState === "open") {
                    try {
                        dataChannel.send(JSON.stringify(paquete));
                        console.log(`📤 [P2P_TX][${rolEnPedido}:${meta.tagCanal}]: Enviado en vivo ${paquete.id}`);
                        return { ok: true, enviadoP2P: true, mensaje: paquete };
                    } catch (err) {
                        console.warn(
                            `⚠️ [P2P_TX][${rolEnPedido}:${meta.tagCanal}]: Error en send(), encolando ${paquete.id}:`,
                            err?.message || err
                        );
                        colaPendienteP2P.push(paquete);
                        return {
                            ok: true,
                            enviadoP2P: false,
                            bufferedLocal: true,
                            encoladoP2P: true,
                            mensaje: paquete
                        };
                    }
                }

                colaPendienteP2P.push(paquete);
                console.log(
                    `🗂️ [P2P_COLA][${rolEnPedido}:${meta.tagCanal}]: Encolado ${paquete.id} (total=${colaPendienteP2P.length}, estado=${dataChannel?.readyState || "sin-dc"})`
                );
                return { ok: true, enviadoP2P: false, bufferedLocal: true, encoladoP2P: true, mensaje: paquete };
            },
            actualizarCallbacks({ onMensajeRecibido: nuevoCbMsg, onEstadoCambio: nuevoCbEst } = {}) {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) {
                    vigente.actualizarCallbacks({ onMensajeRecibido: nuevoCbMsg, onEstadoCambio: nuevoCbEst });
                    return;
                }
                if (typeof nuevoCbMsg === "function") cbMensaje = nuevoCbMsg;
                if (typeof nuevoCbEst === "function") cbEstado = nuevoCbEst;
            },
            enviarColaAhora() {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.enviarColaAhora();
                vaciarColaPendiente();
            },
            obtenerCantidadPendientes() {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.obtenerCantidadPendientes();
                return colaPendienteP2P.length;
            },
            obtenerHistorialLocal() {
                return utils.leerHistorialLocal(meta.historialLocalKey);
            },
            estaConectado() {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.estaConectado();
                return Boolean(dataChannel && dataChannel.readyState === "open");
            },
            esReutilizable() {
                if (cerrado) return false;
                if (pc.connectionState === "failed" || pc.connectionState === "closed") return false;
                if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "closed") return false;
                if (dataChannel && dataChannel.readyState === "open") return true;
                return CONFIG.ESTADOS_REUTILIZABLES.has(estadoActual);
            },
            obtenerEstado() {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.obtenerEstado();
                return estadoActual;
            },
            cerrar(limpiarSenalRemota = true) {
                cerrado = true;
                detenerPolling();
                detenerWatcherOffer();
                limpiarTimerReconexion();
                cerrarPcSeguro();
                if (limpiarSenalRemota) {
                    fetch(`${meta.rutaSig}.json`, { method: "DELETE" }).catch(() => null);
                }
                if (canalesActivos.get(meta.claveMapa) === apiCanal) {
                    canalesActivos.delete(meta.claveMapa);
                }
            }
        };

        canalesActivos.set(meta.claveMapa, apiCanal);

        const ctxSig = {
            pc,
            rolEnPedido,
            tagCanal: meta.tagCanal,
            rutaSig: meta.rutaSig,
            sessionId,
            getCandidatos: () => candidatosLocales,
            estaCerrado: () => cerrado,
            cerrarPcSeguro,
            notificarEstado,
            detenerCanalPorContratoCerrado,
            programarReconexionP2P,
            setPollTimer: (t) => {
                pollTimer = t;
            },
            detenerPolling,
            setWatcherOfferTimer: (t) => {
                watcherOfferTimer = t;
            },
            detenerWatcherOffer
        };

        if (rolEnPedido === "MENSAJERO") {
            const dc = pc.createDataChannel("macondo-chat-pedido", { ordered: true });
            enlazarDataChannel(dc);
            const ok = await signaling.iniciarSenalizacionMensajero(ctxSig);
            if (!ok) return null;
        } else {
            pc.ondatachannel = (ev) => enlazarDataChannel(ev.channel);
            signaling.iniciarSenalizacionCliente(ctxSig);
        }

        return apiCanal;
    }

    function obtenerCanalChatP2P(contratoId, canalSubClave = "") {
        const { claveMapa } = utils.resolverClaveCanal(contratoId, canalSubClave);
        return canalesActivos.get(claveMapa) || null;
    }

    function cerrarCanalChatP2P(contratoId, limpiarSenalRemota = true, canalSubClave = "") {
        const { claveMapa } = utils.resolverClaveCanal(contratoId, canalSubClave);
        const canal = canalesActivos.get(claveMapa);
        if (canal) canal.cerrar(limpiarSenalRemota);
    }

    function cerrarCanalesDeContrato(contratoId, limpiarSenalRemota = false) {
        const clave = utils.normalizarClaveContrato(contratoId);
        if (!clave) return;
        const prefijo = `${clave}__`;
        const llaves = Array.from(canalesActivos.keys()).filter((k) => k === clave || k.startsWith(prefijo));
        llaves.forEach((k) => {
            const canal = canalesActivos.get(k);
            if (canal) canal.cerrar(limpiarSenalRemota);
        });
    }

    global.MacondoP2PEvidencia = {
        calcularSha256Archivo: webtorrent.calcularSha256Archivo,
        sellarYCompartirEvidenciaFoto: webtorrent.sellarYCompartirEvidenciaFoto,
        descargarYVerificarEvidenciaMagnet: webtorrent.descargarYVerificarEvidenciaMagnet,
        iniciarCanalChatP2P,
        obtenerCanalChatP2P,
        cerrarCanalChatP2P,
        cerrarCanalesDeContrato
    };
})(window);