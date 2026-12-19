/**
 * PROTOCOLO MACONDO - SUITE E2E WEBTORRENT + CHAT P2P WEBRTC
 * Ruta: pwa-gremio-mensajeria/tests/test-p2p-webtorrent-flujo.js
 *
 * Valida en 8 pasos sobre ambas PWAs reales:
 *  1. Hidratación de MacondoP2PEvidencia y MacondoP2PChatUI.
 *  2. Compresión, hash SHA-256 y siembra WebTorrent (o fallback SOLO_HASH_LOCAL).
 *  3. Contrato de retorno de descargarYVerificarEvidenciaMagnet().
 *  4. Señalización WebRTC SDP Offer/Answer (en Sandbox RTDB en memoria).
 *  5. Cola de mensajes bufferedLocal antes de open y drenaje automático en P2P.
 *  6. Chat bidireccional en vivo + adjunto de evidencia fotográfica por DataChannel.
 *  7. Deduplicación en localStorage y renderizado de UI compartida (#chat-p2p-activo).
 *  8. Cierre limpio del canal y DELETE de /webrtc_sig sin fugas.
 */

const logEl = document.getElementById("log-p2p");
const badgeEstado = document.getElementById("estado-p2p-test");
const badgePasos = document.getElementById("contador-pasos-p2p");
const btnEjecutar = document.getElementById("btn-ejecutar-test-p2p");

const TOTAL_PASOS = 8;

function logP2P(mensaje, tipo = "info") {
    const div = document.createElement("div");
    div.className = `log-item log-${tipo}`;
    div.textContent = `[${new Date().toLocaleTimeString("es-CO")}] ${mensaje}`;
    logEl.appendChild(div);
    logEl.scrollTop = logEl.scrollHeight;
}

function assertP2P(condicion, okMsg, errMsg) {
    if (condicion) {
        logP2P(`✅ ${okMsg}`, "ok");
    } else {
        logP2P(`❌ ${errMsg}`, "err");
        throw new Error(errMsg);
    }
}

async function esperarCondicion(fn, timeoutMs = 12000, intervaloMs = 120) {
    const inicio = Date.now();
    while (Date.now() - inicio < timeoutMs) {
        try {
            const res = await fn();
            if (res) return res;
        } catch {
            // continuar esperando
        }
        await new Promise((r) => setTimeout(r, intervaloMs));
    }
    return null;
}

function crearFotoSintetica(nombre = "evidencia_p2p_test.jpg") {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b1f18";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#39ff14";
    ctx.font = "bold 26px monospace";
    ctx.fillText("MACONDO P2P TEST", 170, 220);
    ctx.fillStyle = "#ffb300";
    ctx.font = "18px monospace";
    ctx.fillText(`TS: ${Date.now()}`, 210, 260);

    return new Promise((resolve) => {
        canvas.toBlob(
            (blob) => resolve(new File([blob], nombre, { type: "image/jpeg" })),
            "image/jpeg",
            0.85
        );
    });
}

/**
 * Intercepta únicamente las rutas /webrtc_sig/* de ambos iframes para probar
 * señalización SDP real (PUT offer, PUT answer, GET y DELETE) sin ensuciar Firebase.
 */
function instalarSandboxSenalizacion(winMensajero, winCliente, claveContrato) {
    const storeSenal = { offer: null, answer: null };
    const eventos = [];
    const originales = [];

    const crearWrapper = (win, etiqueta) => {
        const origFetch = win.fetch.bind(win);
        originales.push({ win, origFetch });

        win.fetch = async (input, init = {}) => {
            const url = typeof input === "string" ? input : input?.url || "";
            const method = (init.method || "GET").toUpperCase();

            if (url.includes(`/transito_pedidos/${claveContrato}/webrtc_sig`)) {
                eventos.push({ actor: etiqueta, method, url });

                if (method === "PUT" && url.endsWith("/offer.json")) {
                    storeSenal.offer = JSON.parse(init.body || "null");
                    return new Response(JSON.stringify(storeSenal.offer), { status: 200 });
                }
                if (method === "PUT" && url.endsWith("/answer.json")) {
                    storeSenal.answer = JSON.parse(init.body || "null");
                    return new Response(JSON.stringify(storeSenal.answer), { status: 200 });
                }
                if (method === "GET" && url.endsWith("/offer.json")) {
                    return new Response(JSON.stringify(storeSenal.offer), { status: 200 });
                }
                if (method === "GET" && url.endsWith("/answer.json")) {
                    return new Response(JSON.stringify(storeSenal.answer), { status: 200 });
                }
                if (method === "DELETE" && url.endsWith("/webrtc_sig.json")) {
                    storeSenal.offer = null;
                    storeSenal.answer = null;
                    return new Response("null", { status: 200 });
                }
            }
            return origFetch(input, init);
        };
    };

    crearWrapper(winMensajero, "MENSAJERO");
    crearWrapper(winCliente, "CLIENTE");

    return {
        storeSenal,
        eventos,
        restaurar() {
            originales.forEach(({ win, origFetch }) => {
                win.fetch = origFetch;
            });
        }
    };
}

async function ejecutarSuiteP2P() {
    logEl.innerHTML = "";
    btnEjecutar.disabled = true;
    badgeEstado.textContent = "[EJECUTANDO...]";
    badgeEstado.style.color = "var(--amber)";
    badgePasos.textContent = `0 / ${TOTAL_PASOS}`;

    const sufijo = Math.random().toString(36).substring(2, 6).toUpperCase();
    const contratoId = `#SOL-P2P-${sufijo}`;
    const claveContrato = `_SOL-P2P-${sufijo}`;
    const historialKey = `MACONDO_CHAT_${claveContrato}`;

    const winMensajero = document.getElementById("frame-p2p-mensajero")?.contentWindow;
    const winCliente = document.getElementById("frame-p2p-cliente")?.contentWindow;

    let sandboxSig = null;
    let canalMensajero = null;
    let canalCliente = null;

    try {
        // -----------------------------------------------------------------
        // PASO 1: Hidratación de módulos P2P y UI en ambas PWAs
        // -----------------------------------------------------------------
        const listos = await esperarCondicion(
            () =>
                Boolean(
                    winMensajero?.MacondoP2PEvidencia?.iniciarCanalChatP2P &&
                    winCliente?.MacondoP2PEvidencia?.iniciarCanalChatP2P &&
                    winCliente?.MacondoP2PChatUI?.montarChatP2P
                ),
            15000
        );
        assertP2P(
            Boolean(listos),
            "Módulos MacondoP2PEvidencia y MacondoP2PChatUI hidratados en ambas PWAs.",
            "Falta cargar shared/p2p-evidencia-canal.js o shared/p2p-chat-ui.js en alguna PWA."
        );
        badgePasos.textContent = `1 / ${TOTAL_PASOS}`;

        sandboxSig = instalarSandboxSenalizacion(winMensajero, winCliente, claveContrato);

        // -----------------------------------------------------------------
        // PASO 2: Sello SHA-256 + Siembra WebTorrent (o fallback local)
        // -----------------------------------------------------------------
        const fotoFile = await crearFotoSintetica(`recogida_${sufijo}.jpg`);
        const evidencia = await winMensajero.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(
            fotoFile,
            { contratoId, etapa: "RECOGIENDO" },
            3500
        );
        assertP2P(
            evidencia?.ok === true && /^[a-f0-9]{64}$/.test(evidencia.sha256 || ""),
            `Evidencia sellada -> modo=${evidencia.modo} | SHA-256=${evidencia.sha256.slice(0, 16)}... | ${evidencia.tamanoBytes} bytes`,
            `Sello fotográfico inválido: ${JSON.stringify(evidencia)}`
        );
        badgePasos.textContent = `2 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 3: Contrato de retorno de descargarYVerificarEvidenciaMagnet
        // -----------------------------------------------------------------
        const resSinMagnet = await winCliente.MacondoP2PEvidencia.descargarYVerificarEvidenciaMagnet(
            "",
            evidencia.sha256,
            1500
        );
        assertP2P(
            resSinMagnet && typeof resSinMagnet === "object" && resSinMagnet.ok === false,
            `descargarYVerificarEvidenciaMagnet() retorna objeto controlado (${resSinMagnet.motivo}).`,
            "descargarYVerificarEvidenciaMagnet() no devolvió el objeto esperado."
        );
        badgePasos.textContent = `3 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 4: Inicialización WebRTC SDP Offer/Answer + Cola Previa
        // -----------------------------------------------------------------
        const recibidosMensajero = [];
        const recibidosCliente = [];
        const estadosMensajero = [];
        const estadosCliente = [];

        canalMensajero = await winMensajero.MacondoP2PEvidencia.iniciarCanalChatP2P({
            contratoId,
            rolEnPedido: "MENSAJERO",
            onMensajeRecibido: (m) => recibidosMensajero.push(m),
            onEstadoCambio: (e) => estadosMensajero.push(e)
        });

        // Enviar mensaje ANTES de que el cliente se conecte (debe ir a colaPendienteP2P)
        const envioEnCola = canalMensajero.enviarTexto("Estoy saliendo hacia el punto de recogida.");
        assertP2P(
            envioEnCola?.ok === true && envioEnCola.bufferedLocal === true,
            "Mensaje previo a conexión guardado en cola local (bufferedLocal=true).",
            "No se encoló el mensaje enviado antes de abrir el DataChannel."
        );

        canalCliente = await winCliente.MacondoP2PEvidencia.iniciarCanalChatP2P({
            contratoId,
            rolEnPedido: "CLIENTE",
            onMensajeRecibido: (m) => recibidosCliente.push(m),
            onEstadoCambio: (e) => estadosCliente.push(e)
        });

        const estaAbierto = (canal, estados) => {
            if (typeof canal?.estaConectado === "function") {
                return canal.estaConectado();
            }
            return estados.includes("P2P_CONECTADO");
        };

        const conectados = await esperarCondicion(
            () => estaAbierto(canalMensajero, estadosMensajero) && estaAbierto(canalCliente, estadosCliente),
            12000
        );
        assertP2P(
            Boolean(conectados) && Boolean(sandboxSig.storeSenal.offer) && Boolean(sandboxSig.storeSenal.answer),
            "Túnel WebRTC DataChannel conectado (P2P_CONECTADO) tras handshake SDP Offer/Answer.",
            `No se estableció conexión P2P. Estados Msj=[${estadosMensajero}] Cli=[${estadosCliente}] | offer=${Boolean(sandboxSig.storeSenal.offer)} answer=${Boolean(sandboxSig.storeSenal.answer)}`
        );
        badgePasos.textContent = `4 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 5: Verificar drenaje automático de colaPendienteP2P
        // -----------------------------------------------------------------
        const llegoCola = await esperarCondicion(
            () => recibidosCliente.some((m) => m.id === envioEnCola.mensaje.id),
            5000
        );
        assertP2P(
            Boolean(llegoCola),
            "Cola local drenada automáticamente al abrir DataChannel: cliente recibió el mensaje inicial.",
            "El mensaje encolado antes de P2P_CONECTADO nunca llegó al cliente."
        );
        badgePasos.textContent = `5 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 6: Mensajería bidireccional en vivo + adjunto de evidencia
        // -----------------------------------------------------------------
        const msgCli = canalCliente.enviarTexto("Perfecto, te espero en portería.");
        const msgMsjEv = canalMensajero.enviarTexto("Foto de recogida sellada.", evidencia);

        const ambosRecibidos = await esperarCondicion(
            () =>
                recibidosMensajero.some((m) => m.id === msgCli.mensaje.id) &&
                recibidosCliente.some(
                    (m) => m.id === msgMsjEv.mensaje.id && m.evidencia?.sha256 === evidencia.sha256
                ),
            6000
        );
        assertP2P(
            Boolean(ambosRecibidos),
            "Intercambio bidireccional en vivo confirmado (texto + metadata SHA-256 de evidencia).",
            "Falló la entrega bidireccional de mensajes o adjunto de evidencia por DataChannel."
        );
        badgePasos.textContent = `6 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 7: Deduplicación local + montaje de UI en PWA Cliente
        // -----------------------------------------------------------------
        const historial = canalCliente.obtenerHistorialLocal();
        const idsUnicos = new Set(historial.map((m) => m.id));
        assertP2P(
            historial.length === idsUnicos.size && historial.length >= 3,
            `Historial local íntegro y sin duplicados (${historial.length} mensajes únicos en ${historialKey}).`,
            `Se detectaron duplicados o pérdida en historial local: ${historial.length} vs ${idsUnicos.size} únicos.`
        );

        let hostUi = winCliente.document.getElementById("chat-p2p-activo");
        if (!hostUi) {
            hostUi = winCliente.document.createElement("div");
            hostUi.id = "chat-p2p-activo";
            winCliente.document.body.appendChild(hostUi);
        }
        await winCliente.MacondoP2PChatUI.montarChatP2P({
            contenedorId: "chat-p2p-activo",
            contratoId,
            rolEnPedido: "CLIENTE"
        });
        assertP2P(
            Boolean(hostUi.querySelector(".mcp2p-chat")),
            "Interfaz MacondoP2PChatUI montada correctamente en #chat-p2p-activo.",
            "No se renderizó .mcp2p-chat dentro de #chat-p2p-activo."
        );
        badgePasos.textContent = `7 / ${TOTAL_PASOS}`;

        // -----------------------------------------------------------------
        // PASO 8: Cierre limpio y DELETE de /webrtc_sig
        // -----------------------------------------------------------------
        winCliente.MacondoP2PChatUI.desmontarChatP2P(contratoId);
        canalMensajero.cerrar(true);
        canalCliente = null;
        canalMensajero = null;

        const huboDelete = await esperarCondicion(
            () => sandboxSig.eventos.some((e) => e.method === "DELETE"),
            3000
        );
        assertP2P(
            Boolean(huboDelete) && sandboxSig.storeSenal.offer === null && sandboxSig.storeSenal.answer === null,
            "Cierre limpio ejecutado: túnel cerrado y /webrtc_sig purgado (DELETE).",
            "No se ejecutó la limpieza DELETE de /webrtc_sig al desmontar el chat."
        );
        badgePasos.textContent = `8 / ${TOTAL_PASOS}`;

        badgeEstado.textContent = "[P2P_VERIFICADO ✅]";
        badgeEstado.style.color = "var(--green)";
        logP2P("🎉 SUITE WEBTORRENT + CHAT P2P APROBADA AL 100% (8/8).", "ok");
    } catch (err) {
        badgeEstado.textContent = "[FALLÓ ❌]";
        badgeEstado.style.color = "var(--red)";
        logP2P(`💥 Error en suite P2P: ${err.message}`, "err");
        console.error(err);
    } finally {
        try { canalMensajero?.cerrar(false); } catch { /* ignorar */ }
        try { canalCliente?.cerrar(false); } catch { /* ignorar */ }
        sandboxSig?.restaurar();
        localStorage.removeItem(historialKey);
        btnEjecutar.disabled = false;
        logP2P("🧹 Recursos WebRTC, interceptor y claves temporales restaurados.", "info");
    }
}

btnEjecutar.addEventListener("click", ejecutarSuiteP2P);