/**
 * PROTOCOLO MACONDO - MONITOR DE TARIFA ACTUALIZADA EN PWA MENSAJERO
 * Escucha la aprobación/rechazo de novedadTerritorial en Firebase,
 * actualiza IndexedDB (incluyendo historial de novedades) y notifica al mensajero.
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { leerRegistroFirebase, sanitizarClaveFirebase } from "../firebase-pool-config.js";

const STORAGE_HUELLAS_KEY = "MACONDO_NOVEDAD_TARIFA_HUELLAS";
const huellasProcesadas = cargarHuellasPersistidas();
let revisandoEnCurso = false;

function cargarHuellasPersistidas() {
    try {
        const raw = sessionStorage.getItem(STORAGE_HUELLAS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr : []);
    } catch {
        return new Set();
    }
}

function registrarHuellaProcesada(huella) {
    huellasProcesadas.add(huella);
    try {
        sessionStorage.setItem(STORAGE_HUELLAS_KEY, JSON.stringify(Array.from(huellasProcesadas).slice(-120)));
    } catch {
        // Ignorar si sessionStorage está lleno o bloqueado
    }
}

function normalizarBase(id) {
    return String(id || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .toUpperCase();
}

function mostrarToastTarifaMensajero(texto, esAprobado = true) {
    let banner = document.getElementById("banner-tarifa-novedad-mensajero");
    if (!banner) {
        banner = document.createElement("div");
        banner.id = "banner-tarifa-novedad-mensajero";
        banner.style.cssText =
            "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:100120;" +
            "width:min(94vw,430px);padding:12px 14px;border-radius:10px;" +
            "font-family:monospace;font-size:0.8rem;box-shadow:0 8px 24px rgba(0,0,0,0.45);";
        document.body.appendChild(banner);
    }

    const color = esAprobado ? "#00ff88" : "#ff5c77";
    banner.style.background = "#0d1117";
    banner.style.border = `1.5px solid ${color}`;
    banner.style.color = "#e6ffed";
    banner.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
            <div>
                <strong style="color:${color};display:block;margin-bottom:3px;">
                    ${esAprobado ? "💰 TARIFA ACTUALIZADA CONFIRMADA" : "↩️ CAMBIO DE UBICACIÓN RECHAZADO"}
                </strong>
                <span>${texto}</span>
            </div>
            <button type="button" id="btn-cerrar-banner-tarifa" style="background:none;border:none;color:#9ab;font-size:1rem;cursor:pointer;">✕</button>
        </div>
    `;
    banner.querySelector("#btn-cerrar-banner-tarifa")?.addEventListener("click", () => banner.remove());

    if (navigator.userActivation?.hasBeenActive && typeof navigator.vibrate === "function") {
        try {
            navigator.vibrate(esAprobado ? [120, 60, 180] : [100]);
        } catch {
            // Ignorar
        }
    }

    if ("Notification" in window && Notification.permission === "granted") {
        new Notification(esAprobado ? "Macondo · Tarifa actualizada" : "Macondo · Cambio rechazado", {
            body: texto
        });
    }
}

async function revisarNovedadesContratosActivos() {
    if (!navigator.onLine || revisandoEnCurso) return;
    revisandoEnCurso = true;

    try {
        const paradas = await obtenerParadasGuardadas();
        if (!Array.isArray(paradas) || paradas.length === 0) return;

        const contratosUnicos = new Set(
            paradas
                .map((p) => normalizarBase(p.contratoId || p.id))
                .filter(Boolean)
        );

        for (const idBase of contratosUnicos) {
            try {
                const claveFb = sanitizarClaveFirebase(`#${idBase}`);
                const remoto = await leerRegistroFirebase("transito_pedidos", claveFb);
                const nov = remoto?.novedadTerritorial;
                if (!nov || !nov.estado) continue;

                const nuevaLiq = remoto.liquidacion || nov.liquidacionFinal || nov.liquidacionPropuesta;
                const nuevoTotal = Number(nuevaLiq?.cobro_total_cliente_cop);
                const nuevoHonorario = Number(nuevaLiq?.honorario_mensajero_cop);
                const distKm = nuevaLiq?.distancia_km ?? null;

                if (nov.estado === "APROBADO") {
                    const huella = `APR_${idBase}_${nov.aprobadoMs || nov.creadoMs}_${Number.isFinite(nuevoTotal) ? nuevoTotal : "NA"}`;
                    if (huellasProcesadas.has(huella)) continue;
                    registrarHuellaProcesada(huella);

                    const punto = nov.puntoAfectado === "ORIGEN" ? "ORIGEN" : "DESTINO";
                    const nuevasCoords = nov.nuevasCoords || nov.coordsPropuestas;
                    const registroNovedad = {
                        tipo: nov.tipo || "AJUSTE_TARIFA_TRAYECTO",
                        detalle:
                            nov.motivo ||
                            nov.nota ||
                            `Reubicación de ${punto}${nov.nuevaDireccion ? ` (${nov.nuevaDireccion})` : ""}${Number.isFinite(nuevoTotal) ? ` — Nuevo total $${nuevoTotal.toLocaleString("es-CO")} COP` : ""}${distKm ? ` · ${distKm} km` : ""}`,
                        nuevoTotal: Number.isFinite(nuevoTotal) ? nuevoTotal : null,
                        nuevoHonorario: Number.isFinite(nuevoHonorario) ? nuevoHonorario : null,
                        distanciaKm: distKm,
                        aprobadoPor: nov.aprobadoPor || nov.emisorCodigoMcn || "CLIENTE",
                        firma: nov.firmaAprobacion || nov.estado || "APROBADO",
                        creadoMs: nov.creadoMs || null,
                        fecha: nov.aprobadoMs
                            ? new Date(Number(nov.aprobadoMs)).toISOString()
                            : new Date(Number(nov.creadoMs || Date.now())).toISOString()
                    };

                    const paradasFrescas = await obtenerParadasGuardadas();
                    const actualizadas = paradasFrescas.map((p) => {
                        if (normalizarBase(p.contratoId || p.id) !== idBase) return p;
                        const esParadaOrigen = p.tipoParada === "RECOGIDA" || String(p.id).endsWith("-INICIO");
                        const actualizarCoords =
                            (punto === "ORIGEN" && esParadaOrigen) || (punto === "DESTINO" && !esParadaOrigen);

                        const historialPrevio = Array.isArray(p.novedades) ? [...p.novedades] : [];
                        const yaRegistrada = historialPrevio.some(
                            (item) =>
                                item?.creadoMs &&
                                registroNovedad.creadoMs &&
                                item.creadoMs === registroNovedad.creadoMs &&
                                item.nuevoTotal === registroNovedad.nuevoTotal
                        );
                        if (!yaRegistrada) historialPrevio.push(registroNovedad);

                        return {
                            ...p,
                            liquidacion: nuevaLiq ? { ...(p.liquidacion || {}), ...nuevaLiq } : p.liquidacion,
                            precioEspecifico: nuevaLiq?.cobro_total_cliente_cop ?? p.precioEspecifico,
                            novedadTerritorial: nov,
                            novedades: historialPrevio,
                            ...(actualizarCoords && nuevasCoords?.lat
                                ? {
                                      direccion: nov.nuevaDireccion || p.direccion,
                                      lat: Number(nuevasCoords.lat),
                                      lng: Number(nuevasCoords.lng),
                                      coordenadas: { lat: Number(nuevasCoords.lat), lng: Number(nuevasCoords.lng) }
                                  }
                                : {})
                        };
                    });

                    await guardarRutaZonificada(actualizadas);
                    window.__CACHE_PARADAS_MACONDO__ = actualizadas;

                    const texto = Number.isFinite(nuevoTotal)
                        ? `Pedido #${idBase}: Nuevo total $${nuevoTotal.toLocaleString("es-CO")} COP (tu honorario: $${(Number.isFinite(nuevoHonorario) ? nuevoHonorario : nuevoTotal - 500).toLocaleString("es-CO")} COP${distKm ? ` · ${distKm} km` : ""}).`
                        : `Pedido #${idBase}: El cliente aprobó la nueva ubicación.`;

                    console.log("💰 [TARIFA_ACTUALIZADA_MENSAJERO]:", texto);
                    mostrarToastTarifaMensajero(texto, true);

                    window.dispatchEvent(new CustomEvent("macondo:ruta-actualizada"));
                    await window.refrescarConsolaOperacionesUI?.();
                    await window.sincronizarBarraInferiorMapa?.();
                } else if (nov.estado === "RECHAZADO") {
                    const huella = `REJ_${idBase}_${nov.creadoMs}`;
                    if (huellasProcesadas.has(huella)) continue;
                    registrarHuellaProcesada(huella);

                    mostrarToastTarifaMensajero(
                        `Pedido #${idBase}: El cliente mantuvo la ubicación y tarifa original.`,
                        false
                    );
                }
            } catch {
                // Silencioso si hay microcorte de red
            }
        }
    } finally {
        revisandoEnCurso = false;
    }
}

export function iniciarMonitorTarifaNovedadMensajero() {
    if (window.__monitorTarifaNovedadInterval) {
        clearInterval(window.__monitorTarifaNovedadInterval);
    }
    revisarNovedadesContratosActivos();
    window.__monitorTarifaNovedadInterval = setInterval(revisarNovedadesContratosActivos, 4000);
}

if (typeof window !== "undefined") {
    window.iniciarMonitorTarifaNovedadMensajero = iniciarMonitorTarifaNovedadMensajero;
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", iniciarMonitorTarifaNovedadMensajero, { once: true });
    } else {
        iniciarMonitorTarifaNovedadMensajero();
    }
}