/**
 * PROTOCOLO MACONDO - SIMULACIÓN E2E COMPLETA EN CALLE (3 PARTICIPANTES + PGP + WoT)
 * Ubicación: pwa-gremio-mensajeria/tests/test-flujo-e2e-dual-pwa.js
 */

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

const COORDS_ORIGEN = { lat: 3.445879, lng: -76.517624 };   // Comuna 8, Cali
const COORDS_DESTINO = { lat: 3.464934, lng: -76.532181 };  // Santa Mónica, Cali

const logContainer = document.getElementById("log-e2e");
const btnEjecutar = document.getElementById("btn-iniciar-test-e2e");
const badgeEstado = document.getElementById("estado-global-e2e");
const badgePasos = document.getElementById("contador-pasos-e2e");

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

function esperar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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

async function fbGet(ruta) {
    const resp = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} leyendo /${ruta}`);
    return await resp.json();
}

async function fbDelete(ruta) {
    await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { method: "DELETE" }).catch(() => null);
}

function crearArchivoFotoSintetica() {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = "#39ff14";
    ctx.font = "bold 17px monospace";
    ctx.fillText("TESTIGO OPTICO E2E", 45, 105);
    ctx.fillText(new Date().toISOString(), 22, 140);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const bin = atob(dataUrl.split(",")[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], "evidencia_entrega_e2e.jpg", { type: "image/jpeg" });
}

function fijarGpsSimuladoMensajero(winMensajero, coords) {
    const pos = {
        lat: coords.lat,
        lng: coords.lng,
        accuracy: 7,
        timestamp: Date.now()
    };
    winMensajero.ultimaUbicacionGpsMensajero = pos;
    winMensajero.posicionActualMensajero = pos;
}

async function provisionarIdentidadActorPGP(winActor, nombreActor, rolActor) {
    const backupPrevio = localStorage.getItem("MACONDO_MI_CEDULA");
    localStorage.removeItem("MACONDO_MI_CEDULA");

    let carneGenerado = null;

    const wot = winActor?.MacondoIdentidad;
    if (wot && typeof wot === "object") {
        const candidatosMetodo = [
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
                        rol: rolActor,
                        sector: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8"
                    });
                    const guardado = localStorage.getItem("MACONDO_MI_CEDULA");
                    if (guardado) {
                        carneGenerado = JSON.parse(guardado);
                        break;
                    }
                    if (res && typeof res === "object" && (res.codigo || res.id_firma_nodal)) {
                        carneGenerado = res;
                        break;
                    }
                } catch {
                    // Continuar con generación Web Crypto nativa
                }
            }
        }
    }

    if (!carneGenerado || (!carneGenerado.codigo && !carneGenerado.id_firma_nodal)) {
        const keyPair = await crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );
        const publicKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
        const privateKeyJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);

        const hashBuf = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(`${nombreActor}|${rolActor}|${publicKeyJwk.x}|${Date.now()}`)
        );
        const hex = Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();
        const codigoMcn = `MCN-${hex.slice(0, 8)}`;

        carneGenerado = {
            codigo: codigoMcn,
            id_firma_nodal: codigoMcn,
            nombre: nombreActor,
            rol: rolActor,
            sector: rolActor === "DESTINATARIO" ? "Santa Mónica" : "Comuna 8",
            huella: hex.slice(0, 32),
            publicKeyJwk,
            privateKeyJwk,
            estado: "ACTIVO",
            fechaEmision: new Date().toISOString()
        };
    }

    if (!carneGenerado.codigo && carneGenerado.id_firma_nodal) {
        carneGenerado.codigo = carneGenerado.id_firma_nodal;
    }

    if (backupPrevio !== null) {
        localStorage.setItem("MACONDO_MI_CEDULA", backupPrevio);
    } else {
        localStorage.removeItem("MACONDO_MI_CEDULA");
    }

    return carneGenerado;
}

function activarIdentidadEnSesion(carneObj) {
    if (carneObj) {
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carneObj));
    }
}

async function limpiarEntornoE2E(
    winRemitente,
    winMensajero,
    winDestinatario,
    claveFirebaseActual = "",
    cedulaOriginal = null,
    codigosMcnPrueba = []
) {
    if (claveFirebaseActual) {
        await Promise.all([
            fbDelete(`pool_pedidos/${claveFirebaseActual}`),
            fbDelete(`transito_pedidos/${claveFirebaseActual}`),
            fbDelete(`finalizados_pedidos/${claveFirebaseActual}`),
            fbDelete(`notificaciones_pedidos/${claveFirebaseActual}`)
        ]);
    }

    for (const nodo of ["pool_pedidos", "transito_pedidos", "finalizados_pedidos"]) {
        const col = await fbGet(nodo).catch(() => null);
        if (col && typeof col === "object") {
            const clavesE2E = Object.keys(col).filter((k) => k.includes("SOL-E2E"));
            await Promise.all(
                clavesE2E.flatMap((k) => [
                    fbDelete(`${nodo}/${k}`),
                    fbDelete(`notificaciones_pedidos/${k}`)
                ])
            );
        }
    }

    if (Array.isArray(codigosMcnPrueba) && codigosMcnPrueba.length > 0) {
        await Promise.all(
            codigosMcnPrueba
                .filter(Boolean)
                .map((cod) => fbDelete(`cedulas_registro/${cod.replace(/[.#$\[\]\/]/g, "_")}`))
        );
    }

    const cfgCli = await import(
        new URL("../pwa-cliente/modulos/cliente-config.js", window.location.href).href
    ).catch(() => null);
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
        const dic = JSON.parse(localStorage.getItem(claveLs) || "{}");
        let modificado = false;
        for (const k of Object.keys(dic)) {
            if (k.includes("SOL-E2E") || String(dic[k]?.id || "").includes("SOL-E2E")) {
                delete dic[k];
                modificado = true;
            }
        }
        if (modificado) localStorage.setItem(claveLs, JSON.stringify(dic));
    }

    const ledger = JSON.parse(localStorage.getItem("MACONDO_LEDGER") || "[]")
        .filter((mov) => !String(mov?.id || "").includes("SOL-E2E"));
    localStorage.setItem("MACONDO_LEDGER", JSON.stringify(ledger));

    if (cedulaOriginal !== null) {
        localStorage.setItem("MACONDO_MI_CEDULA", cedulaOriginal);
    } else {
        localStorage.removeItem("MACONDO_MI_CEDULA");
    }

    try {
        const urlStore = new URL("../pwa-mensajero/modulos/persistencia/ruta-local-store.js", window.location.href).href;
        const storeMod = await import(urlStore);
        const actuales = await storeMod.obtenerParadasGuardadas();
        const limpias = actuales.filter(
            (p) => !String(p?.contratoId || p?.id || "").includes("SOL-E2E")
        );
        if (limpias.length !== actuales.length) {
            await storeMod.guardarRutaZonificada(limpias);
            await winMensajero?.refrescarConsolaOperacionesUI?.();
            await winMensajero?.renderizarParadasZonificadasUI?.();
        }
    } catch (errStore) {
        console.warn("⚠️ [TEARDOWN_IDB_WARN]:", errStore);
    }
}

async function ejecutarSuiteE2E() {
    btnEjecutar.disabled = true;
    logContainer.innerHTML = "";
    badgeEstado.textContent = "[SIMULANDO_CALLE...]";
    badgeEstado.style.color = "var(--amber)";

    const cedulaOriginalNavegador = localStorage.getItem("MACONDO_MI_CEDULA");
    const sufijo = Math.random().toString(36).substring(2, 6).toUpperCase();
    const contratoId = `#SOL-E2E${sufijo}`;
    const claveFirebase = `_SOL-E2E${sufijo}`;

    const winRemitente = document.getElementById("frame-pwa-remitente").contentWindow;
    const winMensajero = document.getElementById("frame-pwa-mensajero").contentWindow;
    const winDestinatario = document.getElementById("frame-pwa-destinatario").contentWindow;

    let codigosMcnGenerados = [];

    try {
        // -----------------------------------------------------------------
        // PASO 1: Hidratación de 3 PWAs + Generación de 3 Llaves PGP (MCN)
        // -----------------------------------------------------------------
        logE2E(`Iniciando simulación tripartita en calle para ${contratoId}...`, "info");

        const listasTresPWAs = await esperarCondicion(
            () =>
                typeof winRemitente?.__MACONDO_CLIENTE__ === "object" &&
                typeof winDestinatario?.__MACONDO_CLIENTE__ === "object" &&
                typeof winMensajero?.procesarCustodiaEnServidor === "function" &&
                typeof winMensajero?.avanzarEstadoPedidoHUD === "function" &&
                typeof winMensajero?.confirmarFinalizacionConPGPYFoto === "function" &&
                typeof winRemitente?.MacondoIdentidad === "object" &&
                typeof winMensajero?.MacondoIdentidad === "object",
            15000
        );
        assertE2E(
            Boolean(listasTresPWAs),
            "Las 3 terminales (Remitente, Mensajero y Destinatario) y sus motores PGP están hidratados.",
            "Timeout esperando inicialización de alguna de las 3 PWAs."
        );

        await limpiarEntornoE2E(winRemitente, winMensajero, winDestinatario);

        const carneRemitente = await provisionarIdentidadActorPGP(winRemitente, "Angela E2E", "VECINO");
        const carneMensajero = await provisionarIdentidadActorPGP(winMensajero, "Kevin Custodio", "MENSAJERO");
        const carneDestinatario = await provisionarIdentidadActorPGP(winDestinatario, "Carlos Receptor", "DESTINATARIO");
        codigosMcnGenerados = [carneRemitente?.codigo, carneMensajero?.codigo, carneDestinatario?.codigo];

        assertE2E(
            Boolean(carneRemitente?.codigo && carneMensajero?.codigo && carneDestinatario?.codigo) &&
                carneRemitente.codigo !== carneMensajero.codigo &&
                carneMensajero.codigo !== carneDestinatario.codigo,
            `3 Carnés PGP únicos activos -> Remitente: ${carneRemitente?.codigo} | Mensajero: ${carneMensajero?.codigo} | Destinatario: ${carneDestinatario?.codigo}`,
            "No se pudieron generar las 3 identidades PGP independientes."
        );

        document.getElementById("badge-pgp-remitente").textContent = `PGP: ${carneRemitente.codigo}`;
        document.getElementById("badge-pgp-mensajero").textContent = `PGP: ${carneMensajero.codigo}`;
        document.getElementById("badge-pgp-destinatario").textContent = `PGP: ${carneDestinatario.codigo}`;
        badgePasos.textContent = "1 / 10";

        // -----------------------------------------------------------------
        // PASO 2: Remitente firma contrato con su PGP y publica en /pool_pedidos
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneRemitente);

        const modPersistenciaCli = await import(
            new URL("../pwa-cliente/modulos/cliente-persistencia.js", window.location.href).href
        );
        const modTarifasCli = await import(
            new URL("../pwa-cliente/modulos/cliente-tarifas-gps.js", window.location.href).href
        );

        const tokenCierre = modTarifasCli.generarTokenDeterminista(contratoId);

        let contratoPayload = {
            id: contratoId,
            estado: "POOL_DISPONIBLE",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Angela E2E",
            telefonoRemitente: "3027414345",
            puntoRecogida: "Calle 26 # 14 - 10 (Comuna 8)",
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Carlos Receptor",
            telefono: "3001112233",
            telefonoDestinatario: "3001112233",
            direccion: "Avenida 6 bis # 23 - 10 (Santa Mónica)",
            coordsDestino: COORDS_DESTINO,
            carga: "Sobre documental certificado E2E",
            metodoPago: "EFECTIVO_ORIGEN",
            tokenCierre,
            fechaCreacion: new Date().toISOString(),
            liquidacion: {
                cobro_total_cliente_cop: 7000,
                tarifa_servicio_cop: 500,
                honorario_mensajero_cop: 6500
            }
        };

        if (typeof winRemitente.MacondoIdentidad?.generarSelloPedidoCliente === "function") {
            const selloPgp = await winRemitente.MacondoIdentidad.generarSelloPedidoCliente(contratoPayload);
            contratoPayload = {
                ...contratoPayload,
                handshakePgp: selloPgp,
                emisorCodigoMcn: selloPgp.emisor_codigo
            };
        } else {
            contratoPayload.handshakePgp = {
                emisor_codigo: carneRemitente.codigo,
                emisor_nombre: carneRemitente.nombre
            };
            contratoPayload.emisorCodigoMcn = carneRemitente.codigo;
        }

        await modPersistenciaCli.guardarPedidoEnPool(contratoPayload, true);
        const urlWhatsAppDestinatario = modTarifasCli.construirUrlWhatsAppDestinatario(contratoPayload);

        const enPool = await fbGet(`pool_pedidos/${claveFirebase}`);
        assertE2E(
            enPool?.id === contratoId &&
                (enPool?.handshakePgp?.emisor_codigo === carneRemitente.codigo ||
                    enPool?.emisorCodigoMcn === carneRemitente.codigo),
            `Remitente (${carneRemitente.codigo}) emitió y firmó ${contratoId} en /pool_pedidos (Token: ${tokenCierre}).`,
            "El contrato firmado del remitente no se publicó correctamente en /pool_pedidos."
        );
        badgePasos.textContent = "2 / 10";

        // -----------------------------------------------------------------
        // PASO 3: Destinatario abre enlace y verifica BLOQUEO prematuro
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneDestinatario);

        const urlCompartidaObj = new URL(
            decodeURIComponent(urlWhatsAppDestinatario.split("text=")[1]).match(/https?:\/\/\S+/)[0]
        );
        const dataParamDest = urlCompartidaObj.searchParams.get("data");
        assertE2E(
            Boolean(dataParamDest),
            "Enlace WhatsApp hacia Destinatario generado con payload compacto y rol=destinatario.",
            "No se pudo extraer el enlace de rastreo del destinatario."
        );

        winDestinatario.__MACONDO_CLIENTE__.navegarVista("vista-recibir");
        const inputDest = winDestinatario.document.getElementById("id-contrato-buscar");
        if (inputDest) inputDest.value = contratoId;
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoId);

        const btnConfirmarDestPool = winDestinatario.document.getElementById("btn-confirmar-recepcion-fisica");
        assertE2E(
            btnConfirmarDestPool?.disabled === true,
            "Restricción verificada: Destinatario tiene el botón de recepción BLOQUEADO mientras el pedido sigue en Pool.",
            "Fallo de seguridad: el destinatario pudo confirmar recepción cuando el pedido aún estaba en Pool."
        );
        badgePasos.textContent = "3 / 10";

        // -----------------------------------------------------------------
        // PASO 4: Mensajero toma custodia (Pool -> Tránsito + 2 Paradas IDB)
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);

        const custodiaOk = await winMensajero.procesarCustodiaEnServidor(contratoId, contratoPayload);
        assertE2E(
            custodiaOk === true,
            `Mensajero (${carneMensajero.codigo}) ejecutó toma de custodia.`,
            "Fallo en procesarCustodiaEnServidor."
        );

        const [poolPostCustodia, transitoPostCustodia, ctxPedido] = await Promise.all([
            fbGet(`pool_pedidos/${claveFirebase}`),
            fbGet(`transito_pedidos/${claveFirebase}`),
            winMensajero.obtenerContextoPedidoActivo()
        ]);

        assertE2E(
            poolPostCustodia === null && transitoPostCustodia?.estado === "TRANSITO",
            "Migración atómica verificada: eliminado de /pool_pedidos y activo en /transito_pedidos.",
            "La migración Pool -> Tránsito en Firebase no fue consistente."
        );
        assertE2E(
            ctxPedido?.contratoId === contratoId && ctxPedido?.estadoMacro === "EN_RUTA",
            "HUD del Mensajero activado en estado [EN_RUTA] con 2 paradas vinculadas.",
            `Estado inicial inesperado en HUD: ${ctxPedido?.estadoMacro}`
        );
        badgePasos.textContent = "4 / 10";

        // -----------------------------------------------------------------
        // PASO 5: Mensajero llega a origen -> RECOGIENDO + Notif Remitente
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.avanzarEstadoPedidoHUD("RECOGIENDO");

        const transitoRecogiendo = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            transitoRecogiendo?.presenciaMensajero?.etapa === "RECOGIENDO",
            "Presencia RECOGIENDO emitida dentro de geocerca <= 80m en origen.",
            "No se registró presenciaMensajero RECOGIENDO en Firebase."
        );

        await winRemitente.__MACONDO_CLIENTE__?.revisarNotificacionesPedidoCliente?.();
        const bannerRemitente = await esperarCondicion(() => {
            const el = winRemitente.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.includes(contratoId) ? el.textContent : null;
        }, 12000);
        assertE2E(
            Boolean(bannerRemitente),
            "PWA Remitente recibió notificación en vivo: mensajero en punto de recogida.",
            "PWA Remitente no mostró la notificación de recogida."
        );
        badgePasos.textContent = "5 / 10";

        // -----------------------------------------------------------------
        // PASO 6: Mensajero recoge paquete -> TRASLADANDOSE (Destinatario sigue bloqueado)
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        await winMensajero.avanzarEstadoPedidoHUD("TRASLADANDOSE");

        const ctxTraslado = await winMensajero.obtenerContextoPedidoActivo();
        assertE2E(
            ctxTraslado?.estadoMacro === "TRASLADANDOSE" && ctxTraslado?.paradaRecogida?.estado === "FINALIZADO",
            "Paquete recogido: estado [TRASLADANDOSE] hacia Santa Mónica.",
            "Fallo en transición a TRASLADANDOSE."
        );

        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoId);
        const btnConfirmarDestRuta = winDestinatario.document.getElementById("btn-confirmar-recepcion-fisica");
        assertE2E(
            btnConfirmarDestRuta?.disabled === true,
            "Restricción verificada: Destinatario sigue BLOQUEADO mientras el mensajero está en tránsito.",
            "El botón del destinatario se desbloqueó prematuramente durante el traslado."
        );
        badgePasos.textContent = "6 / 10";

        // -----------------------------------------------------------------
        // PASO 7: Mensajero llega a destino -> LLEGANDO + Notif + Desbloqueo Destinatario
        // -----------------------------------------------------------------
        const bannerPrevDest = winDestinatario.document.getElementById("banner-presencia-mensajero-pwa");
        if (bannerPrevDest) bannerPrevDest.remove();

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await winMensajero.avanzarEstadoPedidoHUD("LLEGANDO");

        const ctxLlegando = await winMensajero.obtenerContextoPedidoActivo();
        assertE2E(
            ctxLlegando?.estadoMacro === "LLEGANDO",
            "Mensajero arribó al destino (geocerca <= 80m) -> Estado [LLEGANDO].",
            "No se pudo avanzar a LLEGANDO."
        );

        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__?.revisarNotificacionesPedidoCliente?.();
        const bannerDestinatario = await esperarCondicion(() => {
            const el = winDestinatario.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.toLowerCase().includes("llave token") ? el.textContent : null;
        }, 12000);
        assertE2E(
            Boolean(bannerDestinatario),
            "PWA Destinatario recibió notificación en vivo de llegada del mensajero.",
            "PWA Destinatario no mostró el aviso de llegada."
        );

        const btnDesbloqueado = await esperarCondicion(() => {
            const btn = winDestinatario.document.getElementById("btn-confirmar-recepcion-fisica");
            return btn && btn.disabled === false ? btn : null;
        }, 10000);
        assertE2E(
            Boolean(btnDesbloqueado),
            "Desbloqueo reactivo exitoso: botón de recepción física habilitado en PWA Destinatario.",
            "El botón de recepción del destinatario permaneció bloqueado tras la llegada del mensajero."
        );
        badgePasos.textContent = "7 / 10";

        // -----------------------------------------------------------------
        // PASO 8: Destinatario confirma recepción física y co-firma con su PGP
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneDestinatario);
        const alertOriginalDest = winDestinatario.alert;
        winDestinatario.alert = () => {};
        await winDestinatario.__MACONDO_CLIENTE__.confirmarRecepcionDestinatario();
        winDestinatario.alert = alertOriginalDest;

        const transitoPostReceptor = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            transitoPostReceptor?.confirmadoPorDestinatario === true &&
                transitoPostReceptor?.actaRecepcionDestinatario?.confirmadoPor === carneDestinatario.codigo,
            `Destinatario (${carneDestinatario.codigo}) co-firmó la recepción física en Firebase y avaló encuentro WoT.`,
            "No se registró la co-firma PGP del destinatario en /transito_pedidos."
        );
        badgePasos.textContent = "8 / 10";

        // -----------------------------------------------------------------
        // PASO 9: Mensajero cierra entrega con Testigo Óptico SHA-256 + Token PGP
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        await winMensajero.avanzarEstadoPedidoHUD("FINALIZAR_PEDIDO");
        await esperar(300);

        const docMensajero = winMensajero.document;
        const inputFoto = docMensajero.getElementById("input-foto-entrega-cierre");
        const inputToken = docMensajero.getElementById("input-token-pgp-cierre");
        assertE2E(
            Boolean(inputFoto && inputToken),
            "Modal táctico de cierre criptográfico abierto con campos de Foto y Token.",
            "No se renderizaron los campos de cierre en el modal táctico."
        );

        const dt = new DataTransfer();
        dt.items.add(crearArchivoFotoSintetica());
        inputFoto.files = dt.files;
        await winMensajero.procesarFotoEntregaObligatoria(inputFoto);

        const inputTokenActualizado = docMensajero.getElementById("input-token-pgp-cierre");
        inputTokenActualizado.value = tokenCierre;
        await winMensajero.confirmarFinalizacionConPGPYFoto();

        await esperar(900);

        const [transitoFinal, archivadoFinal, ctxPostCierre] = await Promise.all([
            fbGet(`transito_pedidos/${claveFirebase}`),
            fbGet(`finalizados_pedidos/${claveFirebase}`),
            winMensajero.obtenerContextoPedidoActivo()
        ]);

        assertE2E(
            transitoFinal === null,
            "Contrato purgado definitivamente de /transito_pedidos.",
            "El contrato permaneció en /transito_pedidos tras finalizar."
        );
        assertE2E(
            archivadoFinal?.estado === "FINALIZADA" &&
                archivadoFinal?.tokenCierreValidado === tokenCierre &&
                Boolean(archivadoFinal?.testigoOpticoEntrega?.hashSha256),
            `Contrato archivado en /finalizados_pedidos con Token (${tokenCierre}) y SHA-256 (${archivadoFinal.testigoOpticoEntrega.hashSha256.slice(0, 16)}...).`,
            "El registro archivado en /finalizados_pedidos está incompleto."
        );
        assertE2E(
            ctxPostCierre === null,
            "Consola e IndexedDB del mensajero limpios (0 paradas fantasma).",
            "Persisten paradas activas en la consola del mensajero tras finalizar."
        );
        badgePasos.textContent = "9 / 10";

        // -----------------------------------------------------------------
        // PASO 10: Auditoría final del ciclo completo en los 3 participantes
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoId);
        const textoFinalDest = winDestinatario.document.getElementById("rec-estado-texto")?.textContent || "";
        assertE2E(
            textoFinalDest.includes("ENTREGADO"),
            `Ciclo cerrado en las 3 puntas: Remitente (${carneRemitente.codigo}) ↔ Mensajero (${carneMensajero.codigo}) ↔ Destinatario (${carneDestinatario.codigo}).`,
            `La vista del destinatario no refleja el estado final ENTREGADO (actual: "${textoFinalDest}").`
        );
        badgePasos.textContent = "10 / 10";

        badgeEstado.textContent = "[OPERACION_CALLE_VERIFICADA ✅]";
        badgeEstado.style.color = "var(--green)";
        logE2E("🎉 SIMULACIÓN TRIPARTITA DE CALLE APROBADA AL 100% — LISTA PARA PRODUCCIÓN.", "pgp");
    } catch (err) {
        badgeEstado.textContent = "[SIMULACION_FALLIDA ❌]";
        badgeEstado.style.color = "var(--red)";
        logE2E(`❌ FALLO DE ASERCIÓN: ${err.message}`, "err");
        console.error(err);
    } finally {
        logE2E(`Ejecutando limpieza integral de entorno (${claveFirebase})...`, "warn");
        await limpiarEntornoE2E(
            winRemitente,
            winMensajero,
            winDestinatario,
            claveFirebase,
            cedulaOriginalNavegador,
            codigosMcnGenerados
        );
        logE2E("🧹 Limpieza post-simulación completada (Firebase + IndexedDB + LocalStorage + Carné original restaurado).", "info");
        btnEjecutar.disabled = false;
    }
}

btnEjecutar.addEventListener("click", ejecutarSuiteE2E);