/**
 * PROTOCOLO MACONDO P2P - KEYSERVER DISTRIBUIDO EN FIREBASE RTDB
 * Ubicación: shared/wot-keyserver/wot-firebase-sync.js
 * Soporta PKCS#8 Base64 + JWK + Base64URL + Contingencia HTTP LAN y aislamiento de entornos (PRODUCCION vs PRUEBA).
 */
(function (global) {
    "use strict";

    const DEFAULT_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
    const ENV_STORAGE_KEY = "MACONDO_WOT_ENTORNO"; // "PRODUCCION" | "PRUEBA"

    function obtenerEntornoActivo() {
        const guardado = localStorage.getItem(ENV_STORAGE_KEY);
        if (guardado === "PRODUCCION" || guardado === "PRUEBA") return guardado;
        const esLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";
        return esLocal ? "PRUEBA" : "PRODUCCION";
    }

    function establecerEntornoActivo(nuevoEntorno) {
        const env = nuevoEntorno === "PRODUCCION" ? "PRODUCCION" : "PRUEBA";
        localStorage.setItem(ENV_STORAGE_KEY, env);
        return env;
    }

    function obtenerNodoRaizWoT() {
        return obtenerEntornoActivo() === "PRUEBA" ? "wot_keyserver_sandbox" : "wot_keyserver";
    }

    function obtenerClavesCacheEntorno() {
        const env = obtenerEntornoActivo();
        return {
            cacheGrafo: `MACONDO_WOT_GRAFO_CACHE_${env}`,
            colaSync: `MACONDO_WOT_COLA_SYNC_${env}`
        };
    }

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function leerCarneLocal() {
        try {
            if (global.MacondoIdentidad?.obtenerCarneNormalizado) {
                return global.MacondoIdentidad.obtenerCarneNormalizado();
            }
            const raw = localStorage.getItem("MACONDO_MI_CEDULA");
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function hashContingencia256(mensaje, secreto = "MACONDO_P2P") {
        const input = `${secreto}::${mensaje}`;
        const seeds = [
            0x811c9dc5, 0x01000193, 0xdeadbeef, 0xcafebabe,
            0x12345678, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35
        ];
        for (let i = 0; i < input.length; i++) {
            const code = input.charCodeAt(i);
            for (let s = 0; s < seeds.length; s++) {
                seeds[s] ^= code + (s + 1) * 17;
                seeds[s] = Math.imul(seeds[s], 0x01000193) >>> 0;
            }
        }
        return seeds.map((n) => n.toString(16).padStart(8, "0")).join("").toUpperCase();
    }

    function base64ToArrayBuffer(b64) {
        const limpio = String(b64 || "")
            .replace(/\s+/g, "")
            .replace(/-/g, "+")
            .replace(/_/g, "/");
        const padded = limpio.padEnd(Math.ceil(limpio.length / 4) * 4, "=");
        const bin = atob(padded);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes.buffer;
    }

    function arrayBufferToBase64(buf) {
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
    }

    /**
     * Importa la llave privada ECDSA P-256 soportando tanto PKCS#8 Base64 ("MIGH...") como JSON JWK
     */
    async function importarLlavePrivadaECDSA(privRaw) {
        const texto = String(privRaw || "").trim();
        if (texto.startsWith("{")) {
            const jwk = JSON.parse(texto);
            return await global.crypto.subtle.importKey(
                "jwk",
                jwk,
                { name: "ECDSA", namedCurve: "P-256" },
                false,
                ["sign"]
            );
        }
        return await global.crypto.subtle.importKey(
            "pkcs8",
            base64ToArrayBuffer(texto),
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign"]
        );
    }

    /**
     * Firma un objeto canónico usando la llave privada ECDSA P-256 o el modo contingencia HTTP LAN
     */
    async function firmarObjetoECDSA(payloadObj) {
        const privRaw = localStorage.getItem("MACONDO_PRIV_KEY");
        const carne = leerCarneLocal();
        if (!privRaw) {
            return "FIRMA_LOCAL_SIMULADA_" + Date.now();
        }
        if (privRaw.startsWith("MCN-PRIV-HTTP-") || !global.crypto?.subtle) {
            const sello = carne?.sello_publico || carne?.llave_publica_spki || "MACONDO_P2P";
            return `SIG-HTTP-${hashContingencia256(JSON.stringify(payloadObj), sello)}`;
        }
        try {
            const key = await importarLlavePrivadaECDSA(privRaw);
            const data = new TextEncoder().encode(JSON.stringify(payloadObj));
            const sigBuf = await global.crypto.subtle.sign(
                { name: "ECDSA", hash: { name: "SHA-256" } },
                key,
                data
            );
            return arrayBufferToBase64(sigBuf);
        } catch (err) {
            console.warn("[WOT_KEYSERVER] Fallback de firma:", err.message);
            return "FIRMA_FALLBACK_" + Date.now();
        }
    }

    /**
     * Verifica la firma ECDSA P-256 o SIG-HTTP- de una arista o nodo descargado del Keyserver
     */
    async function verificarFirmaECDSA(payloadObj, firmaBase64, spkiBase64) {
        if (!spkiBase64 || !firmaBase64 || firmaBase64.startsWith("FIRMA_")) return false;
        if (String(firmaBase64).startsWith("SIG-HTTP-")) {
            const esperada = `SIG-HTTP-${hashContingencia256(JSON.stringify(payloadObj), spkiBase64)}`;
            return firmaBase64 === esperada;
        }
        if (!global.crypto?.subtle) return false;
        try {
            const pubKey = await global.crypto.subtle.importKey(
                "spki",
                base64ToArrayBuffer(spkiBase64),
                { name: "ECDSA", namedCurve: "P-256" },
                false,
                ["verify"]
            );
            const data = new TextEncoder().encode(JSON.stringify(payloadObj));
            return await global.crypto.subtle.verify(
                { name: "ECDSA", hash: { name: "SHA-256" } },
                pubKey,
                base64ToArrayBuffer(firmaBase64),
                data
            );
        } catch {
            return false;
        }
    }

    /**
     * Publica o actualiza la identidad pública (SPKI + Rol + Padrino) en /{raizWoT}/nodos/{mcnId}
     */
    async function registrarNodoEnKeyserver(carneOverride = null, opciones = {}) {
        const carne = carneOverride || leerCarneLocal();
        const codigo = carne?.codigo || carne?.id_firma_nodal;
        if (!codigo) return { ok: false, motivo: "SIN_CARNE" };

        const raiz = obtenerNodoRaizWoT();
        const url = `${obtenerBaseUrl()}/${raiz}/nodos/${encodeURIComponent(codigo)}.json`;

        let existente = null;
        try {
            const rGet = await fetch(url, { cache: "no-store" });
            if (rGet.ok) existente = await rGet.json();
        } catch { /* continuar offline */ }

        const spki = carne.sello_publico || carne.llave_publica_spki || "";
        const payloadPublico = {
            codigo,
            alias: String(carne.nombre || "Nodo Macondo").trim(),
            rol: String(carne.rol || carne.tipo || "CIUDADANO").toUpperCase(),
            barrio: String(carne.barrio || "Cali").trim(),
            llave_publica_spki: existente?.llave_publica_spki || spki,
            sello_publico: existente?.sello_publico || spki,
            invitado_por: existente?.invitado_por || carne.invitado_por || carne.pgp_invitador || "NODO_SEMILLA",
            creado_ts: existente?.creado_ts || carne.creado_ts || Date.now(),
            actualizado_ts: Date.now()
        };

        if (opciones.esNodoSemilla || carne.es_nodo_semilla) {
            payloadPublico.es_nodo_semilla = true;
        }

        const firma = await firmarObjetoECDSA(payloadPublico);
        const registro = { ...payloadPublico, firma };

        try {
            const resp = await fetch(url, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(registro)
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return { ok: true, entorno: obtenerEntornoActivo(), nodo: registro };
        } catch (err) {
            console.warn(`[WOT_KEYSERVER:${obtenerEntornoActivo()}] Nodo encolado offline (${codigo}):`, err.message);
            encolarOperacionPendiente({ tipo: "NODO", id: codigo, data: registro });
            return { ok: false, offline: true, error: err.message };
        }
    }

    /**
     * Publica una arista firmada en el Árbol (PADRINO, SERVICIO_LIMPIO, AVAL_MAESTRO, CERTIFICACION)
     */
    async function publicarAristaFirmada({
        destinoCodigo,
        tipo = "SERVICIO_LIMPIO",
        referenciaId = "",
        hashEvidencia = "",
        nota = ""
    }) {
        const carne = leerCarneLocal();
        const origenCodigo = carne?.codigo || carne?.id_firma_nodal;
        const destinoLimpio = String(destinoCodigo || "").trim().toUpperCase();
        if (!origenCodigo || !destinoLimpio || origenCodigo === destinoLimpio) {
            return { ok: false, motivo: "ORIGEN_O_DESTINO_INVALIDO" };
        }

        const estadoLocal = obtenerEstadoPropioEvaluado();
        const ts = Date.now();
        const idArista = `${origenCodigo}_${destinoLimpio}_${tipo}_${ts}`;
        const raiz = obtenerNodoRaizWoT();

        const payloadArista = {
            id: idArista,
            origen: origenCodigo,
            destino: destinoLimpio,
            tipo,
            rol_origen: String(carne.rol || carne.tipo || "CIUDADANO").toUpperCase(),
            nivel_origen: estadoLocal?.nivelId || "NIVEL_1",
            referencia_id: String(referenciaId || ""),
            hash_evidencia: String(hashEvidencia || ""),
            nota: String(nota || "").slice(0, 140),
            ts
        };

        const firma = await firmarObjetoECDSA(payloadArista);
        const registroArista = { ...payloadArista, firma };

        integrarAristaEnCacheLocal(registroArista);

        try {
            const url = `${obtenerBaseUrl()}/${raiz}/aristas_aval/${encodeURIComponent(idArista)}.json`;
            const resp = await fetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(registroArista)
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return { ok: true, entorno: obtenerEntornoActivo(), arista: registroArista };
        } catch (err) {
            console.warn(`[WOT_KEYSERVER:${obtenerEntornoActivo()}] Arista ${idArista} encolada offline:`, err.message);
            encolarOperacionPendiente({ tipo: "ARISTA", id: idArista, data: registroArista });
            return { ok: false, offline: true, error: err.message, arista: registroArista };
        }
    }

    /**
     * Descarga el grafo completo del entorno activo (/wot_keyserver o /wot_keyserver_sandbox)
     */
    async function sincronizarGrafoCompleto(forzarRed = true) {
        await vaciarColaPendiente();

        if (!forzarRed) {
            const cache = leerGrafoCache();
            if (cache) return cache;
        }

        const raiz = obtenerNodoRaizWoT();
        const { cacheGrafo } = obtenerClavesCacheEntorno();

        try {
            const url = `${obtenerBaseUrl()}/${raiz}.json`;
            const resp = await fetch(url, { cache: "no-store" });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const raw = (await resp.json()) || {};

            const grafoNormalizado = {
                entorno: obtenerEntornoActivo(),
                sincronizado_ts: Date.now(),
                nodos: raw.nodos && typeof raw.nodos === "object" ? raw.nodos : {},
                aristas_aval: raw.aristas_aval && typeof raw.aristas_aval === "object" ? raw.aristas_aval : {},
                incidentes: raw.incidentes && typeof raw.incidentes === "object" ? raw.incidentes : {},
                gobernanza: raw.gobernanza && typeof raw.gobernanza === "object" ? raw.gobernanza : {}
            };

            localStorage.setItem(cacheGrafo, JSON.stringify(grafoNormalizado));
            return grafoNormalizado;
        } catch (err) {
            console.warn(`[WOT_KEYSERVER:${obtenerEntornoActivo()}] Usando grafo cacheado offline:`, err.message);
            return leerGrafoCache() || {
                entorno: obtenerEntornoActivo(),
                sincronizado_ts: 0,
                nodos: {},
                aristas_aval: {},
                incidentes: {},
                gobernanza: {}
            };
        }
    }

    function leerGrafoCache() {
        try {
            const { cacheGrafo } = obtenerClavesCacheEntorno();
            const raw = localStorage.getItem(cacheGrafo);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function integrarAristaEnCacheLocal(arista) {
        const { cacheGrafo } = obtenerClavesCacheEntorno();
        const grafo = leerGrafoCache() || {
            entorno: obtenerEntornoActivo(),
            sincronizado_ts: Date.now(),
            nodos: {},
            aristas_aval: {},
            incidentes: {},
            gobernanza: {}
        };
        grafo.aristas_aval[arista.id] = arista;
        localStorage.setItem(cacheGrafo, JSON.stringify(grafo));
    }

    function encolarOperacionPendiente(op) {
        try {
            const { colaSync } = obtenerClavesCacheEntorno();
            const cola = JSON.parse(localStorage.getItem(colaSync) || "[]");
            const filtrada = cola.filter((item) => !(item.tipo === op.tipo && item.id === op.id));
            filtrada.push(op);
            localStorage.setItem(colaSync, JSON.stringify(filtrada.slice(-50)));
        } catch { /* ignorar */ }
    }

    async function vaciarColaPendiente() {
        const { colaSync } = obtenerClavesCacheEntorno();
        const raiz = obtenerNodoRaizWoT();
        let cola = [];
        try {
            cola = JSON.parse(localStorage.getItem(colaSync) || "[]");
        } catch { return; }
        if (!cola.length) return;

        const restantes = [];
        for (const item of cola) {
            try {
                const rama = item.tipo === "NODO" ? "nodos" : "aristas_aval";
                const url = `${obtenerBaseUrl()}/${raiz}/${rama}/${encodeURIComponent(item.id)}.json`;
                const r = await fetch(url, {
                    method: item.tipo === "NODO" ? "PATCH" : "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(item.data)
                });
                if (!r.ok) restantes.push(item);
            } catch {
                restantes.push(item);
            }
        }
        localStorage.setItem(colaSync, JSON.stringify(restantes));
    }

    function evaluarNodoEnGrafo(codigoObjetivo = null, grafoOpcional = null) {
        const carneLocal = leerCarneLocal();
        const codigo = codigoObjetivo || carneLocal?.codigo || carneLocal?.id_firma_nodal;
        const grafo = grafoOpcional || leerGrafoCache() || { nodos: {}, aristas_aval: {}, incidentes: {} };

        const nodo = (codigo && grafo.nodos[codigo]) ? { ...carneLocal, ...grafo.nodos[codigo] } : carneLocal;
        const aristasEntrantes = Object.values(grafo.aristas_aval || {}).filter((a) => a && a.destino === codigo);
        const incidentesNodo = Object.values(grafo.incidentes || {}).filter((inc) => inc && inc.imputado === codigo);

        if (!global.MacondoWoTReglas) return null;
        return global.MacondoWoTReglas.evaluarEstadoNodo(nodo, aristasEntrantes, incidentesNodo);
    }

    function obtenerEstadoPropioEvaluado() {
        return evaluarNodoEnGrafo(null, null);
    }

    global.MacondoWoTKeyserver = {
        obtenerBaseUrl,
        obtenerEntornoActivo,
        establecerEntornoActivo,
        obtenerNodoRaizWoT,
        registrarNodoEnKeyserver,
        publicarAristaFirmada,
        sincronizarGrafoCompleto,
        evaluarNodoEnGrafo,
        obtenerEstadoPropioEvaluado,
        verificarFirmaECDSA,
        leerGrafoCache
    };
})(window);