/**
 * Módulo de Renderizado de Tarjeta Activa y Flujo Operativo (Directo + Shopper en Origen + Chat P2P)
 * Ubicación: pwa-gremio-mensajeria/pwa-mensajero/modulos/ui/ui-tarjeta-activa.js
 */

import {
    esParadaDeOrigen,
    esPedidoConChecklistShopper,
    obtenerTareasShopperNormalizadas,
    resumirChecklistShopper,
    renderizarChecklistShopperOrigenHTML,
    renderizarResumenShopperDestinoHTML,
    sincronizarReporteShopperConCliente
} from "../rutas/shopper-checklist-origen.js";

const ESTADOS_CERRADOS = new Set(["ENTREGADO", "FINALIZADO", "FINALIZADA", "COMPLETADO", "CANCELADO"]);

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function normalizarEstadoFlujo(estadoRaw) {
    return String(estadoRaw || "ASIGNADO")
        .trim()
        .toUpperCase()
        .replace(/-/g, "_");
}

function buscarPedidoEnMemoriaPorId(idBuscado) {
    const idNorm = String(idBuscado || "").trim();
    if (!idNorm) return null;

    const listas = [window.listaPedidosGlobal, window.paradasRutaActiva];
    for (const lista of listas) {
        if (!Array.isArray(lista)) continue;
        const match = lista.find(
            (p) => String(p?.id || "").trim() === idNorm || String(p?.ssc || "").trim() === idNorm
        );
        if (match) return match;
    }
    return null;
}

/**
 * Solicita de forma obligatoria la fotografía del paquete/compra en recogida.
 */
function solicitarFotoRecogidaObligatoria() {
    return new Promise((resolve) => {
        document.getElementById("modal-foto-recogida-p2p")?.remove();
        const modal = document.createElement("div");
        modal.id = "modal-foto-recogida-p2p";
        modal.style.cssText =
            "position:fixed;inset:0;z-index:100110;background:rgba(4,6,12,0.88);" +
            "display:flex;align-items:center;justify-content:center;padding:16px;";

        modal.innerHTML = `
            <div style="width:min(94vw,400px);background:#0f0914;border:1.5px solid #ffaa00;border-radius:10px;padding:16px;color:#fff;font-family:monospace;">
                <h3 style="margin:0 0 8px 0;color:#ffaa00;font-size:0.95rem;">📸 Fotografía de Recogida Obligatoria</h3>
                <p style="margin:0 0 12px 0;font-size:0.8rem;color:#ccc;line-height:1.4;">
                    Para confirmar la recogida, toma una foto del paquete/compra. Se generará el enlace <strong>magnet P2P</strong> y se enviará automáticamente al <strong>Remitente</strong> y al <strong>Destinatario</strong>.
                </p>
                <input type="file" id="inp-foto-recogida-obligatoria" accept="image/*" capture="environment" style="width:100%;margin-bottom:12px;color:#fff;" />
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <button type="button" id="btn-cancelar-foto-recogida" class="btn-terminal" style="border-color:#ff3366;color:#ff3366;background:transparent;min-height:40px;">Cancelar</button>
                    <button type="button" id="btn-confirmar-foto-recogida" class="btn-terminal" style="border-color:#00ff66;background:#00ff66;color:#000;font-weight:bold;min-height:40px;">Enviar y Confirmar</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        const inp = modal.querySelector("#inp-foto-recogida-obligatoria");

        modal.querySelector("#btn-cancelar-foto-recogida").onclick = () => {
            modal.remove();
            resolve(null);
        };
        modal.querySelector("#btn-confirmar-foto-recogida").onclick = () => {
            const file = inp.files?.[0];
            if (!file) {
                alert("Debes tomar o seleccionar una fotografía del paquete antes de confirmar la recogida.");
                return;
            }
            modal.remove();
            resolve(file);
        };
    });
}

/**
 * Guardián único y reutilizable: bloquea cualquier transición desde origen
 * si el pedido aún no tiene fotografía de recogida sellada y difundida P2P.
 */
export async function exigirEvidenciaRecogidaSiAplica(pedido) {
    if (!pedido || !esParadaDeOrigen(pedido)) return true;

    // Si ya tiene evidencia de recogida sellada en este pedido, permitir continuar
    if (pedido.evidenciaRecogida?.sha256) return true;

    // 1. Validar checklist shopper si aplica
    if (esPedidoConChecklistShopper(pedido)) {
        const tareas = obtenerTareasShopperNormalizadas(pedido);
        const resumen = resumirChecklistShopper(tareas);

        if (!resumen.todoRevisado) {
            alert(
                `🛒 CHECKLIST SHOPPER INCOMPLETO:\n\nAún tienes ${resumen.pendientes} artículo(s) sin verificar.\nMarca cada ítem como "✅ Artículo Listo" o "⚠️ Reportar Novedad" para informar al cliente antes de salir del origen.`
            );
            return false;
        }

        await sincronizarReporteShopperConCliente(pedido.id, false);
    }

    // 2. Exigir fotografía obligatoria en recogida
    const fileFoto = await solicitarFotoRecogidaObligatoria();
    if (!fileFoto) {
        console.warn("⛔ [RESTRICCION_RECOGIDA]: Avance a traslado cancelado (sin fotografía).");
        return false;
    }

    const contratoId = String(pedido?.contratoId || pedido?.id || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "");

    if (typeof window.MacondoP2PEvidencia?.sellarYCompartirEvidenciaFoto !== "function") {
        alert("⚠️ No se pudo cargar el módulo P2P de evidencias.");
        return false;
    }

    // 3. Sellar SHA-256 + generar magnetURI vía WebTorrent
    const evidencia = await window.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(fileFoto, {
        contratoId,
        etapa: "RECOGIDA_ORIGEN"
    });

    pedido.evidenciaRecogida = {
        sha256: evidencia.sha256,
        magnetURI: evidencia.magnetURI || "",
        infoHash: evidencia.infoHash || "",
        ts: evidencia.ts
    };

    // 4. Enviar simultáneamente a Remitente y Destinatario
    if (typeof window.MacondoP2PChatUI?.difundirEvidenciaATodos === "function") {
        window.MacondoP2PChatUI.difundirEvidenciaATodos(
            contratoId,
            `📸 Evidencia de recogida verificada en origen (${contratoId}).`,
            evidencia
        );
    }

    return true;
}

/**
 * Envuelve window.ejecutarPasoFinalizarPedido para que el HUD del mapa
 * y cualquier otro botón respeten la restricción obligatoria de foto.
 */
function instalarGuardianEjecutarPaso() {
    if (typeof window === "undefined") return;
    const fnOriginal = window.ejecutarPasoFinalizarPedido;
    if (typeof fnOriginal !== "function" || fnOriginal.__macondoFotoGuard) return;

    const fnProtegida = async function (idPedido, ...args) {
        const pedido = buscarPedidoEnMemoriaPorId(idPedido);
        const puedeAvanzar = await exigirEvidenciaRecogidaSiAplica(pedido);
        if (!puedeAvanzar) return false;
        return fnOriginal.call(this, idPedido, ...args);
    };

    fnProtegida.__macondoFotoGuard = true;
    window.ejecutarPasoFinalizarPedido = fnProtegida;
}

/**
 * Valida reglas Shopper + fotografía obligatoria antes de finalizar la parada activa.
 */
export async function validarYFinalizarParadaActiva(idPedido) {
    instalarGuardianEjecutarPaso();
    const pedido = buscarPedidoEnMemoriaPorId(idPedido);

    const puedeAvanzar = await exigirEvidenciaRecogidaSiAplica(pedido);
    if (!puedeAvanzar) return;

    if (typeof window.ejecutarPasoFinalizarPedido === "function") {
        await window.ejecutarPasoFinalizarPedido(idPedido);
    } else {
        console.error("❌ [TARJETA_ACTIVA]: window.ejecutarPasoFinalizarPedido no está disponible.");
    }
}

/**
 * Renderiza la tarjeta principal activa en foco dentro de la consola operativa.
 */
export function renderizarTarjetaActivaUI(contenedorActivo, pedido, indiceActivo, llamadasRealizadas = 0) {
    if (!contenedorActivo) return;

    if (!pedido) {
        if (typeof window.MacondoP2PChatUI?.desmontarChatP2P === "function") {
            window.MacondoP2PChatUI.desmontarChatP2P();
        }
        const drawer = document.getElementById("macondo-p2p-drawer");
        if (drawer) drawer.remove();

        contenedorActivo.innerHTML = `
            <div class="panel-maquina" style="text-align:center; padding: 16px; color: var(--text-muted, #aaa);">
                [SIN_RUTA_ACTIVA] No hay tirillas cargadas. Escanee un documento o cargue un manifiesto.
            </div>`;
        return;
    }

    const estadoUpper = normalizarEstadoFlujo(pedido.estado);
    const enOrigen = esParadaDeOrigen(pedido);
    const esShopper = esPedidoConChecklistShopper(pedido);

    const secuencia = escaparHTML(pedido.consecutivoZona || pedido.secuencia || indiceActivo + 1);
    const ssc = escaparHTML(pedido.ssc || pedido.id || "N/A");

    const titularNombre = escaparHTML(
        enOrigen
            ? pedido.remitente || pedido.destinatario || "Remitente"
            : pedido.destinatario || pedido.cliente || "Destinatario"
    );
    const telefonoActivo = escaparHTML(
        enOrigen
            ? pedido.telefonoRemitente || pedido.telefono || pedido.tel || "Sin teléfono"
            : pedido.telefono || pedido.telefonoDestinatario || pedido.tel || "Sin teléfono"
    );
    const direccionActiva = escaparHTML(
        enOrigen
            ? pedido.puntoRecogida || pedido.puntoOrigen || pedido.direccion || "Origen no especificado"
            : pedido.direccion || pedido.dir || "Dirección no especificada"
    );
    const referenciaSecundaria = escaparHTML(
        enOrigen
            ? `${pedido.destinatario || "Destinatario"} · ${pedido.direccion || "Destino registrado"}`
            : `${pedido.remitente || "Origen"} · ${pedido.puntoRecogida || pedido.puntoOrigen || "Punto A"}`
    );
    const carga = escaparHTML(pedido.carga || "Encargo Macondo");

    const totalCobro = Number(pedido.liquidacion?.cobro_total_cliente_cop);
    const etiquetaMonto =
        Number.isFinite(totalCobro) && totalCobro > 0
            ? `$${totalCobro.toLocaleString("es-CO")} COP`
            : escaparHTML(pedido.cuotaModeradora || "$0");

    const badgeRolParada = enOrigen
        ? esShopper
            ? "🛒 ORIGEN SHOPPER"
            : "📦 ORIGEN RECOGIDA"
        : "🏁 DESTINO ENTREGA";

    const bloqueShopperHTML = enOrigen
        ? renderizarChecklistShopperOrigenHTML(pedido)
        : renderizarResumenShopperDestinoHTML(pedido);

    const tieneVoucher = Boolean(pedido.finanzasExternas?.voucherMercancia?.adjunto);
    const bloqueVoucherHTML = tieneVoucher
        ? `<div style="margin:8px 0; padding:6px 10px; background:rgba(0,229,255,0.08); border:1px solid #00e5ff; border-radius:6px; font-size:0.75rem; color:#00e5ff;">
               🧾 <strong>Mercancía ya pagada (${escaparHTML(pedido.finanzasExternas.canalPagoMercancia || "EXTERNO")})</strong> · Ref: ${escaparHTML(pedido.finanzasExternas.voucherMercancia.referencia || pedido.finanzasExternas.voucherMercancia.hashSha256 || "Verificada")}
           </div>`
        : "";

    contenedorActivo.innerHTML = `
        <div class="card-pedido-activa state-${estadoUpper.toLowerCase()}" style="background: #0f0914; border: 1px solid var(--neon-cyan, #00e5ff); padding: 12px; border-radius: 6px; box-shadow: 0 0 12px rgba(0, 229, 255, 0.2);">
            <div class="card-header-flujo" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; border-bottom:1px dashed #291f33; padding-bottom:6px; margin-bottom:8px;">
                <span class="badge-parada" style="background:var(--neon-cyan, #00e5ff); color:#000; font-weight:bold; padding:2px 8px; font-size:0.74rem; border-radius:3px;">
                    PARADA #${secuencia} · ${badgeRolParada} | ${ssc}
                </span>
                <span class="badge-estado" style="color:var(--neon-green, #00ff66); font-weight:bold; font-size:0.78rem;">
                    ${escaparHTML(estadoUpper)}
                </span>
            </div>

            <div class="card-body-flujo" style="font-size:0.85rem; line-height:1.4;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom: 4px;">
                    <h2 style="margin:0; color:#fff; font-size:1.02rem;">${titularNombre}</h2>
                    <span style="background:rgba(255,179,0,0.15); color:var(--neon-yellow, #ffaa00); border:1px solid var(--neon-yellow, #ffaa00); padding:2px 6px; border-radius:3px; font-weight:bold; font-size:0.74rem; white-space:nowrap;">
                        💵 TOTAL: ${etiquetaMonto}
                    </span>
                </div>

                <p style="margin:4px 0; color:#ddd;"><strong>${enOrigen ? "🏪 Punto Origen:" : "📍 Entrega:"}</strong> ${direccionActiva}</p>
                <p style="margin:2px 0; color:#aaa;"><strong>📞 ${enOrigen ? "Tel. Remitente:" : "Tel. Destinatario:"}</strong> ${telefonoActivo}</p>
                <p style="margin:2px 0; color:#aaa;"><strong>${enOrigen ? "🏁 Destino final:" : "🏥 Origen:"}</strong> ${referenciaSecundaria}</p>
                <p style="margin:2px 0; color:#888; font-size:0.76rem;"><strong>📦 Detalle:</strong> ${carga}</p>
            </div>

            ${bloqueShopperHTML}
            ${bloqueVoucherHTML}

            <div class="card-acciones-flujo" style="margin-top:12px;">
                ${obtenerBotonesFlujoHTML(pedido, llamadasRealizadas)}
            </div>

            <div id="contenedor-chat-p2p-mensajero" style="margin-top:12px;"></div>
        </div>
    `;

    // Montaje automático con pestañas integradas [Remitente | Destinatario] y preconexión dual
    const idContratoChat = String(pedido?.contratoId || pedido?.id || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "");

    if (ESTADOS_CERRADOS.has(estadoUpper)) {
        if (idContratoChat && typeof window.MacondoP2PChatUI?.desmontarChatP2P === "function") {
            window.MacondoP2PChatUI.desmontarChatP2P(idContratoChat);
        }
        return;
    }

    if (idContratoChat && typeof window.MacondoP2PChatUI?.montar === "function") {
        window.MacondoP2PChatUI.montar({
            contenedor: "#contenedor-chat-p2p-mensajero",
            contratoId: idContratoChat,
            rolEnPedido: "MENSAJERO",
            canalSubClave: enOrigen ? "remitente" : "destinatario"
        });
    }
}

/**
 * Genera el HTML de la botonera operativa según el estado actual del pedido.
 */
export function obtenerBotonesFlujoHTML(pedido, llamadasRealizadas = 0) {
    const estado = normalizarEstadoFlujo(pedido?.estado);
    const enOrigen = esParadaDeOrigen(pedido);
    const esShopper = esPedidoConChecklistShopper(pedido);
    const idPedidoRaw = String(pedido?.id || pedido?.ssc || "");
    const idPedidoSafe = escaparHTML(idPedidoRaw);

    const telContacto = enOrigen
        ? pedido?.telefonoRemitente || pedido?.telefono || pedido?.tel || ""
        : pedido?.telefono || pedido?.telefonoDestinatario || pedido?.tel || "";
    const telSafe = escaparHTML(String(telContacto).replace(/[^\d+]/g, ""));
    const intentos = Number(llamadasRealizadas) || 0;

    if (estado === "ASIGNADO" || estado === "EN_RUTA") {
        return `
            <button type="button" class="btn-terminal" style="border-color: var(--neon-cyan, #00e5ff); color: var(--neon-cyan, #00e5ff); width:100%; font-weight:bold; min-height:44px;" onclick="ejecutarPasoAceptarPedido('${idPedidoSafe}')">
                [1] ACEPTAR Y EN CAMINO ➔
            </button>`;
    }

    if (estado === "EN_CAMINO" || estado === "TRASLADANDOSE") {
        return `
            <button type="button" class="btn-terminal" style="border-color: var(--amber-alert, #ffaa00); color: var(--amber-alert, #ffaa00); width:100%; font-weight:bold; min-height:44px;" onclick="ejecutarPasoNotificarLlegada('${idPedidoSafe}')">
                [2] ${enOrigen ? "REGISTRAR LLEGADA AL COMERCIO / ORIGEN 📍" : "REGISTRAR LLEGADA AL DESTINO 📍"}
            </button>`;
    }

    if (estado === "LLEGADO" || estado === "EN_PUNTO" || estado === "RECOGIENDO" || estado === "LLEGANDO") {
        const etiquetaLlamar = enOrigen
            ? `[📞] LLAMAR AL REMITENTE (${intentos} Intentos)`
            : `[📞] LLAMAR AL DESTINATARIO (${intentos} Intentos)`;

        const etiquetaFinalizar = enOrigen
            ? esShopper
                ? "[3] CONFIRMAR COMPRA Y SALIR A DESTINO ✅"
                : "[3] CONFIRMAR RECOGIDA ✅"
            : "[3] VALIDAR TOKEN Y CERRAR ✅";

        return `
            <div class="bloque-llegado-acciones">
                <a href="tel:${telSafe}" class="btn-terminal" style="border-color: var(--neon-green, #00ff66); color: var(--neon-green, #00ff66); display:block; text-align:center; text-decoration:none; margin-bottom:6px; font-weight:bold; padding:10px;" onclick="if(typeof registrarIntentoLlamada==='function') registrarIntentoLlamada('${idPedidoSafe}')">
                    ${etiquetaLlamar}
                </a>
                
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <button type="button" class="btn-terminal" style="border-color: var(--neon-magenta, #ff3366); color: var(--neon-magenta, #ff3366); min-height:44px;" onclick="if(typeof abrirModalNovedad==='function') abrirModalNovedad('${idPedidoSafe}')">
                        [⚠️] NOVEDAD
                    </button>
                    <button type="button" class="btn-terminal" style="border-color: var(--neon-green, #00ff66); background: var(--neon-green, #00ff66); color:#000; font-weight:bold; min-height:44px;" onclick="validarYFinalizarParadaActiva('${idPedidoSafe}')">
                        ${etiquetaFinalizar}
                    </button>
                </div>
            </div>`;
    }

    return `<div style="color:var(--neon-green, #00ff66); text-align:center; font-weight:bold; padding:8px; border:1px solid var(--neon-green, #00ff66); border-radius:4px;">✅ ENTREGADO / COMPLETADO</div>`;
}

if (typeof window !== "undefined") {
    window.renderizarTarjetaActivaUI = renderizarTarjetaActivaUI;
    window.obtenerBotonesFlujoHTML = obtenerBotonesFlujoHTML;
    window.validarYFinalizarParadaActiva = validarYFinalizarParadaActiva;
    window.exigirEvidenciaRecogidaSiAplica = exigirEvidenciaRecogidaSiAplica;

    // Activar el guardián apenas cargue el módulo y reintentar al terminar carga de scripts
    instalarGuardianEjecutarPaso();
    window.addEventListener("modulosCargados", instalarGuardianEjecutarPaso);
    window.addEventListener("load", instalarGuardianEjecutarPaso);
}