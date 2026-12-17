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

const ETIQUETAS_MOTIVO_SHOPPER = {
    SIN_STOCK: "No hay en stock / Agotado",
    PRECIO_NO_COINCIDE: "El precio no coincide",
    SUSTITUTO_DISPONIBLE: "Producto distinto / Consultar cambio",
    COMERCIO_CERRADO: "Comercio cerrado / Sin atención",
    OTRA_NOVEDAD: "Otra novedad en el punto"
};

const ESTADOS_FINALIZADOS_VALIDOS = new Set(["ENTREGADO", "FINALIZADA", "FINALIZADO"]);

function esContratoYaEntregado(contrato) {
    if (!contrato) return false;
    const est1 = String(contrato.estado || "").toUpperCase();
    const est2 = String(contrato.estadoOperativo || "").toUpperCase();
    return (
        ESTADOS_FINALIZADOS_VALIDOS.has(est1) ||
        ESTADOS_FINALIZADOS_VALIDOS.has(est2) ||
        contrato._nodoOrigen === "finalizados_pedidos"
    );
}

function normalizarCodigoMcn(valor) {
    const limpio = String(valor || "").trim().toUpperCase();
    return limpio.startsWith("MCN-") ? limpio : "";
}

function normalizarListaTareasShopper(contrato) {
    const raw = contrato?.shopper?.tareas ?? contrato?.presenciaMensajero?.shopperChecklist;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") return Object.values(raw);
    return [];
}

function normalizarTextoIdentidad(valor) {
    return String(valor || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
}

function normalizarTelefonoIdentidad(tel) {
    return String(tel || "").replace(/\D/g, "").slice(-10);
}

function extraerHashEvidenciaEntrega(contrato) {
    const testigo = contrato?.testigoOpticoEntrega;
    if (typeof testigo === "string") return testigo;
    return String(testigo?.hashSha256 || "");
}

function obtenerIdentidadLocalCiudadano() {
    const carne = obtenerCarnePGPLocal();
    let perfil = {};
    try {
        perfil = JSON.parse(localStorage.getItem("macondo_cliente_perfil") || "{}");
    } catch {
        perfil = {};
    }

    return {
        codigoPgp: normalizarCodigoMcn(carne?.codigo || carne?.id_firma_nodal),
        telefono: normalizarTelefonoIdentidad(carne?.telefono || perfil?.telefono || ""),
        nombre: normalizarTextoIdentidad(carne?.nombre || perfil?.nombre || "")
    };
}

/**
 * Discrimina si el contrato es un envío saliente del usuario actual,
 * un autoenvío explícito o un paquete entrante donde actúa como destinatario.
 *
 * Regla criptográfica: si el usuario local y el contrato tienen códigos PGP
 * distintos, NUNCA se clasifica como remitente aunque compartan teléfono.
 */
export function clasificarRolUsuarioEnContrato(contrato) {
    if (!contrato || typeof contrato !== "object") {
        return {
            esRemitente: false,
            esDestinatario: true,
            esAutoenvio: false,
            soloLecturaReceptor: false
        };
    }

    const idLocal = obtenerIdentidadLocalCiudadano();

    const pgpEmisor = normalizarCodigoMcn(
        contrato.emisorCodigoMcn ||
        contrato.handshakePgp?.emisor_codigo ||
        contrato.firmaRemitentePgp
    );
    const telEmisor = normalizarTelefonoIdentidad(contrato.telefonoRemitente || contrato.remitenteTel || "");
    const nomEmisor = normalizarTextoIdentidad(contrato.remitente || "");

    const pgpReceptor = normalizarCodigoMcn(
        contrato.destinatarioCodigoMcn ||
        contrato.receptorCodigoMcn
    );
    const telReceptor = normalizarTelefonoIdentidad(contrato.telefonoDestinatario || contrato.destinatarioTel || "");
    const nomReceptor = normalizarTextoIdentidad(contrato.destinatario || "");

    const esPedidoComercioParaMi = contrato.origenTipo === "NEGOCIO_ALIADO";
    const esAutoenvio =
        contrato.esAutoenvio === true ||
        String(contrato.subModalidad || "").toUpperCase() === "AUTOENVIO" ||
        Boolean(pgpEmisor && pgpReceptor && pgpEmisor === pgpReceptor);

    const comparacionPgpEmisorDisponible = Boolean(idLocal.codigoPgp && pgpEmisor);
    const coincidePgpEmisor = comparacionPgpEmisorDisponible && idLocal.codigoPgp === pgpEmisor;
    const coincideTelEmisor =
        !comparacionPgpEmisorDisponible && Boolean(idLocal.telefono && telEmisor && idLocal.telefono === telEmisor);
    const coincideNomEmisor =
        !comparacionPgpEmisorDisponible &&
        !pgpEmisor &&
        !telEmisor &&
        Boolean(idLocal.nombre && nomEmisor && idLocal.nombre === nomEmisor);

    const coincidePgpReceptor = Boolean(idLocal.codigoPgp && pgpReceptor && idLocal.codigoPgp === pgpReceptor);
    const coincideTelReceptor =
        Boolean(idLocal.telefono && telReceptor && idLocal.telefono === telReceptor);
    const coincideNomReceptor = Boolean(
        !pgpReceptor && !telReceptor && idLocal.nombre && nomReceptor && idLocal.nombre === nomReceptor
    );

    const esRemitente = !esPedidoComercioParaMi && (coincidePgpEmisor || coincideTelEmisor || coincideNomEmisor);
    const esDestinatario =
        esPedidoComercioParaMi ||
        esAutoenvio ||
        coincidePgpReceptor ||
        coincideTelReceptor ||
        coincideNomReceptor ||
        !esRemitente;

    // En envíos normales, el remitente queda en solo monitoreo.
    // En autoenvío explícito, puede confirmar recepción física (pero sin emitir reputación WoT).
    const soloLecturaReceptor = esRemitente && !esAutoenvio;

    return { esRemitente, esDestinatario, esAutoenvio, soloLecturaReceptor };
}

function evaluarLlegadaMensajeroDestino(contrato) {
    if (!contrato) {
        return {
            habilitado: false,
            titulo: "Contrato pendiente de sincronización con mensajero",
            detalle: "Aún no se confirma llegada al destino en la red. Podrás confirmar cuando el mensajero arribe."
        };
    }

    const estadoOp = String(contrato.estadoOperativo || contrato.estado || "").toUpperCase();
    const etapaPresencia = String(contrato.presenciaMensajero?.etapa || "").toUpperCase();
    const nodo = String(contrato._nodoOrigen || "");

    if (esContratoYaEntregado(contrato)) {
        return {
            habilitado: false,
            yaEntregado: true,
            titulo: "Entrega física ya completada",
            detalle: "Este contrato ya fue cerrado y certificado."
        };
    }

    if (etapaPresencia === "LLEGANDO" || estadoOp === "LLEGANDO") {
        return {
            habilitado: true,
            titulo: "Mensajero en punto de entrega",
            detalle: "El mensajero reportó su llegada. Verifica tu paquete, dicta la Llave Token y confirma recepción."
        };
    }

    if (
        etapaPresencia === "RECOGIENDO" ||
        etapaPresencia === "SHOPPER_COMPLETO_ORIGEN" ||
        etapaPresencia === "SHOPPER_NOVEDAD_ORIGEN"
    ) {
        return {
            habilitado: false,
            titulo:
                etapaPresencia === "SHOPPER_NOVEDAD_ORIGEN"
                    ? "⚠️ Mensajero en origen con novedad en compra Shopper"
                    : "🛒 Mensajero gestionando encargo en el punto de origen",
            detalle:
                "Revisa abajo el checklist de artículos reportado desde el comercio. Podrás confirmar recepción cuando llegue a tu destino."
        };
    }

    if (nodo === "pool_pedidos" || estadoOp === "POOL_DISPONIBLE" || estadoOp === "PENDIENTE") {
        return {
            habilitado: false,
            titulo: "Pedido en espera de asignación de mensajero",
            detalle: "El envío aún está en el Pool disponible. Podrás confirmar cuando el mensajero llegue a tu dirección."
        };
    }

    return {
        habilitado: false,
        titulo: "Mensajero en tránsito hacia el destino",
        detalle: "Por seguridad, la confirmación permanecerá bloqueada hasta que el mensajero reporte llegada (LLEGANDO)."
    };
}

/**
 * Renderiza en vivo el Checklist Shopper auditado por el mensajero en el punto de origen.
 */
function renderizarDetalleShopperEnReceptor(contrato) {
    let contenedor = document.getElementById("rec-shopper-checklist-live");
    const boxTelemetria = document.querySelector(".telemetria-recepcion-box");
    if (!boxTelemetria) return;

    if (!contenedor) {
        contenedor = document.createElement("div");
        contenedor.id = "rec-shopper-checklist-live";
        contenedor.style.marginTop = "10px";
        boxTelemetria.insertAdjacentElement("afterend", contenedor);
    }

    const tareas = normalizarListaTareasShopper(contrato);
    const esShopper =
        contrato?.subModalidad === "SHOPPER_TAREAS" ||
        Boolean(contrato?.shopper?.habilitado) ||
        tareas.length > 0;

    if (!esShopper && tareas.length === 0) {
        contenedor.innerHTML = "";
        return;
    }

    const total = tareas.length;
    const listos = tareas.filter((t) => (t?.estadoItem || (t?.completada ? "COMPLETADO" : "PENDIENTE")) === "COMPLETADO").length;
    const novedades = tareas.filter((t) => (t?.estadoItem || (t?.novedad ? "NOVEDAD" : "")) === "NOVEDAD").length;

    const badgeEstadoGlobal =
        novedades > 0
            ? `<span style="color: var(--danger-coral); font-weight: bold;">⚠️ ${novedades} novedad(es) en origen (${listos}/${total} listos)</span>`
            : listos === total && total > 0
            ? `<span style="color: var(--chlorophyll); font-weight: bold;">✅ Pedido completo (${listos}/${total} artículos listos)</span>`
            : `<span style="color: var(--solar-amber);">⏳ En verificación en comercio (${listos}/${total})</span>`;

    const filas = tareas
        .map((t, i) => {
            const estadoItem = t?.estadoItem || (t?.novedad ? "NOVEDAD" : t?.completada ? "COMPLETADO" : "PENDIENTE");
            const icono = estadoItem === "COMPLETADO" ? "✅" : estadoItem === "NOVEDAD" ? "⚠️" : "⏳";
            const motivoLegible = ETIQUETAS_MOTIVO_SHOPPER[t?.motivoNovedad] || t?.motivoNovedad || "Novedad reportada";
            const detalle =
                estadoItem === "COMPLETADO"
                    ? "Confirmado en origen"
                    : estadoItem === "NOVEDAD"
                    ? `${motivoLegible}${t?.notaNovedad ? ` — "${t.notaNovedad}"` : ""}`
                    : "Pendiente en comercio";

            return `
                <li style="margin: 6px 0; padding: 6px 8px; border-radius: 6px; background: rgba(255,255,255,0.03); font-size: 0.84rem;">
                    <div>${icono} <strong>${t?.orden || i + 1}. ${escaparHTML(t?.descripcion || `Artículo #${i + 1}`)}</strong></div>
                    <small style="display:block; margin-top:2px; opacity:0.88;">${escaparHTML(detalle)}</small>
                </li>`;
        })
        .join("");

    contenedor.innerHTML = `
        <div class="banner-solarpunk">
            <div class="banner-icono" aria-hidden="true">🛒</div>
            <div class="banner-contenido" style="width:100%;">
                <strong>Checklist Shopper en Punto de Origen</strong>
                <div style="margin-top:2px; font-size:0.82rem;">${badgeEstadoGlobal}</div>
                <ul style="list-style:none; padding:0; margin:6px 0 0;">${filas}</ul>
            </div>
        </div>
    `;
}

export async function procesarEnlaceEntranteDestinatario(navegarFn) {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get("track");
    const dataRaw = params.get("data");

    if (dataRaw) {
        try {
            const pedidoEntrante = JSON.parse(decodeURIComponent(dataRaw));
            if (pedidoEntrante && typeof pedidoEntrante === "object" && typeof pedidoEntrante.id === "string") {
                console.log("📥 [DESTINATARIO_LINK]: Paquete entrante importado desde URL ->", pedidoEntrante.id);
                await guardarPedidoEnPool(pedidoEntrante, false);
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
        await buscarContratoEntrante(trackId);
    }
}

export function renderizarChipsRapidosReceptor() {
    actualizarEstadoReceptorPGP();

    const contenedor = document.getElementById("chips-envios-recientes-receptor");
    if (!contenedor) return;

    const enviosEntrantes = obtenerEnviosLocales().filter(
        (env) => !clasificarRolUsuarioEnContrato(env).soloLecturaReceptor
    );

    if (enviosEntrantes.length === 0) {
        contenedor.innerHTML = `<small class="texto-suave">No tienes paquetes entrantes pendientes. Ingresa arriba el código #SOL-XXXX que te compartieron.</small>`;
        return;
    }

    contenedor.innerHTML = enviosEntrantes
        .slice(0, 4)
        .map((env) => {
            const idSeguro = escaparHTML(env.id);
            const cargaSegura = escaparHTML(env.carga);
            const esShopper =
                env.subModalidad === "SHOPPER_TAREAS" ||
                Boolean(env.shopper?.habilitado) ||
                normalizarListaTareasShopper(env).length > 0;
            const prefijo = esShopper ? "🛒" : "📥";
            return `
                <button type="button" class="btn-pill-accion" data-contrato-id="${idSeguro}">
                    ${prefijo} ${idSeguro} · ${cargaSegura}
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

    if (encontrado && esContratoYaEntregado(localMatch) && !esContratoYaEntregado(encontrado)) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
    }

    if (encontrado) {
        await guardarPedidoEnPool(encontrado, false);
    }

    const panelEntrega = document.getElementById("panel-estado-entrega");
    const btnConfirmar = document.getElementById("btn-confirmar-recepcion-fisica");
    const avisoTitulo = document.getElementById("aviso-llegada-titulo");
    const avisoDetalle = document.getElementById("aviso-llegada-detalle");

    estadoCliente.contratoEnRecepcionId = idNormalizado;

    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    const estadoLlegada = evaluarLlegadaMensajeroDestino(encontrado);

    if (encontrado) {
        const estadoActual = encontrado.estadoOperativo || encontrado.estado || "EN_CUSTODIA";
        const esEntregado = esContratoYaEntregado(encontrado);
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
        setTextoSeguro("rec-estado-texto", esEntregado ? "ENTREGADO_Y_LIBERADO" : estadoActual);
        setTextoSeguro("rec-origen-texto", `${nomRemitente} (${puntoOrigen})`);
        setTextoSeguro("rec-destino-texto", `${dirDestino} (${nomDestinatario})`);
        setTextoSeguro("rec-carga-texto", encontrado.carga || "Paquete bajo custodia");
        setTextoSeguro("rec-recaudo-texto", textoPago);
        setTextoSeguro("token-display", encontrado.tokenCierre || generarTokenDeterminista(idNormalizado));

        renderizarDetalleShopperEnReceptor(encontrado);

        if (rolContrato.soloLecturaReceptor) {
            setTextoSeguro("aviso-llegada-titulo", "📤 Envío emitido por ti (Modo Solo Monitoreo)");
            setTextoSeguro(
                "aviso-llegada-detalle",
                "Eres el remitente de este contrato. Solo el destinatario puede confirmar la recepción física; puedes monitorear el checklist y compartir el enlace desde Bitácora."
            );
            if (btnConfirmar) {
                btnConfirmar.disabled = true;
                btnConfirmar.textContent = "🔒 Cierre exclusivo del Destinatario";
            }
        } else {
            if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoLlegada.titulo);
            if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoLlegada.detalle);
            if (btnConfirmar) {
                btnConfirmar.disabled = !estadoLlegada.habilitado;
                btnConfirmar.textContent = esEntregado
                    ? "✅ Entrega Física Ya Confirmada"
                    : estadoLlegada.habilitado
                        ? "✅ Confirmar Pedido Recibido en Mano"
                        : "⏳ Esperando Llegada del Mensajero";
            }
        }
    } else {
        setTextoSeguro("txt-id-activo", idNormalizado);
        setTextoSeguro("rec-estado-texto", "CUSTODIO_EN_RUTA (Verificación Nodal)");
        setTextoSeguro("rec-origen-texto", "Nodo Remitente / Comercio Macondo");
        setTextoSeguro("rec-destino-texto", "Tu punto de entrega registrado");
        setTextoSeguro("rec-carga-texto", "Pedido bajo custodia");
        setTextoSeguro("rec-recaudo-texto", "Verificar acuerdo con origen");
        setTextoSeguro("token-display", generarTokenDeterminista(idNormalizado));
        renderizarDetalleShopperEnReceptor(null);

        if (avisoTitulo) setTextoSeguro("aviso-llegada-titulo", estadoLlegada.titulo);
        if (avisoDetalle) setTextoSeguro("aviso-llegada-detalle", estadoLlegada.detalle);

        if (btnConfirmar) {
            btnConfirmar.disabled = true;
            btnConfirmar.textContent = "⏳ Esperando Sincronización de Llegada";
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

    const envios = obtenerEnviosLocales();
    const localMatch = envios.find((e) => e.id.toUpperCase() === id.toUpperCase()) || null;
    const remotoMatch = await consultarContratoEnFirebase(id);
    const encontrado = remotoMatch ? { ...(localMatch || {}), ...remotoMatch, id } : localMatch;

    const rolContrato = clasificarRolUsuarioEnContrato(encontrado);
    if (rolContrato.soloLecturaReceptor) {
        alert("🔒 Este envío fue emitido por ti hacia otro destinatario. Solo el destinatario puede confirmar la recepción física.");
        return;
    }

    const estadoLlegada = evaluarLlegadaMensajeroDestino(encontrado);
    if (!estadoLlegada.habilitado) {
        alert(`⏳ ${estadoLlegada.titulo}: ${estadoLlegada.detalle}`);
        return;
    }

    const carneReceptor = obtenerCarnePGPLocal();
    const codigoReceptor = normalizarCodigoMcn(carneReceptor?.codigo || carneReceptor?.id_firma_nodal);
    const fechaEntrega = new Date().toISOString();

    let actaCierre = {
        contratoId: id,
        confirmadoPor: codigoReceptor || "DESTINATARIO_INVITADO",
        ...(codigoReceptor ? { destinatarioCodigoMcn: codigoReceptor } : {}),
        tieneCarnePGP: Boolean(codigoReceptor),
        esAutoenvio: rolContrato.esAutoenvio,
        fechaEntrega
    };

    if (codigoReceptor && encontrado && typeof window.MacondoIdentidad?.firmarDeclaracionLocal === "function") {
        try {
            const declaracionFirmada = await window.MacondoIdentidad.firmarDeclaracionLocal({
                tipo: "CONFIRMACION_RECEPCION_ENTREGA",
                contratoId: id,
                mensajeroCodigo: normalizarCodigoMcn(
                    encontrado.mensajeroCodigo || encontrado.custodioCodigo || encontrado.asignadoCodigo
                ),
                tratoHumano: "CORDIAL",
                resultadoOperativo: "LIMPIO",
                esAutoenvio: rolContrato.esAutoenvio,
                fechaEntrega
            });
            actaCierre = {
                ...actaCierre,
                firma_criptografica: declaracionFirmada.firma_criptografica,
                sello_publico: declaracionFirmada.sello_publico,
                emisor_codigo: declaracionFirmada.emisor_codigo
            };
        } catch (err) {
            console.warn("⚠️ [RECEPTOR_PGP_FIRMA]:", err);
        }
    }

    // Política antifraude WoT: los autoenvíos confirman entrega física,
    // pero NO emiten arista SERVICIO_LIMPIO para evitar granjas de reputación.
    const permitirAristaReputacion = Boolean(codigoReceptor && !rolContrato.esAutoenvio && !rolContrato.esRemitente);

    let aristaPublicadaOk = false;
    if (permitirAristaReputacion && encontrado && window.MacondoWoTKeyserver) {
        if (typeof window.MacondoWoTKeyserver.registrarNodoEnKeyserver === "function") {
            try {
                await window.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                console.log(`🌳 [WOT_RECEPTOR]: Nodo ${codigoReceptor} sincronizado en el Keyserver.`);
            } catch (err) {
                console.warn("⚠️ [WOT_RECEPTOR_NODO_WARN]:", err);
            }
        }

        if (typeof window.MacondoWoTKeyserver.publicarAristaFirmada === "function") {
            const mensajeroCodigo = normalizarCodigoMcn(
                encontrado.mensajeroCodigo ||
                encontrado.custodioCodigo ||
                encontrado.asignadoCodigo ||
                encontrado.mensajero?.codigo
            );

            if (mensajeroCodigo && mensajeroCodigo !== codigoReceptor) {
                try {
                    const resArista = await window.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajeroCodigo,
                        tipo: "SERVICIO_LIMPIO",
                        referenciaId: String(id),
                        hashEvidencia: extraerHashEvidenciaEntrega(encontrado),
                        nota: `Recepción física confirmada sin novedad para ${id} desde pwa-cliente`
                    });
                    aristaPublicadaOk = Boolean(resArista?.ok || resArista?.encolada);
                    console.log(`✅ [WOT_RECEPTOR]: Arista SERVICIO_LIMPIO emitida ${codigoReceptor} -> ${mensajeroCodigo}`);
                } catch (err) {
                    console.warn("⚠️ [WOT_ARISTA_CLIENTE_WARN]:", err);
                }
            }
        }
    } else if (rolContrato.esAutoenvio) {
        console.info(`ℹ️ [WOT_ANTIFRAUDE]: Autoenvío ${id} cerrado sin emitir arista SERVICIO_LIMPIO.`);
    }

    if (encontrado) {
        encontrado.estado = "ENTREGADO";
        encontrado.estadoOperativo = "ENTREGADO";
        encontrado.fechaEntrega = fechaEntrega;
        encontrado.actaRecepcion = actaCierre;
        if (codigoReceptor) {
            encontrado.destinatarioCodigoMcn = codigoReceptor;
        }
        await guardarPedidoEnPool(encontrado, false);
    }

    await notificarRecepcionEnFirebase(id, fechaEntrega, actaCierre);
    renderizarMisEnviosUI(navegarFn);
    await buscarContratoEntrante(id);

    const sufijoWoT = aristaPublicadaOk
        ? " y arista SERVICIO_LIMPIO emitida al Árbol de Confianza"
        : rolContrato.esAutoenvio
            ? " (autoenvío: no suma reputación en el Árbol de Confianza)"
            : "";
    const mensaje = codigoReceptor
        ? `✅ Recepción confirmada, co-firmada con tu Carné PGP (${codigoReceptor})${sufijoWoT} para ${id}.`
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
            const esEntregado = esContratoYaEntregado(env);
            const rolContrato = clasificarRolUsuarioEnContrato(env);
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
            const tareasShopper = normalizarListaTareasShopper(env);
            const esShopper =
                env.subModalidad === "SHOPPER_TAREAS" ||
                Boolean(env.shopper?.habilitado) ||
                tareasShopper.length > 0;
            const etiquetaDireccion = rolContrato.esAutoenvio
                ? `🔄 AUTOENVÍO${esShopper ? " · 🛒 SHOPPER" : ""}`
                : rolContrato.soloLecturaReceptor
                    ? `📤 ENVIADO${esShopper ? " · 🛒 SHOPPER" : ""}`
                    : `📥 ENTRANTE${esShopper ? " · 🛒 SHOPPER" : ""}`;

            const novedadesShopper = tareasShopper.filter(
                (t) => (t?.estadoItem || (t?.novedad ? "NOVEDAD" : "")) === "NOVEDAD"
            ).length;
            const listosShopper = tareasShopper.filter(
                (t) => (t?.estadoItem || (t?.completada ? "COMPLETADO" : "")) === "COMPLETADO"
            ).length;

            const lineaShopperHtml = esShopper
                ? `<div>🛒 <strong>Checklist Origen:</strong> ${listosShopper}/${tareasShopper.length} listos${
                      novedadesShopper > 0 ? ` · <span style="color:var(--danger-coral);">⚠️ ${novedadesShopper} novedad(es)</span>` : ""
                  }</div>`
                : "";

            const accionReceptorHtml = rolContrato.soloLecturaReceptor
                ? `<button type="button" class="btn-pill-accion" data-abrir-receptor="${idSeguro}" title="Monitorear checklist y estado de entrega">
                       👁️ Monitorear Envío
                   </button>`
                : `<button type="button" class="btn-pill-accion" data-abrir-receptor="${idSeguro}">
                       🔑 Abrir en Receptor
                   </button>`;

            return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${etiquetaDireccion} · ${idSeguro} · ${cargaSegura}</strong>
                    <span class="envio-estado-pill ${esEntregado ? "entregado" : ""}">${estadoSeguro}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${origenSeguro} (${remitenteSeguro})</div>
                    <div>🏁 <strong>Destino:</strong> ${direccionSegura} (${destinatarioSeguro})</div>
                    ${lineaShopperHtml}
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
                    ${accionReceptorHtml}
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