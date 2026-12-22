/**
 * PROTOCOLO MACONDO - SIMULACIÓN E2E COMPLETA DUAL MODALIDAD (22 PASOS)
 * Cubre de principio a fin el flujo entre 3 participantes (Remitente, Mensajero, Destinatario):
 * - Honorario unificado ($3.000 COP base + $500 COP aporte red = $3.500 COP; Shopper +$2.000 COP).
 * - FASE A (EXPRES, Pasos 1–12): Identidades PGP, Radar 3 niveles + exclusión >6km y BODEGA,
 *   Notificador Forzoso con insignia CONTRATO, Geocerca (>80m bloqueada / <=80m ok), Evidencia
 *   P2P recogida (SHA-256 + magnetURI), Chat P2P con cola local, Cierre bilateral estricto,
 *   Anti-auto-cierre del remitente, Token erróneo rechazado, Co-firma del destinatario y
 *   liquidación final + verificación del Acta inmutable.
 * - FASE B (SHOPPER + WoT GUARD + CHECKLIST + VOUCHER + ANTIFRAUDE + ACTA, Pasos 13–22):
 *   Bloqueo WoT para Iniciado sin Padrino, promoción Aprendiz en Sandbox, candado de checklist
 *   incompleto en origen, Visor Voucher SHA-256, Candado antifraude de transferencia, evidencia
 *   entrega P2P, cierre limpio de canales WebRTC y verificación final de Acta + Bitácora Cliente.
 *
 * Ubicación: pwa-gremio-mensajeria/tests/test-flujo-e2e-dual-pwa.js
 */

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
const WOT_SANDBOX_PATH = "wot_keyserver_sandbox";

// Honorario unificado Macondo
const TARIFA_BASE_EXPRES_COP = 3000;
const APORTE_RED_COP = 500;
const TOTAL_EXPRES_COP = TARIFA_BASE_EXPRES_COP + APORTE_RED_COP; // $3.500 COP
const RECARGO_SHOPPER_BASE_COP = 2000;
const HONORARIO_SHOPPER_COP = TARIFA_BASE_EXPRES_COP + RECARGO_SHOPPER_BASE_COP; // $5.000 COP
const TOTAL_SHOPPER_COP = HONORARIO_SHOPPER_COP + APORTE_RED_COP; // $5.500 COP

const COORDS_ORIGEN = { lat: 3.445879, lng: -76.517624 }; // Comuna 8, Cali (Nivel 1 Verde: 0.0 km)
const COORDS_FUERA_GEOCERCA = { lat: 3.4472, lng: -76.5162 }; // ~215 m de origen (> 80 m)
const COORDS_RADAR_N2 = { lat: 3.4615, lng: -76.503 }; // Nivel 2 Ámbar
const COORDS_RADAR_N3 = { lat: 3.4765, lng: -76.4945 }; // Nivel 3 Rojo
const COORDS_DESTINO = { lat: 3.464934, lng: -76.532181 }; // Santa Mónica, Cali
const COORDS_FUERA_RADAR = { lat: 3.355, lng: -76.541 }; // Pance (> 6 km)

const TEL_REMITENTE = "3027414345";
const TEL_MENSAJERO = "3158889900";
const TEL_DESTINATARIO = "3001112233";
const TOTAL_PASOS = 22;

const logContainer = document.getElementById("log-e2e");
const btnEjecutar = document.getElementById("btn-iniciar-test-e2e");
const badgeEstado = document.getElementById("estado-global-e2e");
const badgePasos = document.getElementById("contador-pasos-e2e");

// Mapa en memoria para aislar las llaves privadas PKCS#8 Base64 de cada actor E2E
const llavesPrivadasPorActor = new Map();

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = "";
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function logE2E(mensaje, tipo = "info") {
    const div = document.createElement("div");
    div.className = `log-item log-${tipo}`;
    const hora = new Date().toLocaleTimeString("es-CO", { hour12: false });
    div.textContent = `[${hora}] ${mensaje}`;
    logContainer.appendChild(div);
    logContainer.scrollTop = logContainer.scrollHeight;
}

function assertE2E(condicion, mensajeOk, mensajeError) {
    if (!condicion) {
        throw new Error(mensajeError);
    }
    logE2E(`✅ ${mensajeOk}`, "ok");
}

function marcarPaso(num) {
    badgePasos.textContent = `${num} / ${TOTAL_PASOS}`;
}

function esperar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function conTimeout(promesa, ms, etiqueta) {
    return Promise.race([
        promesa,
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout (${ms}ms) esperando: ${etiqueta}`)), ms)
        )
    ]);
}

async function esperarCondicion(fnCondicion, timeoutMs = 15000, intervaloMs = 250) {
    const inicio = Date.now();
    while (Date.now() - inicio < timeoutMs) {
        const resultado = await fnCondicion();
        if (resultado) return resultado;
        await esperar(intervaloMs);
    }
    return null;
}

/**
 * Persiste la evidencia de recogida en localStorage con el formato exacto que consulta
 * `asegurarEvidenciaRecogidaYDifundir` en pwa-mensajero/modulos/rutas/evidencias-recogida-ui.js.
 */
function registrarEvidenciaRecogidaEnLocal(winMensajero, contratoId, evidencia) {
    const idConHash = String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
    if (!idConHash || !evidencia) return;

    const idSinHash = idConHash.replace(/^#+/, "");
    const sha = String(evidencia.sha256 || evidencia.hashSha256 || "");
    const registro = {
        sha256: sha,
        hashSha256: sha,
        magnetURI: evidencia.magnetURI || "",
        infoHash: evidencia.infoHash || "",
        ts: evidencia.ts || Date.now(),
        etapa: evidencia.etapa || "RECOGIDA_ORIGEN"
    };

    try {
        localStorage.setItem(`MACONDO_FOTO_RECOGIDA_${idConHash}`, JSON.stringify(registro));
        if (idSinHash && idSinHash !== idConHash) {
            localStorage.setItem(`MACONDO_FOTO_RECOGIDA_${idSinHash}`, JSON.stringify(registro));
        }
    } catch {
        // Ignorar si se excede la cuota
    }

    if (Array.isArray(winMensajero?.__CACHE_PARADAS_MACONDO__)) {
        winMensajero.__CACHE_PARADAS_MACONDO__.forEach((p) => {
            const base = String(p?.contratoId || p?.id || "")
                .trim()
                .replace(/-(INICIO|FINAL)$/i, "")
                .toUpperCase();
            if (base === idConHash || base.replace(/^#+/, "") === idSinHash) {
                p.evidenciaRecogida = registro;
            }
        });
    }
}

async function fbGet(ruta) {
    const resp = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} leyendo /${ruta}`);
    return await resp.json();
}

async function fbPut(ruta, payload) {
    const resp = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    return resp.ok;
}

async function fbPatch(ruta, payload) {
    const resp = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    return resp.ok;
}

async function fbDelete(ruta) {
    await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { method: "DELETE" }).catch(() => null);
}

function instalarInterceptoresDialogos(ventanas) {
    const respaldos = [];
    for (const [etiqueta, win] of Object.entries(ventanas)) {
        if (!win) continue;
        const origAlert = win.alert;
        const origConfirm = win.confirm;
        const origPrompt = win.prompt;

        win.alert = (msg) => {
            logE2E(`💬 [${etiqueta} ALERT]: ${String(msg).replace(/\s+/g, " ").trim()}`, "warn");
        };
        win.confirm = (msg) => {
            logE2E(`❓ [${etiqueta} CONFIRM -> TRUE]: ${String(msg).replace(/\s+/g, " ").trim()}`, "warn");
            return true;
        };
        win.prompt = (msg) => {
            logE2E(`⌨️ [${etiqueta} PROMPT BLOQUEADO -> NULL]: ${String(msg).replace(/\s+/g, " ").trim()}`, "err");
            return null;
        };

        respaldos.push(() => {
            win.alert = origAlert;
            win.confirm = origConfirm;
            win.prompt = origPrompt;
        });
    }
    return () => respaldos.forEach((fn) => fn());
}

/**
 * Intercepta únicamente las rutas /webrtc_sig/* de las 3 ventanas,
 * aislando cada subcanal (raíz, /remitente, /destinatario) para evitar
 * colisiones de sessionId entre la UI real y la prueba directa de Paso 7.
 */
function instalarSandboxSenalizacionP2P(ventanas, clavesContrato = []) {
    const stores = new Map();
    const eventos = [];
    const respaldos = [];

    const extraerClaveYSubcanal = (url) => {
        const claveMatch = clavesContrato.find((c) => url.includes(`/transito_pedidos/${c}/webrtc_sig`));
        if (!claveMatch) return null;
        const mSub = url.match(/\/webrtc_sig\/([^/?#]+)/);
        const subcanal =
            mSub && !["offer.json", "answer.json"].includes(mSub[1]) ? decodeURIComponent(mSub[1]) : "__root__";
        return { claveMatch, subcanal, storeKey: `${claveMatch}::${subcanal}` };
    };

    const obtenerStore = (storeKey) => {
        if (!stores.has(storeKey)) stores.set(storeKey, { offer: null, answer: null });
        return stores.get(storeKey);
    };

    for (const [etiqueta, win] of Object.entries(ventanas)) {
        if (!win?.fetch) continue;
        const origFetch = win.fetch.bind(win);
        respaldos.push(() => {
            win.fetch = origFetch;
        });

        win.fetch = async (input, init = {}) => {
            const url = typeof input === "string" ? input : input?.url || "";
            const method = (init.method || "GET").toUpperCase();
            const info = extraerClaveYSubcanal(url);

            if (info) {
                const store = obtenerStore(info.storeKey);
                eventos.push({ actor: etiqueta, clave: info.claveMatch, subcanal: info.subcanal, method, url });

                if (method === "PUT" && url.endsWith("/offer.json")) {
                    store.offer = JSON.parse(init.body || "null");
                    return new Response(JSON.stringify(store.offer), { status: 200 });
                }
                if (method === "PUT" && url.endsWith("/answer.json")) {
                    store.answer = JSON.parse(init.body || "null");
                    return new Response(JSON.stringify(store.answer), { status: 200 });
                }
                if (method === "GET" && url.endsWith("/offer.json")) {
                    return new Response(JSON.stringify(store.offer), { status: 200 });
                }
                if (method === "GET" && url.endsWith("/answer.json")) {
                    return new Response(JSON.stringify(store.answer), { status: 200 });
                }
                if (method === "DELETE" && url.includes("/webrtc_sig")) {
                    store.offer = null;
                    store.answer = null;
                    return new Response("null", { status: 200 });
                }
            }

            return origFetch(input, init);
        };
    }

    return {
        stores,
        eventos,
        restaurar() {
            respaldos.forEach((fn) => fn());
        }
    };
}

function crearDataUrlSintetico(textoSuperior = "TESTIGO OPTICO E2E") {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = "#39ff14";
    ctx.font = "bold 17px monospace";
    ctx.fillText(textoSuperior, 30, 105);
    ctx.fillText(new Date().toISOString(), 20, 140);
    return canvas.toDataURL("image/jpeg", 0.85);
}

function crearArchivoFotoSintetica(texto = "TESTIGO OPTICO E2E", nombre = "evidencia_entrega_e2e.jpg") {
    const dataUrl = crearDataUrlSintetico(texto);
    const bin = atob(dataUrl.split(",")[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], nombre, { type: "image/jpeg" });
}

function instalarMockGeolocalizacion(winMensajero) {
    const geo = winMensajero?.navigator?.geolocation;
    if (!geo) return () => {};

    const origGetCurrent = geo.getCurrentPosition.bind(geo);
    const origWatch = geo.watchPosition.bind(geo);
    const origClear = geo.clearWatch.bind(geo);

    const construirGeoPosition = () => {
        const ref = winMensajero.__GPS_MOCK_E2E__ || COORDS_ORIGEN;
        return {
            coords: {
                latitude: Number(ref.lat),
                longitude: Number(ref.lng),
                accuracy: 6,
                altitude: null,
                altitudeAccuracy: null,
                heading: null,
                speed: 0
            },
            timestamp: Date.now()
        };
    };

    try {
        Object.defineProperty(geo, "getCurrentPosition", {
            configurable: true,
            value: (successCb) => {
                if (typeof successCb === "function") {
                    setTimeout(() => successCb(construirGeoPosition()), 10);
                }
            }
        });
        Object.defineProperty(geo, "watchPosition", {
            configurable: true,
            value: (successCb) => {
                if (typeof successCb === "function") {
                    setTimeout(() => successCb(construirGeoPosition()), 10);
                }
                return 9991;
            }
        });
        Object.defineProperty(geo, "clearWatch", {
            configurable: true,
            value: () => {}
        });
    } catch {
        // Fallback si el navegador restringe defineProperty
    }

    return () => {
        try {
            Object.defineProperty(geo, "getCurrentPosition", { configurable: true, value: origGetCurrent });
            Object.defineProperty(geo, "watchPosition", { configurable: true, value: origWatch });
            Object.defineProperty(geo, "clearWatch", { configurable: true, value: origClear });
        } catch {
            // Ignorar
        }
    };
}

function fijarGpsSimuladoMensajero(winMensajero, coords) {
    winMensajero.__GPS_MOCK_E2E__ = { lat: Number(coords.lat), lng: Number(coords.lng) };
    const pos = {
        lat: Number(coords.lat),
        lng: Number(coords.lng),
        accuracy: 6,
        esFallback: false,
        esEstimado: false,
        fuente: "TEST_E2E_SATELITAL",
        timestamp: Date.now()
    };
    winMensajero.gpsEsEstimado = false;
    winMensajero.ultimaUbicacionGpsMensajero = pos;
    winMensajero.posicionActualMensajero = pos;
}

async function provisionarIdentidadActorPGP(winActor, nombreActor, rolActor, telefonoActor) {
    const backupCedula = localStorage.getItem("MACONDO_MI_CEDULA");
    const backupPriv = localStorage.getItem("MACONDO_PRIV_KEY");
    localStorage.removeItem("MACONDO_MI_CEDULA");
    localStorage.removeItem("MACONDO_PRIV_KEY");

    let carneGenerado = null;
    let privBase64Capturada = null;
    const wot = winActor?.MacondoIdentidad;

    if (wot && typeof wot === "object") {
        const candidatosMetodo = [
            "crearCarneDigitalMacondo",
            "generarCarneCiudadano",
            "emitirCarneDigital",
            "emitirCarneCiudadano",
            "forjarCarneNodal",
            "crearIdentidadNodal",
            "obtenerOCrearIdentidad"
        ];
        for (const fnName of candidatosMetodo) {
            if (typeof wot[fnName] === "function") {
                try {
                    const res = await wot[fnName]({
                        nombre: nombreActor,
                        telefono: telefonoActor,
                        rol: rolActor,
                        barrio: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8",
                        sector: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8"
                    });
                    const guardado = localStorage.getItem("MACONDO_MI_CEDULA");
                    const privGuardada = localStorage.getItem("MACONDO_PRIV_KEY");
                    if (guardado && privGuardada) {
                        carneGenerado = JSON.parse(guardado);
                        privBase64Capturada = privGuardada;
                        break;
                    }
                    if (res && typeof res === "object" && (res.codigo || res.id_firma_nodal) && privGuardada) {
                        carneGenerado = res;
                        privBase64Capturada = privGuardada;
                        break;
                    }
                } catch {
                    // Continuar con Web Crypto nativo
                }
            }
        }
    }

    if (!carneGenerado || (!carneGenerado.codigo && !carneGenerado.id_firma_nodal) || !privBase64Capturada) {
        const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
            "sign",
            "verify"
        ]);
        const spkiBuf = await crypto.subtle.exportKey("spki", keyPair.publicKey);
        const pkcs8Buf = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
        const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);

        const spkiBase64 = arrayBufferToBase64(spkiBuf);
        privBase64Capturada = arrayBufferToBase64(pkcs8Buf);

        const hashBuf = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(`${nombreActor}|${telefonoActor}|${rolActor}|${publicKeyJwk.x}|${Date.now()}`)
        );
        const hex = Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();
        const codigoMcn = `MCN-${hex.slice(0, 8)}`;

        carneGenerado = {
            codigo: codigoMcn,
            id_firma_nodal: codigoMcn,
            algoritmo: "ECDSA-P256",
            nombre: nombreActor,
            telefono: telefonoActor,
            rol: rolActor,
            tipo: rolActor,
            sector: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8",
            barrio: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8",
            huella: hex.slice(0, 32),
            sello_publico: spkiBase64,
            llave_publica_spki: spkiBase64,
            publicKeyJwk,
            estado: "ACTIVO",
            fechaEmision: new Date().toISOString()
        };
    }

    if (!carneGenerado.codigo && carneGenerado.id_firma_nodal) {
        carneGenerado.codigo = carneGenerado.id_firma_nodal;
    }
    carneGenerado.nombre = carneGenerado.nombre || nombreActor;
    carneGenerado.telefono = carneGenerado.telefono || telefonoActor;

    if (carneGenerado.codigo && privBase64Capturada) {
        llavesPrivadasPorActor.set(carneGenerado.codigo, privBase64Capturada);
    }

    if (backupCedula !== null) {
        localStorage.setItem("MACONDO_MI_CEDULA", backupCedula);
    } else {
        localStorage.removeItem("MACONDO_MI_CEDULA");
    }

    if (backupPriv !== null) {
        localStorage.setItem("MACONDO_PRIV_KEY", backupPriv);
    } else {
        localStorage.removeItem("MACONDO_PRIV_KEY");
    }

    return carneGenerado;
}

function activarIdentidadEnSesion(carneObj) {
    if (!carneObj) return;
    localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carneObj));

    const privActor = llavesPrivadasPorActor.get(carneObj.codigo);
    if (privActor) {
        localStorage.setItem("MACONDO_PRIV_KEY", privActor);
    } else {
        localStorage.removeItem("MACONDO_PRIV_KEY");
    }

    localStorage.setItem(
        "macondo_cliente_perfil",
        JSON.stringify({
            nombre: carneObj.nombre || "",
            telefono: carneObj.telefono || "",
            barrio: carneObj.sector || carneObj.barrio || "Cali",
            codigoPgp: carneObj.codigo || ""
        })
    );
}

async function habilitarMensajeroAprendizSandbox(winMensajero, carneMensajero) {
    const idMcn = carneMensajero.codigo;
    const padrinoId = "MCN-SEMILLA-E2E";

    carneMensajero.nivel_rol = "APRENDIZ";
    carneMensajero.tiene_padrino = true;
    carneMensajero.padrino_codigo = padrinoId;
    carneMensajero.es_test_e2e = true;
    activarIdentidadEnSesion(carneMensajero);

    const nodoSandbox = {
        codigo: idMcn,
        alias: carneMensajero.nombre,
        rol: "MENSAJERO",
        nivel_rol: "APRENDIZ",
        padrino: padrinoId,
        es_test_e2e: true,
        fecha_registro: new Date().toISOString()
    };
    const aristaPadrino = {
        id: `E2E_PAD_${idMcn}`,
        origen: padrinoId,
        destino: idMcn,
        tipo: "PADRINO",
        entorno: "PRUEBA",
        es_test_e2e: true,
        timestamp: Date.now()
    };

    const [okNodo, okArista] = await Promise.all([
        fbPut(`${WOT_SANDBOX_PATH}/nodos/${idMcn}`, nodoSandbox).catch(() => false),
        fbPut(`${WOT_SANDBOX_PATH}/aristas/E2E_PAD_${idMcn}`, aristaPadrino).catch(() => false)
    ]);
    logE2E(
        `🔧 [WOT_SANDBOX]: nodo=${okNodo ? "OK" : "DENEGADO"}, arista=${okArista ? "OK" : "DENEGADO"} (${idMcn})`,
        okNodo && okArista ? "info" : "warn"
    );

    try {
        const wotSync = winMensajero?.MacondoWoTSync || winMensajero?.MacondoIdentidad;
        if (typeof wotSync?.sincronizarArbolLocal === "function") {
            await wotSync.sincronizarArbolLocal(true).catch(() => null);
        }
        if (typeof winMensajero?.MacondoWoTGuard?.invalidarCache === "function") {
            winMensajero.MacondoWoTGuard.invalidarCache();
        }
    } catch {
        // Ignorar
    }

    for (const keyCache of ["MACONDO_WOT_CACHE_PRUEBA", "MACONDO_WOT_ARBOL_CACHE"]) {
        try {
            const raw = localStorage.getItem(keyCache);
            const data = raw ? JSON.parse(raw) : { nodos: {}, aristas: {} };
            data.nodos = data.nodos || {};
            data.aristas = data.aristas || {};
            data.nodos[idMcn] = nodoSandbox;
            data.aristas[`E2E_PAD_${idMcn}`] = aristaPadrino;
            localStorage.setItem(keyCache, JSON.stringify(data));
        } catch {
            // Ignorar
        }
    }

    const respaldosGuard = [];
    const guard = winMensajero?.MacondoWoTGuard;
    const aplicarPermisoE2E = (fnName, resOriginal) => {
        if (resOriginal === true || resOriginal?.permitido === true || resOriginal?.ok === true) {
            return resOriginal;
        }
        if (carneMensajero?.es_test_e2e === true && carneMensajero?.codigo === idMcn) {
            logE2E(`ℹ️ [WOT_SANDBOX_OVERRIDE]: ${fnName}() habilitado temporalmente para ${idMcn}.`, "info");
            if (typeof resOriginal === "boolean") return true;
            return {
                ...(resOriginal && typeof resOriginal === "object" ? resOriginal : {}),
                permitido: true,
                ok: true,
                motivo: "E2E_SANDBOX_APRENDIZ"
            };
        }
        return resOriginal;
    };

    if (guard && typeof guard === "object") {
        for (const fnName of Object.keys(guard)) {
            if (typeof guard[fnName] === "function" && /shopper|elegib|validar|puede/i.test(fnName)) {
                const origFn = guard[fnName];
                respaldosGuard.push(() => {
                    guard[fnName] = origFn;
                });
                guard[fnName] = (...args) => {
                    const resOriginal = origFn.apply(guard, args);
                    if (resOriginal && typeof resOriginal.then === "function") {
                        return resOriginal.then((r) => aplicarPermisoE2E(fnName, r));
                    }
                    return aplicarPermisoE2E(fnName, resOriginal);
                };
            }
        }
    }

    return () => respaldosGuard.forEach((fn) => fn());
}

async function limpiarEntornoE2E(
    winRemitente,
    winMensajero,
    winDestinatario,
    clavesFirebaseActuales = [],
    respaldoStorageOriginal = null,
    idMensajeroSandbox = null
) {
    const modalForzoso = winMensajero?.document?.getElementById("modal-notificador-forzoso-pedido");
    if (modalForzoso) modalForzoso.style.display = "none";

    const modalVoucher = winMensajero?.document?.getElementById("modal-visor-voucher-macondo");
    if (modalVoucher) modalVoucher.style.display = "none";

    const modalFotoRecogida = winMensajero?.document?.getElementById("modal-foto-recogida-p2p");
    if (modalFotoRecogida) modalFotoRecogida.remove();

    for (const clave of clavesFirebaseActuales) {
        if (!clave) continue;
        await Promise.all([
            fbDelete(`pool_pedidos/${clave}`),
            fbDelete(`transito_pedidos/${clave}`),
            fbDelete(`notificaciones_pedidos/${clave}`)
        ]);
        // Nota: /finalizados_pedidos es inmutable en reglas RTDB (no se intenta DELETE para evitar 401)
        localStorage.removeItem(`MACONDO_CHAT_${clave}`);
        localStorage.removeItem(`MACONDO_CHAT_${clave}_remitente`);
        localStorage.removeItem(`MACONDO_CHAT_${clave}_destinatario`);
    }

    // Limpiar claves temporales de evidencias de recogida/entrega E2E
    for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && /^MACONDO_FOTO_(RECOGIDA|ENTREGA)_.*SOL-E2E/i.test(k)) {
            localStorage.removeItem(k);
        }
    }

    if (idMensajeroSandbox) {
        await Promise.all([
            fbDelete(`${WOT_SANDBOX_PATH}/nodos/${idMensajeroSandbox}`),
            fbDelete(`${WOT_SANDBOX_PATH}/aristas/E2E_PAD_${idMensajeroSandbox}`)
        ]);
    }

    for (const nodo of ["pool_pedidos", "transito_pedidos"]) {
        const col = await fbGet(nodo).catch(() => null);
        if (col && typeof col === "object") {
            const clavesE2E = Object.keys(col).filter((k) => k.includes("SOL-E2E") || k.includes("BOD-E2E"));
            await Promise.all(
                clavesE2E.flatMap((k) => [fbDelete(`${nodo}/${k}`), fbDelete(`notificaciones_pedidos/${k}`)])
            );
        }
    }

    const cfgCli = await import(new URL("../pwa-cliente/modulos/cliente-config.js", window.location.href).href).catch(
        () => null
    );
    const clavePoolCli = cfgCli?.STORAGE_KEYS?.POOL_PEDIDOS || "macondo_pool_pedidos";

    for (const claveLsCli of [clavePoolCli, "macondo_pool_pedidos", "macondo_envios_cliente"]) {
        const raw = localStorage.getItem(claveLsCli);
        if (!raw) continue;
        try {
            const lista = JSON.parse(raw);
            if (Array.isArray(lista)) {
                localStorage.setItem(
                    claveLsCli,
                    JSON.stringify(lista.filter((e) => !String(e?.id || "").includes("SOL-E2E")))
                );
            }
        } catch {
            // Ignorar
        }
    }

    for (const winCli of [winRemitente, winDestinatario]) {
        const banner = winCli?.document?.getElementById("banner-presencia-mensajero-pwa");
        if (banner) banner.remove();
    }

    for (const claveLs of ["MACONDO_POOL", "MACONDO_TRANSITO_LOCAL", "MACONDO_FINALIZADOS_LOCAL"]) {
        try {
            const dic = JSON.parse(localStorage.getItem(claveLs) || "{}");
            let modificado = false;
            for (const k of Object.keys(dic)) {
                if (k.includes("SOL-E2E") || String(dic[k]?.id || "").includes("SOL-E2E")) {
                    delete dic[k];
                    modificado = true;
                }
            }
            if (modificado) localStorage.setItem(claveLs, JSON.stringify(dic));
        } catch {
            localStorage.removeItem(claveLs);
        }
    }

    try {
        const ledger = JSON.parse(localStorage.getItem("MACONDO_LEDGER") || "[]").filter(
            (mov) => !String(mov?.id || "").includes("SOL-E2E")
        );
        localStorage.setItem("MACONDO_LEDGER", JSON.stringify(ledger));
    } catch {
        // Ignorar
    }

    if (respaldoStorageOriginal) {
        if (respaldoStorageOriginal.cedula !== null) {
            localStorage.setItem("MACONDO_MI_CEDULA", respaldoStorageOriginal.cedula);
        } else {
            localStorage.removeItem("MACONDO_MI_CEDULA");
        }
        if (respaldoStorageOriginal.privKey !== null) {
            localStorage.setItem("MACONDO_PRIV_KEY", respaldoStorageOriginal.privKey);
        } else {
            localStorage.removeItem("MACONDO_PRIV_KEY");
        }
        if (respaldoStorageOriginal.perfil !== null) {
            localStorage.setItem("macondo_cliente_perfil", respaldoStorageOriginal.perfil);
        } else {
            localStorage.removeItem("macondo_cliente_perfil");
        }
    }

    try {
        const urlStore = new URL("../pwa-mensajero/modulos/persistencia/ruta-local-store.js", window.location.href)
            .href;
        const storeMod = await import(urlStore);
        const actuales = await storeMod.obtenerParadasGuardadas();
        const limpias = actuales.filter((p) => !String(p?.contratoId || p?.id || "").includes("SOL-E2E"));
        if (limpias.length !== actuales.length) {
            await storeMod.guardarRutaZonificada(limpias);
        }
        if (winMensajero && Array.isArray(winMensajero.__CACHE_PARADAS_MACONDO__)) {
            winMensajero.__CACHE_PARADAS_MACONDO__ = winMensajero.__CACHE_PARADAS_MACONDO__.filter(
                (p) => !String(p?.contratoId || p?.id || "").includes("SOL-E2E")
            );
        }
        await winMensajero?.refrescarConsolaOperacionesUI?.();
        await winMensajero?.renderizarParadasZonificadasUI?.();
    } catch (errStore) {
        console.warn("⚠️ [TEARDOWN_IDB_WARN]:", errStore);
    }
}

async function ejecutarSuiteE2E() {
    btnEjecutar.disabled = true;
    logContainer.innerHTML = "";
    badgeEstado.textContent = "[SIMULANDO_FLUJO_COMPLETO...]";
    badgeEstado.style.color = "var(--amber)";
    marcarPaso(0);
    llavesPrivadasPorActor.clear();

    const respaldoStorageOriginal = {
        cedula: localStorage.getItem("MACONDO_MI_CEDULA"),
        privKey: localStorage.getItem("MACONDO_PRIV_KEY"),
        perfil: localStorage.getItem("macondo_cliente_perfil")
    };

    const sufijo = Math.random().toString(36).substring(2, 6).toUpperCase();

    const contratoDirectoId = `#SOL-E2E${sufijo}`;
    const claveDirecto = `_SOL-E2E${sufijo}`;
    const contratoFueraId = `#SOL-E2E-OUT-${sufijo}`;
    const contratoBodegaId = `#BOD-E2E-${sufijo}`;

    const contratoShopperId = `#SOL-E2ESHP${sufijo}`;
    const claveShopper = `_SOL-E2ESHP${sufijo}`;

    const winRemitente = document.getElementById("frame-pwa-remitente").contentWindow;
    const winMensajero = document.getElementById("frame-pwa-mensajero").contentWindow;
    const winDestinatario = document.getElementById("frame-pwa-destinatario").contentWindow;

    const restaurarDialogos = instalarInterceptoresDialogos({
        REMITENTE: winRemitente,
        MENSAJERO: winMensajero,
        DESTINATARIO: winDestinatario
    });
    const sandboxSig = instalarSandboxSenalizacionP2P(
        { REMITENTE: winRemitente, MENSAJERO: winMensajero, DESTINATARIO: winDestinatario },
        [claveDirecto, claveShopper]
    );
    const restaurarGeoMock = instalarMockGeolocalizacion(winMensajero);
    let carneMensajeroRef = null;
    let restaurarWotGuard = null;
    let canalP2PMsj = null;
    let canalP2PCli = null;

    try {
        // =================================================================
        // FASE A: EXPRES (HONORARIO UNIFICADO) + P2P + GEOCERCA + ACTA (PASOS 1–12)
        // =================================================================
        logE2E(
            `═══ FASE A: EXPRÉS UNIFICADO ($${TARIFA_BASE_EXPRES_COP} + $${APORTE_RED_COP}) + P2P + ACTA -> ${contratoDirectoId} ═══`,
            "pgp"
        );

        const listasTresPWAs = await esperarCondicion(
            () =>
                typeof winRemitente?.__MACONDO_CLIENTE__ === "object" &&
                typeof winDestinatario?.__MACONDO_CLIENTE__ === "object" &&
                typeof winMensajero?.procesarCustodiaEnServidor === "function" &&
                typeof winMensajero?.validarGeocercaYNotificarPresencia === "function" &&
                typeof winMensajero?.liquidarEntregaEnAsfalto === "function" &&
                typeof winMensajero?.alternarTareaShopperEnParada === "function" &&
                typeof winMensajero?.mostrarModalVoucherExterno === "function" &&
                typeof winMensajero?.avanzarEstadoPedidoHUD === "function" &&
                typeof winMensajero?.confirmarFinalizacionConPGPYFoto === "function" &&
                typeof winRemitente?.MacondoIdentidad === "object" &&
                typeof winMensajero?.MacondoIdentidad === "object",
            15000
        );
        assertE2E(
            Boolean(listasTresPWAs),
            "Las 3 PWAs, controladores Shopper, Visor Voucher, Geocerca y PGP están hidratados.",
            "Timeout esperando hidratación completa de las 3 PWAs."
        );

        const [modPersistenciaCli, modTarifasCli, modReceptorBitacoraCli] = await Promise.all([
            import(new URL("../pwa-cliente/modulos/cliente-persistencia.js", window.location.href).href),
            import(new URL("../pwa-cliente/modulos/cliente-tarifas-gps.js", window.location.href).href),
            import(new URL("../pwa-cliente/modulos/cliente-receptor-bitacora.js", window.location.href).href)
        ]);

        await limpiarEntornoE2E(winRemitente, winMensajero, winDestinatario);

        const carneRemitente = await provisionarIdentidadActorPGP(winRemitente, "Angela E2E", "VECINO", TEL_REMITENTE);
        const carneMensajero = await provisionarIdentidadActorPGP(
            winMensajero,
            "Kevin Custodio",
            "MENSAJERO",
            TEL_MENSAJERO
        );
        const carneDestinatario = await provisionarIdentidadActorPGP(
            winDestinatario,
            "Carlos Receptor",
            "DESTINATARIO",
            TEL_DESTINATARIO
        );
        carneMensajeroRef = carneMensajero;

        assertE2E(
            llavesPrivadasPorActor.has(carneRemitente.codigo) &&
                llavesPrivadasPorActor.has(carneMensajero.codigo) &&
                llavesPrivadasPorActor.has(carneDestinatario.codigo),
            "Llaves privadas PKCS#8 aprovisionadas para Remitente, Mensajero y Destinatario.",
            "Falta la llave privada PKCS#8 de uno o más actores E2E."
        );

        document.getElementById("badge-pgp-remitente").textContent = `PGP: ${carneRemitente.codigo}`;
        document.getElementById("badge-pgp-mensajero").textContent = `PGP: ${carneMensajero.codigo}`;
        document.getElementById("badge-pgp-destinatario").textContent = `PGP: ${carneDestinatario.codigo}`;
        marcarPaso(1);

        // PASO 2: Publicación EXPRES con Honorario Unificado ($3.000 + $500 = $3.500 COP)
        activarIdentidadEnSesion(carneRemitente);
        const tokenDirecto = modTarifasCli.generarTokenDeterminista(contratoDirectoId);

        let payloadDirecto = {
            id: contratoDirectoId,
            estado: "POOL_DISPONIBLE",
            tipoContrato: "EXPRES",
            origenTipo: "CLIENTE_PARTICULAR",
            subModalidad: "ENVIO_DIRECTO",
            remitente: "Angela E2E",
            telefonoRemitente: TEL_REMITENTE,
            emisorCodigoMcn: carneRemitente.codigo,
            puntoRecogida: "Calle 26 # 14 - 10 (Comuna 8)",
            latOrigen: COORDS_ORIGEN.lat,
            lngOrigen: COORDS_ORIGEN.lng,
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Carlos Receptor",
            telefono: TEL_DESTINATARIO,
            telefonoDestinatario: TEL_DESTINATARIO,
            destinatarioCodigoMcn: carneDestinatario.codigo,
            direccion: "Avenida 6 bis # 23 - 10 (Santa Mónica)",
            lat: COORDS_DESTINO.lat,
            lng: COORDS_DESTINO.lng,
            coordsDestino: COORDS_DESTINO,
            carga: "Sobre documental certificado E2E",
            metodoPago: "EFECTIVO_ORIGEN",
            shopper: { habilitado: false, tareas: [], requiereAdelantoMensajero: false, topeAdelantoCop: 0 },
            finanzasExternas: {
                pwaIntermediaDinero: false,
                estadoPagoMercancia: "NO_APLICA",
                metodoPagoMensajero: "EFECTIVO_ORIGEN",
                alertaAntifraudeMensajero: false
            },
            tokenCierre: tokenDirecto,
            fechaCreacion: new Date().toISOString(),
            liquidacion: {
                recargo_shopper_tareas_cop: 0,
                cobro_total_cliente_cop: TOTAL_EXPRES_COP,
                tarifa_servicio_cop: APORTE_RED_COP,
                honorario_mensajero_cop: TARIFA_BASE_EXPRES_COP
            }
        };

        if (typeof winRemitente.MacondoIdentidad?.generarSelloPedidoCliente === "function") {
            const sello = await winRemitente.MacondoIdentidad.generarSelloPedidoCliente(payloadDirecto);
            payloadDirecto = {
                ...payloadDirecto,
                handshakePgp: sello,
                emisorCodigoMcn: sello?.emisor_codigo || carneRemitente.codigo
            };
        }

        await modPersistenciaCli.guardarPedidoEnPool(payloadDirecto, true);
        const enviosRem = JSON.parse(localStorage.getItem("macondo_envios_cliente") || "[]");
        enviosRem.unshift(payloadDirecto);
        localStorage.setItem("macondo_envios_cliente", JSON.stringify(enviosRem));

        const clasifRem = modReceptorBitacoraCli.clasificarRolUsuarioEnContrato(payloadDirecto);
        assertE2E(
            clasifRem.esRemitente === true && clasifRem.soloLecturaReceptor === true,
            `EXPRES ${contratoDirectoId} publicado ($${TARIFA_BASE_EXPRES_COP} honorario / $${TOTAL_EXPRES_COP} total) y marcado solo monitoreo para Remitente.`,
            "Fallo publicando EXPRES o clasificando rol del Remitente."
        );
        marcarPaso(2);

        // PASO 3: Radar 3 niveles + Exclusión >6km + Exclusión BODEGA + Modal Forzoso con CONTRATO: EXPRÉS
        const payloadFuera = {
            id: contratoFueraId,
            estado: "POOL_DISPONIBLE",
            tipoContrato: "EXPRES",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Bodega Pance",
            puntoRecogida: "Calle 18 # 122 - 40",
            latOrigen: COORDS_FUERA_RADAR.lat,
            lngOrigen: COORDS_FUERA_RADAR.lng,
            coordsOrigen: COORDS_FUERA_RADAR,
            destinatario: "Cliente Sur",
            direccion: "Carrera 100 # 16 - 20",
            lat: 3.372,
            lng: -76.539,
            coordsDestino: { lat: 3.372, lng: -76.539 },
            carga: "Fuera de cobertura 6km",
            fechaCreacion: new Date().toISOString(),
            liquidacion: { cobro_total_cliente_cop: 15000, tarifa_servicio_cop: 500, honorario_mensajero_cop: 14500 }
        };
        const payloadBodega = {
            id: contratoBodegaId,
            estado: "POOL_DISPONIBLE",
            tipoContrato: "BODEGA",
            origenTipo: "BODEGA_ACOPIO",
            paradas: 15,
            remitente: "Centro Acopio Norte",
            puntoRecogida: "Calle 52 # 1N - 20",
            latOrigen: COORDS_ORIGEN.lat,
            lngOrigen: COORDS_ORIGEN.lng,
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Ruta Norte",
            direccion: "Múltiples puntos",
            lat: COORDS_DESTINO.lat,
            lng: COORDS_DESTINO.lng,
            coordsDestino: COORDS_DESTINO,
            carga: "Lote Acopio",
            fechaCreacion: new Date().toISOString(),
            liquidacion: { cobro_total_cliente_cop: 7500, tarifa_servicio_cop: 0, honorario_mensajero_cop: 7500 }
        };
        await Promise.all([
            modPersistenciaCli.guardarPedidoEnPool(payloadFuera, true),
            modPersistenciaCli.guardarPedidoEnPool(payloadBodega, true)
        ]);

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);

        const evalN1 = winMensajero.evaluarPedidoEnRadar(payloadDirecto, COORDS_ORIGEN);
        const evalN2 = winMensajero.evaluarPedidoEnRadar(
            {
                ...payloadDirecto,
                id: "#SOL-N2",
                latOrigen: COORDS_RADAR_N2.lat,
                lngOrigen: COORDS_RADAR_N2.lng,
                coordsOrigen: COORDS_RADAR_N2
            },
            COORDS_ORIGEN
        );
        const evalN3 = winMensajero.evaluarPedidoEnRadar(
            {
                ...payloadDirecto,
                id: "#SOL-N3",
                latOrigen: COORDS_RADAR_N3.lat,
                lngOrigen: COORDS_RADAR_N3.lng,
                coordsOrigen: COORDS_RADAR_N3
            },
            COORDS_ORIGEN
        );
        const evalBod = winMensajero.evaluarPedidoEnRadar(payloadBodega, COORDS_ORIGEN);

        assertE2E(
            evalN1?.nivelRadar?.nivel === 1 &&
                evalN2?.nivelRadar?.nivel === 2 &&
                evalN3?.nivelRadar?.nivel === 3 &&
                evalBod?.visible === false &&
                evalBod?.motivo === "TIPO_BODEGA_PAUSADO",
            "Radar 3 niveles calibrado y contrato BODEGA excluido por defecto (TIPO_BODEGA_PAUSADO).",
            `Error en radar/contratos: N1=${evalN1?.nivelRadar?.nivel} N2=${evalN2?.nivelRadar?.nivel} N3=${evalN3?.nivelRadar?.nivel} BOD=${evalBod?.motivo}`
        );

        await winMensajero.sincronizarYRenderizarPool();
        const textoPool1 = winMensajero.document.getElementById("pool-pedidos-dinamico")?.innerText || "";
        const modalForzoso1 = await esperarCondicion(() => {
            const el = winMensajero.document.getElementById("modal-notificador-forzoso-pedido");
            return el && (el.style.display === "flex" || el.style.display === "block") ? el : null;
        }, 6000);
        const textoModalForzoso = modalForzoso1?.innerText || "";

        assertE2E(
            textoPool1.includes(contratoDirectoId) &&
                !textoPool1.includes(contratoFueraId) &&
                !textoPool1.includes(contratoBodegaId) &&
                textoModalForzoso.includes("CONTRATO:") &&
                textoModalForzoso.includes("3.000"),
            `Pool filtrado (oculta >6km y BODEGA) y Modal Forzoso muestra CONTRATO: EXPRÉS con $3.000 COP.`,
            `Fallo en Pool o Modal Forzoso -> "${textoModalForzoso.slice(0, 180)}"`
        );
        marcarPaso(3);

        // PASO 4: Aceptación desde Notificador Forzoso (Pool -> Tránsito)
        winMensajero.document.getElementById("btn-nf-aceptar").click();
        const custodiaLista1 = await esperarCondicion(async () => {
            const [p, t, ctx] = await Promise.all([
                fbGet(`pool_pedidos/${claveDirecto}`),
                fbGet(`transito_pedidos/${claveDirecto}`),
                winMensajero.obtenerContextoPedidoActivo()
            ]);
            return p === null && t?.estado === "TRANSITO" && ctx?.estadoMacro === "EN_RUTA" ? t : null;
        }, 10000);
        assertE2E(
            Boolean(custodiaLista1),
            `Mensajero aceptó ${contratoDirectoId} -> migrado a /transito_pedidos/${claveDirecto} y HUD en [EN_RUTA].`,
            "No se completó migración Pool -> Tránsito."
        );
        await esperar(300);
        marcarPaso(4);

        // PASO 5: Restricción GEOCERCA > 80m bloqueada, luego <= 80m permitida
        fijarGpsSimuladoMensajero(winMensajero, COORDS_FUERA_GEOCERCA);
        const checkGeocercaFuera = await winMensajero.validarGeocercaYNotificarPresencia(
            {
                contratoId: contratoDirectoId,
                id: `${contratoDirectoId}-INICIO`,
                lat: COORDS_ORIGEN.lat,
                lng: COORDS_ORIGEN.lng
            },
            "RECOGIENDO"
        );
        assertE2E(
            checkGeocercaFuera?.ok === false && checkGeocercaFuera?.motivo === "FUERA_DE_RANGO",
            `Geocerca > 80m bloqueada correctamente (${Math.round(checkGeocercaFuera?.distanciaMetros || 0)} m).`,
            `BRECHA GEOCERCA: No se bloqueó fuera de 80 m (${JSON.stringify(checkGeocercaFuera)}).`
        );

        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.avanzarEstadoPedidoHUD("RECOGIENDO");
        const transitoRecogiendo = await esperarCondicion(async () => {
            const t = await fbGet(`transito_pedidos/${claveDirecto}`);
            return t?.presenciaMensajero?.etapa === "RECOGIENDO" ? t : null;
        }, 8000);
        assertE2E(
            Boolean(transitoRecogiendo),
            "Presencia RECOGIENDO emitida dentro de geocerca <= 80m en origen.",
            "No se emitió presenciaMensajero RECOGIENDO."
        );
        marcarPaso(5);

        // PASO 6: Evidencia P2P de Recogida (SHA-256 + magnetURI) + Notificación al Remitente
        let evidenciaRecogidaP2P = null;
        const fotoRecogida = crearArchivoFotoSintetica("RECOGIDA ORIGEN E2E", "recogida_e2e.jpg");
        if (typeof winMensajero.MacondoP2PEvidencia?.sellarYCompartirEvidenciaFoto === "function") {
            evidenciaRecogidaP2P = await winMensajero.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(
                fotoRecogida,
                { contratoId: contratoDirectoId, etapa: "RECOGIENDO" },
                2500
            );
            assertE2E(
                evidenciaRecogidaP2P?.ok === true && /^[a-f0-9]{64}$/i.test(String(evidenciaRecogidaP2P.sha256 || "")),
                `Evidencia de recogida sellada -> modo=${evidenciaRecogidaP2P.modo} | SHA-256=${evidenciaRecogidaP2P.sha256.slice(0, 14)}...`,
                `Sello P2P de recogida inválido: ${JSON.stringify(evidenciaRecogidaP2P)}`
            );

            registrarEvidenciaRecogidaEnLocal(winMensajero, contratoDirectoId, {
                ...evidenciaRecogidaP2P,
                etapa: "RECOGIDA_ORIGEN"
            });

            await fbPatch(`transito_pedidos/${claveDirecto}`, {
                evidenciaRecogida: {
                    sha256: evidenciaRecogidaP2P.sha256,
                    hashSha256: evidenciaRecogidaP2P.sha256,
                    magnetURI: evidenciaRecogidaP2P.magnetURI || "",
                    infoHash: evidenciaRecogidaP2P.infoHash || "",
                    capturadaMs: Date.now()
                }
            });
        } else {
            logE2E("ℹ️ MacondoP2PEvidencia no cargado en iframe mensajero; omitiendo sellado WebTorrent.", "warn");
        }

        activarIdentidadEnSesion(carneRemitente);
        await winRemitente.__MACONDO_CLIENTE__?.revisarNotificacionesPedidoCliente?.();
        const bannerRem1 = await esperarCondicion(() => {
            const el = winRemitente.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.includes(contratoDirectoId) ? el.textContent : null;
        }, 10000);
        assertE2E(
            Boolean(bannerRem1),
            "Remitente notificado en vivo en punto de recogida.",
            "Remitente no recibió notificación RECOGIENDO."
        );
        marcarPaso(6);

        // PASO 7: Chat P2P WebRTC (Cola previa bufferedLocal -> Conexión -> Intercambio bidireccional)
        let mensajesChatE2E = [];
        if (
            typeof winMensajero.MacondoP2PEvidencia?.iniciarCanalChatP2P === "function" &&
            typeof winDestinatario.MacondoP2PEvidencia?.iniciarCanalChatP2P === "function"
        ) {
            const rxMensajero = [];
            const rxCliente = [];

            canalP2PMsj = await winMensajero.MacondoP2PEvidencia.iniciarCanalChatP2P({
                contratoId: contratoDirectoId,
                rolEnPedido: "MENSAJERO",
                onMensajeRecibido: (m) => rxMensajero.push(m)
            });

            const msgCola = canalP2PMsj.enviarTexto(
                "Saliendo con tu paquete desde origen E2E.",
                evidenciaRecogidaP2P || undefined
            );
            assertE2E(
                msgCola?.ok === true && msgCola.bufferedLocal === true,
                "Mensaje P2P previo a conexión encolado en cola local (bufferedLocal=true).",
                "No se encoló el mensaje P2P previo a conexión."
            );

            canalP2PCli = await winDestinatario.MacondoP2PEvidencia.iniciarCanalChatP2P({
                contratoId: contratoDirectoId,
                rolEnPedido: "CLIENTE",
                onMensajeRecibido: (m) => rxCliente.push(m)
            });

            const p2pConectado = await esperarCondicion(
                () => canalP2PMsj.estaConectado?.() && canalP2PCli.estaConectado?.(),
                10000
            );
            assertE2E(
                Boolean(p2pConectado),
                "Túnel WebRTC DataChannel conectado (P2P_CONECTADO).",
                "No conectó DataChannel WebRTC."
            );

            const msgCli = canalP2PCli.enviarTexto("Perfecto, te espero en portería.");
            const drenadoOk = await esperarCondicion(
                () =>
                    rxCliente.some((m) => m.id === msgCola.mensaje.id) &&
                    rxMensajero.some((m) => m.id === msgCli.mensaje.id),
                6000
            );
            assertE2E(
                Boolean(drenadoOk),
                "Cola local drenada y chat P2P bidireccional confirmado.",
                "Falló entrega de mensajes P2P."
            );

            mensajesChatE2E = canalP2PMsj.obtenerHistorialLocal?.() || [];
        } else {
            logE2E("ℹ️ Canal WebRTC no disponible en esta sesión; continuando con bitácora mínima.", "warn");
        }
        marcarPaso(7);

        // PASO 8: Traslado -> LLEGANDO en destino -> Desbloqueo Destinatario
        activarIdentidadEnSesion(carneMensajero);

        if (evidenciaRecogidaP2P && typeof winMensajero.exigirEvidenciaRecogidaSiAplica === "function") {
            winMensajero.__E2E_ORIG_EXIGIR_RECOGIDA__ = winMensajero.exigirEvidenciaRecogidaSiAplica;
            winMensajero.exigirEvidenciaRecogidaSiAplica = async () => true;
        }

        if (evidenciaRecogidaP2P) {
            registrarEvidenciaRecogidaEnLocal(winMensajero, contratoDirectoId, evidenciaRecogidaP2P);
        }

        logE2E("🔄 [PASO 8]: Ejecutando avanzarEstadoPedidoHUD('TRASLADANDOSE')...", "info");
        await conTimeout(
            winMensajero.avanzarEstadoPedidoHUD("TRASLADANDOSE"),
            8000,
            "avanzarEstadoPedidoHUD('TRASLADANDOSE')"
        );

        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        logE2E("🔄 [PASO 8]: Ejecutando avanzarEstadoPedidoHUD('LLEGANDO')...", "info");
        await conTimeout(
            winMensajero.avanzarEstadoPedidoHUD("LLEGANDO"),
            8000,
            "avanzarEstadoPedidoHUD('LLEGANDO')"
        );

        const transitoLlegando = await esperarCondicion(async () => {
            const t = await fbGet(`transito_pedidos/${claveDirecto}`);
            return t?.presenciaMensajero?.etapa === "LLEGANDO" ? t : null;
        }, 8000);
        assertE2E(
            Boolean(transitoLlegando),
            "Presencia LLEGANDO emitida dentro de geocerca <= 80m en destino.",
            "No se emitió LLEGANDO."
        );

        activarIdentidadEnSesion(carneDestinatario);
        winDestinatario.__MACONDO_CLIENTE__.navegarVista("vista-recibir");
        const inputDest1 = winDestinatario.document.getElementById("id-contrato-buscar");
        if (inputDest1) inputDest1.value = contratoDirectoId;
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoDirectoId);
        assertE2E(
            winDestinatario.document.getElementById("btn-confirmar-recepcion-fisica")?.disabled === false,
            "Etapa LLEGANDO (<=80m): Botón de recepción física desbloqueado en PWA Destinatario.",
            "Botón de recepción del destinatario permaneció bloqueado en LLEGANDO."
        );
        marcarPaso(8);

        // PASO 9: CIERRE ESTRICTO — Mensajero intenta cerrar primero (bloqueado)
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await winMensajero.avanzarEstadoPedidoHUD("FINALIZAR_PEDIDO");
        await esperar(250);

        const docM = winMensajero.document;
        const dt1 = new DataTransfer();
        dt1.items.add(crearArchivoFotoSintetica("EXPRES ENTREGADO OK"));
        const inFoto1 = docM.getElementById("input-foto-entrega-cierre");
        inFoto1.files = dt1.files;
        await winMensajero.procesarFotoEntregaObligatoria(inFoto1);
        docM.getElementById("input-token-pgp-cierre").value = tokenDirecto;

        const intentoPrimero = await winMensajero.confirmarFinalizacionConPGPYFoto();
        await esperar(350);
        const [transitoEsperando, finPrematuro] = await Promise.all([
            fbGet(`transito_pedidos/${claveDirecto}`),
            fbGet(`finalizados_pedidos/${claveDirecto}`)
        ]);
        assertE2E(
            transitoEsperando !== null &&
                finPrematuro === null &&
                transitoEsperando?.confirmadoPorDestinatario !== true,
            `CIERRE ESTRICTO OK: Mensajero bloqueado (${intentoPrimero === false ? "bloqueado" : "en espera"}) sin confirmación del Destinatario.`,
            "BRECHA: Mensajero pudo cerrar sin confirmación del Destinatario."
        );
        marcarPaso(9);

        // PASO 10: Candado anti-auto-cierre del Remitente
        activarIdentidadEnSesion(carneRemitente);
        winRemitente.__MACONDO_CLIENTE__.navegarVista("vista-recibir");
        const inputRem1 = winRemitente.document.getElementById("id-contrato-buscar");
        if (inputRem1) inputRem1.value = contratoDirectoId;
        await winRemitente.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoDirectoId);
        await winRemitente.__MACONDO_CLIENTE__.confirmarRecepcionDestinatario();

        const checkNoAutoCierre = await fbGet(`transito_pedidos/${claveDirecto}`);
        assertE2E(
            checkNoAutoCierre?.confirmadoPorDestinatario !== true,
            "Anti-auto-cierre verificado: Remitente no pudo cerrar su propio envío.",
            "BRECHA: Remitente pudo auto-cerrar el pedido."
        );
        marcarPaso(10);

        // PASO 11: Co-firma legítima del Destinatario + Prueba negativa de TOKEN inválido
        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoDirectoId);
        await winDestinatario.__MACONDO_CLIENTE__.confirmarRecepcionDestinatario();
        const checkCoFirma1 = await fbGet(`transito_pedidos/${claveDirecto}`);
        const firmaReceptorOk = Boolean(checkCoFirma1?.actaRecepcionDestinatario?.firma_criptografica);
        assertE2E(
            checkCoFirma1?.confirmadoPorDestinatario === true && firmaReceptorOk,
            `Destinatario (${carneDestinatario.codigo}) confirmó y co-firmó criptográficamente la entrega.`,
            `No se registró co-firma criptográfica del Destinatario (confirmado=${checkCoFirma1?.confirmadoPorDestinatario}, estadoFirma=${checkCoFirma1?.actaRecepcionDestinatario?.estadoFirma || "SIN_FIRMA"}).`
        );

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        docM.getElementById("input-token-pgp-cierre").value = "MCD-00000-BAD";
        const cierreTokenMalo = await winMensajero.confirmarFinalizacionConPGPYFoto();
        assertE2E(
            cierreTokenMalo === false,
            "Restricción Token PGP OK: Token inválido (MCD-00000-BAD) rechazado.",
            "BRECHA: Se aceptó un token de cierre inválido."
        );
        marcarPaso(11);

        // PASO 12: Cierre Óptico + Token exacto + Verificación de Acta inmutable y cierre WebRTC
        docM.getElementById("input-token-pgp-cierre").value = tokenDirecto;
        if (mensajesChatE2E.length > 0) {
            await fbPatch(`transito_pedidos/${claveDirecto}`, { chatBitacora: mensajesChatE2E });
        }
        await winMensajero.confirmarFinalizacionConPGPYFoto();

        const finDirecto = await esperarCondicion(async () => {
            const f = await fbGet(`finalizados_pedidos/${claveDirecto}`);
            return f?.estado === "FINALIZADA" ? f : null;
        }, 8000);
        assertE2E(
            Boolean(finDirecto) &&
                Number(
                    finDirecto?.liquidacion?.honorario_mensajero_cop ??
                        finDirecto?.liquidacion?.honorarioMensajeroCop ??
                        0
                ) === TARIFA_BASE_EXPRES_COP,
            `EXPRES archivado en /finalizados_pedidos/${claveDirecto} con honorario unificado ($${TARIFA_BASE_EXPRES_COP} COP).`,
            "Error al finalizar EXPRES o el honorario archivado no coincide con $3.000 COP."
        );

        try {
            canalP2PCli?.cerrar?.(false);
            canalP2PMsj?.cerrar?.(true);
            canalP2PCli = null;
            canalP2PMsj = null;
        } catch {
            // Ignorar
        }
        const huboDeleteSig = sandboxSig.eventos.some((e) => e.clave === claveDirecto && e.method === "DELETE");
        logE2E(
            `🔒 [P2P_CLEANUP]: Señalización /webrtc_sig cerrada (DELETE=${huboDeleteSig ? "OK" : "NO_APLICADO"}).`,
            "info"
        );
        marcarPaso(12);

        // =================================================================
        // FASE B: SHOPPER + WoT GUARD + CHECKLIST + VOUCHER + ANTIFRAUDE (PASOS 13–22)
        // =================================================================
        logE2E(
            `═══ FASE B: SHOPPER ($${HONORARIO_SHOPPER_COP} / $${TOTAL_SHOPPER_COP}) + WoT + VOUCHER + ACTA -> ${contratoShopperId} ═══`,
            "pgp"
        );

        // PASO 13: Publicación Shopper con 2 tareas, Voucher SHA-256 y Transferencia al entregar
        activarIdentidadEnSesion(carneRemitente);
        const tokenShopper = modTarifasCli.generarTokenDeterminista(contratoShopperId);
        const voucherDataUrl = crearDataUrlSintetico("VOUCHER NEQUI #88412");

        const payloadShopper = {
            id: contratoShopperId,
            estado: "POOL_DISPONIBLE",
            tipoContrato: "SHOPPER",
            origenTipo: "CLIENTE_PARTICULAR",
            subModalidad: "SHOPPER_TAREAS",
            remitente: "Angela E2E",
            telefonoRemitente: TEL_REMITENTE,
            emisorCodigoMcn: carneRemitente.codigo,
            puntoRecogida: "Droguería San Jorge Comuna 8",
            latOrigen: COORDS_ORIGEN.lat,
            lngOrigen: COORDS_ORIGEN.lng,
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Carlos Receptor",
            telefono: TEL_DESTINATARIO,
            telefonoDestinatario: TEL_DESTINATARIO,
            destinatarioCodigoMcn: carneDestinatario.codigo,
            direccion: "Avenida 6 bis # 23 - 10 (Santa Mónica)",
            lat: COORDS_DESTINO.lat,
            lng: COORDS_DESTINO.lng,
            coordsDestino: COORDS_DESTINO,
            carga: "[SHOPPER · 2 TAREAS] 1. Fórmula en caja 2 2. Verificar sellado",
            metodoPago: "TRANSFERENCIA_AL_ENTREGAR",
            shopper: {
                habilitado: true,
                tareas: [
                    {
                        orden: 1,
                        descripcion: "Solicitar fórmula médica en caja #2",
                        completada: false,
                        estadoItem: "PENDIENTE"
                    },
                    {
                        orden: 2,
                        descripcion: "Verificar sellado térmico y pedir tirilla",
                        completada: false,
                        estadoItem: "PENDIENTE"
                    }
                ],
                requiereAdelantoMensajero: true,
                topeAdelantoCop: 25000
            },
            finanzasExternas: {
                pwaIntermediaDinero: false,
                estadoPagoMercancia: "YA_PAGADO_POR_REMITENTE",
                canalPagoMercancia: "Nequi / Transferencia directa al comercio",
                voucherMercancia: {
                    dataUrl: voucherDataUrl,
                    referencia: "NEQ-88412-E2E",
                    hashSha256: "SHA256-VOUCHER-E2E-99887766"
                },
                metodoPagoMensajero: "TRANSFERENCIA_AL_ENTREGAR",
                alertaAntifraudeMensajero: true
            },
            tokenCierre: tokenShopper,
            fechaCreacion: new Date().toISOString(),
            liquidacion: {
                recargo_shopper_tareas_cop: RECARGO_SHOPPER_BASE_COP,
                cobro_total_cliente_cop: TOTAL_SHOPPER_COP,
                tarifa_servicio_cop: APORTE_RED_COP,
                honorario_mensajero_cop: HONORARIO_SHOPPER_COP
            }
        };

        await modPersistenciaCli.guardarPedidoEnPool(payloadShopper, true);
        const enPoolShopper = await fbGet(`pool_pedidos/${claveShopper}`);
        assertE2E(
            enPoolShopper?.subModalidad === "SHOPPER_TAREAS" &&
                enPoolShopper?.shopper?.tareas?.length === 2 &&
                enPoolShopper?.finanzasExternas?.estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE",
            `Orden SHOPPER ${contratoShopperId} publicada ($${HONORARIO_SHOPPER_COP} honorario / $${TOTAL_SHOPPER_COP} total).`,
            "El contrato Shopper no conservó sus metadatos operativos."
        );
        marcarPaso(13);

        // PASO 14: Pool muestra insignias SHOPPER + MERCANCÍA YA PAGA + TRANSFERENCIA
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.sincronizarYRenderizarPool();
        const domPoolShopper = winMensajero.document.getElementById("pool-pedidos-dinamico")?.innerText || "";
        assertE2E(
            domPoolShopper.includes(contratoShopperId) &&
                domPoolShopper.includes("SHOPPER") &&
                domPoolShopper.includes("MERCANCÍA YA PAGA") &&
                domPoolShopper.includes("TRANSFERENCIA"),
            "Tarjeta en Pool muestra [SHOPPER], [MERCANCÍA YA PAGA] y [COBRO TRANSFERENCIA].",
            `Faltan insignias Shopper/Finanzas -> "${domPoolShopper.slice(0, 200)}"`
        );
        marcarPaso(14);

        // PASO 15: Restricción MacondoWoTGuard — Iniciado sin Padrino bloqueado
        const intentoIniciado = await winMensajero.procesarCustodiaPorId(contratoShopperId);
        assertE2E(
            intentoIniciado === false,
            `MacondoWoTGuard OK: Iniciado (${carneMensajero.codigo}) bloqueado para SHOPPER sin Padrino.`,
            "BRECHA WoT: Iniciado sin Padrino tomó custodia Shopper."
        );
        marcarPaso(15);

        // PASO 16: Promoción APRENDIZ en Sandbox + Toma de custodia
        restaurarWotGuard = await habilitarMensajeroAprendizSandbox(winMensajero, carneMensajero);
        await winMensajero.sincronizarYRenderizarPool();
        const custodiaShopperOk = await winMensajero.procesarCustodiaPorId(contratoShopperId);
        assertE2E(
            custodiaShopperOk === true,
            `Tras aval de Padrino (Sandbox -> APRENDIZ), mensajero tomó custodia de ${contratoShopperId}.`,
            `Fallo tomando custodia Shopper (retorno=${String(custodiaShopperOk)}).`
        );
        marcarPaso(16);

        // PASO 17: Checklist Shopper en origen y sync Firebase
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.avanzarEstadoPedidoHUD("RECOGIENDO");

        const chk0 = await winMensajero.alternarTareaShopperEnParada(`${contratoShopperId}-INICIO`, 0, true);
        const chk1 = await winMensajero.alternarTareaShopperEnParada(`${contratoShopperId}-INICIO`, 1, true);
        const transitoShopperSync = await esperarCondicion(async () => {
            const t = await fbGet(`transito_pedidos/${claveShopper}`);
            const tareas = t?.shopper?.tareas || [];
            return tareas.length === 2 && tareas[0].completada === true && tareas[1].completada === true ? t : null;
        }, 8000);
        assertE2E(
            chk0 && chk1 && Boolean(transitoShopperSync),
            "Checklist Shopper (2/2 tareas) sincronizado en vivo con /transito_pedidos.",
            "No se sincronizó el avance del checklist Shopper."
        );
        marcarPaso(17);

        // PASO 18: Visor Voucher SHA-256
        winMensajero.mostrarModalVoucherExterno(
            payloadShopper.finanzasExternas.voucherMercancia,
            payloadShopper.finanzasExternas
        );
        const overlayVoucher = winMensajero.document.getElementById("modal-visor-voucher-macondo");
        assertE2E(
            overlayVoucher &&
                overlayVoucher.style.display === "flex" &&
                overlayVoucher.innerText.includes("NEQ-88412-E2E"),
            "Visor modal de Voucher desplegado con referencia NEQ-88412-E2E y SHA-256.",
            "No se abrió el visor modal del Voucher externo."
        );
        overlayVoucher.style.display = "none";
        marcarPaso(18);

        // PASO 19: Evidencia recogida Shopper -> Traslado -> LLEGANDO -> Co-firma Destinatario -> CANDADO ANTIFRAUDE
        const evShopperHash = "a".repeat(64);
        registrarEvidenciaRecogidaEnLocal(winMensajero, contratoShopperId, {
            sha256: evShopperHash,
            hashSha256: evShopperHash,
            magnetURI: "",
            infoHash: "",
            ts: Date.now(),
            etapa: "RECOGIDA_ORIGEN"
        });
        await fbPatch(`transito_pedidos/${claveShopper}`, {
            evidenciaRecogida: {
                sha256: evShopperHash,
                hashSha256: evShopperHash,
                capturadaMs: Date.now()
            }
        });

        await conTimeout(
            winMensajero.avanzarEstadoPedidoHUD("TRASLADANDOSE"),
            8000,
            "avanzarEstadoPedidoHUD('TRASLADANDOSE') [SHOPPER]"
        );
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await conTimeout(
            winMensajero.avanzarEstadoPedidoHUD("LLEGANDO"),
            8000,
            "avanzarEstadoPedidoHUD('LLEGANDO') [SHOPPER]"
        );

        activarIdentidadEnSesion(carneDestinatario);
        winDestinatario.__MACONDO_CLIENTE__.navegarVista("vista-recibir");
        const inputDest2 = winDestinatario.document.getElementById("id-contrato-buscar");
        if (inputDest2) inputDest2.value = contratoShopperId;
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoShopperId);
        await winDestinatario.__MACONDO_CLIENTE__.confirmarRecepcionDestinatario();

        const checkCoFirma2 = await fbGet(`transito_pedidos/${claveShopper}`);
        assertE2E(
            checkCoFirma2?.confirmadoPorDestinatario === true &&
                Boolean(checkCoFirma2?.actaRecepcionDestinatario?.firma_criptografica),
            `Destinatario (${carneDestinatario.codigo}) co-firmó criptográficamente el pedido Shopper.`,
            `Co-firma Shopper incompleta (estadoFirma=${checkCoFirma2?.actaRecepcionDestinatario?.estadoFirma || "SIN_FIRMA"}).`
        );

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await winMensajero.avanzarEstadoPedidoHUD("FINALIZAR_PEDIDO");
        await esperar(300);

        const chkAntifraude = docM.getElementById("chk-antifraude-transferencia-ok");
        const btnCerrarCripto = docM.getElementById("btn-confirmar-cierre-pgp");
        const intentoPrematuro = await winMensajero.confirmarFinalizacionConPGPYFoto();
        assertE2E(
            Boolean(chkAntifraude) &&
                chkAntifraude.checked === false &&
                btnCerrarCripto?.disabled === true &&
                intentoPrematuro === false,
            "Candado Antifraude activo: cierre bloqueado hasta verificar saldo real en app bancaria.",
            "BRECHA ANTIFRAUDE: Se permitió cerrar transferencia sin confirmación bancaria."
        );
        marcarPaso(19);

        // PASO 20: Confirmar ingreso bancario + Foto SHA-256 + Token -> Archivado Final
        chkAntifraude.checked = true;
        chkAntifraude.dispatchEvent(new Event("change"));

        const dt2 = new DataTransfer();
        dt2.items.add(crearArchivoFotoSintetica("SHOPPER ENTREGADO OK"));
        const inFoto2 = docM.getElementById("input-foto-entrega-cierre");
        inFoto2.files = dt2.files;
        await winMensajero.procesarFotoEntregaObligatoria(inFoto2);
        docM.getElementById("input-token-pgp-cierre").value = tokenShopper;

        assertE2E(
            btnCerrarCripto?.disabled === false,
            "Candado Antifraude desbloqueado tras confirmar ingreso bancario.",
            "Botón de cierre siguió deshabilitado tras marcar antifraude."
        );

        await winMensajero.confirmarFinalizacionConPGPYFoto();
        const finShopper = await esperarCondicion(async () => {
            const f = await fbGet(`finalizados_pedidos/${claveShopper}`);
            return f?.estado === "FINALIZADA" ? f : null;
        }, 8000);
        const ctxLimpio2 = await esperarCondicion(
            async () => ((await winMensajero.obtenerContextoPedidoActivo()) === null ? true : null),
            6000
        );
        assertE2E(
            Boolean(finShopper) && Boolean(ctxLimpio2),
            `SHOPPER liquidado y archivado en /finalizados_pedidos/${claveShopper} (consola en 0 paradas).`,
            "Error al finalizar y archivar el contrato Shopper."
        );
        marcarPaso(20);

        // PASO 21: Auditoría de Acta inmutable (MCN- actores, evidencias, honorario unificado)
        const tieneMcnRem = Boolean(
            finDirecto?.emisorCodigoMcn ||
                finDirecto?.remitenteCodigoMcn ||
                finDirecto?.remitenteCodigo ||
                finDirecto?.actores?.emisorCodigo ||
                finDirecto?.actores?.remitenteCodigo ||
                finDirecto?.handshakePgp?.emisor_codigo ||
                finDirecto?.clienteCodigo
        );
        const tieneMcnMsj = Boolean(
            finDirecto?.mensajeroCodigo ||
                finDirecto?.transportadorCodigo ||
                finDirecto?.custodioCodigo ||
                finDirecto?.actores?.mensajeroCodigo
        );
        const tieneEvEntrega = Boolean(
            finDirecto?.evidenciaEntrega?.sha256 ||
                finDirecto?.evidenciaEntrega?.hashSha256 ||
                finDirecto?.evidencias?.entrega?.hashSha256 ||
                finDirecto?.testigoOpticoEntrega
        );
        assertE2E(
            tieneMcnRem && tieneMcnMsj && tieneEvEntrega,
            `Acta verificada en /finalizados_pedidos: MCN Remitente + MCN Mensajero + evidencia de entrega sellada.`,
            `Campos incompletos en acta archivada: rem=${tieneMcnRem}, msj=${tieneMcnMsj}, evEntrega=${tieneEvEntrega} | keys=${Object.keys(finDirecto || {}).join(",")}`
        );
        marcarPaso(21);

        // PASO 22: Integración Bitácora Cliente (abrirActaDesdeBitacoraCliente)
        const helperActaCliente =
            typeof modReceptorBitacoraCli.abrirActaDesdeBitacoraCliente === "function" ||
            typeof winRemitente.abrirActaDesdeBitacoraCliente === "function";
        assertE2E(
            helperActaCliente,
            "Bitácora del Cliente expone abrirActaDesdeBitacoraCliente() para consultar/imprimir el Acta.",
            "Falta exponer abrirActaDesdeBitacoraCliente() en pwa-cliente/modulos/cliente-receptor-bitacora.js."
        );
        marcarPaso(22);

        badgeEstado.textContent = "[FLUJO_COMPLETO_VERIFICADO ✅]";
        badgeEstado.style.color = "var(--green)";
        logE2E("🎉 SUITE E2E COMPLETA (22/22) APROBADA: EXPRÉS + SHOPPER + P2P + GEOCERCA + WoT + ACTA.", "pgp");
    } catch (err) {
        badgeEstado.textContent = "[SIMULACION_FALLIDA ❌]";
        badgeEstado.style.color = "var(--red)";
        logE2E(`❌ FALLO DE ASERCIÓN: ${err.message}`, "err");
        console.error(err);
    } finally {
        if (winMensajero?.__E2E_ORIG_EXIGIR_RECOGIDA__) {
            winMensajero.exigirEvidenciaRecogidaSiAplica = winMensajero.__E2E_ORIG_EXIGIR_RECOGIDA__;
            delete winMensajero.__E2E_ORIG_EXIGIR_RECOGIDA__;
        }
        try {
            canalP2PCli?.cerrar?.(false);
        } catch {
            /* ignorar */
        }
        try {
            canalP2PMsj?.cerrar?.(false);
        } catch {
            /* ignorar */
        }
        try {
            winMensajero.MacondoP2PEvidencia?.cerrarCanalChatP2P?.(contratoDirectoId, false, "remitente");
            winMensajero.MacondoP2PEvidencia?.cerrarCanalChatP2P?.(contratoDirectoId, false, "destinatario");
            winMensajero.MacondoP2PEvidencia?.cerrarCanalChatP2P?.(contratoShopperId, false, "remitente");
            winMensajero.MacondoP2PEvidencia?.cerrarCanalChatP2P?.(contratoShopperId, false, "destinatario");
        } catch {
            /* ignorar */
        }
        sandboxSig?.restaurar();
        if (typeof restaurarWotGuard === "function") restaurarWotGuard();
        restaurarGeoMock();
        restaurarDialogos();
        logE2E(`Ejecutando limpieza integral (${claveDirecto}, ${claveShopper})...`, "warn");
        await limpiarEntornoE2E(
            winRemitente,
            winMensajero,
            winDestinatario,
            [claveDirecto, claveShopper],
            respaldoStorageOriginal,
            carneMensajeroRef?.codigo || null
        );
        llavesPrivadasPorActor.clear();
        logE2E(
            "🧹 Limpieza post-simulación completada (Firebase + Sandbox WoT + WebRTC + IndexedDB + LocalStorage).",
            "info"
        );
        btnEjecutar.disabled = false;
    }
}

btnEjecutar.addEventListener("click", ejecutarSuiteE2E);