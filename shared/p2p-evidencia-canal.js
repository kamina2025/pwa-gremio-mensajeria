/**
 * PROTOCOLO MACONDO P2P - CANAL DIRECTO WEBRTC + EVIDENCIAS WEBTORRENT
 * Ubicación: shared/p2p-evidencia-canal.js
 * Reduce a cero el almacenamiento de fotos y chat en Firebase RTDB.
 */
(function (global) {
    "use strict";

    const DEFAULT_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
    const ICE_SERVERS = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
    ];
    const TRACKERS_WSS = [
        "wss://tracker.openwebtorrent.com",
        "wss://tracker.webtorrent.dev"
    ];
    const MAX_POLL_INTENTOS = 48; // ~2 minutos máximo buscando par SDP
    const RECONNECT_DELAY_MS = 2500;
    const DISCONNECT_GRACE_MS = 3000;
    const OFFER_WATCH_INTERVAL_MS = 3500;

    const canalesActivos = new Map();
    let clienteWebTorrent = null;

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function normalizarClaveContrato(contratoId) {
        return String(contratoId || "")
            .trim()
            .replace(/^#/, "_")
            .replace(/[.#$/[\]]/g, "_");
    }

    function normalizarSha256(hash) {
        return String(hash || "")
            .trim()
            .replace(/^SHA256:/i, "")
            .toLowerCase();
    }

    function obtenerCodigoLocal() {
        try {
            const c = JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
            return c?.codigo || c?.id_firma_nodal || "INVITADO_LOCAL";
        } catch {
            return "INVITADO_LOCAL";
        }
    }

    function obtenerEtiquetaEmisor(rol, subClave = "") {
        const r = String(rol || "").trim().toUpperCase();
        const s = String(subClave || "").trim().toLowerCase();
        if (r === "MENSAJERO") return "Mensajero";
        if (s === "remitente") return "Remitente";
        if (s === "destinatario") return "Destinatario";
        return "Cliente";
    }

    function contarCandidatosEnSdp(sdp = "") {
        const matches = String(sdp || "").match(/^a=candidate:/gm);
        return matches ? matches.length : 0;
    }

    function escaparTextoSeguro(str = "") {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    async function calcularSha256Archivo(fileOrBlob) {
        const buffer = await fileOrBlob.arrayBuffer();
        const hashBuf = await global.crypto.subtle.digest("SHA-256", buffer);
        return Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
    }

    async function optimizarImagenEvidencia(file, maxAncho = 1280, calidad = 0.82) {
        if (!file || !file.type?.startsWith("image/")) return file;
        return new Promise((resolve) => {
            const img = new Image();
            const urlObj = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(urlObj);
                const escala = img.width > maxAncho ? maxAncho / img.width : 1;
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(img.width * escala));
                canvas.height = Math.max(1, Math.round(img.height * escala));
                const ctx = canvas.getContext("2d");
                if (!ctx) return resolve(file);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                canvas.toBlob(
                    (blob) => {
                        if (!blob) return resolve(file);
                        resolve(
                            new File([blob], file.name || `evidencia_${Date.now()}.jpg`, {
                                type: "image/jpeg"
                            })
                        );
                    },
                    "image/jpeg",
                    calidad
                );
            };
            img.onerror = () => {
                URL.revokeObjectURL(urlObj);
                resolve(file);
            };
            img.src = urlObj;
        });
    }

    function obtenerClienteWebTorrent() {
        if (clienteWebTorrent) return clienteWebTorrent;
        if (typeof global.WebTorrent === "function") {
            try {
                clienteWebTorrent = new global.WebTorrent();
            } catch (err) {
                console.warn("⚠️ [P2P_WT]: Error inicializando WebTorrent:", err?.message || err);
                clienteWebTorrent = null;
            }
        }
        return clienteWebTorrent;
    }

    async function sellarYCompartirEvidenciaFoto(fileOriginal, metadata = {}, timeoutSeedMs = 4500) {
        const archivoOpt = await optimizarImagenEvidencia(fileOriginal);
        const sha256 = await calcularSha256Archivo(archivoOpt);
        const codigoEmisor = obtenerCodigoLocal();
        const ts = Date.now();

        const llaveLocal = `MACONDO_EVIDENCIA_${sha256.slice(0, 16)}`;
        try {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    sessionStorage.setItem(llaveLocal, reader.result);
                } catch {
                    /* ignorar si excede cuota de sessionStorage */
                }
            };
            reader.readAsDataURL(archivoOpt);
        } catch {
            /* ignorar */
        }

        const fallbackLocal = {
            ok: true,
            modo: "SOLO_HASH_LOCAL",
            sha256,
            magnetURI: "",
            infoHash: "",
            nombreArchivo: archivoOpt.name,
            tamanoBytes: archivoOpt.size,
            emisor: codigoEmisor,
            ts,
            ...metadata
        };

        const wt = obtenerClienteWebTorrent();
        if (!wt) {
            console.warn("⚠️ [P2P_WT]: global.WebTorrent no está disponible como función.");
            return fallbackLocal;
        }

        return new Promise((resolve) => {
            let resuelto = false;
            const timer = setTimeout(() => {
                if (!resuelto) {
                    resuelto = true;
                    console.warn(`⚠️ [P2P_WT]: Timeout (${timeoutSeedMs}ms) sembrando en trackers WSS.`);
                    resolve(fallbackLocal);
                }
            }, timeoutSeedMs);

            try {
                wt.seed(archivoOpt, { announce: TRACKERS_WSS }, (torrent) => {
                    if (resuelto) return;
                    resuelto = true;
                    clearTimeout(timer);
                    resolve({
                        ok: true,
                        modo: "WEBTORRENT_P2P",
                        sha256,
                        magnetURI: torrent.magnetURI,
                        infoHash: torrent.infoHash,
                        nombreArchivo: archivoOpt.name,
                        tamanoBytes: archivoOpt.size,
                        emisor: codigoEmisor,
                        ts,
                        ...metadata
                    });
                });
            } catch (err) {
                if (!resuelto) {
                    resuelto = true;
                    clearTimeout(timer);
                    console.warn("⚠️ [P2P_WT]: Error en wt.seed():", err?.message || err);
                    resolve(fallbackLocal);
                }
            }
        });
    }

    async function descargarYVerificarEvidenciaMagnet(magnetURI, sha256Esperado = "", timeoutMs = 15000) {
        const wt = obtenerClienteWebTorrent();
        if (!wt || !magnetURI) {
            return { ok: false, motivo: "WEBTORRENT_NO_DISPONIBLE_O_SIN_MAGNET" };
        }

        return new Promise((resolve) => {
            let resuelto = false;
            let torrentAgregado = null;

            const finalizar = (payload, torrentRef = null, esTemporal = false) => {
                if (resuelto) return;
                resuelto = true;
                clearTimeout(timer);
                if (torrentRef && esTemporal) {
                    try {
                        torrentRef.destroy();
                    } catch {
                        /* ignorar */
                    }
                }
                resolve(payload);
            };

            const procesarTorrent = (torrent, esTemporal) => {
                const archivo = torrent?.files?.[0];
                if (!archivo) {
                    return finalizar({ ok: false, motivo: "TORRENT_SIN_ARCHIVOS" }, torrent, esTemporal);
                }
                archivo.getBlob(async (err, blob) => {
                    if (err || !blob) {
                        return finalizar({ ok: false, motivo: err?.message || "ERROR_BLOB" }, torrent, esTemporal);
                    }
                    const sha256Real = await calcularSha256Archivo(blob);
                    const esperadoNorm = normalizarSha256(sha256Esperado);
                    const integro = !esperadoNorm || normalizarSha256(sha256Real) === esperadoNorm;
                    finalizar(
                        {
                            ok: integro,
                            integro,
                            sha256Real,
                            objectUrl: URL.createObjectURL(blob),
                            blob
                        },
                        torrent,
                        esTemporal
                    );
                });
            };

            const existente = typeof wt.get === "function" ? wt.get(magnetURI) : null;
            const timer = setTimeout(() => {
                const ref = torrentAgregado || existente;
                finalizar({ ok: false, motivo: "TIMEOUT_BUSCANDO_PEERS_P2P" }, ref, Boolean(torrentAgregado));
            }, timeoutMs);

            if (existente) {
                if (existente.ready) {
                    procesarTorrent(existente, false);
                } else {
                    existente.once("ready", () => procesarTorrent(existente, false));
                    existente.once("error", (err) =>
                        finalizar({ ok: false, motivo: err?.message || "ERROR_TORRENT_EXISTENTE" }, existente, false)
                    );
                }
                return;
            }

            try {
                torrentAgregado = wt.add(magnetURI, { announce: TRACKERS_WSS }, (torrent) => {
                    procesarTorrent(torrent, true);
                });
                if (torrentAgregado && typeof torrentAgregado.once === "function") {
                    torrentAgregado.once("error", (err) => {
                        finalizar({ ok: false, motivo: err?.message || "ERROR_ADD_TORRENT" }, torrentAgregado, true);
                    });
                }
            } catch (err) {
                finalizar({ ok: false, motivo: err?.message || "ERROR_ADD_TORRENT" });
            }
        });
    }

    async function iniciarCanalChatP2P({
        contratoId,
        rolEnPedido = "MENSAJERO",
        canalSubClave = "",
        onMensajeRecibido = null,
        onEstadoCambio = null
    }) {
        const clave = normalizarClaveContrato(contratoId);
        if (!clave) throw new Error("contratoId inválido para canal WebRTC");

        const subClaveNorm = String(canalSubClave || "").trim().toLowerCase();
        const claveMapa = subClaveNorm ? `${clave}__${subClaveNorm}` : clave;

        cerrarCanalChatP2P(contratoId, false, subClaveNorm);

        const pc = new RTCPeerConnection({
            iceServers: ICE_SERVERS,
            iceTransportPolicy: "all"
        });
        const nodoSig = subClaveNorm ? `webrtc_sig/${encodeURIComponent(subClaveNorm)}` : "webrtc_sig";
        const rutaSig = `${obtenerBaseUrl()}/transito_pedidos/${encodeURIComponent(clave)}/${nodoSig}`;
        const historialLocalKey = subClaveNorm ? `MACONDO_CHAT_${clave}__${subClaveNorm}` : `MACONDO_CHAT_${clave}`;
        const sessionId = `SIG_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const colaPendienteP2P = [];
        let cbMensaje = typeof onMensajeRecibido === "function" ? onMensajeRecibido : null;
        let cbEstado = typeof onEstadoCambio === "function" ? onEstadoCambio : null;
        let dataChannel = null;
        let pollTimer = null;
        let watcherOfferTimer = null;
        let timerReconexion = null;
        let ultimoOfferSessionId = "";
        let intentosPoll = 0;
        let procesandoPoll = false;
        let cerrado = false;
        let estadoActual = "INICIANDO_P2P";
        let candidatosLocales = 0;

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

        const cerrarPcSeguro = () => {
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
            try {
                pc?.close();
            } catch {
                /* ignorar */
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
            if (canalesActivos.get(claveMapa) === apiCanal) {
                canalesActivos.delete(claveMapa);
            }
            console.info(`ℹ️ [P2P_SIG][${rolEnPedido}]: Canal detenido (${motivo}). Contrato cerrado o sin permisos de señalización.`);
            notificarEstado("P2P_CERRADO_REMOTO");
        };

        const programarReconexionP2P = (motivo) => {
            if (cerrado || timerReconexion) return;
            notificarEstado("P2P_RECONECTANDO");
            console.warn(`🔄 [P2P_RETRY][${rolEnPedido}]: Reintentando en ${RECONNECT_DELAY_MS}ms (${motivo})...`);
            timerReconexion = setTimeout(() => {
                timerReconexion = null;
                if (cerrado) return;
                iniciarCanalChatP2P({
                    contratoId,
                    rolEnPedido,
                    canalSubClave: subClaveNorm,
                    onMensajeRecibido: cbMensaje,
                    onEstadoCambio: cbEstado
                });
            }, RECONNECT_DELAY_MS);
        };

        const guardarMensajeLocal = (msgObj) => {
            if (!msgObj?.id) return;
            try {
                const prev = JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
                if (prev.some((m) => m && m.id === msgObj.id)) return;
                prev.push(msgObj);
                localStorage.setItem(historialLocalKey, JSON.stringify(prev.slice(-100)));
            } catch {
                /* ignorar */
            }
        };

        const abrirDrawerChatFlotante = () => {
            const esMensajero = String(rolEnPedido || "").toUpperCase() === "MENSAJERO";
            let drawer = document.getElementById("macondo-p2p-drawer");
            if (!drawer) {
                drawer = document.createElement("div");
                drawer.id = "macondo-p2p-drawer";
                drawer.style.cssText =
                    "position:fixed;right:12px;bottom:14px;z-index:100090;" +
                    "width:min(94vw,380px);max-height:78vh;display:flex;flex-direction:column;" +
                    "background:#0c080f;border:1.5px solid #00e5ff;border-radius:10px;" +
                    "box-shadow:0 12px 32px rgba(0,0,0,0.68),0 0 18px rgba(0,229,255,0.22);" +
                    "overflow:hidden;";

                drawer.innerHTML =
                    `<div style="display:flex;justify-content:space-between;align-items:center;` +
                    `padding:8px 12px;background:#12091b;border-bottom:1px solid #291f33;` +
                    `color:#00e5ff;font-family:monospace;font-size:0.8rem;">` +
                    `<span>💬 Chat rápido · ${escaparTextoSeguro(contratoId)}</span>` +
                    `<button type="button" id="macondo-p2p-drawer-cerrar" ` +
                    `style="background:transparent;border:1px solid #ff3366;color:#ff3366;` +
                    `border-radius:4px;padding:2px 8px;cursor:pointer;font-weight:bold;">✕</button>` +
                    `</div>` +
                    `<div id="macondo-p2p-drawer-body" style="padding:8px;overflow-y:auto;"></div>`;

                document.body.appendChild(drawer);
                drawer.querySelector("#macondo-p2p-drawer-cerrar").onclick = () => {
                    drawer.remove();
                };
            }

            if (typeof global.MacondoP2PChatUI?.montarChatP2P === "function") {
                global.MacondoP2PChatUI.montarChatP2P({
                    contenedorId: "macondo-p2p-drawer-body",
                    contratoId,
                    rolEnPedido,
                    canalSubClave: subClaveNorm,
                    mostrarSelectorSubCanales: esMensajero,
                    preconectarAmbos: esMensajero
                });
            }

            setTimeout(() => {
                const inp = drawer.querySelector(".mcp2p-chat-input");
                if (inp) inp.focus();
            }, 200);
        };

        const enfocarInterfazChat = () => {
            try {
                global.focus?.();
            } catch {
                /* ignorar */
            }
            global.dispatchEvent(
                new CustomEvent("macondo:abrir-chat-p2p", {
                    detail: { contratoId, clave, rol: rolEnPedido, canalSubClave: subClaveNorm }
                })
            );

            const chatEmbebido =
                document.getElementById("contenedor-chat-p2p-mensajero") ||
                document.querySelector(".mcp2p-chat");
            const embebidoVisible = Boolean(chatEmbebido && chatEmbebido.offsetParent !== null);

            if (embebidoVisible) {
                chatEmbebido.scrollIntoView({ behavior: "smooth", block: "center" });
                const inp = chatEmbebido.querySelector(".mcp2p-chat-input");
                if (inp) setTimeout(() => inp.focus(), 200);
            } else {
                abrirDrawerChatFlotante();
            }
        };

        const notificarMensajeEntrante = (msgObj) => {
            if (!msgObj) return;
            const esEvidenciaFoto = Boolean(msgObj.evidencia?.sha256);
            const etapaRaw = msgObj.evidencia?.etapa || "";
            const etapaLabel =
                etapaRaw === "RECOGIDA_ORIGEN"
                    ? "Recogida"
                    : etapaRaw === "ENTREGA_DESTINO"
                      ? "Entrega"
                      : "P2P";
            const texto = esEvidenciaFoto
                ? msgObj.texto || `Nueva evidencia fotográfica (${etapaLabel})`
                : msgObj.texto || "Nuevo mensaje P2P";
            const subParaLabel = msgObj.subClave || subClaveNorm;
            const emisorLabel = obtenerEtiquetaEmisor(msgObj.rol, subParaLabel);

            if (navigator.userActivation?.hasBeenActive && navigator.vibrate) {
                try {
                    navigator.vibrate(esEvidenciaFoto ? [120, 50, 120, 50, 160] : [90, 40, 90]);
                } catch {
                    /* ignorar */
                }
            }

            let toast = document.getElementById("macondo-p2p-toast");
            if (!toast) {
                toast = document.createElement("div");
                toast.id = "macondo-p2p-toast";
                document.body.appendChild(toast);
            }

            const borderColor = esEvidenciaFoto ? "#ffaa00" : "#00f0ff";
            const shadowColor = esEvidenciaFoto ? "rgba(255,170,0,0.34)" : "rgba(0,240,255,0.28)";
            const tituloToast = esEvidenciaFoto
                ? `📸 Evidencia de ${escaparTextoSeguro(etapaLabel)} (${escaparTextoSeguro(emisorLabel)}) — Toca para ver`
                : `💬 Chat P2P (${escaparTextoSeguro(emisorLabel)}) — Toca para abrir`;

            toast.style.cssText =
                `position:fixed;top:14px;right:14px;z-index:100080;max-width:min(92vw,350px);` +
                `background:#0d1117;border:1.5px solid ${borderColor};color:#e6ffff;padding:10px 14px;` +
                `border-radius:10px;font-family:monospace;font-size:0.8rem;` +
                `box-shadow:0 8px 24px ${shadowColor};cursor:pointer;`;

            toast.onclick = () => {
                toast.remove();
                enfocarInterfazChat();
                if (esEvidenciaFoto && typeof global.MacondoP2PChatUI?.abrirVisorImagen === "function") {
                    global.MacondoP2PChatUI.abrirVisorImagen(msgObj.evidencia);
                }
            };

            const extraHash = esEvidenciaFoto
                ? `<small style="display:block;margin-top:4px;color:#ffaa00;">SHA-256: ${escaparTextoSeguro(String(msgObj.evidencia.sha256).slice(0, 16))}...</small>`
                : "";

            toast.innerHTML =
                `<strong style="color:${borderColor};display:block;margin-bottom:3px;">${tituloToast}</strong>` +
                `<span>${escaparTextoSeguro(texto)}</span>${extraHash}`;

            clearTimeout(toast._hideTimer);
            toast._hideTimer = setTimeout(() => toast.remove(), esEvidenciaFoto ? 9500 : 6500);

            if ("Notification" in global && global.Notification.permission === "granted") {
                try {
                    const tituloNotif = esEvidenciaFoto
                        ? `📸 Evidencia ${etapaLabel} — ${emisorLabel}`
                        : `Macondo P2P — ${emisorLabel}`;
                    const notif = new global.Notification(tituloNotif, {
                        body: texto,
                        tag: esEvidenciaFoto ? `macondo-p2p-foto-${claveMapa}` : `macondo-p2p-${claveMapa}`
                    });
                    notif.onclick = () => {
                        notif.close();
                        enfocarInterfazChat();
                        if (esEvidenciaFoto && typeof global.MacondoP2PChatUI?.abrirVisorImagen === "function") {
                            global.MacondoP2PChatUI.abrirVisorImagen(msgObj.evidencia);
                        }
                    };
                } catch {
                    /* ignorar */
                }
            }
        };

        const vaciarColaPendiente = () => {
            if (!dataChannel || dataChannel.readyState !== "open") return;
            if (colaPendienteP2P.length === 0) return;

            console.log(`📤 [P2P_COLA][${rolEnPedido}]: Vaciando ${colaPendienteP2P.length} mensaje(s) pendiente(s)...`);
            while (colaPendienteP2P.length > 0) {
                const item = colaPendienteP2P.shift();
                try {
                    dataChannel.send(JSON.stringify(item));
                    console.log(`✅ [P2P_COLA][${rolEnPedido}]: Enviado mensaje encolado ${item.id}`);
                } catch (err) {
                    console.warn(
                        `⚠️ [P2P_COLA][${rolEnPedido}]: Falló envío de ${item.id}, reencolando:`,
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
                const origenLog = obtenerEtiquetaEmisor(msg.rol, msg.subClave || subClaveNorm);
                console.log(`📥 [P2P_RX][${rolEnPedido} <- ${origenLog}]: Recibido ${msg.id} ("${msg.texto || ""}")`);
                guardarMensajeLocal(msg);
                notificarMensajeEntrante(msg);
                if (typeof cbMensaje === "function") cbMensaje(msg);
            } catch (err) {
                console.warn(`⚠️ [P2P_RX][${rolEnPedido}]: Trama inválida recibida:`, err?.message || err);
            }
        };

        const enlazarDataChannel = (dc) => {
            dataChannel = dc;
            dc.onopen = () => {
                if (cerrado) return;
                limpiarTimerReconexion();
                console.log(`✅ [P2P_DC][${rolEnPedido}]: DataChannel abierto. Cola=${colaPendienteP2P.length}`);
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
                console.warn(`⚠️ [P2P_DC][${rolEnPedido}]: Error en DataChannel:`, msgErr || err);
                programarReconexionP2P("DC_ERROR");
            };
            dc.onmessage = (ev) => {
                procesarTramaEntrante(ev.data);
            };

            if (dc.readyState === "open") {
                limpiarTimerReconexion();
                console.log(
                    `✅ [P2P_DC][${rolEnPedido}]: DataChannel ya estaba abierto al enlazar. Cola=${colaPendienteP2P.length}`
                );
                notificarEstado("P2P_CONECTADO");
                vaciarColaPendiente();
            }
        };

        pc.oniceconnectionstatechange = () => {
            if (cerrado) return;
            console.log(`🧊 [P2P_ICE][${rolEnPedido}]: ${pc.iceConnectionState}`);
            if (pc.iceConnectionState === "failed") {
                programarReconexionP2P("ICE_FAILED");
            } else if (pc.iceConnectionState === "disconnected") {
                setTimeout(() => {
                    if (
                        !cerrado &&
                        (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed")
                    ) {
                        programarReconexionP2P("ICE_DISCONNECTED");
                    }
                }, DISCONNECT_GRACE_MS);
            } else if (
                (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") &&
                dataChannel?.readyState === "open"
            ) {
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
                    `🛰️ [P2P_CAND][${rolEnPedido}] #${candidatosLocales}: ${ev.candidate.type} ${ev.candidate.protocol}`
                );
            } else {
                console.log(
                    `🏁 [P2P_CAND][${rolEnPedido}]: recolección ICE finalizada (${candidatosLocales} candidatos).`
                );
            }
        };

        pc.onicecandidateerror = (ev) => {
            if (cerrado) return;
            console.warn(`⚠️ [P2P_CAND_ERR][${rolEnPedido}]: ${ev.errorCode} ${ev.errorText || ""} (${ev.url || ""})`);
        };

        pc.onconnectionstatechange = () => {
            if (cerrado) return;
            console.log(`🔌 [P2P_CONN][${rolEnPedido}]: ${pc.connectionState}`);
        };

        const esperarIceCompleto = () =>
            new Promise((resolve) => {
                if (cerrado || pc.iceGatheringState === "complete") {
                    console.log(`ℹ️ [P2P_GATHER][${rolEnPedido}]: complete (${candidatosLocales} candidatos).`);
                    return resolve();
                }
                const timer = setTimeout(() => {
                    pc.removeEventListener("icegatheringstatechange", check);
                    console.warn(`⚠️ [P2P_GATHER][${rolEnPedido}]: timeout 3500ms (${candidatosLocales} candidatos).`);
                    resolve();
                }, 3500);
                const check = () => {
                    if (cerrado || pc.iceGatheringState === "complete") {
                        clearTimeout(timer);
                        pc.removeEventListener("icegatheringstatechange", check);
                        console.log(`ℹ️ [P2P_GATHER][${rolEnPedido}]: complete (${candidatosLocales} candidatos).`);
                        resolve();
                    }
                };
                pc.addEventListener("icegatheringstatechange", check);
            });

        const obtenerInstanciaVigente = () => canalesActivos.get(claveMapa) || apiCanal;

        const apiCanal = {
            enviarTexto(texto, adjuntoEvidencia = null) {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) {
                    return vigente.enviarTexto(texto, adjuntoEvidencia);
                }

                const limpio = String(texto || "").trim();
                if (!limpio && !adjuntoEvidencia) return { ok: false, motivo: "MENSAJE_VACIO" };

                const paquete = {
                    id: `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    emisor: obtenerCodigoLocal(),
                    rol: rolEnPedido,
                    subClave: subClaveNorm,
                    texto: limpio,
                    evidencia: adjuntoEvidencia,
                    ts: Date.now()
                };

                guardarMensajeLocal(paquete);

                if (dataChannel && dataChannel.readyState === "open") {
                    try {
                        dataChannel.send(JSON.stringify(paquete));
                        console.log(`📤 [P2P_TX][${rolEnPedido}]: Enviado en vivo ${paquete.id}`);
                        return { ok: true, enviadoP2P: true, mensaje: paquete };
                    } catch (err) {
                        console.warn(
                            `⚠️ [P2P_TX][${rolEnPedido}]: Error en send(), encolando ${paquete.id}:`,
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
                    `🗂️ [P2P_COLA][${rolEnPedido}]: Encolado ${paquete.id} (total=${colaPendienteP2P.length}, estado=${dataChannel?.readyState || "sin-dc"})`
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
                try {
                    return JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
                } catch {
                    return [];
                }
            },
            estaConectado() {
                const vigente = obtenerInstanciaVigente();
                if (vigente !== apiCanal) return vigente.estaConectado();
                return Boolean(dataChannel && dataChannel.readyState === "open");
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
                    fetch(`${rutaSig}.json`, { method: "DELETE" }).catch(() => null);
                }
                if (canalesActivos.get(claveMapa) === apiCanal) {
                    canalesActivos.delete(claveMapa);
                }
            }
        };

        canalesActivos.set(claveMapa, apiCanal);

        if (rolEnPedido === "MENSAJERO") {
            const dc = pc.createDataChannel("macondo-chat-pedido", { ordered: true });
            enlazarDataChannel(dc);

            const offer = await pc.createOffer();
            if (cerrado) {
                cerrarPcSeguro();
                return null;
            }
            await pc.setLocalDescription(offer);
            await esperarIceCompleto();
            if (cerrado) {
                cerrarPcSeguro();
                return null;
            }

            const totalCandOffer = contarCandidatosEnSdp(pc.localDescription?.sdp);
            if (totalCandOffer === 0) {
                console.warn(
                    "⚠️ [P2P_SIG][MENSAJERO]: offer SDP tiene 0 candidatos ICE. Verifica extensiones/VPN/política WebRTC."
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
                        emisor: obtenerCodigoLocal(),
                        candidatosSdp: totalCandOffer,
                        ts: Date.now()
                    })
                });
                if (!putOfferResp.ok) {
                    if (putOfferResp.status === 401 || putOfferResp.status === 403) {
                        detenerCanalPorContratoCerrado(`HTTP_${putOfferResp.status}_PUT_OFFER`);
                        return null;
                    }
                    console.warn(`⚠️ [P2P_SIG][MENSAJERO]: HTTP ${putOfferResp.status} publicando offer.json`);
                } else {
                    console.log(
                        `📤 [P2P_SIG][MENSAJERO]: offer publicado (${sessionId}, ${totalCandOffer} candidatos SDP).`
                    );
                }
            } catch (err) {
                console.warn("⚠️ [P2P_SIG][MENSAJERO]: Error publicando offer:", err?.message || err);
            }

            if (cerrado) {
                cerrarPcSeguro();
                return null;
            }
            if (totalCandOffer > 0) notificarEstado("ESPERANDO_PAR_P2P");

            const revisarAnswer = async () => {
                if (cerrado || pc.remoteDescription) {
                    detenerPolling();
                    return;
                }
                if (procesandoPoll) return;
                if (++intentosPoll > MAX_POLL_INTENTOS) {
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
                            `⚠️ [P2P_SIG][MENSAJERO]: answer descartado por sessionId distinto (${answer.offerSessionId} !== ${sessionId})`
                        );
                        return;
                    }
                    if (!cerrado && !pc.remoteDescription) {
                        await pc.setRemoteDescription(new RTCSessionDescription(answer));
                        console.log("✅ [P2P_SIG][MENSAJERO]: answer remoto aplicado.");
                        notificarEstado("NEGOCIANDO_ICE_P2P");
                        detenerPolling();
                    }
                } catch (err) {
                    console.warn("⚠️ [P2P_SIG][MENSAJERO]: Error aplicando answer:", err?.message || err);
                } finally {
                    procesandoPoll = false;
                }
            };

            pollTimer = setInterval(revisarAnswer, 1500);
            revisarAnswer();
        } else {
            pc.ondatachannel = (ev) => enlazarDataChannel(ev.channel);
            notificarEstado("BUSCANDO_SENAL_MENSAJERO");

            const iniciarWatcherNuevoOffer = () => {
                detenerWatcherOffer();
                watcherOfferTimer = setInterval(async () => {
                    if (cerrado || !navigator.onLine) return;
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
                                `🔄 [P2P_SIG][CLIENTE]: Detectado nuevo offer (${nuevoSession} != ${ultimoOfferSessionId}). Renegociando...`
                            );
                            detenerWatcherOffer();
                            programarReconexionP2P("NUEVO_OFFER_SESSION");
                        }
                    } catch {
                        /* silencioso */
                    }
                }, OFFER_WATCH_INTERVAL_MS);
            };

            const revisarOffer = async () => {
                if (cerrado || pc.remoteDescription) {
                    detenerPolling();
                    return;
                }
                if (procesandoPoll) return;
                if (++intentosPoll > MAX_POLL_INTENTOS) {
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
                    if (!cerrado && offer && offer.sdp && !pc.remoteDescription) {
                        ultimoOfferSessionId = offer.sessionId || "";
                        await pc.setRemoteDescription(new RTCSessionDescription(offer));
                        const answer = await pc.createAnswer();
                        if (cerrado) {
                            cerrarPcSeguro();
                            return;
                        }
                        await pc.setLocalDescription(answer);
                        await esperarIceCompleto();
                        if (cerrado) {
                            cerrarPcSeguro();
                            return;
                        }

                        const totalCandAnswer = contarCandidatosEnSdp(pc.localDescription?.sdp);
                        if (totalCandAnswer === 0) {
                            console.warn(
                                "⚠️ [P2P_SIG][CLIENTE]: answer SDP tiene 0 candidatos ICE. Verifica extensiones/VPN/política WebRTC."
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
                                emisor: obtenerCodigoLocal(),
                                candidatosSdp: totalCandAnswer,
                                ts: Date.now()
                            })
                        });
                        if (!putAnswerResp.ok) {
                            if (putAnswerResp.status === 401 || putAnswerResp.status === 403) {
                                detenerCanalPorContratoCerrado(`HTTP_${putAnswerResp.status}_PUT_ANSWER`);
                                return;
                            }
                            console.warn(`⚠️ [P2P_SIG][CLIENTE]: HTTP ${putAnswerResp.status} publicando answer.json`);
                            return;
                        }

                        console.log(
                            `✅ [P2P_SIG][CLIENTE]: offer aplicado y answer publicado (${ultimoOfferSessionId || "sin-sessionId"}, ${totalCandAnswer} candidatos SDP).`
                        );
                        if (totalCandAnswer > 0) notificarEstado("NEGOCIANDO_ICE_P2P");
                        detenerPolling();
                        iniciarWatcherNuevoOffer();
                    }
                } catch (err) {
                    console.warn("⚠️ [P2P_SIG][CLIENTE]: Error procesando offer:", err?.message || err);
                } finally {
                    procesandoPoll = false;
                }
            };

            pollTimer = setInterval(revisarOffer, 1500);
            revisarOffer();
        }

        return apiCanal;
    }

    function obtenerCanalChatP2P(contratoId, canalSubClave = "") {
        const clave = normalizarClaveContrato(contratoId);
        const subClaveNorm = String(canalSubClave || "").trim().toLowerCase();
        const claveMapa = subClaveNorm ? `${clave}__${subClaveNorm}` : clave;
        return canalesActivos.get(claveMapa) || null;
    }

    function cerrarCanalChatP2P(contratoId, limpiarSenalRemota = true, canalSubClave = "") {
        const clave = normalizarClaveContrato(contratoId);
        const subClaveNorm = String(canalSubClave || "").trim().toLowerCase();
        const claveMapa = subClaveNorm ? `${clave}__${subClaveNorm}` : clave;
        const canal = canalesActivos.get(claveMapa);
        if (canal) canal.cerrar(limpiarSenalRemota);
    }

    function cerrarCanalesDeContrato(contratoId, limpiarSenalRemota = false) {
        const clave = normalizarClaveContrato(contratoId);
        if (!clave) return;
        const prefijo = `${clave}__`;
        const llaves = Array.from(canalesActivos.keys()).filter((k) => k === clave || k.startsWith(prefijo));
        llaves.forEach((k) => {
            const canal = canalesActivos.get(k);
            if (canal) canal.cerrar(limpiarSenalRemota);
        });
    }

    global.MacondoP2PEvidencia = {
        calcularSha256Archivo,
        sellarYCompartirEvidenciaFoto,
        descargarYVerificarEvidenciaMagnet,
        iniciarCanalChatP2P,
        obtenerCanalChatP2P,
        cerrarCanalChatP2P,
        cerrarCanalesDeContrato
    };
})(window);