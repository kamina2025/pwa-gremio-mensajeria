/**
 * PROTOCOLO MACONDO - MODAL TÁCTICO DE GESTIÓN DE PARADA Y EVIDENCIAS
 * Ubicación: pwa-mensajero/modulos/mapa/marcadores/mapa-modal-parada.js
 * Arquitectura: Modal Overlay / Local-First / Sync API PHP & GitHub Pages Compatible
 */

import { IndexedStore } from "../../db/indexed-store.js";
import { guardarRutaZonificada } from "../../mensajero-persistencia.js";

const dbStore = new IndexedStore();
const KEY_COLA_OFFLINE = "macondo_cola_offline_pwa";

function notificarModalUI(mensaje, tipo = "info") {
    if (typeof window.mostrarAvisoProceso === "function") {
        window.mostrarAvisoProceso(mensaje, tipo);
    } else if (tipo === "error") {
        console.error(`❌ [MAPA_MODAL]: ${mensaje}`);
    } else {
        console.log(`ℹ️ [MAPA_MODAL]: ${mensaje}`);
    }
}

function escaparAtributoHtml(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function esEntornoEstatico() {
    if (typeof window === "undefined") return false;
    return window.location.hostname.includes("github.io") || window.location.protocol === "file:";
}

async function comprimirImagenDataURL(dataUrl, maxDimension = 1024, calidad = 0.72) {
    return await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            let { width, height } = img;
            if (width > maxDimension || height > maxDimension) {
                const ratio = Math.min(maxDimension / width, maxDimension / height);
                width = Math.round(width * ratio);
                height = Math.round(height * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(dataUrl);
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL("image/jpeg", calidad));
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}

async function leerArchivoComoDataURL(inputId) {
    const input = document.getElementById(inputId);
    const archivo = input?.files?.[0];
    if (!archivo) return null;

    const rawDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(archivo);
    });

    if (!rawDataUrl) return null;

    const esImagen = archivo.type.startsWith("image/");
    const dataUrlFinal = esImagen ? await comprimirImagenDataURL(rawDataUrl) : rawDataUrl;

    return {
        nombre: archivo.name,
        tipo: esImagen ? "image/jpeg" : archivo.type,
        tamanoOriginal: archivo.size,
        tamanoComprimido: dataUrlFinal.length,
        dataUrl: dataUrlFinal
    };
}

async function registrarOperacionPendienteDefensivo(accion, payload) {
    try {
        if (typeof dbStore.registrarOperacionPendiente === "function") {
            await dbStore.registrarOperacionPendiente(accion, payload);
            console.log(`💾 [OFFLINE_QUEUE]: Operación '${accion}' guardada en IndexedDB.`);
        } else {
            const payloadLigero = { ...payload };
            if (payloadLigero.evidencias) {
                payloadLigero.evidencias = Object.fromEntries(
                    Object.entries(payloadLigero.evidencias).map(([k, v]) => [
                        k,
                        v ? { nombre: v.nombre, tipo: v.tipo, guardadoEnIndexedDB: true } : null
                    ])
                );
            }
            const colaExistente = JSON.parse(localStorage.getItem(KEY_COLA_OFFLINE) || "[]");
            colaExistente.push({ accion, payload: payloadLigero, timestamp: new Date().toISOString() });
            localStorage.setItem(KEY_COLA_OFFLINE, JSON.stringify(colaExistente));
        }
    } catch (err) {
        console.warn("⚠️ [OFFLINE_QUEUE]: No se pudo guardar la operación en la cola offline:", err);
    }
}

function obtenerEndpointAPI() {
    if (typeof window !== "undefined" && window.API_ENDPOINT) {
        return window.API_ENDPOINT;
    }
    const origin = window.location.origin;
    if (window.location.pathname.includes("/pwa-gremio-mensajeria/")) {
        return `${origin}/pwa-gremio-mensajeria/api.php`;
    }
    return `${origin}/api.php`;
}

function sincronizarBuffersRAM(paradaActualizada, targetId) {
    const normTarget = String(targetId).replace(/^[#PNT-]+/i, "").trim();
    const actualizarLista = (buffer) => {
        if (!Array.isArray(buffer)) return;
        const idx = buffer.findIndex((p) => {
            if (!p) return false;
            const normP = String(p.id || p.ssc || p.scc || "").replace(/^[#PNT-]+/i, "").trim();
            return normP === normTarget;
        });
        if (idx !== -1) {
            buffer[idx] = { ...buffer[idx], ...paradaActualizada };
        }
    };

    actualizarLista(window.__CACHE_PARADAS_MACONDO__);
    actualizarLista(window.paradasMemoriaLocal);
    actualizarLista(window.paradasRutaActiva);
    actualizarLista(window.pedidosGlobales);
}

export function abrirModalGestionParada(pedido, indice, mutarMarcadorCallback) {
    if (!pedido || typeof pedido !== "object") return;

    const modalExistente = document.getElementById("modal-gestion-parada-mapa");
    if (modalExistente) modalExistente.remove();

    const nombreCliente = escaparAtributoHtml(pedido.destinatario || pedido.cliente || pedido.nombre_cliente || "Cliente");
    const direccionVal = escaparAtributoHtml(pedido.direccion || pedido.dir || "");
    const telefonoVal = escaparAtributoHtml(pedido.telefono || pedido.tel || "");
    const idVal = escaparAtributoHtml(pedido.id || pedido.ssc || "");
    const estadoActual = String(pedido.estado || pedido.status || "asignado").toLowerCase();

    const modalHTML = `
        <div id="modal-gestion-parada-mapa" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(5, 7, 15, 0.88); backdrop-filter: blur(6px); z-index: 99999; display: flex; align-items: center; justify-content: center; font-family: 'Fira Code', monospace;">
            <div style="background: #0d1117; border: 2px solid #00e5ff; box-shadow: 0 0 25px rgba(0,229,255,0.35); border-radius: 10px; width: 92%; max-width: 480px; max-height: 90vh; overflow-y: auto; padding: 20px; color: #e6edf3;">
                <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #30363d; padding-bottom: 10px; margin-bottom: 15px;">
                    <h3 style="color: #00e5ff; margin: 0; font-size: 1.05rem; text-transform: uppercase;">⚡ [PARADA #${indice}] GESTIÓN & EVIDENCIAS</h3>
                    <button type="button" id="btn-cerrar-modal-gestion" style="background: transparent; border: none; color: #ff3366; font-size: 1.6rem; cursor: pointer; font-weight: bold; min-width: 44px; min-height: 44px;">&times;</button>
                </div>

                <form id="form-gestion-pin-mapa" style="display: flex; flex-direction: column; gap: 14px;">
                    <input type="hidden" name="id" value="${idVal}">

                    <div>
                        <label style="color: #8af7b3; font-size: 0.8rem; display: block; margin-bottom: 4px;">DESTINATARIO:</label>
                        <input type="text" id="modal-destinatario" value="${nombreCliente}" style="width: 100%; background: #161b22; border: 1px solid #30363d; color: #fff; padding: 10px; border-radius: 6px; font-size: 0.88rem; box-sizing: border-box;" />
                    </div>

                    <div>
                        <label style="color: #8af7b3; font-size: 0.8rem; display: block; margin-bottom: 4px;">DIRECCIÓN:</label>
                        <input type="text" id="modal-direccion" value="${direccionVal}" style="width: 100%; background: #161b22; border: 1px solid #30363d; color: #fff; padding: 10px; border-radius: 6px; font-size: 0.88rem; box-sizing: border-box;" />
                    </div>

                    <div>
                        <label style="color: #8af7b3; font-size: 0.8rem; display: block; margin-bottom: 4px;">TELÉFONO:</label>
                        <div style="display: flex; gap: 8px; align-items: center;">
                            <input type="text" id="modal-telefono" value="${telefonoVal}" style="flex: 1; background: #161b22; border: 1px solid #30363d; color: #fff; padding: 10px; border-radius: 6px; font-size: 0.88rem; box-sizing: border-box;" />
                            <button type="button" id="btn-llamar-modal-parada" title="Llamar a cliente" style="background: #238636; border: 1px solid #2ea043; color: #fff; padding: 0 14px; min-height: 44px; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 1.1rem;">
                                📞
                            </button>
                        </div>
                    </div>

                    <div>
                        <label style="color: #ffb300; font-size: 0.8rem; display: block; margin-bottom: 4px;">ESTADO DE LA PARADA:</label>
                        <select id="modal-estado" style="width: 100%; background: #161b22; border: 1px solid #ffb300; color: #fff; padding: 10px; border-radius: 6px; font-size: 0.88rem; box-sizing: border-box;">
                            <option value="asignado" ${estadoActual === "asignado" ? "selected" : ""}>ASIGNADO</option>
                            <option value="en-camino" ${estadoActual === "en-camino" || estadoActual === "en_camino" ? "selected" : ""}>EN CAMINO</option>
                            <option value="entregado" ${estadoActual === "entregado" || estadoActual === "finalizado" ? "selected" : ""}>ENTREGADO</option>
                            <option value="no-entregado" ${estadoActual === "no-entregado" || estadoActual === "novedad" ? "selected" : ""}>NO ENTREGADO / NOVEDAD</option>
                        </select>
                    </div>

                    <fieldset style="border: 1px dashed #00e5ff; border-radius: 6px; padding: 12px; margin-top: 5px;">
                        <legend style="color: #00e5ff; font-size: 0.8rem; padding: 0 6px;">📸 CARGA DE EVIDENCIAS</legend>
                        <div style="margin-bottom: 10px;">
                            <label style="font-size: 0.75rem; color: #d2a8ff; display: block;">📞 Registro / Evidencia de Llamada:</label>
                            <input type="file" id="evidencia-llamada" accept="image/*,audio/*,.pdf" style="font-size: 0.78rem; color: #8b949e; margin-top: 4px;" />
                        </div>
                        <div style="margin-bottom: 10px;">
                            <label style="font-size: 0.75rem; color: #d2a8ff; display: block;">🏠 Foto de Fachada:</label>
                            <input type="file" id="evidencia-fachada" accept="image/*" capture="environment" style="font-size: 0.78rem; color: #8b949e; margin-top: 4px;" />
                        </div>
                        <div>
                            <label style="font-size: 0.75rem; color: #d2a8ff; display: block;">🧾 Foto de Tirilla / Comprobante:</label>
                            <input type="file" id="evidencia-tirilla" accept="image/*" capture="environment" style="font-size: 0.78rem; color: #8b949e; margin-top: 4px;" />
                        </div>
                    </fieldset>

                    <div style="display: flex; gap: 10px; margin-top: 10px;">
                        <button type="button" id="btn-cancelar-modal-gestion" style="flex: 1; background: #21262d; border: 1px solid #30363d; color: #c9d1d9; padding: 12px; border-radius: 6px; font-weight: bold; cursor: pointer; min-height: 44px;">CANCELAR</button>
                        <button type="submit" id="btn-guardar-modal-gestion" style="flex: 1; background: #00e5ff; border: none; color: #05070f; padding: 12px; border-radius: 6px; font-weight: bold; cursor: pointer; min-height: 44px;">GUARDAR CAMBIOS</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML("beforeend", modalHTML);

    const modalElem = document.getElementById("modal-gestion-parada-mapa");
    const btnGuardar = document.getElementById("btn-guardar-modal-gestion");

    const handleKeyDown = (ev) => {
        if (ev.key === "Escape") {
            cerrarModal();
        }
    };

    const cerrarModal = () => {
        document.removeEventListener("keydown", handleKeyDown);
        if (modalElem) modalElem.remove();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.getElementById("btn-cerrar-modal-gestion")?.addEventListener("click", cerrarModal);
    document.getElementById("btn-cancelar-modal-gestion")?.addEventListener("click", cerrarModal);
    modalElem?.addEventListener("click", (ev) => {
        if (ev.target === modalElem) cerrarModal();
    });

    document.getElementById("btn-llamar-modal-parada")?.addEventListener("click", () => {
        const tel = document.getElementById("modal-telefono")?.value?.trim() || "";
        if (!tel) return;
        if (typeof window.iniciarLlamadaAndroid === "function") {
            window.iniciarLlamadaAndroid(tel);
        } else {
            window.location.href = `tel:${tel.replace(/[^\d+]/g, "")}`;
        }
    });

    document.getElementById("form-gestion-pin-mapa")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (btnGuardar) {
            btnGuardar.disabled = true;
            btnGuardar.textContent = "GUARDANDO...";
        }

        const nuevoEstado = document.getElementById("modal-estado")?.value || "asignado";
        const nuevoDest =
            document.getElementById("modal-destinatario")?.value?.trim() ||
            pedido.destinatario ||
            pedido.cliente ||
            "Cliente";
        const nuevaDir =
            document.getElementById("modal-direccion")?.value?.trim() ||
            pedido.direccion ||
            pedido.dir ||
            "";
        const nuevoTel =
            document.getElementById("modal-telefono")?.value?.trim() ||
            pedido.telefono ||
            pedido.tel ||
            "";

        const [evLlamada, evFachada, evTirilla] = await Promise.all([
            leerArchivoComoDataURL("evidencia-llamada"),
            leerArchivoComoDataURL("evidencia-fachada"),
            leerArchivoComoDataURL("evidencia-tirilla")
        ]);

        const evidenciasActualizadas = {
            ...(pedido.evidencias || {}),
            ...(evLlamada ? { llamada: evLlamada } : {}),
            ...(evFachada ? { fachada: evFachada } : {}),
            ...(evTirilla ? { tirilla: evTirilla } : {})
        };

        pedido.destinatario = nuevoDest;
        pedido.cliente = nuevoDest;
        pedido.direccion = nuevaDir;
        pedido.dir = nuevaDir;
        pedido.telefono = nuevoTel;
        pedido.tel = nuevoTel;
        pedido.estado = nuevoEstado;
        pedido.status = nuevoEstado;
        pedido.evidencias = evidenciasActualizadas;
        pedido.updated_at = new Date().toISOString();

        const idUnico = String(pedido.id || pedido.ssc || `#PNT-${indice}`).trim();

        try {
            if (typeof dbStore.actualizarParada === "function") {
                await dbStore.actualizarParada(pedido, "paradas_rutas");
            } else if (typeof dbStore.guardarRegistro === "function") {
                await dbStore.guardarRegistro("paradas", pedido);
            }

            if (pedido.planilla_id && typeof dbStore.actualizarParadaEnPlanilla === "function") {
                await dbStore.actualizarParadaEnPlanilla(pedido.planilla_id, idUnico, {
                    destinatario: nuevoDest,
                    direccion: nuevaDir,
                    telefono: nuevoTel,
                    estado: nuevoEstado,
                    status: nuevoEstado,
                    evidencias: evidenciasActualizadas
                });
            }

            sincronizarBuffersRAM(pedido, idUnico);

            const datasetMemoria =
                window.__CACHE_PARADAS_MACONDO__ ||
                window.paradasMemoriaLocal ||
                window.paradasRutaActiva ||
                [];

            if (datasetMemoria.length > 0 && typeof guardarRutaZonificada === "function") {
                await guardarRutaZonificada(datasetMemoria);
            }

            console.log("💾 [MAPA_MODAL]: Parada e IndexedDB Snapshot actualizadas desde Modal:", pedido);

            if (typeof mutarMarcadorCallback === "function") {
                mutarMarcadorCallback(idUnico, nuevoEstado);
            } else if (typeof window.mutarMarcadorPorId === "function") {
                window.mutarMarcadorPorId(idUnico, nuevoEstado);
            }

            cerrarModal();
            notificarModalUI(`✅ Parada #${indice} actualizada (${nuevoEstado.toUpperCase()})`, "success");

            if (typeof window.refrescarConsolaOperacionesUI === "function") {
                await window.refrescarConsolaOperacionesUI(datasetMemoria);
            }

            const payload = {
                action: "actualizar_parada",
                id: pedido.id || idUnico,
                ssc: pedido.ssc || idUnico,
                planilla_id: pedido.planilla_id || null,
                estado: nuevoEstado,
                status: nuevoEstado,
                destinatario: nuevoDest,
                direccion: nuevaDir,
                telefono: nuevoTel,
                lat: pedido.lat,
                lng: pedido.lng,
                evidencias: evidenciasActualizadas,
                updated_at: pedido.updated_at
            };

            if (esEntornoEstatico()) {
                console.log("ℹ️ [MAPA_MODAL_GITPAGES]: Entorno estático detectado. Cambio de estado registrado en cola local.");
                await registrarOperacionPendienteDefensivo("actualizar_parada", payload);
            } else {
                const baseUrl = obtenerEndpointAPI();
                const urlApi = `${baseUrl}?action=actualizar_parada`;

                fetch(urlApi, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Accept: "application/json" },
                    body: JSON.stringify(payload)
                })
                    .then(async (res) => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const data = await res.json().catch(() => ({}));
                        console.log("🌐 [MAPA_MODAL_SYNC]: Sincronizado remotamente con el servidor:", data);
                    })
                    .catch(async (err) => {
                        console.warn("⚠️ [MAPA_MODAL_OFFLINE]: Sync guardado en cola offline:", err);
                        await registrarOperacionPendienteDefensivo("actualizar_parada", payload);
                    });
            }
        } catch (err) {
            console.error("❌ [MAPA_MODAL]: Error al guardar parada desde modal:", err);
            notificarModalUI("❌ Error al guardar los cambios de la parada", "error");
            if (btnGuardar) {
                btnGuardar.disabled = false;
                btnGuardar.textContent = "GUARDAR CAMBIOS";
            }
        }
    });
}

if (typeof window !== "undefined") {
    window.abrirModalGestionParada = abrirModalGestionParada;
}