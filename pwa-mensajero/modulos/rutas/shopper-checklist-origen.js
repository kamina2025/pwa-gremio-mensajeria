/**
 * PROTOCOLO MACONDO SOLAR - CHECKLIST SHOPPER EN PUNTO DE ORIGEN Y REPORTE DE NOVEDADES
 * Ruta: pwa-gremio-mensajeria/pwa-mensajero/modulos/rutas/shopper-checklist-origen.js
 */

const FIREBASE_RTDB_BASE = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

export const MOTIVOS_NOVEDAD_SHOPPER = [
    { codigo: "SIN_STOCK", etiqueta: "🚫 No hay en stock / Agotado" },
    { codigo: "PRECIO_NO_COINCIDE", etiqueta: "💲 El precio no coincide" },
    { codigo: "SUSTITUTO_DISPONIBLE", etiqueta: "🔄 Producto distinto / Consultar cambio" },
    { codigo: "COMERCIO_CERRADO", etiqueta: "🔒 Comercio cerrado / Sin atención" },
    { codigo: "OTRA_NOVEDAD", etiqueta: "📝 Otra novedad en el punto" }
];

const CHIPS_RAPIDOS_NOVEDAD = [
    "Agotado en vitrina",
    "Subió de precio",
    "Ofrecen otra marca",
    "Local cerrado"
];

const timersSyncNotaNovedad = new Map();

function sanitizarClaveFirebase(idContrato) {
    const base = String(idContrato || "")
        .trim()
        .replace(/-(INICIO|FINAL)$/i, "")
        .replace(/^#+/, "");
    return `_${base}`.replace(/[.#$\[\]\/]/g, "_");
}

function escaparHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function extraerArregloCrudoTareas(pedido) {
    const raw = pedido?.shopper?.tareas;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") return Object.values(raw);
    return [];
}

export function esPedidoConChecklistShopper(pedido) {
    if (!pedido || typeof pedido !== "object") return false;
    return (
        pedido.subModalidad === "SHOPPER_TAREAS" ||
        Boolean(pedido.shopper?.habilitado) ||
        extraerArregloCrudoTareas(pedido).length > 0
    );
}

/**
 * Determina si la parada activa corresponde al Punto de Origen (Punto A) o Destino (Punto B).
 */
export function esParadaDeOrigen(pedido) {
    if (!pedido) return false;
    const id = String(pedido.id || "").toUpperCase();
    const tipo = String(pedido.tipoParada || pedido.rolParada || "").toUpperCase();
    const estado = String(pedido.estado || "").toUpperCase();

    if (id.endsWith("-FINAL") || tipo === "DESTINO" || tipo === "ENTREGA") return false;
    if (id.endsWith("-INICIO") || tipo === "ORIGEN" || tipo === "RECOGIDA") return true;

    return ["PENDIENTE", "POOL_DISPONIBLE", "ASIGNADO", "EN_RUTA", "RECOGIENDO"].includes(estado);
}

/**
 * Normaliza la lista de tareas Shopper garantizando compatibilidad con contratos previos
 * y con respuestas serializadas como objeto desde Firebase RTDB.
 */
export function obtenerTareasShopperNormalizadas(pedido) {
    const rawTareas = extraerArregloCrudoTareas(pedido);
    return rawTareas.map((t, idx) => {
        const estadoItem =
            t?.estadoItem ||
            (t?.novedad ? "NOVEDAD" : t?.completada ? "COMPLETADO" : "PENDIENTE");
        return {
            orden: t?.orden || idx + 1,
            descripcion: String(t?.descripcion || `Artículo #${idx + 1}`),
            completada: estadoItem === "COMPLETADO",
            estadoItem, // "PENDIENTE" | "COMPLETADO" | "NOVEDAD"
            motivoNovedad: t?.motivoNovedad || "SIN_STOCK",
            notaNovedad: String(t?.notaNovedad || "")
        };
    });
}

export function resumirChecklistShopper(tareas) {
    const total = tareas.length;
    const completados = tareas.filter((t) => t.estadoItem === "COMPLETADO").length;
    const novedades = tareas.filter((t) => t.estadoItem === "NOVEDAD");
    const pendientes = tareas.filter((t) => t.estadoItem === "PENDIENTE").length;
    const auditados = completados + novedades.length;
    const porcentaje = total > 0 ? Math.round((auditados / total) * 100) : 100;

    return {
        total,
        completados,
        conNovedad: novedades.length,
        pendientes,
        auditados,
        porcentaje,
        todoRevisado: pendientes === 0,
        pedidoCompleto: total > 0 && completados === total && novedades.length === 0,
        detalleNovedades: novedades.map((n) => {
            const motivoObj = MOTIVOS_NOVEDAD_SHOPPER.find((m) => m.codigo === n.motivoNovedad);
            const etiqueta = motivoObj ? motivoObj.etiqueta.replace(/^[^\w\s]+\s*/, "") : n.motivoNovedad;
            return `• ${n.descripcion}: ${etiqueta}${n.notaNovedad ? ` (${n.notaNovedad})` : ""}`;
        })
    };
}

/**
 * Renderiza el Checklist Shopper INTERACTIVO con barra de progreso animada,
 * tarjetas táctiles y chips rápidos de novedad para el Punto de Origen (-INICIO).
 */
export function renderizarChecklistShopperOrigenHTML(pedido) {
    if (!esPedidoConChecklistShopper(pedido)) {
        return "";
    }

    const tareas = obtenerTareasShopperNormalizadas(pedido);
    if (tareas.length === 0) return "";

    const resumen = resumirChecklistShopper(tareas);
    const idBase = String(pedido.id || "").replace(/-(INICIO|FINAL)$/i, "");
    const idBaseSafe = escaparHtml(idBase);

    const colorBarra = resumen.todoRevisado
        ? resumen.conNovedad > 0
            ? "#ff3366"
            : "#39ff14"
        : "#ffb300";

    const itemsHTML = tareas
        .map((t, idx) => {
            const esOk = t.estadoItem === "COMPLETADO";
            const esNov = t.estadoItem === "NOVEDAD";
            const bordeItem = esOk ? "#39ff14" : esNov ? "#ff3366" : "#2f3d52";
            const fondoItem = esOk
                ? "linear-gradient(135deg, rgba(18,53,27,0.45), rgba(13,19,29,0.95))"
                : esNov
                ? "linear-gradient(135deg, rgba(56,18,30,0.45), rgba(13,19,29,0.95))"
                : "#0d131d";

            const opcionesMotivo = MOTIVOS_NOVEDAD_SHOPPER.map(
                (m) =>
                    `<option value="${m.codigo}" ${t.motivoNovedad === m.codigo ? "selected" : ""}>${m.etiqueta}</option>`
            ).join("");

            const chipsRapidosHTML = CHIPS_RAPIDOS_NOVEDAD.map(
                (chip) => `
                <button type="button"
                    onclick="window.actualizarDetalleNovedadShopper?.('${idBaseSafe}', ${idx}, 'nota', '${escaparHtml(chip)}', true, true)"
                    style="background:${t.notaNovedad === chip ? "rgba(255,51,102,0.28)" : "#121926"};
                    border:1px solid ${t.notaNovedad === chip ? "#ff3366" : "#2d3a4f"};
                    color:${t.notaNovedad === chip ? "#ff9bb3" : "#9fb0c7"};
                    border-radius:999px; padding:3px 9px; font-size:0.68rem; cursor:pointer;">
                    ${escaparHtml(chip)}
                </button>`
            ).join("");

            return `
            <div style="background:${fondoItem}; border:1.5px solid ${bordeItem}; border-radius:10px; padding:10px; margin-bottom:8px; transition:all 0.2s ease;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
                    <span style="font-size:0.84rem; color:#f0f6fc; font-weight:700; line-height:1.3;">
                        <span style="color:${colorBarra};">#${t.orden}</span> ${escaparHtml(t.descripcion)}
                    </span>
                    <span style="font-family:'Fira Code',monospace; font-size:0.66rem; font-weight:bold; padding:3px 7px; border-radius:999px;
                        background:${esOk ? "rgba(57,255,20,0.16)" : esNov ? "rgba(255,51,102,0.2)" : "rgba(255,179,0,0.16)"};
                        color:${esOk ? "#39ff14" : esNov ? "#ff6b8b" : "#ffb300"}; white-space:nowrap;">
                        ${esOk ? "✅ LISTO" : esNov ? "⚠️ NOVEDAD" : "⏳ PENDIENTE"}
                    </span>
                </div>

                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                    <button type="button"
                        onclick="window.marcarItemShopperOrigen?.('${idBaseSafe}', ${idx}, 'COMPLETADO')"
                        style="min-height:40px; border-radius:8px; font-family:'Fira Code',monospace; font-size:0.75rem; font-weight:${esOk ? "bold" : "600"}; cursor:pointer;
                        border:1.5px solid ${esOk ? "#39ff14" : "#2b384b"};
                        background:${esOk ? "#143d1f" : "#111722"}; color:${esOk ? "#39ff14" : "#c9d1d9"};
                        box-shadow:${esOk ? "0 0 10px rgba(57,255,20,0.2)" : "none"};">
                        ✅ Artículo Listo
                    </button>
                    <button type="button"
                        onclick="window.marcarItemShopperOrigen?.('${idBaseSafe}', ${idx}, 'NOVEDAD')"
                        style="min-height:40px; border-radius:8px; font-family:'Fira Code',monospace; font-size:0.75rem; font-weight:${esNov ? "bold" : "600"}; cursor:pointer;
                        border:1.5px solid ${esNov ? "#ff3366" : "#2b384b"};
                        background:${esNov ? "#3f1422" : "#111722"}; color:${esNov ? "#ff7a98" : "#c9d1d9"};
                        box-shadow:${esNov ? "0 0 10px rgba(255,51,102,0.22)" : "none"};">
                        ⚠️ Reportar Novedad
                    </button>
                </div>

                ${
                    esNov
                        ? `<div style="margin-top:9px; padding-top:9px; border-top:1px dashed #4a2434; display:flex; flex-direction:column; gap:7px;">
                            <select
                                onchange="window.actualizarDetalleNovedadShopper?.('${idBaseSafe}', ${idx}, 'motivo', this.value, true, true)"
                                style="width:100%; min-height:38px; background:#080c12; color:#ffb300; border:1px solid #ff3366; border-radius:7px; padding:5px 8px; font-size:0.78rem; font-weight:600;">
                                ${opcionesMotivo}
                            </select>
                            <div style="display:flex; flex-wrap:wrap; gap:5px;">
                                ${chipsRapidosHTML}
                            </div>
                            <input type="text"
                                value="${escaparHtml(t.notaNovedad)}"
                                oninput="window.actualizarDetalleNovedadShopper?.('${idBaseSafe}', ${idx}, 'nota', this.value, false, false)"
                                onchange="window.actualizarDetalleNovedadShopper?.('${idBaseSafe}', ${idx}, 'nota', this.value, true, false)"
                                placeholder="Detalle opcional (ej. vale $3.500 y dieron $2.000)..."
                                style="width:100%; box-sizing:border-box; min-height:38px; background:#080c12; color:#e6edf3; border:1px solid #30363d; border-radius:7px; padding:5px 9px; font-size:0.78rem;" />
                        </div>`
                        : ""
                }
            </div>`;
        })
        .join("");

    const adelantoBanner = pedido?.shopper?.requiereAdelantoMensajero
        ? `<div style="font-size:0.74rem; color:#00e5ff; background:rgba(0,229,255,0.08); border:1px solid rgba(0,229,255,0.35); border-radius:7px; padding:6px 9px; margin-bottom:8px;">
            💵 <strong>Adelanto autorizado en barra:</strong> Hasta $${Number(pedido.shopper.topeAdelantoCop || 0).toLocaleString("es-CO")} COP (pide tirilla).
           </div>`
        : "";

    return `
    <div id="bloque-checklist-shopper-origen"
        style="margin:10px 0; padding:11px; background:#0a0f17; border:1.5px solid ${colorBarra}; border-radius:12px; box-shadow:0 4px 18px rgba(0,0,0,0.35);">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:6px;">
            <strong style="color:${colorBarra}; font-family:'Fira Code',monospace; font-size:0.79rem;">
                🛒 AUDITORÍA SHOPPER (${resumen.auditados}/${resumen.total})
            </strong>
            <span style="font-size:0.68rem; padding:2px 7px; border-radius:999px; background:rgba(255,255,255,0.06); color:${colorBarra}; font-family:monospace; font-weight:bold;">
                ${resumen.todoRevisado ? "✅ LISTO PARA SALIR" : `FALTAN ${resumen.pendientes}`}
            </span>
        </div>

        <div style="width:100%; height:6px; background:#182130; border-radius:999px; overflow:hidden; margin-bottom:9px;">
            <div style="width:${resumen.porcentaje}%; height:100%; background:${colorBarra}; border-radius:999px; transition:width 0.28s ease;"></div>
        </div>

        ${adelantoBanner}
        ${itemsHTML}

        <button type="button"
            onclick="window.sincronizarReporteShopperConCliente?.('${idBaseSafe}', true)"
            style="width:100%; min-height:42px; margin-top:4px; border-radius:8px; font-family:'Fira Code',monospace; font-size:0.76rem; font-weight:bold; cursor:pointer;
            background:${resumen.conNovedad > 0 ? "#38121e" : "#102a1c"};
            border:1.5px solid ${resumen.conNovedad > 0 ? "#ff3366" : "#39ff14"};
            color:${resumen.conNovedad > 0 ? "#ff6b8b" : "#39ff14"};">
            ${
                resumen.conNovedad > 0
                    ? `📡 NOTIFICAR NOVEDAD AL CLIENTE (${resumen.conNovedad} NOV.)`
                    : "📡 CONFIRMAR PEDIDO COMPLETO AL CLIENTE"
            }
        </button>
    </div>`;
}

/**
 * Renderiza el resumen de SOLO LECTURA para el Punto de Destino (-FINAL).
 */
export function renderizarResumenShopperDestinoHTML(pedido) {
    if (!esPedidoConChecklistShopper(pedido)) {
        return "";
    }
    const tareas = obtenerTareasShopperNormalizadas(pedido);
    if (tareas.length === 0) return "";

    const resumen = resumirChecklistShopper(tareas);
    const tieneNovedades = resumen.conNovedad > 0;

    return `
    <div style="margin:8px 0; padding:9px 11px; background:#0d131d; border:1px solid ${tieneNovedades ? "#ff3366" : "#39ff14"}; border-radius:9px; font-size:0.76rem;">
        <div style="color:${tieneNovedades ? "#ff6b8b" : "#39ff14"}; font-family:'Fira Code',monospace; font-weight:bold;">
            🛒 ENCARGO SHOPPER VERIFICADO EN ORIGEN: ${resumen.completados}/${resumen.total} COMPLETOS
            ${tieneNovedades ? ` · ⚠️ ${resumen.conNovedad} NOVEDAD(ES)` : ""}
        </div>
        ${
            tieneNovedades
                ? `<div style="margin-top:5px; color:#ffb300; white-space:pre-line; line-height:1.4;">${escaparHtml(resumen.detalleNovedades.join("\n"))}</div>`
                : ""
        }
    </div>`;
}

function persistirRutaLocalYStore(listaBase) {
    if (!Array.isArray(listaBase)) return;

    window.__CACHE_PARADAS_MACONDO__ = listaBase;

    try {
        localStorage.setItem("macondo_ruta_activa", JSON.stringify(listaBase));
    } catch {
        // Ignorar cuota de almacenamiento
    }

    if (typeof window.guardarRutaZonificada === "function") {
        Promise.resolve(window.guardarRutaZonificada(listaBase)).catch((err) => {
            console.warn("⚠️ [SHOPPER_IDB]: No se pudo persistir checklist en IndexedDB:", err);
        });
    }
}

function obtenerYActualizarPedidosMemoria(idBase, mutadorFn, persistir = true) {
    const idNorm = String(idBase || "").trim().replace(/-(INICIO|FINAL)$/i, "");
    let pedidoActualizado = null;
    let listaMaestraParaPersistir = null;

    let rutaLocalStorage = [];
    try {
        rutaLocalStorage = JSON.parse(localStorage.getItem("macondo_ruta_activa") || "[]");
    } catch {
        rutaLocalStorage = [];
    }

    const listasPosibles = [
        window.__CACHE_PARADAS_MACONDO__,
        window.listaPedidosGlobal,
        window.paradasRutaActiva,
        rutaLocalStorage
    ];

    listasPosibles.forEach((lista) => {
        if (!Array.isArray(lista)) return;
        let huboCambioEnLista = false;

        lista.forEach((item) => {
            const itemBase = String(item?.contratoId || item?.id || "").trim().replace(/-(INICIO|FINAL)$/i, "");
            if (itemBase === idNorm) {
                const tareas = obtenerTareasShopperNormalizadas(item);
                mutadorFn(tareas);
                const resumen = resumirChecklistShopper(tareas);
                item.subModalidad = "SHOPPER_TAREAS";
                item.shopper = {
                    ...(item.shopper || {}),
                    habilitado: true,
                    tareas,
                    resumenOrigen: resumen,
                    ultimaActualizacionOrigen: new Date().toISOString()
                };
                pedidoActualizado = item;
                huboCambioEnLista = true;
            }
        });

        if (huboCambioEnLista && !listaMaestraParaPersistir) {
            listaMaestraParaPersistir = lista;
        }
    });

    if (persistir && listaMaestraParaPersistir) {
        persistirRutaLocalYStore(listaMaestraParaPersistir);
    }

    return pedidoActualizado;
}

function refrescarSuperficiesChecklist(refrescarModal = true) {
    if (navigator.vibrate) navigator.vibrate(18);
    window.refrescarUI?.();
    window.sincronizarBarraInferiorMapa?.();
    if (refrescarModal) {
        const modal = document.getElementById("modal-tactico-pedido");
        if (modal && modal.style.display === "flex") {
            window.refrescarModalModoPedido?.();
        }
    }
}

export function marcarItemShopperOrigen(idBase, index, nuevoEstado) {
    const pedido = obtenerYActualizarPedidosMemoria(idBase, (tareas) => {
        if (!tareas[index]) return;
        tareas[index].estadoItem = nuevoEstado;
        tareas[index].completada = nuevoEstado === "COMPLETADO";
    }, true);

    if (pedido) {
        refrescarSuperficiesChecklist(true);
        sincronizarReporteShopperConCliente(idBase, false);
    }
}

export function actualizarDetalleNovedadShopper(
    idBase,
    index,
    campo,
    valor,
    sincronizarAhora = true,
    refrescarModal = false
) {
    const pedido = obtenerYActualizarPedidosMemoria(idBase, (tareas) => {
        if (!tareas[index]) return;
        tareas[index].estadoItem = "NOVEDAD";
        tareas[index].completada = false;
        if (campo === "motivo") tareas[index].motivoNovedad = valor;
        if (campo === "nota") tareas[index].notaNovedad = String(valor || "").trim();
    }, true);

    if (!pedido) return;

    if (refrescarModal) {
        refrescarSuperficiesChecklist(true);
    }

    const claveTimer = `${idBase}_${index}`;
    if (timersSyncNotaNovedad.has(claveTimer)) {
        clearTimeout(timersSyncNotaNovedad.get(claveTimer));
        timersSyncNotaNovedad.delete(claveTimer);
    }

    if (sincronizarAhora) {
        sincronizarReporteShopperConCliente(idBase, false);
    } else {
        const timer = setTimeout(() => {
            timersSyncNotaNovedad.delete(claveTimer);
            sincronizarReporteShopperConCliente(idBase, false);
        }, 1200);
        timersSyncNotaNovedad.set(claveTimer, timer);
    }
}

/**
 * Envía el estado del Checklist Shopper en Origen a Firebase para informar
 * en vivo tanto al Remitente como al Destinatario en pwa-cliente.
 */
export async function sincronizarReporteShopperConCliente(idBase, mostrarConfirmacionUI = false) {
    const idNorm = String(idBase || "").trim().replace(/-(INICIO|FINAL)$/i, "");
    const pedido = obtenerYActualizarPedidosMemoria(idNorm, () => {}, false);
    if (!pedido || !pedido.shopper) return;

    const tareas = obtenerTareasShopperNormalizadas(pedido);
    const resumen = resumirChecklistShopper(tareas);
    const claveFb = sanitizarClaveFirebase(idNorm);
    const timestamp = Date.now();

    const textoEstado = resumen.conNovedad > 0
        ? `⚠️ Novedad en encargo Shopper (${resumen.completados}/${resumen.total} listos, ${resumen.conNovedad} novedad):\n${resumen.detalleNovedades.join("\n")}`
        : `✅ Pedido Shopper completo (${resumen.completados}/${resumen.total} artículos verificados en origen). El mensajero va con tu pedido completo.`;

    const payloadNotif = {
        contratoId: idNorm.startsWith("#") ? idNorm : `#${idNorm}`,
        etapa: resumen.conNovedad > 0 ? "SHOPPER_NOVEDAD_ORIGEN" : "SHOPPER_COMPLETO_ORIGEN",
        timestamp,
        mensajeRemitente: `🛒 [ORIGEN ${idNorm}] ${textoEstado}`,
        mensajeDestinatario: `🛒 [TU PEDIDO ${idNorm}] ${textoEstado}`,
        shopperChecklist: tareas,
        shopperResumen: resumen
    };

    try {
        await Promise.all([
            fetch(`${FIREBASE_RTDB_BASE}/transito_pedidos/${encodeURIComponent(claveFb)}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    shopper: pedido.shopper,
                    presenciaMensajero: payloadNotif,
                    ultimaActualizacion: new Date().toISOString()
                })
            }),
            fetch(`${FIREBASE_RTDB_BASE}/notificaciones_pedidos/${encodeURIComponent(claveFb)}.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payloadNotif)
            })
        ]);

        if (mostrarConfirmacionUI) {
            alert(`📡 Reporte enviado al Remitente y Destinatario:\n\n${textoEstado}`);
        }
    } catch (err) {
        console.warn("⚠️ [SHOPPER_SYNC]: No se pudo enviar reporte en vivo (modo offline):", err);
        if (mostrarConfirmacionUI) {
            alert("⚠️ Sin conexión a internet: el checklist quedó guardado localmente y se sincronizará al recuperar señal.");
        }
    }
}

if (typeof window !== "undefined") {
    window.marcarItemShopperOrigen = marcarItemShopperOrigen;
    window.actualizarDetalleNovedadShopper = actualizarDetalleNovedadShopper;
    window.sincronizarReporteShopperConCliente = sincronizarReporteShopperConCliente;
}