/**
 * PROTOCOLO MACONDO P2P - SEÑALIZACIÓN SDP (OFFER / ANSWER) SOBRE FIREBASE RTDB
 * Ubicación: shared/p2p/p2p-signaling-rtdb.js
 */
(function (global) {
    "use strict";

    const ns = (global.__MACONDO_P2P_INTERNAL__ = global.__MACONDO_P2P_INTERNAL__ || {});

    function esperarIceCompleto(pc, rolEnPedido, tagCanal, getCandidatos, estaCerrado) {
        const timeoutMs = ns.CONFIG.ICE_GATHER_TIMEOUT_MS;
        return new Promise((resolve) => {
            if (estaCerrado() || pc.iceGatheringState === "complete") {
                console.log(`ℹ️ [P2P_GATHER][${rolEnPedido}:${tagCanal}]: complete (${getCandidatos()} candidatos).`);
                return resolve();
            }
            const timer = setTimeout(() => {
                pc.removeEventListener("icegatheringstatechange", check);
                console.warn(
                    `⚠️ [P2P_GATHER][${rolEnPedido}:${tagCanal}]: timeout ${timeoutMs}ms (${getCandidatos()} candidatos).`
                );
                resolve();
            }, timeoutMs);
            const check = () => {
                if (estaCerrado() || pc.iceGatheringState === "complete") {
                    clearTimeout(timer);
                    pc.removeEventListener("icegatheringstatechange", check);
                    console.log(`ℹ️ [P2P_GATHER][${rolEnPedido}:${tagCanal}]: complete (${getCandidatos()} candidatos).`);
                    resolve();
                }
            };
            pc.addEventListener("icegatheringstatechange", check);
        });
    }

    async function iniciarSenalizacionMensajero(ctx) {
        const { CONFIG, utils } = ns;
        const {
            pc,
            rolEnPedido,
            tagCanal,
            rutaSig,
            sessionId,
            getCandidatos,
            estaCerrado,
            cerrarPcSeguro,
            notificarEstado,
            detenerCanalPorContratoCerrado,
            setPollTimer,
            detenerPolling
        } = ctx;

        const offer = await pc.createOffer();
        if (estaCerrado()) {
            cerrarPcSeguro();
            return null;
        }
        await pc.setLocalDescription(offer);
        await esperarIceCompleto(pc, rolEnPedido, tagCanal, getCandidatos, estaCerrado);
        if (estaCerrado()) {
            cerrarPcSeguro();
            return null;
        }

        const totalCandOffer = utils.contarCandidatosEnSdp(pc.localDescription?.sdp);
        if (totalCandOffer === 0) {
            console.warn(
                `⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: offer SDP tiene 0 candidatos ICE. Verifica extensiones/VPN/política WebRTC.`
            );
            notificarEstado("P2P_SIN_CANDIDATOS_ICE");
        }

        await fetch(`${rutaSig}/answer.json`, { method: "DELETE" }).catch(() => null);

        try {
            const putOfferResp = await fetch(`${rutaSig}/offer.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    sdp: pc.localDescription.sdp,
                    type: pc.localDescription.type,
                    sessionId,
                    emisor: utils.obtenerCodigoLocal(),
                    candidatosSdp: totalCandOffer,
                    ts: Date.now()
                })
            });
            if (!putOfferResp.ok) {
                if (putOfferResp.status === 401 || putOfferResp.status === 403) {
                    detenerCanalPorContratoCerrado(`HTTP_${putOfferResp.status}_PUT_OFFER`);
                    return null;
                }
                console.warn(`⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: HTTP ${putOfferResp.status} publicando offer.json`);
            } else {
                console.log(
                    `📤 [P2P_SIG][${rolEnPedido}:${tagCanal}]: offer publicado (${sessionId}, ${totalCandOffer} candidatos SDP).`
                );
            }
        } catch (err) {
            console.warn(`⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: Error publicando offer:`, err?.message || err);
        }

        if (estaCerrado()) {
            cerrarPcSeguro();
            return null;
        }
        if (totalCandOffer > 0) notificarEstado("ESPERANDO_PAR_P2P");

        let intentosPoll = 0;
        let procesandoPoll = false;

        const revisarAnswer = async () => {
            if (estaCerrado() || pc.remoteDescription) {
                detenerPolling();
                return;
            }
            if (procesandoPoll) return;
            if (++intentosPoll > CONFIG.MAX_POLL_INTENTOS) {
                detenerPolling();
                notificarEstado("P2P_TIMEOUT_PAR");
                return;
            }
            procesandoPoll = true;
            try {
                const resp = await fetch(`${rutaSig}/answer.json`, { cache: "no-store" });
                if (resp.status === 401 || resp.status === 403) {
                    detenerCanalPorContratoCerrado(`HTTP_${resp.status}_GET_ANSWER`);
                    return;
                }
                if (!resp.ok) return;
                const answer = await resp.json();
                if (!answer || !answer.sdp) return;

                if (answer.offerSessionId && answer.offerSessionId !== sessionId) {
                    console.warn(
                        `⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: answer descartado por sessionId distinto (${answer.offerSessionId} !== ${sessionId})`
                    );
                    return;
                }
                if (!estaCerrado() && !pc.remoteDescription) {
                    await pc.setRemoteDescription(new RTCSessionDescription(answer));
                    console.log(`✅ [P2P_SIG][${rolEnPedido}:${tagCanal}]: answer remoto aplicado.`);
                    notificarEstado("NEGOCIANDO_ICE_P2P");
                    detenerPolling();
                }
            } catch (err) {
                console.warn(`⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: Error aplicando answer:`, err?.message || err);
            } finally {
                procesandoPoll = false;
            }
        };

        setPollTimer(setInterval(revisarAnswer, CONFIG.POLL_INTERVAL_MS));
        revisarAnswer();
        return true;
    }

    function iniciarSenalizacionCliente(ctx) {
        const { CONFIG, utils } = ns;
        const {
            pc,
            rolEnPedido,
            tagCanal,
            rutaSig,
            getCandidatos,
            estaCerrado,
            cerrarPcSeguro,
            notificarEstado,
            detenerCanalPorContratoCerrado,
            programarReconexionP2P,
            setPollTimer,
            detenerPolling,
            setWatcherOfferTimer,
            detenerWatcherOffer
        } = ctx;

        notificarEstado("BUSCANDO_SENAL_MENSAJERO");

        let ultimoOfferSessionId = "";
        let intentosPoll = 0;
        let procesandoPoll = false;

        const iniciarWatcherNuevoOffer = () => {
            detenerWatcherOffer();
            const watcher = setInterval(async () => {
                if (estaCerrado() || !navigator.onLine) return;
                try {
                    const resp = await fetch(`${rutaSig}/offer.json`, { cache: "no-store" });
                    if (resp.status === 401 || resp.status === 403) {
                        detenerCanalPorContratoCerrado(`HTTP_${resp.status}_WATCH_OFFER`);
                        return;
                    }
                    if (!resp.ok) return;
                    const offer = await resp.json();
                    const nuevoSession = offer?.sessionId || "";
                    if (nuevoSession && ultimoOfferSessionId && nuevoSession !== ultimoOfferSessionId) {
                        console.log(
                            `🔄 [P2P_SIG][${rolEnPedido}:${tagCanal}]: Detectado nuevo offer (${nuevoSession} != ${ultimoOfferSessionId}). Renegociando...`
                        );
                        detenerWatcherOffer();
                        programarReconexionP2P("NUEVO_OFFER_SESSION");
                    }
                } catch {
                    /* silencioso */
                }
            }, CONFIG.OFFER_WATCH_INTERVAL_MS);
            setWatcherOfferTimer(watcher);
        };

        const revisarOffer = async () => {
            if (estaCerrado() || pc.remoteDescription) {
                detenerPolling();
                return;
            }
            if (procesandoPoll) return;
            if (++intentosPoll > CONFIG.MAX_POLL_INTENTOS) {
                detenerPolling();
                notificarEstado("P2P_TIMEOUT_PAR");
                return;
            }
            procesandoPoll = true;
            try {
                const resp = await fetch(`${rutaSig}/offer.json`, { cache: "no-store" });
                if (resp.status === 401 || resp.status === 403) {
                    detenerCanalPorContratoCerrado(`HTTP_${resp.status}_GET_OFFER`);
                    return;
                }
                if (!resp.ok) return;
                const offer = await resp.json();
                if (!estaCerrado() && offer && offer.sdp && !pc.remoteDescription) {
                    ultimoOfferSessionId = offer.sessionId || "";
                    await pc.setRemoteDescription(new RTCSessionDescription(offer));
                    const answer = await pc.createAnswer();
                    if (estaCerrado()) {
                        cerrarPcSeguro();
                        return;
                    }
                    await pc.setLocalDescription(answer);
                    await esperarIceCompleto(pc, rolEnPedido, tagCanal, getCandidatos, estaCerrado);
                    if (estaCerrado()) {
                        cerrarPcSeguro();
                        return;
                    }

                    const totalCandAnswer = utils.contarCandidatosEnSdp(pc.localDescription?.sdp);
                    if (totalCandAnswer === 0) {
                        console.warn(
                            `⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: answer SDP tiene 0 candidatos ICE. Verifica extensiones/VPN/política WebRTC.`
                        );
                        notificarEstado("P2P_SIN_CANDIDATOS_ICE");
                    }

                    const putAnswerResp = await fetch(`${rutaSig}/answer.json`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            sdp: pc.localDescription.sdp,
                            type: pc.localDescription.type,
                            offerSessionId: ultimoOfferSessionId,
                            emisor: utils.obtenerCodigoLocal(),
                            candidatosSdp: totalCandAnswer,
                            ts: Date.now()
                        })
                    });
                    if (!putAnswerResp.ok) {
                        if (putAnswerResp.status === 401 || putAnswerResp.status === 403) {
                            detenerCanalPorContratoCerrado(`HTTP_${putAnswerResp.status}_PUT_ANSWER`);
                            return;
                        }
                        console.warn(
                            `⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: HTTP ${putAnswerResp.status} publicando answer.json`
                        );
                        return;
                    }

                    console.log(
                        `✅ [P2P_SIG][${rolEnPedido}:${tagCanal}]: offer aplicado y answer publicado (${ultimoOfferSessionId || "sin-sessionId"}, ${totalCandAnswer} candidatos SDP).`
                    );
                    if (totalCandAnswer > 0) notificarEstado("NEGOCIANDO_ICE_P2P");
                    detenerPolling();
                    iniciarWatcherNuevoOffer();
                }
            } catch (err) {
                console.warn(`⚠️ [P2P_SIG][${rolEnPedido}:${tagCanal}]: Error procesando offer:`, err?.message || err);
            } finally {
                procesandoPoll = false;
            }
        };

        setPollTimer(setInterval(revisarOffer, CONFIG.POLL_INTERVAL_MS));
        revisarOffer();
    }

    ns.signaling = {
        esperarIceCompleto,
        iniciarSenalizacionMensajero,
        iniciarSenalizacionCliente
    };
})(window);