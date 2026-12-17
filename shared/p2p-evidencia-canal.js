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
        "wss://tracker.btorrent.xyz",
        "wss://tracker.fastcast.nz"
    ];
    const MAX_POLL_INTENTOS = 48; // ~2 minutos máximo buscando par SDP

    const canalesActivos = new Map();
    let clienteWebTorrent = null;

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function normalizarClaveContrato(contratoId) {
        return String(contratoId || "").trim().replace(/^#/, "_").replace(/[.#$/[\]]/g, "_");
    }

    function obtenerCodigoLocal() {
        try {
            const c = JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
            return c?.codigo || c?.id_firma_nodal || "INVITADO_LOCAL";
        } catch {
            return "INVITADO_LOCAL";
        }
    }

    /**
     * Calcula el hash SHA-256 real de un File o Blob fotográfico
     */
    async function calcularSha256Archivo(fileOrBlob) {
        const buffer = await fileOrBlob.arrayBuffer();
        const hashBuf = await global.crypto.subtle.digest("SHA-256", buffer);
        return Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
    }

    /**
     * Comprime ligeramente la imagen en cliente antes de sembrarla por WebTorrent
     */
    async function optimizarImagenEvidencia(file, maxAncho = 1280, calidad = 0.82) {
        if (!file || !file.type.startsWith("image/")) return file;
        return new Promise((resolve) => {
            const img = new Image();
            const urlObj = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(urlObj);
                const escala = img.width > maxAncho ? maxAncho / img.width : 1;
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * escala);
                canvas.height = Math.round(img.height * escala);
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                canvas.toBlob(
                    (blob) => {
                        if (!blob) return resolve(file);
                        resolve(new File([blob], file.name || `evidencia_${Date.now()}.jpg`, { type: "image/jpeg" }));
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

    /**
     * Inicia o recupera la instancia singleton de WebTorrent si la librería está disponible
     */
    function obtenerClienteWebTorrent() {
        if (clienteWebTorrent) return clienteWebTorrent;
        if (typeof global.WebTorrent === "function") {
            clienteWebTorrent = new global.WebTorrent();
        }
        return clienteWebTorrent;
    }

    /**
     * Sella una evidencia fotográfica con SHA-256 y la siembra vía WebTorrent con timeout de resiliencia
     */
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
                } catch { /* ignorar si excede cuota de sessionStorage */ }
            };
            reader.readAsDataURL(archivoOpt);
        } catch { /* ignorar */ }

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
        if (!wt) return fallbackLocal;

        return new Promise((resolve) => {
            let resuelto = false;
            const timer = setTimeout(() => {
                if (!resuelto) {
                    resuelto = true;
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
            } catch {
                if (!resuelto) {
                    resuelto = true;
                    clearTimeout(timer);
                    resolve(fallbackLocal);
                }
            }
        });
    }

    /**
     * Descarga y verifica integridad SHA-256 de una evidencia desde su magnetURI (para Auditores o contraparte)
     */
    async function descargarYVerificarEvidenciaMagnet(magnetURI, sha256Esperado = "", timeoutMs = 15000) {
        const wt = obtenerClienteWebTorrent();
        if (!wt || !magnetURI) {
            return { ok: false, motivo: "WEBTORRENT_NO_DISPONIBLE_O_SIN_MAGNET" };
        }

        return new Promise((resolve) => {
            let resuelto = false;
            const finalizar = (payload, torrentRef = null, esTemporal = false) => {
                if (resuelto) return;
                resuelto = true;
                clearTimeout(timer);
                if (torrentRef && esTemporal) {
                    try { torrentRef.destroy(); } catch { /* ignorar */ }
                }
                resolve(payload);
            };

            const procesarTorrent = (torrent, esTemporal) => {
                const archivo = torrent.files?.[0];
                if (!archivo) {
                    return finalizar({ ok: false, motivo: "TORRENT_SIN_ARCHIVOS" }, torrent, esTemporal);
                }
                archivo.getBlob(async (err, blob) => {
                    if (err || !blob) {
                        return finalizar({ ok: false, motivo: err?.message || "ERROR_BLOB" }, torrent, esTemporal);
                    }
                    const sha256Real = await calcularSha256Archivo(blob);
                    const integro = !sha256Esperado || sha256Real === sha256Esperado;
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
                finalizar({ ok: false, motivo: "TIMEOUT_BUSCANDO_PEERS_P2P" }, existente, false);
            }, timeoutMs);

            if (existente && existente.ready) {
                procesarTorrent(existente, false);
                return;
            }

            try {
                wt.add(magnetURI, { announce: TRACKERS_WSS }, (torrent) => {
                    procesarTorrent(torrent, true);
                });
            } catch (err) {
                finalizar({ ok: false, motivo: err?.message || "ERROR_ADD_TORRENT" });
            }
        });
    }

    /**
     * Abre un canal de chat P2P directo por WebRTC DataChannel usando Firebase solo para señalización SDP
     */
    async function iniciarCanalChatP2P({
        contratoId,
        rolEnPedido = "MENSAJERO", // "MENSAJERO" (crea offer) | "CLIENTE" (responde answer)
        onMensajeRecibido = null,
        onEstadoCambio = null
    }) {
        const clave = normalizarClaveContrato(contratoId);
        if (!clave) throw new Error("contratoId inválido para canal WebRTC");

        cerrarCanalChatP2P(contratoId);

        const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        const rutaSig = `${obtenerBaseUrl()}/transito_pedidos/${encodeURIComponent(clave)}/webrtc_sig`;
        const historialLocalKey = `MACONDO_CHAT_${clave}`;
        let dataChannel = null;
        let pollTimer = null;
        let intentosPoll = 0;
        let cerrado = false;

        const notificarEstado = (estado) => {
            if (typeof onEstadoCambio === "function") onEstadoCambio(estado);
        };

        const guardarMensajeLocal = (msgObj) => {
            try {
                const prev = JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
                prev.push(msgObj);
                localStorage.setItem(historialLocalKey, JSON.stringify(prev.slice(-100)));
            } catch { /* ignorar */ }
        };

        const enlazarDataChannel = (dc) => {
            dataChannel = dc;
            dc.onopen = () => notificarEstado("P2P_CONECTADO");
            dc.onclose = () => notificarEstado("P2P_CERRADO");
            dc.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    guardarMensajeLocal(msg);
                    if (typeof onMensajeRecibido === "function") onMensajeRecibido(msg);
                } catch { /* ignorar trama malformada */ }
            };
        };

        pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
                notificarEstado("P2P_RECONECTANDO");
            }
        };

        const esperarIceCompleto = () =>
            new Promise((resolve) => {
                if (pc.iceGatheringState === "complete") return resolve();
                const check = () => {
                    if (pc.iceGatheringState === "complete") {
                        pc.removeEventListener("icegatheringstatechange", check);
                        resolve();
                    }
                };
                pc.addEventListener("icegatheringstatechange", check);
                setTimeout(resolve, 2500);
            });

        if (rolEnPedido === "MENSAJERO") {
            const dc = pc.createDataChannel("macondo-chat-pedido", { ordered: true });
            enlazarDataChannel(dc);

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await esperarIceCompleto();

            await fetch(`${rutaSig}/offer.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    sdp: pc.localDescription.sdp,
                    type: pc.localDescription.type,
                    emisor: obtenerCodigoLocal(),
                    ts: Date.now()
                })
            }).catch(() => null);

            notificarEstado("ESPERANDO_PAR_P2P");

            pollTimer = setInterval(async () => {
                if (cerrado || pc.remoteDescription) {
                    clearInterval(pollTimer);
                    return;
                }
                if (++intentosPoll > MAX_POLL_INTENTOS) {
                    clearInterval(pollTimer);
                    notificarEstado("P2P_TIMEOUT_PAR");
                    return;
                }
                try {
                    const resp = await fetch(`${rutaSig}/answer.json`, { cache: "no-store" });
                    const answer = await resp.json();
                    if (answer && answer.sdp && !pc.remoteDescription) {
                        await pc.setRemoteDescription(new RTCSessionDescription(answer));
                        clearInterval(pollTimer);
                    }
                } catch { /* reintentar en siguiente ciclo */ }
            }, 2500);
        } else {
            pc.ondatachannel = (ev) => enlazarDataChannel(ev.channel);
            notificarEstado("BUSCANDO_SENAL_MENSAJERO");

            pollTimer = setInterval(async () => {
                if (cerrado || pc.remoteDescription) {
                    clearInterval(pollTimer);
                    return;
                }
                if (++intentosPoll > MAX_POLL_INTENTOS) {
                    clearInterval(pollTimer);
                    notificarEstado("P2P_TIMEOUT_PAR");
                    return;
                }
                try {
                    const resp = await fetch(`${rutaSig}/offer.json`, { cache: "no-store" });
                    const offer = await resp.json();
                    if (offer && offer.sdp && !pc.remoteDescription) {
                        await pc.setRemoteDescription(new RTCSessionDescription(offer));
                        const answer = await pc.createAnswer();
                        await pc.setLocalDescription(answer);
                        await esperarIceCompleto();

                        await fetch(`${rutaSig}/answer.json`, {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                sdp: pc.localDescription.sdp,
                                type: pc.localDescription.type,
                                emisor: obtenerCodigoLocal(),
                                ts: Date.now()
                            })
                        }).catch(() => null);

                        clearInterval(pollTimer);
                    }
                } catch { /* reintentar en siguiente ciclo */ }
            }, 2500);
        }

        const apiCanal = {
            enviarTexto(texto, adjuntoEvidencia = null) {
                const limpio = String(texto || "").trim();
                if (!limpio && !adjuntoEvidencia) return { ok: false, motivo: "MENSAJE_VACIO" };

                const paquete = {
                    id: `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    emisor: obtenerCodigoLocal(),
                    rol: rolEnPedido,
                    texto: limpio,
                    evidencia: adjuntoEvidencia,
                    ts: Date.now()
                };

                guardarMensajeLocal(paquete);

                if (dataChannel && dataChannel.readyState === "open") {
                    dataChannel.send(JSON.stringify(paquete));
                    return { ok: true, enviadoP2P: true, mensaje: paquete };
                }
                return { ok: true, enviadoP2P: false, bufferedLocal: true, mensaje: paquete };
            },
            obtenerHistorialLocal() {
                try {
                    return JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
                } catch {
                    return [];
                }
            },
            cerrar() {
                cerrado = true;
                if (pollTimer) clearInterval(pollTimer);
                try { dataChannel?.close(); } catch { /* ignorar */ }
                try { pc?.close(); } catch { /* ignorar */ }
                fetch(`${rutaSig}.json`, { method: "DELETE" }).catch(() => null);
                canalesActivos.delete(clave);
            }
        };

        canalesActivos.set(clave, apiCanal);
        return apiCanal;
    }

    function cerrarCanalChatP2P(contratoId) {
        const clave = normalizarClaveContrato(contratoId);
        const canal = canalesActivos.get(clave);
        if (canal) canal.cerrar();
    }

    global.MacondoP2PEvidencia = {
        calcularSha256Archivo,
        sellarYCompartirEvidenciaFoto,
        descargarYVerificarEvidenciaMagnet,
        iniciarCanalChatP2P,
        cerrarCanalChatP2P
    };
})(window);