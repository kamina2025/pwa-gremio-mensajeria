/**
 * PROTOCOLO MACONDO P2P - EVIDENCIAS FOTOGRÁFICAS SHA-256 + WEBTORRENT
 * Ubicación: shared/p2p/p2p-webtorrent.js
 */
(function (global) {
    "use strict";

    const ns = (global.__MACONDO_P2P_INTERNAL__ = global.__MACONDO_P2P_INTERNAL__ || {});
    let clienteWebTorrent = null;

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
        const { CONFIG, utils } = ns;
        const archivoOpt = await optimizarImagenEvidencia(fileOriginal);
        const sha256 = await calcularSha256Archivo(archivoOpt);
        const codigoEmisor = utils.obtenerCodigoLocal();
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
                wt.seed(archivoOpt, { announce: CONFIG.TRACKERS_WSS }, (torrent) => {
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
        const { CONFIG, utils } = ns;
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
                    const esperadoNorm = utils.normalizarSha256(sha256Esperado);
                    const integro = !esperadoNorm || utils.normalizarSha256(sha256Real) === esperadoNorm;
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
                torrentAgregado = wt.add(magnetURI, { announce: CONFIG.TRACKERS_WSS }, (torrent) => {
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

    ns.webtorrent = {
        calcularSha256Archivo,
        optimizarImagenEvidencia,
        sellarYCompartirEvidenciaFoto,
        descargarYVerificarEvidenciaMagnet
    };
})(window);