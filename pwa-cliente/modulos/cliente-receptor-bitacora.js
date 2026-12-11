/**
 * PROTOCOLO MACONDO SOLAR - ESTACIÓN DE RECEPCIÓN Y BITÁCORA UNIFICADA
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-receptor-bitacora.js
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerEnviosLocales,
    guardarPedidoEnPool,
    notificarRecepcionEnFirebase,
    consultarContratoEnFirebase
} from "./cliente-persistencia.js";
import {
    generarTokenDeterminista,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppDestinatario
} from "./cliente-tarifas-gps.js";
import { escaparHTML, setTextoSeguro } from "./cliente-dom-utils.js";

export function procesarEnlaceEntranteDestinatario(navegarFn) {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get("track");
    const dataRaw = params.get("data");

    if (dataRaw) {
        try {
            const pedidoEntrante = JSON.parse(decodeURIComponent(dataRaw));
            if (pedidoEntrante && typeof pedidoEntrante === "object" && typeof pedidoEntrante.id === "string") {
                console.log("📥 [DESTINATARIO_LINK]: Paquete entrante importado desde URL ->", pedidoEntrante.id);
                guardarPedidoEnPool(pedidoEntrante, false);
                renderizarMisEnviosUI(navegarFn);
            }
        } catch (e) {
            console.warn("⚠️ [DESTINATARIO_LINK]: No se pudo decodificar el paquete entrante:", e);
        }
    }

    if (trackId) {
        console.log("🔎 [DESTINATARIO_LINK]: Abriendo rastreo automático para ->", trackId);
        if (typeof navegarFn === "function") navegarFn("vista-recibir");
        const inputBuscar = document.getElementById("id-contrato-buscar");
        if (inputBuscar) inputBuscar.value = trackId;
        buscarContratoEntrante(trackId);
    }
}

export function renderizarChipsRapidosReceptor() {
    const contenedor = document.getElementById("chips-envios-recientes-receptor");
    if (!contenedor) return;

    const envios = obtenerEnviosLocales();
    contenedor.innerHTML = envios
        .slice(0, 4)
        .map((env) => {
            const idSeguro = escaparHTML(env.id);
            const cargaSegura = escaparHTML(env.carga);
            return `
                <button type="button" class="btn-pill-accion" data-contrato-id="${idSeguro}">
                    📦 ${idSeguro} · ${cargaSegura}
                </button>`;
        })
        .join("");

    contenedor.querySelectorAll("[data-contrato-id]").forEach((btn) => {
        btn.addEventListener("click", () => cargarContratoEnReceptor(btn.getAttribute("data-contrato-id")));
    });
}

export function cargarContratoEnReceptor(idContrato) {
    const input = document.getElementById("id-contrato-buscar");
    if (input) input.value = idContrato;
    buscarContratoEntrante(idContrato);
}

export async function buscarContratoEntrante(idOpcional = null) {
    const rawInput =
        (typeof idOpcional === "string" ? idOpcional : null) ||
        document.getElementById("id-contrato-buscar")?.value.trim() ||
        "";
    if (!rawInput) {
        alert("📬 Ingresa un código de contrato válido (ej. #SOL-4821).");
        return;
    }

    const idNormalizado = rawInput.startsWith("#") ? rawInput.toUpperCase() : `#${rawInput.toUpperCase()}`;
    const localMatch = obtenerEnviosLocales().find((e) => e.id.toUpperCase() === idNormalizado) || null;
    const remotoMatch = await consultarContratoEnFirebase(idNormalizado);

    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id: idNormalizado } : localMatch;

    if (encontrado) {
        await guardarPedidoEnPool(encontrado, false);
    }

    console.log(
        `🔑 [RECEPTOR_LOOKUP]: Consultando contrato ${idNormalizado} ->`,
        remotoMatch ? `Sincronizado desde Firebase (${remotoMatch._nodoOrigen})` : localMatch ? "Hallado en local" : "Modo verificación nodal"
    );

    const panelEntrega = document.getElementById("panel-estado-entrega");
    const btnConfirmar = document.getElementById("btn-confirmar-recepcion-fisica");

    estadoCliente.contratoEnRecepcionId = idNormalizado;

    if (encontrado) {
        const estadoActual = encontrado.estadoOperativo || encontrado.estado || "EN_CUSTODIA";
        const esEntregado = estadoActual === "ENTREGADO" || encontrado._nodoOrigen === "finalizados_pedidos";
        const total = encontrado.liquidacion?.cobro_total_cliente_cop || 0;
        const textoPago =
            encontrado.metodoPago === "EFECTIVO_DESTINO" || encontrado.origenTipo === "NEGOCIO_ALIADO"
                ? `$${total.toLocaleString("es-CO")} COP (Pagar al recibir)`
                : `$0 COP (Saldado en origen / Transferencia)`;

        const dirDestino = encontrado.direccion || encontrado.destino || "Punto de entrega registrado";
        const nomRemitente = encontrado.remitente || "Nodo Remitente";
        const puntoOrigen = encontrado.puntoRecogida || "Origen registrado";
        const nomDestinatario = encontrado.destinatario || "Destinatario";

        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", esEntregado ? "ENTREGADO_Y_LIBERADO" : estadoActual);
        setTextoSeguro("rec-origen-texto", `${nomRemitente} (${puntoOrigen})`);
        setTextoSeguro("rec-destino-texto", `${dirDestino} (${nomDestinatario})`);
        setTextoSeguro("rec-carga-texto", encontrado.carga || "Paquete bajo custodia");
        setTextoSeguro("rec-recaudo-texto", textoPago);
        setTextoSeguro("token-display", encontrado.tokenCierre || generarTokenDeterminista(idNormalizado));

        if (btnConfirmar) {
            btnConfirmar.disabled = esEntregado;
            btnConfirmar.textContent = esEntregado
                ? "✅ Entrega Física Ya Confirmada"
                : "✅ Confirmar Pedido Recibido en Mano";
        }
    } else {
        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", "CUSTODIO_EN_RUTA (Verificación Nodal)");
        setTextoSeguro("rec-origen-texto", "Nodo Remitente / Comercio Macondo");
        setTextoSeguro("rec-destino-texto", "Tu punto de entrega registrado");
        setTextoSeguro("rec-carga-texto", "Pedido bajo custodia");
        setTextoSeguro("rec-recaudo-texto", "Verificar acuerdo con origen");
        setTextoSeguro("token-display", generarTokenDeterminista(idNormalizado));

        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.textContent = "✅ Confirmar Pedido Recibido en Mano";
        }
    }

    if (panelEntrega) {
        panelEntrega.style.display = "block";
        panelEntrega.scrollIntoView({ behavior: "smooth" });
    }
}

export async function confirmarRecepcionDestinatario(navegarFn) {
    const id = estadoCliente.contratoEnRecepcionId;
    if (!id) return;

    console.log(`✅ [RECEPTOR_CIERRE]: Confirmando entrega física para ${id}...`);
    const envios = obtenerEnviosLocales();
    const encontrado = envios.find((e) => e.id.toUpperCase() === id.toUpperCase());
    const fechaEntrega = new Date().toISOString();

    if (encontrado) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
        encontrado.fechaEntrega = fechaEntrega;
        await guardarPedidoEnPool(encontrado, false);
    }

    await notificarRecepcionEnFirebase(id, fechaEntrega);
    renderizarMisEnviosUI(navegarFn);
    await buscarContratoEntrante(id);
    alert(`✅ Recepción confirmada para ${id}. El contrato ha sido cerrado con éxito.`);
}

export function renderizarMisEnviosUI(navegarFn) {
    const contenedor = document.getElementById("lista-mis-envios");
    const envios = obtenerEnviosLocales();

    setTextoSeguro("badge-contador-envios", envios.length);

    const totalAporteRed = envios.reduce((acc, item) => acc + (item.liquidacion?.tarifa_servicio_cop ?? 500), 0);
    const totalAhorro = envios.reduce((acc, item) => acc + (item.ahorroEstimadoCop || 0), 0);

    setTextoSeguro("stat-total-envios", envios.length);
    setTextoSeguro("stat-aporte-comunidad", `$${totalAporteRed.toLocaleString("es-CO")}`);
    setTextoSeguro("stat-ahorro-total", `$${totalAhorro.toLocaleString("es-CO")}`);

    if (!contenedor) return;

    if (envios.length === 0) {
        contenedor.innerHTML = `
            <div class="envio-item-card" style="text-align:center; padding: 24px;">
                <p class="texto-suave">Aún no tienes envíos ni domicilios registrados en este dispositivo.</p>
                <button type="button" class="btn-solar btn-solar-primario" style="max-width:260px; margin-top:12px;" onclick="navegarVista('vista-solicitar')">
                    🚲 Solicitar mi primer mensajero
                </button>
            </div>`;
        return;
    }

    contenedor.innerHTML = envios
        .map((env) => {
            const esEntregado = env.estado === "ENTREGADO" || env.estadoOperativo === "ENTREGADO";
            const total = env.liquidacion?.cobro_total_cliente_cop || 0;
            const honorario = env.liquidacion?.honorario_mensajero_cop || 0;
            const tarifaRed = env.liquidacion?.tarifa_servicio_cop ?? 500;
            const urlWaMensajero = escaparHTML(construirUrlWhatsAppMensajero(env));
            const urlWaDestinatario = escaparHTML(construirUrlWhatsAppDestinatario(env));

            const idSeguro = escaparHTML(env.id);
            const cargaSegura = escaparHTML(env.carga);
            const estadoSeguro = escaparHTML(env.estadoOperativo || env.estado);
            const origenSeguro = escaparHTML(env.puntoRecogida);
            const remitenteSeguro = escaparHTML(env.remitente);
            const direccionSegura = escaparHTML(env.direccion || env.destino);
            const destinatarioSeguro = escaparHTML(env.destinatario);
            const tokenSeguro = escaparHTML(env.tokenCierre || generarTokenDeterminista(env.id));

            return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${idSeguro} · ${cargaSegura}</strong>
                    <span class="envio-estado-pill ${esEntregado ? "entregado" : ""}">${estadoSeguro}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${origenSeguro} (${remitenteSeguro})</div>
                    <div>🏁 <strong>Destino:</strong> ${direccionSegura} (${destinatarioSeguro})</div>
                    <div>💵 <strong>Total:</strong> $${total.toLocaleString("es-CO")} COP (Mensajero: $${honorario.toLocaleString("es-CO")} + $${tarifaRed.toLocaleString("es-CO")} Red)</div>
                    <div>🔑 <strong>Llave Token:</strong> <code style="color:var(--chlorophyll);">${tokenSeguro}</code></div>
                </div>
                <div class="envio-acciones-mini">
                    <a href="${urlWaMensajero}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📲 Orden Mensajero
                    </a>
                    <a href="${urlWaDestinatario}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📬 Link Destinatario
                    </a>
                    <button type="button" class="btn-pill-accion" data-abrir-receptor="${idSeguro}">
                        🔑 Abrir en Receptor
                    </button>
                </div>
            </div>`;
        })
        .join("");

    contenedor.querySelectorAll("[data-abrir-receptor]").forEach((btn) => {
        btn.addEventListener("click", () =>
            abrirEnEstacionRecepcion(btn.getAttribute("data-abrir-receptor"), navegarFn)
        );
    });
}

export function abrirEnEstacionRecepcion(idEnvio, navegarFn) {
    if (typeof navegarFn === "function") navegarFn("vista-recibir");
    cargarContratoEnReceptor(idEnvio);
}