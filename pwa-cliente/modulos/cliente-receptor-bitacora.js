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
import {
    obtenerCarnePGPLocal,
    actualizarEstadoReceptorPGP,
    aplicarModoRolCliente
} from "./cliente-rol-guard.js";

/**
 * Evalúa si el mensajero ya llegó al destino para habilitar la confirmación física.
 */
export function evaluarLlegadaMensajeroDestino(contrato) {
    if (!contrato || typeof contrato !== "object") {
        return {
            puedeConfirmar: false,
            yaEntregado: false,
            estadoLegible: "SIN_SINCRONIZAR (Esperando conexión con la red)",
            tituloAviso: "No se ha verificado la llegada del mensajero",
            detalleAviso:
                "Aún no recibimos señal de llegada del mensajero en el destino. Consulta nuevamente cuando esté en tu puerta."
        };
    }

    const nodo = String(contrato._nodoOrigen || "").toLowerCase();
    const estadoOp = String(contrato.estadoOperativo || contrato.estado || "").toUpperCase();
    const etapaPresencia = String(contrato.presenciaMensajero?.etapa || "").toUpperCase();

    const yaEntregado =
        nodo === "finalizados_pedidos" ||
        ["ENTREGADO", "FINALIZADO", "FINALIZADA"].includes(estadoOp) ||
        Boolean(contrato.confirmadoPorDestinatario);

    if (yaEntregado) {
        return {
            puedeConfirmar: false,
            yaEntregado: true,
            estadoLegible: "ENTREGADO_Y_LIBERADO ✅",
            tituloAviso: "Entrega física completada",
            detalleAviso: "Este envío ya fue entregado y cerrado en el sistema."
        };
    }

    const mensajeroEnDestino =
        etapaPresencia === "LLEGANDO" ||
        ["LLEGANDO", "EN_DESTINO"].includes(estadoOp);

    if (mensajeroEnDestino) {
        return {
            puedeConfirmar: true,
            yaEntregado: false,
            estadoLegible: "MENSAJERO_EN_DESTINO · LLEGANDO 📍",
            tituloAviso: "🔔 ¡El mensajero ya llegó a tu destino!",
            detalleAviso:
                "Verifica tu paquete, muéstrale tu Llave Token y pulsa el botón inferior para confirmar la recepción."
        };
    }

    if (nodo === "pool_pedidos" || estadoOp === "POOL_DISPONIBLE") {
        return {
            puedeConfirmar: false,
            yaEntregado: false,
            estadoLegible: "EN_POOL · ESPERANDO_MENSAJERO",
            tituloAviso: "⏳ El envío aún no ha sido recogido",
            detalleAviso:
                "El pedido sigue esperando asignación de mensajero. No puedes confirmar recepción hasta que el mensajero llegue a tu destino."
        };
    }

    if (etapaPresencia === "RECOGIENDO" || estadoOp === "RECOGIENDO") {
        return {
            puedeConfirmar: false,
            yaEntregado: false,
            estadoLegible: "MENSAJERO_EN_PUNTO_DE_RECOGIDA 📦",
            tituloAviso: "⏳ El mensajero está recogiendo el paquete en origen",
            detalleAviso:
                "Aún falta el traslado hasta tu dirección. El botón se habilitará cuando el mensajero marque su llegada al destino."
        };
    }

    return {
        puedeConfirmar: false,
        yaEntregado: false,
        estadoLegible: "EN_TRÁNSITO_HACIA_DESTINO 🛵",
        tituloAviso: "⏳ El mensajero viene en camino (aún no llega al destino)",
        detalleAviso:
            "Por seguridad, no puedes reportar que ya recibiste el paquete hasta que el mensajero llegue a tu dirección."
    };
}

function aplicarEstadoBloqueoRecepcionUI(evaluacion) {
    const btnConfirmar = document.getElementById("btn-confirmar-recepcion-fisica");
    const boxAviso = document.getElementById("aviso-restriccion-llegada-mensajero");
    const tituloAviso = document.getElementById("aviso-llegada-titulo");
    const detalleAviso = document.getElementById("aviso-llegada-detalle");

    if (tituloAviso) tituloAviso.textContent = evaluacion.tituloAviso;
    if (detalleAviso) detalleAviso.textContent = evaluacion.detalleAviso;

    if (boxAviso) {
        boxAviso.style.borderColor = evaluacion.puedeConfirmar || evaluacion.yaEntregado
            ? "var(--chlorophyll, #39ff14)"
            : "var(--solar-amber, #ffb703)";
    }

    if (btnConfirmar) {
        btnConfirmar.disabled = !evaluacion.puedeConfirmar;
        if (evaluacion.yaEntregado) {
            btnConfirmar.textContent = "✅ Entrega Física Ya Confirmada";
        } else if (evaluacion.puedeConfirmar) {
            btnConfirmar.textContent = "✅ Confirmar Pedido Recibido en Mano";
        } else {
            btnConfirmar.textContent = "⏳ Esperando Llegada del Mensajero";
        }
    }
}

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
        console.log("🔎 [DESTINATARIO_LINK]: Abriendo rastreo automático en modo Destinatario ->", trackId);
        aplicarModoRolCliente("DESTINATARIO", navegarFn);
        const inputBuscar = document.getElementById("id-contrato-buscar");
        if (inputBuscar) inputBuscar.value = trackId;
        buscarContratoEntrante(trackId);
    }
}

export function renderizarChipsRapidosReceptor() {
    actualizarEstadoReceptorPGP();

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
    actualizarEstadoReceptorPGP();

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
    estadoCliente.contratoEnRecepcionId = idNormalizado;

    const evaluacion = evaluarLlegadaMensajeroDestino(encontrado);

    if (encontrado) {
        const total = encontrado.liquidacion?.cobro_total_cliente_cop || 0;
        const textoPago =
            encontrado.metodoPago === "EFECTIVO_DESTINO" || encontrado.origenTipo === "NEGOCIO_ALIADO"
                ? `$${total.toLocaleString("es-CO")} COP (Pagar al recibir)`
                : `$0 COP (Saldado en origen / Transferencia)`;

        const dirDestino = encontrado.direccion || encontrado.destino || "Punto de entrega registrado";
        const firmaPgpOrigen = encontrado.handshakePgp?.emisor_codigo
            ? ` [PGP: ${encontrado.handshakePgp.emisor_codigo}]`
            : "";
        const nomRemitente = `${encontrado.remitente || "Nodo Remitente"}${firmaPgpOrigen}`;
        const puntoOrigen = encontrado.puntoRecogida || "Origen registrado";
        const nomDestinatario = encontrado.destinatario || "Destinatario";

        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", evaluacion.estadoLegible);
        setTextoSeguro("rec-origen-texto", `${nomRemitente} (${puntoOrigen})`);
        setTextoSeguro("rec-destino-texto", `${dirDestino} (${nomDestinatario})`);
        setTextoSeguro("rec-carga-texto", encontrado.carga || "Paquete bajo custodia");
        setTextoSeguro("rec-recaudo-texto", textoPago);
        setTextoSeguro("token-display", encontrado.tokenCierre || generarTokenDeterminista(idNormalizado));
    } else {
        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", evaluacion.estadoLegible);
        setTextoSeguro("rec-origen-texto", "Nodo Remitente / Comercio Macondo");
        setTextoSeguro("rec-destino-texto", "Tu punto de entrega registrado");
        setTextoSeguro("rec-carga-texto", "Pedido bajo custodia");
        setTextoSeguro("rec-recaudo-texto", "Verificar acuerdo con origen");
        setTextoSeguro("token-display", generarTokenDeterminista(idNormalizado));
    }

    aplicarEstadoBloqueoRecepcionUI(evaluacion);

    if (panelEntrega) {
        panelEntrega.style.display = "block";
        panelEntrega.scrollIntoView({ behavior: "smooth" });
    }
}

export async function confirmarRecepcionDestinatario(navegarFn) {
    const id = estadoCliente.contratoEnRecepcionId;
    if (!id) return;

    // Verificación estricta contra Firebase antes de permitir confirmar entrega
    const remotoActual = await consultarContratoEnFirebase(id);
    const localActual = obtenerEnviosLocales().find((e) => e.id.toUpperCase() === id.toUpperCase()) || null;
    const contratoVigente = remotoActual ? { ...(localActual || {}), ...remotoActual, id } : localActual;

    const evaluacion = evaluarLlegadaMensajeroDestino(contratoVigente);
    if (!evaluacion.puedeConfirmar) {
        aplicarEstadoBloqueoRecepcionUI(evaluacion);
        alert(`⛔ Acción no permitida todavía.\n\n${evaluacion.tituloAviso}: ${evaluacion.detalleAviso}`);
        return;
    }

    const carneReceptor = obtenerCarnePGPLocal();
    console.log(
        `✅ [RECEPTOR_CIERRE]: Confirmando entrega física para ${id} (${carneReceptor ? `PGP ${carneReceptor.codigo}` : "Invitado sin Carné"})...`
    );

    const envios = obtenerEnviosLocales();
    const encontrado = envios.find((e) => e.id.toUpperCase() === id.toUpperCase());
    const fechaEntrega = new Date().toISOString();

    let actaCierre = {
        contratoId: id,
        confirmadoPor: carneReceptor ? carneReceptor.codigo : "DESTINATARIO_INVITADO",
        tieneCarnePGP: Boolean(carneReceptor),
        fechaEntrega
    };

    if (carneReceptor && encontrado && window.MacondoIdentidad?.ejecutarHandshakeEntregaPedido) {
        try {
            const resHs = await window.MacondoIdentidad.ejecutarHandshakeEntregaPedido({
                pedido: encontrado,
                fase: "ENTREGA",
                tratoHumano: "CORDIAL",
                resultadoOperativo: "LIMPIO"
            });
            actaCierre = { ...actaCierre, ...resHs.actaHandshake };
        } catch (err) {
            console.warn("⚠️ [RECEPTOR_PGP_HANDSHAKE]:", err);
        }
    }

    if (encontrado) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
        encontrado.fechaEntrega = fechaEntrega;
        encontrado.actaRecepcion = actaCierre;
        await guardarPedidoEnPool(encontrado, false);
    }

    await notificarRecepcionEnFirebase(id, fechaEntrega, actaCierre);
    renderizarMisEnviosUI(navegarFn);
    await buscarContratoEntrante(id);

    const mensaje = carneReceptor
        ? `✅ Recepción confirmada y co-firmada con tu Carné PGP (${carneReceptor.codigo}) para ${id}.`
        : `✅ Recepción confirmada para ${id}. El contrato ha sido cerrado con éxito.`;
    alert(mensaje);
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
                <button type="button" class="btn-solar btn-solar-primario" style="max-width:260px; margin-top:12px;" data-vista="vista-solicitar">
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
    aplicarModoRolCliente("DESTINATARIO", navegarFn);
    cargarContratoEnReceptor(idEnvio);
}