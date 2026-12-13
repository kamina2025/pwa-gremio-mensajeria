/**
 * PROTOCOLO MACONDO - TEST INTEGRAL E2E (PWA CLIENTE + PWA MENSAJERO)
 * Valida todo el flujo operativo:
 * Pool -> Toma de Custodia -> En Ruta -> Recogiendo (Geocerca <= 80m + Notif Remitente)
 * -> Trasladándose -> Llegando (Geocerca <= 80m + Notif Destinatario) -> Cierre PGP/Foto -> Purga Total.
 *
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

async function esperarCondicion(fnCondicion, timeoutMs = 12000, intervaloMs = 250) {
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

async function fbPut(ruta, data) {
    const resp = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} escribiendo /${ruta}`);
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
    ctx.font = "bold 18px monospace";
    ctx.fillText("TESTIGO OPTICO E2E", 45, 110);
    ctx.fillText(new Date().toISOString(), 25, 145);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const bin = atob(dataUrl.split(",")[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], "evidencia_e2e.jpg", { type: "image/jpeg" });
}

function fijarGpsSimuladoMensajero(winMensajero, coords) {
    const pos = {
        lat: coords.lat,
        lng: coords.lng,
        accuracy: 8,
        timestamp: Date.now()
    };
    winMensajero.ultimaUbicacionGpsMensajero = pos;
    winMensajero.posicionActualMensajero = pos;
}

/**
 * Purga cualquier rastro de contratos E2E previos en Firebase, IndexedDB y LocalStorage
 * de ambas PWAs para garantizar aislamiento determinista en cada corrida.
 */
async function limpiarEntornoE2E(winCliente, winMensajero, claveFirebaseActual = "") {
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
            await Promise.all(clavesE2E.map((k) => fbDelete(`${nodo}/${k}`)));
        }
    }

    if (winCliente?.localStorage) {
        const enviosRestantes = JSON.parse(winCliente.localStorage.getItem("macondo_envios_cliente") || "[]")
            .filter((e) => !String(e?.id || "").includes("SOL-E2E"));
        winCliente.localStorage.setItem("macondo_envios_cliente", JSON.stringify(enviosRestantes));
        const banner = winCliente.document?.getElementById("banner-presencia-mensajero-pwa");
        if (banner) banner.remove();
    }

    if (winMensajero?.localStorage) {
        for (const claveLs of ["MACONDO_POOL", "MACONDO_TRANSITO_LOCAL", "MACONDO_FINALIZADOS_LOCAL"]) {
            const dic = JSON.parse(winMensajero.localStorage.getItem(claveLs) || "{}");
            let modificado = false;
            for (const k of Object.keys(dic)) {
                if (k.includes("SOL-E2E") || String(dic[k]?.id || "").includes("SOL-E2E")) {
                    delete dic[k];
                    modificado = true;
                }
            }
            if (modificado) winMensajero.localStorage.setItem(claveLs, JSON.stringify(dic));
        }

        const ledger = JSON.parse(winMensajero.localStorage.getItem("MACONDO_LEDGER") || "[]")
            .filter((mov) => !String(mov?.id || "").includes("SOL-E2E"));
        winMensajero.localStorage.setItem("MACONDO_LEDGER", JSON.stringify(ledger));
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
            if (typeof winMensajero?.refrescarConsolaOperacionesUI === "function") {
                await winMensajero.refrescarConsolaOperacionesUI();
            }
            if (typeof winMensajero?.renderizarParadasZonificadasUI === "function") {
                await winMensajero.renderizarParadasZonificadasUI();
            }
        }
    } catch (errStore) {
        console.warn("⚠️ [TEARDOWN_IDB_WARN]:", errStore);
    }
}

async function ejecutarSuiteE2E() {
    btnEjecutar.disabled = true;
    logContainer.innerHTML = "";
    badgeEstado.textContent = "[EJECUTANDO_TEST...]";
    badgeEstado.style.color = "var(--amber)";

    const sufijo = Math.random().toString(36).substring(2, 6).toUpperCase();
    const contratoId = `#SOL-E2E${sufijo}`;
    const claveFirebase = `_SOL-E2E${sufijo}`;
    const tokenCierre = `MCD-E2E${sufijo.slice(0, 2)}-SIG`;

    const frameCliente = document.getElementById("frame-pwa-cliente");
    const frameMensajero = document.getElementById("frame-pwa-mensajero");
    const winCliente = frameCliente.contentWindow;
    const winMensajero = frameMensajero.contentWindow;

    try {
        // -----------------------------------------------------------------
        // PASO 0: Esperar hidratación de ambas PWAs y sanear residuos E2E
        // -----------------------------------------------------------------
        logE2E(`Iniciando prueba E2E con contrato ${contratoId} (Token: ${tokenCierre})`, "info");

        const listasAmbasPWAs = await esperarCondicion(
            () =>
                typeof winCliente?.__MACONDO_CLIENTE__ === "object" &&
                typeof winMensajero?.procesarCustodiaEnServidor === "function" &&
                typeof winMensajero?.avanzarEstadoPedidoHUD === "function" &&
                typeof winMensajero?.confirmarFinalizacionConPGPYFoto === "function",
            15000
        );
        assertE2E(
            Boolean(listasAmbasPWAs),
            "Ambas PWAs (Cliente y Mensajero) hidratadas y listas.",
            "Timeout esperando inicialización de pwa-cliente o pwa-mensajero."
        );

        await limpiarEntornoE2E(winCliente, winMensajero);
        badgePasos.textContent = "1 / 7";

        // -----------------------------------------------------------------
        // PASO 1: Emisión del pedido desde PWA Cliente hacia /pool_pedidos
        // -----------------------------------------------------------------
        const contratoPayload = {
            id: contratoId,
            estado: "POOL_DISPONIBLE",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Angela E2E",
            telefonoRemitente: "3027414345",
            puntoRecogida: "Calle 26 # 14 - 10 (Comuna 8)",
            coordsOrigen: COORDS_ORIGEN,
            destinatario: "Carlos Receptor E2E",
            telefonoDestinatario: "3001112233",
            direccion: "Avenida 6 bis # 23 - 10 (Santa Mónica)",
            coordsDestino: COORDS_DESTINO,
            carga: "Sobre documental certificado E2E",
            tokenCierre,
            fechaCreacion: new Date().toISOString(),
            liquidacion: {
                cobro_total_cliente_cop: 7000,
                tarifa_servicio_cop: 500,
                honorario_mensajero_cop: 6500
            }
        };

        await fbPut(`pool_pedidos/${claveFirebase}`, contratoPayload);

        const historialCliente = JSON.parse(winCliente.localStorage.getItem("macondo_envios_cliente") || "[]");
        historialCliente.unshift(contratoPayload);
        winCliente.localStorage.setItem("macondo_envios_cliente", JSON.stringify(historialCliente));

        const enPool = await fbGet(`pool_pedidos/${claveFirebase}`);
        assertE2E(
            enPool?.id === contratoId,
            `Contrato ${contratoId} emitido en /pool_pedidos/${claveFirebase}.`,
            "El contrato no se reflejó en /pool_pedidos."
        );
        badgePasos.textContent = "2 / 7";

        // -----------------------------------------------------------------
        // PASO 2: Mensajero toma custodia (Pool -> Tránsito + 2 Paradas IDB)
        // -----------------------------------------------------------------
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        const custodiaOk = await winMensajero.procesarCustodiaEnServidor(contratoId, contratoPayload);
        assertE2E(custodiaOk === true, "Mensajero ejecutó toma de custodia.", "Fallo en procesarCustodiaEnServidor.");

        const [poolPostCustodia, transitoPostCustodia, ctxPedido] = await Promise.all([
            fbGet(`pool_pedidos/${claveFirebase}`),
            fbGet(`transito_pedidos/${claveFirebase}`),
            winMensajero.obtenerContextoPedidoActivo()
        ]);

        assertE2E(
            poolPostCustodia === null && transitoPostCustodia?.estado === "TRANSITO",
            "Migración atómica verificada: eliminado de Pool y activo en Tránsito.",
            "La migración Pool -> Tránsito en Firebase no fue consistente."
        );
        assertE2E(
            ctxPedido?.contratoId === contratoId && ctxPedido?.estadoMacro === "EN_RUTA",
            "HUD del mensajero activado en estado inicial [EN_RUTA].",
            `Estado inicial inesperado en HUD: ${ctxPedido?.estadoMacro}`
        );
        badgePasos.textContent = "3 / 7";

        // -----------------------------------------------------------------
        // PASO 3: Avance EN_RUTA -> RECOGIENDO (Geocerca <= 80m + Notif Remitente)
        // -----------------------------------------------------------------
        fijarGpsSimuladoMensajero(winMensajero, COORDS_ORIGEN);
        await winMensajero.avanzarEstadoPedidoHUD("RECOGIENDO");

        const ctxRecogiendo = await winMensajero.obtenerContextoPedidoActivo();
        assertE2E(
            ctxRecogiendo?.estadoMacro === "RECOGIENDO",
            "Estado HUD avanzado a [RECOGIENDO] dentro de geocerca <= 80 m.",
            "No se pudo avanzar a RECOGIENDO."
        );

        const transitoRecogiendo = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertE2E(
            transitoRecogiendo?.presenciaMensajero?.etapa === "RECOGIENDO",
            "Presencia RECOGIENDO sincronizada en /transito_pedidos (HTTP 200).",
            "No se registró presenciaMensajero RECOGIENDO en Firebase."
        );

        const bannerRemitente = await esperarCondicion(() => {
            const el = winCliente.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.includes(contratoId) ? el.textContent : null;
        }, 12000);
        assertE2E(
            Boolean(bannerRemitente),
            "PWA Cliente recibió notificación en vivo para el REMITENTE.",
            "PWA Cliente no mostró el banner de presencia al remitente."
        );
        badgePasos.textContent = "4 / 7";

        // -----------------------------------------------------------------
        // PASO 4: Avance RECOGIENDO -> TRASLADANDOSE
        // -----------------------------------------------------------------
        await winMensajero.avanzarEstadoPedidoHUD("TRASLADANDOSE");
        const ctxTraslado = await winMensajero.obtenerContextoPedidoActivo();
        assertE2E(
            ctxTraslado?.estadoMacro === "TRASLADANDOSE" && ctxTraslado?.paradaRecogida?.estado === "FINALIZADO",
            "Estado avanzado a [TRASLADANDOSE] con parada -INICIO cerrada.",
            "Fallo en transición a TRASLADANDOSE."
        );
        badgePasos.textContent = "5 / 7";

        // -----------------------------------------------------------------
        // PASO 5: Avance TRASLADANDOSE -> LLEGANDO (Geocerca <= 80m + Notif Destinatario)
        // -----------------------------------------------------------------
        const bannerAnterior = winCliente.document.getElementById("banner-presencia-mensajero-pwa");
        if (bannerAnterior) bannerAnterior.remove();

        // Navegar a vista-recibir y cargar el contrato en la Estación Receptora real de pwa-cliente
        winCliente.__MACONDO_CLIENTE__.navegarVista("vista-recibir");
        const inputReceptor = winCliente.document.getElementById("id-contrato-buscar");
        if (inputReceptor) inputReceptor.value = contratoId;
        await winCliente.__MACONDO_CLIENTE__.buscarContratoEntrante(contratoId);

        const receptorCargado = winCliente.document.getElementById("txt-id-activo")?.textContent?.trim();
        assertE2E(
            receptorCargado === contratoId,
            `Estación Receptora de PWA Cliente comprometida con ${contratoId}.`,
            `No se cargó ${contratoId} en la Estación Receptora (leído: ${receptorCargado}).`
        );

        fijarGpsSimuladoMensajero(winMensajero, COORDS_DESTINO);
        await winMensajero.avanzarEstadoPedidoHUD("LLEGANDO");

        const ctxLlegando = await winMensajero.obtenerContextoPedidoActivo();
        assertE2E(
            ctxLlegando?.estadoMacro === "LLEGANDO",
            "Estado HUD avanzado a [LLEGANDO] dentro de geocerca <= 80 m en destino.",
            "No se pudo avanzar a LLEGANDO."
        );

        const bannerDestinatario = await esperarCondicion(() => {
            const el = winCliente.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.toLowerCase().includes("llave token") ? el.textContent : null;
        }, 12000);
        assertE2E(
            Boolean(bannerDestinatario),
            "PWA Cliente recibió notificación en vivo de arribo para el DESTINATARIO.",
            "PWA Cliente no mostró el aviso de llegada al destinatario."
        );
        badgePasos.textContent = "6 / 7";

        // -----------------------------------------------------------------
        // PASO 6: FINALIZAR_PEDIDO (Foto SHA-256 + Token PGP + Purga Total)
        // -----------------------------------------------------------------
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

        await esperar(800);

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
            `Contrato archivado en /finalizados_pedidos con Token y SHA-256 (${archivadoFinal.testigoOpticoEntrega.hashSha256.slice(0, 18)}...).`,
            "El registro archivado en /finalizados_pedidos está incompleto."
        );
        assertE2E(
            ctxPostCierre === null,
            "Consola e IndexedDB del mensajero limpios (0 paradas fantasma).",
            "Persisten paradas activas en la consola del mensajero tras finalizar."
        );
        badgePasos.textContent = "7 / 7";

        badgeEstado.textContent = "[TEST_E2E_APROBADO ✅]";
        badgeEstado.style.color = "var(--green)";
        logE2E("🎉 TODOS LOS PASOS DEL FLUJO DUAL PWA APROBADOS EXITOSAMENTE.", "ok");
    } catch (err) {
        badgeEstado.textContent = "[TEST_E2E_FALLIDO ❌]";
        badgeEstado.style.color = "var(--red)";
        logE2E(`❌ FALLO DE ASERCIÓN: ${err.message}`, "err");
        console.error(err);
    } finally {
        logE2E(`Ejecutando limpieza integral de entorno (${claveFirebase})...`, "warn");
        await limpiarEntornoE2E(winCliente, winMensajero, claveFirebase);
        logE2E("🧹 Limpieza post-test completada (Firebase + IndexedDB + LocalStorage).", "info");
        btnEjecutar.disabled = false;
    }
}

btnEjecutar.addEventListener("click", ejecutarSuiteE2E);