/**
 * Módulo de Renderizado de Tarjeta Activa y Flujo Operativo
 * Ubicación: pwa-mensajero/modulos/ui/ui-tarjeta-activa.js
 */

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

/**
 * Renderiza la tarjeta principal activa en foco dentro de la consola operativa.
 */
export function renderizarTarjetaActivaUI(contenedorActivo, pedido, indiceActivo, llamadasRealizadas = 0) {
    if (!contenedorActivo) return;

    if (!pedido) {
        contenedorActivo.innerHTML = `
            <div class="panel-maquina" style="text-align:center; padding: 16px; color: var(--text-muted, #aaa);">
                [SIN_RUTA_ACTIVA] No hay tirillas cargadas. Escanee un documento o cargue un manifiesto.
            </div>`;
        return;
    }

    console.log(`🖥️ [UI_TARJETA]: Renderizando tarjeta activa SSC: ${pedido.ssc || "N/A"}`);

    const estadoUpper = normalizarEstadoFlujo(pedido.estado);
    const secuencia = escaparHTML(pedido.consecutivoZona || pedido.secuencia || indiceActivo + 1);
    const ssc = escaparHTML(pedido.ssc || pedido.id || "N/A");
    const destinatario = escaparHTML(pedido.destinatario || pedido.cliente || "Cliente Tirilla");
    const cuota = escaparHTML(pedido.cuotaModeradora || "$0");
    const direccion = escaparHTML(pedido.direccion || pedido.dir || "Dirección no especificada");
    const telefono = escaparHTML(pedido.telefono || pedido.tel || "3000000000");
    const origen = escaparHTML(pedido.puntoOrigen || "Cafam Tequendama");
    const carga = escaparHTML(pedido.carga || "Dispensación Medicamentos");

    contenedorActivo.innerHTML = `
        <div class="card-pedido-activa state-${estadoUpper.toLowerCase()}" style="background: #0f0914; border: 1px solid var(--neon-cyan, #00e5ff); padding: 12px; border-radius: 6px; box-shadow: 0 0 12px rgba(0, 229, 255, 0.2);">
            <div class="card-header-flujo" style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px dashed #291f33; padding-bottom:6px; margin-bottom:8px;">
                <span class="badge-parada" style="background:var(--neon-cyan, #00e5ff); color:#000; font-weight:bold; padding:2px 8px; font-size:0.75rem; border-radius:3px;">
                    PARADA #${secuencia} | SSC: ${ssc}
                </span>
                <span class="badge-estado" style="color:var(--neon-green, #00ff66); font-weight:bold; font-size:0.8rem;">
                    ${escaparHTML(estadoUpper)}
                </span>
            </div>

            <div class="card-body-flujo" style="font-size:0.85rem; line-height:1.4;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 4px;">
                    <h2 style="margin:0; color:#fff; font-size:1.05rem;">${destinatario}</h2>
                    <span style="background:rgba(255,179,0,0.15); color:var(--neon-yellow, #ffaa00); border:1px solid var(--neon-yellow, #ffaa00); padding:2px 6px; border-radius:3px; font-weight:bold; font-size:0.75rem;">
                        💵 CUOTA: ${cuota}
                    </span>
                </div>

                <p style="margin:4px 0; color:#ddd;"><strong>📍 Dirección:</strong> ${direccion}</p>
                <p style="margin:2px 0; color:#aaa;"><strong>📞 Teléfono:</strong> ${telefono}</p>
                <p style="margin:2px 0; color:#aaa;"><strong>🏥 Origen:</strong> ${origen}</p>
                <p style="margin:2px 0; color:#888; font-size:0.75rem;"><strong>📦 Carga:</strong> ${carga}</p>
            </div>

            <div class="card-acciones-flujo" style="margin-top:12px;">
                ${obtenerBotonesFlujoHTML(pedido, llamadasRealizadas)}
            </div>
        </div>
    `;
}

/**
 * Genera el HTML de la botonera operativa según el estado actual del pedido.
 */
export function obtenerBotonesFlujoHTML(pedido, llamadasRealizadas = 0) {
    const estado = normalizarEstadoFlujo(pedido?.estado);
    const idPedidoRaw = String(pedido?.id || pedido?.ssc || "");
    const idPedidoSafe = escaparHTML(idPedidoRaw);
    const telSafe = escaparHTML(String(pedido?.telefono || pedido?.tel || "").replace(/[^\d+]/g, ""));
    const intentos = Number(llamadasRealizadas) || 0;

    if (estado === "ASIGNADO") {
        return `
            <button type="button" class="btn-terminal" style="border-color: var(--neon-cyan, #00e5ff); color: var(--neon-cyan, #00e5ff); width:100%; font-weight:bold; min-height:44px;" onclick="ejecutarPasoAceptarPedido('${idPedidoSafe}')">
                [1] ACEPTAR Y EN CAMINO ➔
            </button>`;
    }

    if (estado === "EN_CAMINO") {
        return `
            <button type="button" class="btn-terminal" style="border-color: var(--amber-alert, #ffaa00); color: var(--amber-alert, #ffaa00); width:100%; font-weight:bold; min-height:44px;" onclick="ejecutarPasoNotificarLlegada('${idPedidoSafe}')">
                [2] REGISTRAR LLEGADA AL PUNTO 📍
            </button>`;
    }

    if (estado === "LLEGADO" || estado === "EN_PUNTO") {
        return `
            <div class="bloque-llegado-acciones">
                <a href="tel:${telSafe}" class="btn-terminal" style="border-color: var(--neon-green, #00ff66); color: var(--neon-green, #00ff66); display:block; text-align:center; text-decoration:none; margin-bottom:6px; font-weight:bold; padding:10px;" onclick="if(typeof registrarIntentoLlamada==='function') registrarIntentoLlamada('${idPedidoSafe}')">
                    [📞] LLAMAR AL CLIENTE (${intentos} Intentos)
                </a>
                
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <button type="button" class="btn-terminal" style="border-color: var(--neon-magenta, #ff3366); color: var(--neon-magenta, #ff3366); min-height:44px;" onclick="if(typeof abrirModalNovedad==='function') abrirModalNovedad('${idPedidoSafe}')">
                        [⚠️] NOVEDAD
                    </button>
                    <button type="button" class="btn-terminal" style="border-color: var(--neon-green, #00ff66); background: var(--neon-green, #00ff66); color:#000; font-weight:bold; min-height:44px;" onclick="ejecutarPasoFinalizarPedido('${idPedidoSafe}')">
                        [3] FINALIZAR ✅
                    </button>
                </div>
            </div>`;
    }

    return `<div style="color:var(--neon-green, #00ff66); text-align:center; font-weight:bold; padding:8px; border:1px solid var(--neon-green, #00ff66); border-radius:4px;">✅ ENTREGADO / COMPLETADO</div>`;
}

if (typeof window !== "undefined") {
    window.renderizarTarjetaActivaUI = renderizarTarjetaActivaUI;
    window.obtenerBotonesFlujoHTML = obtenerBotonesFlujoHTML;
}