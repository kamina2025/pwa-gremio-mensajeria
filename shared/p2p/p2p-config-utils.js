/**
 * PROTOCOLO MACONDO P2P - CONFIGURACIÓN, UTILIDADES E HISTORIAL LOCAL
 * Ubicación: shared/p2p/p2p-config-utils.js
 */
(function (global) {
    "use strict";

    const ns = (global.__MACONDO_P2P_INTERNAL__ = global.__MACONDO_P2P_INTERNAL__ || {});

    const CONFIG = {
        DEFAULT_RTDB_URL: "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com",
        ICE_SERVERS: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
        ],
        TRACKERS_WSS: [
            "wss://tracker.openwebtorrent.com",
            "wss://tracker.webtorrent.dev"
        ],
        MAX_POLL_INTENTOS: 48,
        POLL_INTERVAL_MS: 1500,
        ICE_GATHER_TIMEOUT_MS: 3500,
        RECONNECT_DELAY_MS: 2500,
        DISCONNECT_GRACE_MS: 3000,
        OFFER_WATCH_INTERVAL_MS: 3500,
        ESTADOS_REUTILIZABLES: new Set([
            "INICIANDO_P2P",
            "ESPERANDO_PAR_P2P",
            "BUSCANDO_SENAL_MENSAJERO",
            "NEGOCIANDO_ICE_P2P",
            "P2P_CONECTADO"
        ])
    };

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || CONFIG.DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function normalizarClaveContrato(contratoId) {
        return String(contratoId || "")
            .trim()
            .replace(/^#/, "_")
            .replace(/[.#$/[\]]/g, "_");
    }

    function resolverClaveCanal(contratoId, canalSubClave = "") {
        const clave = normalizarClaveContrato(contratoId);
        const subClaveNorm = String(canalSubClave || "").trim().toLowerCase();
        const claveMapa = subClaveNorm ? `${clave}__${subClaveNorm}` : clave;
        const tagCanal = subClaveNorm || "raiz";
        const historialLocalKey = `MACONDO_CHAT_${claveMapa}`;
        const nodoSig = subClaveNorm ? `webrtc_sig/${encodeURIComponent(subClaveNorm)}` : "webrtc_sig";
        const rutaSig = `${obtenerBaseUrl()}/transito_pedidos/${encodeURIComponent(clave)}/${nodoSig}`;
        return { clave, subClaveNorm, claveMapa, tagCanal, historialLocalKey, rutaSig };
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

    function guardarMensajeLocal(historialLocalKey, msgObj) {
        if (!msgObj?.id) return;
        try {
            const prev = JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
            if (prev.some((m) => m && m.id === msgObj.id)) return;
            prev.push(msgObj);
            localStorage.setItem(historialLocalKey, JSON.stringify(prev.slice(-100)));
        } catch {
            /* ignorar si localStorage no está disponible o excede cuota */
        }
    }

    function leerHistorialLocal(historialLocalKey) {
        try {
            return JSON.parse(localStorage.getItem(historialLocalKey) || "[]");
        } catch {
            return [];
        }
    }

    ns.CONFIG = CONFIG;
    ns.utils = {
        obtenerBaseUrl,
        normalizarClaveContrato,
        resolverClaveCanal,
        normalizarSha256,
        obtenerCodigoLocal,
        obtenerEtiquetaEmisor,
        contarCandidatosEnSdp,
        escaparTextoSeguro,
        guardarMensajeLocal,
        leerHistorialLocal
    };
})(window);