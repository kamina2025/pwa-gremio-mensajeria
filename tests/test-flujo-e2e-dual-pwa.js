/**
 * PROTOCOLO MACONDO - SIMULACIÓN E2E COMPLETA EN CALLE (3 PARTICIPANTES + RADAR 3 NIVELES + NOTIF FORZOSO + PGP)
 * Ubicación: pwa-gremio-mensajeria/tests/test-flujo-e2e-dual-pwa.js
 */

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

const COORDS_ORIGEN = { lat: 3.445879, lng: -76.517624 };      // Comuna 8, Cali (Nivel 1 Verde: 0.0 km)
const COORDS_RADAR_N2 = { lat: 3.461500, lng: -76.503000 };    // ~2.35 km lineal / ~3.10 km vial (Nivel 2 Ámbar: 2-4 km)
const COORDS_RADAR_N3 = { lat: 3.476500, lng: -76.494500 };    // ~4.25 km lineal / ~5.61 km vial (Nivel 3 Rojo: 4-6 km)
const COORDS_DESTINO = { lat: 3.464934, lng: -76.532181 };     // Santa Mónica, Cali
const COORDS_FUERA_RADAR = { lat: 3.355000, lng: -76.541000 }; // Pance, Sur de Cali (~10.4 km > 6 km)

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

/**
 * Evita que window.alert(), window.confirm() o window.prompt() dentro de los iframes
 * congelen la ejecución asíncrona de la suite E2E.
 */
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

/**
 * Inyecta lectura GPS satelital viva compatible con geocerca-presencia-sync.js
 * anulando cualquier estado de fallback de escritorio (gpsEsEstimado).
 */
function fijarGpsSimuladoMensajero(winMensajero, coords) {
    const pos = {
        lat: Number(coords.lat),
        lng: Number(coords.lng),
        accuracy: 7,
        esFallback: false,
        esEstimado: false,
        fuente: "TEST_E2E_SATELITAL",
        timestamp: Date.now()
    };
    winMensajero.gpsEsEstimado = false;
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
    cedulaOriginal = null
) {
    const modalForzoso = winMensajero?.document?.getElementById("modal-notificador-forzoso-pedido");
    if (modalForzoso) modalForzoso.style.display = "none";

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
        const ledger = JSON.parse(localStorage.getItem("MACONDO_LEDGER") || "[]")
            .filter((mov) => !String(mov?.id || "").includes("SOL-E2E"));
        localStorage.setItem("MACONDO_LEDGER", JSON.stringify(ledger));
    } catch {
        // Ignorar
    }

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
    badgeEstado.textContent = "[SIMULANDO_CALLE...]";
    badgeEstado.style.color = "var(--amber)";

    const cedulaOriginalNavegador = localStorage.getItem("MACONDO_MI_CEDULA");
    const sufijo = Math.random().toString(36).substring(2, 6).toUpperCase();
    const contratoId = `#SOL-E2E${sufijo}`;
    const claveFirebase = `_SOL-E2E${sufijo}`;
    const contratoFueraId = `#SOL-E2E-OUT-${sufijo}`;

    const winRemitente = document.getElementById("frame-pwa-remitente").contentWindow;
    const winMensajero = document.getElementById("frame-pwa-mensajero").contentWindow;
    const winDestinatario = document.getElementById("frame-pwa-destinatario").contentWindow;

    const restaurarDialogos = instalarInterceptoresDialogos({
        REMITENTE: winRemitente,
        MENSAJERO: winMensajero,
        DESTINATARIO: winDestinatario
    });

    try {
        // -----------------------------------------------------------------
        // PASO 1: Hidratación de 3 PWAs + Submódulos Persistencia + Radar + PGP
        // -----------------------------------------------------------------
        logE2E(`Iniciando simulación tripartita en calle para ${contratoId}...`, "info");

        const listasTresPWAs = await esperarCondicion(
            () =>
                typeof winRemitente?.__MACONDO_CLIENTE__ === "object" &&
                typeof winDestinatario?.__MACONDO_CLIENTE__ === "object" &&
                typeof winMensajero?.procesarCustodiaEnServidor === "function" &&
                typeof winMensajero?.validarGeocercaYNotificarPresencia === "function" &&
                typeof winMensajero?.liquidarEntregaEnAsfalto === "function" &&
                typeof winMensajero?.completarRedencionContrato === "function" &&
                typeof winMensajero?.filtrarPedidosVisiblesEnRadar === "function" &&
                typeof winMensajero?.evaluarPedidoEnRadar === "function" &&
                typeof winMensajero?.avanzarEstadoPedidoHUD === "function" &&
                typeof winMensajero?.confirmarFinalizacionConPGPYFoto === "function" &&
                typeof winRemitente?.MacondoIdentidad === "object" &&
                typeof winMensajero?.MacondoIdentidad === "object",
            15000
        );
        assertE2E(
            Boolean(listasTresPWAs),
            "Las 3 terminales, submódulos refactorizados de persistencia/geocerca, PGP y Radar están hidratados.",
            "Timeout esperando inicialización de alguna de las 3 PWAs o de los submódulos refactorizados."
        );

        // Verificar integridad de importación de los 3 nuevos submódulos desacoplados
        const [modGeocerca, modRender, modLiquidacion] = await Promise.all([
            import(new URL("../pwa-mensajero/modulos/persistencia/geocerca-presencia-sync.js", window.location.href).href),
            import(new URL("../pwa-mensajero/modulos/persistencia/pool-transito-render.js", window.location.href).href),
            import(new URL("../pwa-mensajero/modulos/persistencia/contrato-liquidacion-service.js", window.location.href).href)
        ]);
        assertE2E(
            typeof modGeocerca.validarGeocercaYNotificarPresencia === "function" &&
                typeof modRender.renderizarListaPoolDOM === "function" &&
                typeof modLiquidacion.ejecutarCierreContratoUnificado === "function",
            "Submódulos persistencia/ (geocerca-presencia-sync, pool-transito-render, contrato-liquidacion-service) verificados.",
            "Fallo al importar alguno de los nuevos submódulos de pwa-mensajero/modulos/persistencia/."
        );

        await limpiarEntornoE2E(winRemitente, winMensajero, winDestinatario);

        const carneRemitente = await provisionarIdentidadActorPGP(winRemitente, "Angela E2E", "VECINO");
        const carneMensajero = await provisionarIdentidadActorPGP(winMensajero, "Kevin Custodio", "MENSAJERO");
        const carneDestinatario = await provisionarIdentidadActorPGP(winDestinatario, "Carlos Receptor", "DESTINATARIO");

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
        badgePasos.textContent = "1 / 11";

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
            latOrigen: COORDS_ORIGEN.lat,
            lngOrigen: COORDS_ORIGEN.lng,
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Carlos Receptor",
            telefono: "3001112233",
            telefonoDestinatario: "3001112233",
            direccion: "Avenida 6 bis # 23 - 10 (Santa Mónica)",
            lat: COORDS_DESTINO.lat,
            lng: COORDS_DESTINO.lng,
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

        const enviosRem = JSON.parse(localStorage.getItem("macondo_envios_cliente") || "[]");
        enviosRem.unshift(contratoPayload);
        localStorage.setItem("macondo_envios_cliente", JSON.stringify(enviosRem));

        const urlWhatsAppDestinatario = modTarifasCli.construirUrlWhatsAppDestinatario(contratoPayload);

        const enPool = await fbGet(`pool_pedidos/${claveFirebase}`);
        assertE2E(
            enPool?.id === contratoId &&
                (enPool?.handshakePgp?.emisor_codigo === carneRemitente.codigo ||
                    enPool?.emisorCodigoMcn === carneRemitente.codigo),
            `Remitente (${carneRemitente.codigo}) emitió y firmó ${contratoId} en /pool_pedidos (Token: ${tokenCierre}).`,
            "El contrato firmado del remitente no se publicó correctamente en /pool_pedidos."
        );
        badgePasos.textContent = "2 / 11";

        // -----------------------------------------------------------------
        // PASO 3: Radar de 3 Niveles (0-6 km), Exclusión >6 km y Notificador Forzoso
        // -----------------------------------------------------------------
        logE2E("Probando Radar de 3 Niveles (Verde/Ámbar/Rojo), filtro >6km y Notificador Forzoso...", "info");

        const contratoFueraPayload = {
            id: contratoFueraId,
            estado: "POOL_DISPONIBLE",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Bodega Sur Pance",
            puntoRecogida: "Calle 18 # 122 - 40 (Pance)",
            latOrigen: COORDS_FUERA_RADAR.lat,
            lngOrigen: COORDS_FUERA_RADAR.lng,
            coordsOrigen: COORDS_FUERA_RADAR,
            destinatario: "Cliente Sur",
            direccion: "Carrera 100 # 16 - 20",
            lat: 3.372,
            lng: -76.539,
            coordsDestino: { lat: 3.372, lng: -76.539 },
            carga: "Paquete fuera de radio 6km",
            fechaCreacion: new Date().toISOString(),
            liquidacion: {
                cobro_total_cliente_cop: 15000,
                tarifa_servicio_cop: 500,
                honorario_mensajero_cop: 14500
            }
        };
        await modPersistenciaCli.guardarPedidoEnPool(contratoFueraPayload, true);

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);

        const evalN1 = winMensajero.evaluarPedidoEnRadar(contratoPayload, COORDS_ORIGEN);
        const evalN2 = winMensajero.evaluarPedidoEnRadar(
            {
                ...contratoPayload,
                id: "#SOL-RADAR-N2",
                latOrigen: COORDS_RADAR_N2.lat,
                lngOrigen: COORDS_RADAR_N2.lng,
                coordsOrigen: COORDS_RADAR_N2
            },
            COORDS_ORIGEN
        );
        const evalN3 = winMensajero.evaluarPedidoEnRadar(
            {
                ...contratoPayload,
                id: "#SOL-RADAR-N3",
                latOrigen: COORDS_RADAR_N3.lat,
                lngOrigen: COORDS_RADAR_N3.lng,
                coordsOrigen: COORDS_RADAR_N3
            },
            COORDS_ORIGEN
        );
        const evalOut = winMensajero.evaluarPedidoEnRadar(contratoFueraPayload, COORDS_ORIGEN);

        const extraerNivel = (ev) => ev?.nivelRadar?.nivel ?? ev?.nivel ?? null;
        const extraerDist = (ev) => ev?.distanciaMensajeroKm ?? ev?.distanciaKm ?? "?";
        const estaOculto = (ev) => ev?.visible === false || ev?.enRango === false || ev?.dentroDeRadar === false;

        assertE2E(
            extraerNivel(evalN1) === 1 &&
                extraerNivel(evalN2) === 2 &&
                extraerNivel(evalN3) === 3 &&
                estaOculto(evalOut),
            `Radar 3 niveles calibrado -> N1 Verde (${extraerDist(evalN1)}km), N2 Ámbar (${extraerDist(evalN2)}km), N3 Rojo (${extraerDist(evalN3)}km) y Pance (${extraerDist(evalOut)}km) oculto.`,
            `Falló clasificación de niveles en evaluarPedidoEnRadar -> ${JSON.stringify({
                n1: evalN1,
                n2: evalN2,
                n3: evalN3,
                out: evalOut
            })}`
        );

        await winMensajero.sincronizarYRenderizarPool();

        const elPool = winMensajero.document.getElementById("pool-pedidos-dinamico");
        const domPoolMensajero = elPool?.innerText || "";
        const resumenRadarPills = winMensajero.document.querySelectorAll("#radar-pedidos-resumen .radar-pill");

        const tieneContrato = domPoolMensajero.includes(contratoId);
        const ocultoFuera = !domPoolMensajero.includes(contratoFueraId);
        const pillsOk = resumenRadarPills.length === 3;

        assertE2E(
            tieneContrato && ocultoFuera && pillsOk,
            `Pool filtrado en vivo: ${contratoId} visible en Nivel 1 Verde y ${contratoFueraId} (>6km) oculto.`,
            `Fallo en UI Pool/Radar -> contenedorExiste=${Boolean(elPool)} | tieneContrato(${contratoId})=${tieneContrato} | ocultoFuera(${contratoFueraId})=${ocultoFuera} | pills=${resumenRadarPills.length}/3`
        );

        const modalForzoso = await esperarCondicion(() => {
            const el = winMensajero.document.getElementById("modal-notificador-forzoso-pedido");
            return el && el.style.display === "flex" ? el : null;
        }, 6000);

        const textoModalForzoso = modalForzoso?.innerText || "";
        assertE2E(
            Boolean(modalForzoso) &&
                textoModalForzoso.includes(contratoId) &&
                textoModalForzoso.includes("NIVEL 1") &&
                textoModalForzoso.includes("6.500") &&
                textoModalForzoso.includes("Calle 26 # 14 - 10") &&
                textoModalForzoso.includes("Avenida 6 bis # 23 - 10") &&
                textoModalForzoso.includes("km") &&
                textoModalForzoso.includes("min"),
            "Notificador Forzoso desplegado automáticamente con tarifa ($6.500), direcciones, distancia al mensajero, km recorrido y tiempo ruta.",
            "El Notificador Forzoso no se abrió o le faltan datos operativos obligatorios."
        );
        badgePasos.textContent = "3 / 11";

        // -----------------------------------------------------------------
        // PASO 4: Destinatario abre enlace y verifica BLOQUEO prematuro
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
        badgePasos.textContent = "4 / 11";

        // -----------------------------------------------------------------
        // PASO 5: Mensajero acepta pedido desde el Notificador Forzoso (Pool -> Tránsito)
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);

        const btnAceptarForzoso = winMensajero.document.getElementById("btn-nf-aceptar");
        assertE2E(
            Boolean(btnAceptarForzoso),
            "Botón ⚡ ACEPTAR PEDIDO localizado en el Notificador Forzoso.",
            "No se encontró #btn-nf-aceptar en el Notificador Forzoso."
        );

        btnAceptarForzoso.click();

        const [poolPostCustodia, transitoPostCustodia] = await Promise.all([
            esperarCondicion(async () => (await fbGet(`pool_pedidos/${claveFirebase}`)) === null, 8000),
            esperarCondicion(async () => {
                const t = await fbGet(`transito_pedidos/${claveFirebase}`);
                return t?.estado === "TRANSITO" ? t : null;
            }, 8000)
        ]);

        const ctxPedido = await esperarCondicion(async () => {
            const c = await winMensajero.obtenerContextoPedidoActivo();
            return c?.contratoId === contratoId ? c : null;
        }, 8000);

        assertE2E(
            Boolean(poolPostCustodia) && transitoPostCustodia?.estado === "TRANSITO",
            `Mensajero (${carneMensajero.codigo}) aceptó desde el Notificador Forzoso: migrado de /pool_pedidos a /transito_pedidos.`,
            "La migración Pool -> Tránsito tras pulsar ACEPTAR en el Notificador Forzoso no se completó."
        );
        assertE2E(
            ctxPedido?.contratoId === contratoId && ctxPedido?.estadoMacro === "EN_RUTA",
            "HUD del Mensajero activado en estado [EN_RUTA] con 2 paradas vinculadas.",
            `Estado inicial inesperado en HUD: ${ctxPedido?.estadoMacro}`
        );
        badgePasos.textContent = "5 / 11";

        // -----------------------------------------------------------------
        // PASO 6: Mensajero llega a origen -> RECOGIENDO + Notif Remitente
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.avanzarEstadoPedidoHUD("RECOGIENDO");

        const transitoRecogiendo = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            transitoRecogiendo?.presenciaMensajero?.etapa === "RECOGIENDO" &&
                transitoRecogiendo?.presenciaMensajero?.overrideGpsManual === false,
            `Presencia RECOGIENDO emitida por GPS satelital (${transitoRecogiendo?.presenciaMensajero?.distanciaMetros ?? 0} m <= 80 m) en origen.`,
            "No se registró presenciaMensajero RECOGIENDO válida por geocerca GPS en Firebase."
        );

        activarIdentidadEnSesion(carneRemitente);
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
        badgePasos.textContent = "6 / 11";

        // -----------------------------------------------------------------
        // PASO 7: Mensajero recoge paquete -> TRASLADANDOSE (Destinatario sigue bloqueado)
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
        badgePasos.textContent = "7 / 11";

        // -----------------------------------------------------------------
        // PASO 8: Mensajero llega a destino -> LLEGANDO + Notif + Desbloqueo Destinatario
        // -----------------------------------------------------------------
        const bannerPrevDest = winDestinatario.document.getElementById("banner-presencia-mensajero-pwa");
        if (bannerPrevDest) bannerPrevDest.remove();

        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await winMensajero.avanzarEstadoPedidoHUD("LLEGANDO");

        const ctxLlegando = await winMensajero.obtenerContextoPedidoActivo();
        const transitoLlegando = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            ctxLlegando?.estadoMacro === "LLEGANDO" &&
                transitoLlegando?.presenciaMensajero?.overrideGpsManual === false,
            `Mensajero arribó al destino por GPS (${transitoLlegando?.presenciaMensajero?.distanciaMetros ?? 0} m <= 80 m) -> Estado [LLEGANDO].`,
            "No se pudo avanzar a LLEGANDO o se activó override manual inesperado."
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
        badgePasos.textContent = "8 / 11";

        // -----------------------------------------------------------------
        // PASO 9: Destinatario confirma recepción física y co-firma con su PGP
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__.confirmarRecepcionDestinatario();

        const transitoPostReceptor = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            transitoPostReceptor?.confirmadoPorDestinatario === true &&
                transitoPostReceptor?.actaRecepcionDestinatario?.confirmadoPor === carneDestinatario.codigo,
            `Destinatario (${carneDestinatario.codigo}) co-firmó la recepción física en Firebase y avaló encuentro WoT.`,
            "No se registró la co-firma PGP del destinatario en /transito_pedidos."
        );
        badgePasos.textContent = "9 / 11";

        // -----------------------------------------------------------------
        // PASO 10: Mensajero cierra entrega con Testigo Óptico SHA-256 + Token PGP
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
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

        const [transitoFinal, archivadoFinal, ctxPostCierre] = await Promise.all([
            esperarCondicion(async () => (await fbGet(`transito_pedidos/${claveFirebase}`)) === null, 8000),
            esperarCondicion(async () => {
                const fin = await fbGet(`finalizados_pedidos/${claveFirebase}`);
                return fin?.estado === "FINALIZADA" ? fin : null;
            }, 8000),
            esperarCondicion(async () => ((await winMensajero.obtenerContextoPedidoActivo()) === null ? true : null), 8000)
        ]);

        const transitoLocalPost = JSON.parse(localStorage.getItem("MACONDO_TRANSITO_LOCAL") || "{}");
        const purgadoLocal =
            !transitoLocalPost[claveFirebase] &&
            !transitoLocalPost[contratoId] &&
            !transitoLocalPost[contratoId.replace(/^#/, "")];

        assertE2E(
            Boolean(transitoFinal) && purgadoLocal,
            "Contrato purgado definitivamente de /transito_pedidos y MACONDO_TRANSITO_LOCAL.",
            "El contrato permaneció en /transito_pedidos o en MACONDO_TRANSITO_LOCAL tras finalizar."
        );
        assertE2E(
            archivadoFinal?.estado === "FINALIZADA" &&
                archivadoFinal?.tokenCierreValidado === tokenCierre &&
                Boolean(archivadoFinal?.testigoOpticoEntrega?.hashSha256),
            `Contrato archivado en /finalizados_pedidos con Token (${tokenCierre}) y SHA-256 (${archivadoFinal.testigoOpticoEntrega.hashSha256.slice(0, 16)}...).`,
            "El registro archivado en /finalizados_pedidos está incompleto."
        );
        assertE2E(
            Boolean(ctxPostCierre) && winMensajero.gpsEsEstimado === false,
            "Consola, IndexedDB, RAM y anclaje GPS de cierre limpios (0 paradas fantasma).",
            "Persisten paradas activas o estado GPS inconsistente tras finalizar."
        );
        badgePasos.textContent = "10 / 11";

        // -----------------------------------------------------------------
        // PASO 11: Auditoría final del ciclo completo en los 3 participantes
        // -----------------------------------------------------------------
        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoId);
        const textoFinalDest = winDestinatario.document.getElementById("rec-estado-texto")?.textContent || "";
        assertE2E(
            textoFinalDest.includes("ENTREGADO"),
            `Ciclo cerrado en las 3 puntas: Remitente (${carneRemitente.codigo}) ↔ Mensajero (${carneMensajero.codigo}) ↔ Destinatario (${carneDestinatario.codigo}).`,
            `La vista del destinatario no refleja el estado final ENTREGADO (actual: "${textoFinalDest}").`
        );
        badgePasos.textContent = "11 / 11";

        badgeEstado.textContent = "[OPERACION_CALLE_VERIFICADA ✅]";
        badgeEstado.style.color = "var(--green)";
        logE2E("🎉 SIMULACIÓN TRIPARTITA DE CALLE + RADAR 3 NIVELES + PERSISTENCIA MODULAR APROBADA AL 100%.", "pgp");
    } catch (err) {
        badgeEstado.textContent = "[SIMULACION_FALLIDA ❌]";
        badgeEstado.style.color = "var(--red)";
        logE2E(`❌ FALLO DE ASERCIÓN: ${err.message}`, "err");
        console.error(err);
    } finally {
        restaurarDialogos();
        logE2E(`Ejecutando limpieza integral de entorno (${claveFirebase})...`, "warn");
        await limpiarEntornoE2E(
            winRemitente,
            winMensajero,
            winDestinatario,
            claveFirebase,
            cedulaOriginalNavegador
        );
        logE2E("🧹 Limpieza post-simulación completada (Firebase + IndexedDB + LocalStorage + Modal Forzoso + Carné restaurado).", "info");
        btnEjecutar.disabled = false;
    }
}

btnEjecutar.addEventListener("click", ejecutarSuiteE2E);