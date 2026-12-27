/**
 * PROTOCOLO MACONDO SOLAR - MONITOR RTDB Y NOVEDADES TERRITORIALES EN VIVO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-notificaciones-vivo.js
 */

import { FIREBASE_DB_URL, estadoCliente } from "./cliente-config.js";
import { obtenerEnviosLocales } from "./cliente-persistencia.js";
import { aprobarNovedadYRecompensar } from "../../shared/novedad-direccion-sync.js";
import { buscarContratoEntrante } from "./cliente-receptor-bitacora.js";

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

const notificacionesMostradas = new Set();
const MAX_NOTIFICACIONES_CACHE = 200;
let usarCanalRespaldoTransito = false;

function sanitizarClaveFirebase(id) {
    return String(id || "").trim().replace(/[.#$\[\]\/]/g, "_");
}

function escaparHtml(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function registrarHuella(huella) {
    if (notificacionesMostradas.has(huella)) return false;
    if (notificacionesMostradas.size >= MAX_NOTIFICACIONES_CACHE) {
        const masAntigua = notificacionesMostradas.values().next().value;
        notificacionesMostradas.delete(masAntigua);
    }
    notificacionesMostradas.add(huella);
    return true;
}

export function mostrarBannerPresenciaMensajero(texto) {
    let banner = document.getElementById("banner-presencia-mensajero-pwa");
    if (!banner) {
        banner = document.createElement("div");
        banner.id = "banner-presencia-mensajero-pwa";
        banner.setAttribute("role", "status");
        banner.setAttribute("aria-live", "assertive");
        banner.style.cssText =
            "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;width:min(94vw,460px);" +
            "background:#0d1117;border:1.5px solid #39ff14;color:#e6ffed;padding:12px 14px;border-radius:10px;" +
            "font-family:'Fira Code',monospace;font-size:0.8rem;box-shadow:0 8px 24px rgba(0,255,102,0.28);";
        document.body.appendChild(banner);
    }

    banner.replaceChildren();
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "display:flex;justify-content:space-between;align-items:flex-start;gap:10px;";

    const info = document.createElement("div");
    const titulo = document.createElement("strong");
    titulo.style.cssText = "color:#39ff14;display:block;margin-bottom:4px;";
    titulo.textContent = "📡 AVISO EN VIVO MACONDO";
    const cuerpo = document.createElement("span");
    cuerpo.textContent = texto;
    info.append(titulo, cuerpo);

    const btnCerrar = document.createElement("button");
    btnCerrar.type = "button";
    btnCerrar.setAttribute("aria-label", "Cerrar aviso");
    btnCerrar.style.cssText = "background:transparent;border:none;color:#9ab;font-size:1rem;cursor:pointer;";
    btnCerrar.textContent = "✕";
    btnCerrar.addEventListener("click", () => banner.remove());

    wrapper.append(info, btnCerrar);
    banner.appendChild(wrapper);

    if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
        try { navigator.vibrate([120, 60, 120]); } catch { /* noop */ }
    }
    if ("Notification" in window && Notification.permission === "granted") {
        new Notification("Macondo Mensajería", { body: texto });
    }
}

function mostrarModalConfirmacionNovedad(idUpper, novedad, rolCliente) {
    if (document.getElementById("modal-confirmar-novedad-cliente")) return;

    const coords = novedad.coordsPropuestas || {};
    const latNum = Number(coords.lat);
    const lngNum = Number(coords.lng ?? coords.lon);
    const coordsValidas = Number.isFinite(latNum) && Number.isFinite(lngNum);
    const dirPropuesta = coords.direccion || "Nueva ubicación sugerida en mapa";
    const encodedKey = encodeURIComponent(sanitizarClaveFirebase(`#${idUpper}`));

    const liqAnt = novedad.liquidacionAnterior || null;
    const liqProp = novedad.liquidacionPropuesta || null;
    const totalAnt = Number(liqAnt?.cobro_total_cliente_cop);
    const totalNuevo = Number(liqProp?.cobro_total_cliente_cop);
    const honorarioNuevo = Number(liqProp?.honorario_mensajero_cop);
    const distNueva = liqProp?.distancia_km;

    const bloqueTarifa = Number.isFinite(totalNuevo)
        ? `
            <div style="background:#0c2219;border:1px solid #00ff88;border-radius:8px;padding:8px;font-size:0.78rem;margin-bottom:10px;">
                <strong style="color:#00ff88;display:block;margin-bottom:4px;">💰 Nueva tarifa del trayecto</strong>
                ${Number.isFinite(totalAnt) ? `<div><strong>Anterior:</strong> <span style="text-decoration:line-through;color:#9bb;">$${totalAnt.toLocaleString("es-CO")} COP</span></div>` : ""}
                <div><strong>Nuevo total:</strong> <span style="color:#00ff88;font-weight:800;">$${totalNuevo.toLocaleString("es-CO")} COP</span></div>
                ${Number.isFinite(honorarioNuevo) ? `<div><strong>Honorario mensajero:</strong> $${honorarioNuevo.toLocaleString("es-CO")} COP</div>` : ""}
                ${distNueva ? `<div><strong>Nueva distancia:</strong> ${escaparHtml(distNueva)} km</div>` : ""}
            </div>`
        : "";

    const modal = document.createElement("div");
    modal.id = "modal-confirmar-novedad-cliente";
    modal.style.cssText =
        "position:fixed;inset:0;z-index:100100;background:rgba(0,0,0,0.75);" +
        "display:flex;align-items:center;justify-content:center;padding:14px;";

    modal.innerHTML = `
        <div style="width:100%;max-width:400px;background:#0d1714;border:1.5px solid #ffd166;border-radius:14px;padding:16px;color:#eef7f2;font-family:sans-serif;">
            <strong style="color:#ffd166;font-size:0.95rem;display:block;margin-bottom:6px;">
                📍 Confirmación de Ubicación (#${escaparHtml(idUpper)})
            </strong>
            <p style="font-size:0.8rem;color:#c7ddd2;margin:0 0 8px 0;">
                El mensajero reporta: <b>${escaparHtml(novedad.motivo || novedad.tipo)}</b>
            </p>
            <div style="background:#07110e;border:1px solid #2b4d3f;border-radius:8px;padding:8px;font-size:0.78rem;margin-bottom:10px;">
                <div><strong>Punto:</strong> ${escaparHtml(novedad.puntoAfectado || "DESTINO")}</div>
                <div><strong>Dirección sugerida:</strong> ${escaparHtml(dirPropuesta)}</div>
                ${coordsValidas ? `<div><strong>Coords:</strong> ${latNum.toFixed(6)}, ${lngNum.toFixed(6)}</div>` : ""}
                ${novedad.nota ? `<div><strong>Nota:</strong> ${escaparHtml(novedad.nota)}</div>` : ""}
            </div>
            ${bloqueTarifa}
            <div style="display:flex;gap:8px;">
                <button type="button" id="btn-rechazar-novedad-cli"
                    style="flex:1;padding:9px;border-radius:8px;border:1px solid #ff5c77;background:transparent;color:#ff5c77;font-weight:700;cursor:pointer;">
                    Rechazar
                </button>
                <button type="button" id="btn-aprobar-novedad-cli" ${coordsValidas ? "" : "disabled"}
                    style="flex:2;padding:9px;border-radius:8px;border:none;background:${coordsValidas ? "#00ff88" : "#445"};color:#081611;font-weight:800;cursor:${coordsValidas ? "pointer" : "not-allowed"};">
                    ✅ Aprobar Tarifa y Ruta
                </button>
            </div>
        </div>`;

    document.body.appendChild(modal);

    document.getElementById("btn-rechazar-novedad-cli")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Enviando...";
        try {
            await Promise.all([
                fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/novedadTerritorial/estado.json`, {
                    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify("RECHAZADO")
                }).catch(() => null),
                fetch(`${BASE_RTDB_URL}/notificaciones_pedidos/${encodedKey}/novedadTerritorial/estado.json`, {
                    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify("RECHAZADO")
                }).catch(() => null)
            ]);
            modal.remove();
            mostrarBannerPresenciaMensajero(`↩️ Mantuviste la ubicación y tarifa original para #${idUpper}.`);
        } catch (err) {
            console.error("❌ [RECHAZAR_NOVEDAD_ERROR]:", err);
            btn.disabled = false;
            btn.textContent = "Rechazar";
        }
    });

    document.getElementById("btn-aprobar-novedad-cli")?.addEventListener("click", async (e) => {
        if (!coordsValidas) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "Aplicando...";
        try {
            const res = await aprobarNovedadYRecompensar({
                firebaseDbUrl: BASE_RTDB_URL,
                contratoId: `#${idUpper}`,
                novedadActual: novedad,
                nuevaDireccion: dirPropuesta,
                nuevasCoords: { lat: latNum, lng: lngNum },
                aprobadoPor: rolCliente
            });
            modal.remove();
            const nuevoTotalFinal = res?.liquidacion?.cobro_total_cliente_cop;
            const detalle = Number.isFinite(nuevoTotalFinal)
                ? ` Nuevo total: $${nuevoTotalFinal.toLocaleString("es-CO")} COP.`
                : "";
            mostrarBannerPresenciaMensajero(`✅ Ubicación y tarifa aprobadas para #${idUpper}.${detalle}`);
        } catch (err) {
            console.error("❌ [APROBAR_NOVEDAD_ERROR]:", err);
            btn.disabled = false;
            btn.textContent = "✅ Aprobar Tarifa y Ruta";
        }
    });
}

async function consultarNotificacionContrato(claveFb) {
    const encodedKey = encodeURIComponent(claveFb);
    let notif = null;
    let novedad = null;

    if (!usarCanalRespaldoTransito) {
        const resp = await fetch(`${BASE_RTDB_URL}/notificaciones_pedidos/${encodedKey}.json`, { cache: "no-store" });
        if (resp.status === 401 || resp.status === 403) {
            usarCanalRespaldoTransito = true;
        } else if (resp.ok) {
            const data = await resp.json();
            if (data) {
                notif = data;
                novedad = data.novedadTerritorial || null;
            }
        }
    }

    if (!notif || !novedad) {
        const [respPres, respNov] = await Promise.all([
            !notif ? fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/presenciaMensajero.json`, { cache: "no-store" }) : Promise.resolve(null),
            !novedad ? fetch(`${BASE_RTDB_URL}/transito_pedidos/${encodedKey}/novedadTerritorial.json`, { cache: "no-store" }) : Promise.resolve(null)
        ]);
        if (respPres?.ok) notif = await respPres.json();
        if (respNov?.ok) novedad = await respNov.json();
    }

    return { notif, novedad };
}

export async function revisarNotificacionesPedidoCliente() {
    if (!navigator.onLine) return;

    const enviosPersistidos = typeof obtenerEnviosLocales === "function" ? obtenerEnviosLocales() : [];
    let enviosLegacy = [];
    try { enviosLegacy = JSON.parse(localStorage.getItem("macondo_envios_cliente") || "[]"); } catch { enviosLegacy = []; }

    const todosEnvios = [
        ...(Array.isArray(enviosPersistidos) ? enviosPersistidos : []),
        ...(Array.isArray(enviosLegacy) ? enviosLegacy : [])
    ];

    const idsRemitente = new Set(
        todosEnvios
            .filter((e) => !["FINALIZADA", "FINALIZADO", "ENTREGADO", "CANCELADO"].includes(String(e?.estado || "").toUpperCase()))
            .map((e) => String(e?.id || "").trim().replace(/^#+/, "").toUpperCase())
            .filter(Boolean)
    );

    const idReceptorActivo = String(estadoCliente?.contratoEnRecepcionId || "").trim().replace(/^#+/, "").toUpperCase();
    const contratos = new Set(idsRemitente);
    if (idReceptorActivo) contratos.add(idReceptorActivo);
    if (contratos.size === 0) return;

    for (const idUpper of contratos) {
        try {
            const { notif, novedad } = await consultarNotificacionContrato(sanitizarClaveFirebase(`#${idUpper}`));
            const esRemitente = idsRemitente.has(idUpper);
            const esDestinatario = Boolean(idReceptorActivo) && idReceptorActivo === idUpper;

            if (novedad && novedad.estado === "PENDIENTE_APROBACION") {
                const aplicaA = String(novedad.notificarA || "AMBOS").toUpperCase();
                const corresponde =
                    aplicaA === "AMBOS" ||
                    (aplicaA === "REMITENTE" && esRemitente) ||
                    (aplicaA === "DESTINATARIO" && esDestinatario);
                if (corresponde && registrarHuella(`NOV_${idUpper}_${novedad.creadoMs}`)) {
                    mostrarModalConfirmacionNovedad(idUpper, novedad, esDestinatario ? "DESTINATARIO" : "REMITENTE");
                }
            }

            if (notif && notif.etapa && notif.timestamp && registrarHuella(`${idUpper}_${notif.etapa}_${notif.timestamp}`)) {
                const mensaje =
                    (esDestinatario ? notif.mensajeDestinatario : notif.mensajeRemitente) ||
                    (esDestinatario
                        ? `🛵 El mensajero llegó al destino para el envío #${idUpper}. Ten lista tu llave token.`
                        : `🛵 El mensajero está en el punto de recogida para #${idUpper}.`);
                mostrarBannerPresenciaMensajero(mensaje);
                if (esDestinatario) await buscarContratoEntrante(`#${idUpper}`);
            }
        } catch { /* microcorte */ }
    }
}

export function iniciarMonitorNotificacionesPedidoCliente() {
    if ("Notification" in window && Notification.permission === "default") {
        const pedir = () => Notification.requestPermission().catch(() => null);
        window.addEventListener("pointerdown", pedir, { once: true });
        window.addEventListener("keydown", pedir, { once: true });
    }
    revisarNotificacionesPedidoCliente();
    if (window.__monitorNotifClienteInterval) clearInterval(window.__monitorNotifClienteInterval);
    window.__monitorNotifClienteInterval = setInterval(revisarNotificacionesPedidoCliente, 5000);
}