/**
 * PROTOCOLO MACONDO - PROPUESTA DE NUEVA UBICACIÓN DESDE MENÚ ORBITAL
 * Ruta: pwa-gremio-mensajeria/pwa-mensajero/modulos/mapa/marcadores/sugerir-ubicacion-pedido.js
 */

import { reportarNovedadTerritorial } from "../../../../shared/novedad-direccion-sync.js";

const FIREBASE_DB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
const MAX_ESPERA_MS = 15 * 60 * 1000;

let timerEsperaAprobacion = null;

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function normalizarClaveContrato(contratoId) {
    const limpio = String(contratoId || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .replace(/^[#_]+/, "")
        .toUpperCase();
    return limpio ? `_${limpio}` : "";
}

function mostrarBannerEspera(texto, estado = "espera") {
    let banner = document.getElementById("banner-espera-ubicacion");
    if (!banner) {
        banner = document.createElement("div");
        banner.id = "banner-espera-ubicacion";
        banner.style.cssText =
            "position:fixed; top:68px; left:50%; transform:translateX(-50%); z-index:99998; " +
            "max-width:92vw; padding:8px 14px; border-radius:10px; font-size:0.78rem; " +
            "font-family:'Fira Code', monospace; box-shadow:0 4px 18px rgba(0,0,0,0.55);";
        document.body.appendChild(banner);
    }

    const paleta = {
        espera: { bg: "#1c190b", border: "#ffd166", color: "#ffd166" },
        aprobado: { bg: "#091f16", border: "#00ff88", color: "#00ff88" },
        rechazado: { bg: "#240d13", border: "#ff3366", color: "#ff3366" }
    }[estado] || { bg: "#1c190b", border: "#ffd166", color: "#ffd166" };

    banner.style.background = paleta.bg;
    banner.style.border = `1px solid ${paleta.border}`;
    banner.style.color = paleta.color;
    banner.textContent = texto;
}

function ocultarBannerEspera(delayMs = 4000) {
    setTimeout(() => {
        document.getElementById("banner-espera-ubicacion")?.remove();
    }, delayMs);
}

export function detenerEscuchaAprobacionUbicacion() {
    if (timerEsperaAprobacion) {
        clearInterval(timerEsperaAprobacion);
        timerEsperaAprobacion = null;
    }
}

export function abrirModalSugerirUbicacion(parada, coordsSugeridas = null) {
    document.getElementById("modal-sugerir-ubicacion")?.remove();

    const contratoId =
        parada?.contratoId || String(parada?.id || "").replace(/-(INICIO|FINAL|REC|ENT)$/i, "");
    const esOrigen =
        String(parada?.tipoParada || "").toUpperCase() === "RECOGIDA" || /-INICIO$/i.test(parada?.id || "");
    const puntoDefault = esOrigen ? "ORIGEN" : "DESTINO";
    const receptorDefault = esOrigen ? "REMITENTE" : "DESTINATARIO";

    const latInicial = Number(coordsSugeridas?.lat ?? parada?.lat ?? 0).toFixed(6);
    const lngInicial = Number(coordsSugeridas?.lng ?? parada?.lng ?? 0).toFixed(6);

    const modal = document.createElement("div");
    modal.id = "modal-sugerir-ubicacion";
    modal.style.cssText =
        "position:fixed; inset:0; z-index:100001; background:rgba(0,0,0,0.72); " +
        "display:flex; align-items:center; justify-content:center; padding:14px;";

    modal.innerHTML = `
        <div style="width:100%; max-width:390px; background:#0d1714; border:1px solid #00ff88; border-radius:14px; padding:16px; color:#eef7f2; font-family:sans-serif;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <strong style="color:#00ff88; font-size:0.95rem;">📍 Sugerir Nueva Ubicación</strong>
                <button type="button" id="btn-cerrar-sugerir-ubi" style="background:none; border:none; color:#aaa; font-size:1.1rem; cursor:pointer;">✕</button>
            </div>

            <div style="font-size:0.75rem; color:#9bb7aa; margin-bottom:10px;">
                Contrato: <strong style="color:#ffd166;">${escaparHTML(contratoId)}</strong> · Punto: <strong>${puntoDefault}</strong>
            </div>

            <label style="display:block; font-size:0.75rem; margin-bottom:4px;">Motivo del reporte</label>
            <select id="sel-motivo-ubi" style="width:100%; padding:8px; margin-bottom:8px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#fff;">
                <option value="DIRECCION_NO_COINCIDE">La dirección no coincide con el punto</option>
                <option value="DIRECCION_NO_EXISTE">La dirección no existe</option>
                <option value="AJUSTE_PRECISION_PIN">Ajuste fino de esquina / cruce</option>
                <option value="${esOrigen ? "REMITENTE_NO_ENCONTRADO" : "DESTINATARIO_NO_ENCONTRADO"}">
                    No se encuentra al ${esOrigen ? "remitente" : "destinatario"}
                </option>
            </select>

            <label style="display:block; font-size:0.75rem; margin-bottom:4px;">Solicitar aprobación a</label>
            <select id="sel-receptor-ubi" style="width:100%; padding:8px; margin-bottom:8px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#fff;">
                <option value="${receptorDefault}" selected>${receptorDefault}</option>
                <option value="AMBOS">AMBOS (Remitente y Destinatario)</option>
            </select>

            <label style="display:block; font-size:0.75rem; margin-bottom:4px;">Dirección sugerida / referencia</label>
            <input id="inp-dir-sugerida" type="text" value="${escaparHTML(parada?.direccion || "")}" placeholder="Ej. Cra 66 # 10-50 esquina parque"
                style="width:100%; padding:8px; margin-bottom:8px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#fff; box-sizing:border-box;" />

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
                <div>
                    <label style="font-size:0.72rem; color:#8faea2;">Latitud</label>
                    <input id="inp-lat-sugerida" type="number" step="0.000001" value="${latInicial}"
                        style="width:100%; padding:7px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#ffd166; box-sizing:border-box;" />
                </div>
                <div>
                    <label style="font-size:0.72rem; color:#8faea2;">Longitud</label>
                    <input id="inp-lng-sugerida" type="number" step="0.000001" value="${lngInicial}"
                        style="width:100%; padding:7px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#ffd166; box-sizing:border-box;" />
                </div>
            </div>

            <textarea id="txt-nota-ubi" rows="2" placeholder="Nota breve para el cliente (ej. estoy frente al portón verde)..."
                style="width:100%; padding:8px; margin-bottom:8px; border-radius:8px; border:1px solid #2b4d3f; background:#07110e; color:#fff; box-sizing:border-box;"></textarea>

            <div style="font-size:0.72rem; color:#8faea2; margin-bottom:10px;">
                ℹ️ Al enviar se recalculará automáticamente la nueva tarifa y se mostrará al cliente para su confirmación.
            </div>

            <div style="display:flex; gap:8px;">
                <button type="button" id="btn-usar-gps-ubi" style="flex:1; padding:8px; border-radius:8px; border:1px solid #00e5ff; background:transparent; color:#00e5ff; font-size:0.75rem; cursor:pointer;">
                    📡 Usar mi GPS
                </button>
                <button type="button" id="btn-enviar-propuesta-ubi" style="flex:2; padding:8px; border-radius:8px; border:none; background:#00ff88; color:#081611; font-weight:800; font-size:0.8rem; cursor:pointer;">
                    Calcular Tarifa y Enviar
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    document.getElementById("btn-cerrar-sugerir-ubi")?.addEventListener("click", () => modal.remove());

    document.getElementById("btn-usar-gps-ubi")?.addEventListener("click", () => {
        const pos = window.posicionActualMensajero || window.ultimaUbicacionGpsMensajero;
        if (pos && Number.isFinite(Number(pos.lat)) && Number.isFinite(Number(pos.lng))) {
            document.getElementById("inp-lat-sugerida").value = Number(pos.lat).toFixed(6);
            document.getElementById("inp-lng-sugerida").value = Number(pos.lng).toFixed(6);
        }
    });

    document.getElementById("btn-enviar-propuesta-ubi")?.addEventListener("click", async () => {
        const tipoNovedad = document.getElementById("sel-motivo-ubi").value;
        const notificarA = document.getElementById("sel-receptor-ubi").value;
        const nuevaDir = document.getElementById("inp-dir-sugerida").value.trim();
        const lat = Number(document.getElementById("inp-lat-sugerida").value);
        const lng = Number(document.getElementById("inp-lng-sugerida").value);
        const nota = document.getElementById("txt-nota-ubi").value.trim();

        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) < 0.1) {
            alert("Ingresa coordenadas válidas dentro de Cali.");
            return;
        }

        const btn = document.getElementById("btn-enviar-propuesta-ubi");
        btn.disabled = true;
        btn.textContent = "Calculando y enviando...";

        try {
            const novedad = await reportarNovedadTerritorial({
                firebaseDbUrl: FIREBASE_DB_URL,
                contratoId,
                faseActual: window.fasePedidoActual || parada?.estado || "EN_RUTA",
                tipoNovedad,
                puntoAfectado: puntoDefault,
                destinatarioNotificacion: notificarA,
                nota: nota || `Sugerencia: ${nuevaDir}`,
                mensajeroId: window.perfilMensajeroActivo?.codigo || "MCN-LOCAL",
                coordsPropuestas: { lat, lng, direccion: nuevaDir }
            });

            modal.remove();
            const totalProp = Number(novedad?.liquidacionPropuesta?.cobro_total_cliente_cop);
            const txtPrecio = Number.isFinite(totalProp)
                ? ` (Nuevo total propuesto: $${totalProp.toLocaleString("es-CO")} COP)`
                : "";
            mostrarBannerEspera(
                `⏳ Esperando aprobación del ${notificarA.toLowerCase()} para ${contratoId}${txtPrecio}...`,
                "espera"
            );
            iniciarEscuchaAprobacionUbicacion(contratoId, puntoDefault, novedad.creadoMs);
        } catch (err) {
            console.error("❌ [SUGERIR_UBI_ERROR]:", err);
            alert("No se pudo enviar la propuesta. Verifica tu conexión.");
            btn.disabled = false;
            btn.textContent = "Calcular Tarifa y Enviar";
        }
    });
}

export function iniciarEscuchaAprobacionUbicacion(contratoId, puntoAfectado, creadoMsEsperado = null) {
    detenerEscuchaAprobacionUbicacion();
    const clave = normalizarClaveContrato(contratoId);
    if (!clave) return;

    const inicioMs = Date.now();

    timerEsperaAprobacion = setInterval(async () => {
        if (Date.now() - inicioMs > MAX_ESPERA_MS) {
            detenerEscuchaAprobacionUbicacion();
            mostrarBannerEspera(
                `⏱️ Tiempo de espera agotado para ${contratoId}. Puedes reenviar la propuesta si el cliente no ha respondido.`,
                "rechazado"
            );
            ocultarBannerEspera(6000);
            return;
        }

        try {
            const resp = await fetch(`${FIREBASE_DB_URL}/transito_pedidos/${clave}.json`, { cache: "no-store" });
            if (!resp.ok) return;
            const pedido = await resp.json();
            const nov = pedido?.novedadTerritorial;
            if (!nov) return;

            if (creadoMsEsperado && nov.creadoMs && Number(nov.creadoMs) !== Number(creadoMsEsperado)) {
                return;
            }

            if (nov.estado === "RECHAZADO") {
                detenerEscuchaAprobacionUbicacion();
                mostrarBannerEspera(
                    "❌ El cliente rechazó la ubicación y tarifa sugerida. Mantén el punto original.",
                    "rechazado"
                );
                ocultarBannerEspera(6000);
                return;
            }

            if (nov.estado === "APROBADO" && nov.nuevasCoords) {
                detenerEscuchaAprobacionUbicacion();

                const liqFinal = pedido.liquidacion || nov.liquidacionFinal || nov.liquidacionPropuesta || null;
                const rec = nov.recompensaAcreditada;
                const totalFinal = Number(liqFinal?.cobro_total_cliente_cop);
                const txtRec = rec ? ` · +${rec.cantidad} ${rec.tipo}` : "";
                const txtTarifa = Number.isFinite(totalFinal)
                    ? ` · Tarifa confirmada: $${totalFinal.toLocaleString("es-CO")} COP`
                    : "";

                if (typeof window.recargarMapaCompleto === "function") {
                    await window.recargarMapaCompleto();
                }
                if (typeof window.refrescarConsolaOperacionesUI === "function") {
                    await window.refrescarConsolaOperacionesUI();
                }

                mostrarBannerEspera(
                    `✅ ${puntoAfectado} actualizado y aprobado${txtTarifa}${txtRec}`,
                    "aprobado"
                );
                ocultarBannerEspera(8000);
            }
        } catch (err) {
            console.warn("⚠️ [ESPERA_UBI_POLL]: Reintentando...", err);
        }
    }, 3500);
}

window.abrirModalSugerirUbicacion = abrirModalSugerirUbicacion;
window.detenerEscuchaAprobacionUbicacion = detenerEscuchaAprobacionUbicacion;