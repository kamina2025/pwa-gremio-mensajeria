/**
 * PROTOCOLO MACONDO - MÓDULO DE RENDERIZADO DE UI ACORDEONES, SHOPPER Y DRAG & DROP
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-ui-acordeon.js
 * Arquitectura: Async Local-First / Cyberpunk UI / Multi-Zone Mapping (OSM + Leaflet)
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import { obtenerIdUnicoParada, recalcularSecuenciasGlobales } from "./rutas-normalizador.js";

let itemArrastrado = null;
let touchElementoInicial = null;
let renderEnCurso = false;
let listaPendienteRender = null;
let esperandoMontajeDom = false;
let listaDiferidaPorDom = null;
let ultimaFirmaRender = "";
let ultimoTimestampRender = 0;

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function clonarListaSegura(lista) {
    if (!Array.isArray(lista)) return [];
    return lista.map((item) => (item && typeof item === "object" ? { ...item } : item));
}

function sincronizarCachesRAM(lista) {
    const base = clonarListaSegura(lista);
    window.__CACHE_PARADAS_MACONDO__ = base;
    window.paradasMemoriaLocal = base.map((item) => ({ ...item }));
    window.paradasRutaActiva = base.map((item) => ({ ...item }));
    window.pedidosGlobales = base.map((item) => ({ ...item }));
}

function calcularFirmaLista(lista) {
    if (!Array.isArray(lista) || lista.length === 0) return "EMPTY";
    return lista
        .map((p) => {
            const tareasSig = Array.isArray(p.shopper?.tareas)
                ? p.shopper.tareas.map((t) => (t.completada ? "1" : "0")).join("")
                : "";
            return `${obtenerIdUnicoParada(p)}:${p.consecutivoZona || p.secuencia || 0}:${p.estado || ""}:${p.esInicioZona ? 1 : 0}${p.esFinZona ? 1 : 0}:${tareasSig}`;
        })
        .join("|");
}

function ejecutarNavegacionTransicion(targetContainer) {
    console.log(`🔄 [NAVEGACION_ROBUSTA]: Redirigiendo atómicamente a -> ${targetContainer}`);

    window.__BLOQUEAR_REBOOT_VISTA__ = true;
    try {
        localStorage.setItem("vista_activa", targetContainer);
    } catch (_) {}

    const selectorLimpio = targetContainer.replace("#", "");

    try {
        if (typeof window["alternarVistaPestaña"] === "function") {
            window["alternarVistaPestaña"](selectorLimpio);
        } else if (typeof window.alternarVista === "function") {
            window.alternarVista(selectorLimpio);
        } else if (typeof window.navegarA === "function") {
            window.navegarA(targetContainer);
        }

        const nodoMapa = document.getElementById(selectorLimpio) || document.querySelector(targetContainer);
        if (nodoMapa) {
            document.querySelectorAll(".contenedor-pestana, .vista-pantalla, .pestana-contenido").forEach((el) => {
                if (el !== nodoMapa && !el.contains(nodoMapa)) {
                    el.classList.remove("activa");
                }
            });
            nodoMapa.style.display = "block";
            nodoMapa.classList.remove("oculto");
            nodoMapa.classList.add("activa");
        }
    } finally {
        setTimeout(() => {
            try {
                window.dispatchEvent(new Event("resize"));
                if (typeof window.refrescarLienzoMapa === "function") {
                    window.refrescarLienzoMapa();
                } else if (typeof window.refrescarMapaPWA === "function") {
                    window.refrescarMapaPWA();
                }
            } finally {
                window.__BLOQUEAR_REBOOT_VISTA__ = false;
            }
        }, 150);
    }
}

function ejecutarCentradoConRetry(paramsTarget, maxIntentos = 12, intervaloMs = 300) {
    let intentos = 0;

    const timer = setInterval(() => {
        intentos++;
        const mapaInstancia =
            window.mapaInstanciaGlobal ||
            window.mapaMensajero ||
            window.mapaLeaflet ||
            window.mapaInstancia ||
            window.mapaLienzo;

        if (mapaInstancia) {
            clearInterval(timer);
            console.log(`🎯 [RUTAS_UI_RETRY]: Visor Leaflet detectado al intento #${intentos}. Ejecutando centrado de parada...`);

            if (typeof window.centrarMapaEnParadaPorClave === "function") {
                window.centrarMapaEnParadaPorClave(paramsTarget);
            } else if (typeof window.enfocarMarcadorEspecifico === "function") {
                window.enfocarMarcadorEspecifico(paramsTarget.idParada);
            }
            return;
        }

        if (intentos >= maxIntentos) {
            clearInterval(timer);
            console.warn(`⚠️ [RUTAS_UI_RETRY]: Tiempo de espera agotado (${maxIntentos * intervaloMs}ms) sin instancia activa de mapa.`);
        }
    }, intervaloMs);
}

/**
 * Actualiza visualmente los badges de Inicio/Fin fijado dentro de un acordeón sin re-renderizar todo el DOM.
 */
function actualizarBadgesPuntoFijoDOM(detailsElement, idInicio, idFin) {
    if (!detailsElement) return;
    detailsElement.querySelectorAll(".parada-card").forEach((card) => {
        const cardId = obtenerIdUnicoParada(card.dataset.idParada || card.dataset.id);
        const slotBadge = card.querySelector(".badge-punto-fijo-slot");
        if (!slotBadge) return;

        if (idInicio && cardId === idInicio) {
            slotBadge.innerHTML = `<span style="background: rgba(0, 229, 255, 0.18); color: #00e5ff; border: 1px solid #00e5ff; padding: 1px 5px; border-radius: 3px; font-size: 0.66rem; font-weight: bold; margin-left: 6px;">📍 INICIO FIJO</span>`;
        } else if (idFin && cardId === idFin) {
            slotBadge.innerHTML = `<span style="background: rgba(255, 179, 0, 0.18); color: #ffb300; border: 1px solid #ffb300; padding: 1px 5px; border-radius: 3px; font-size: 0.66rem; font-weight: bold; margin-left: 6px;">🏁 FIN FIJO</span>`;
        } else {
            slotBadge.innerHTML = "";
        }
    });
}

/**
 * Persiste el punto fijo de Inicio o Fin seleccionado por el mensajero en una zona.
 */
async function actualizarPuntoFijoZona(zonaCanonica, tipoPunto, idSeleccionado) {
    try {
        const todasLasParadas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];
        const targetZona = estandarizarZonaCanonica(zonaCanonica);
        const idLimpio = idSeleccionado ? obtenerIdUnicoParada(idSeleccionado) : "";

        const actualizadas = todasLasParadas.map((p) => {
            const zonaParada = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p));
            if (zonaParada !== targetZona) return { ...p };

            const pId = obtenerIdUnicoParada(p);
            const copia = { ...p, updated_at: new Date().toISOString() };

            if (tipoPunto === "inicio") {
                copia.esInicioZona = Boolean(idLimpio && pId === idLimpio);
                if (copia.esInicioZona) copia.esFinZona = false;
            } else if (tipoPunto === "fin") {
                copia.esFinZona = Boolean(idLimpio && pId === idLimpio);
                if (copia.esFinZona) copia.esInicioZona = false;
            }
            return copia;
        });

        await guardarRutaZonificada(actualizadas);
        sincronizarCachesRAM(actualizadas);
        ultimaFirmaRender = calcularFirmaLista(actualizadas);
        console.log(`📌 [RUTAS_UI]: Punto fijo '${tipoPunto}' actualizado para zona ${targetZona} -> ${idLimpio || "AUTOMÁTICO"}`);
    } catch (err) {
        console.error(`❌ [RUTAS_UI]: Error persistiendo punto fijo '${tipoPunto}' en zona ${zonaCanonica}:`, err);
    }
}

export async function renderizarParadasZonificadasUI(listaPedidosParam = []) {
    if (renderEnCurso) {
        listaPendienteRender = listaPedidosParam;
        return;
    }

    renderEnCurso = true;

    try {
        const contenedor =
            document.getElementById("lista-paradas-zonificadas") ||
            document.getElementById("contenedor-acordeones-zonas");

        if (!contenedor) {
            listaPendienteRender = null;
            listaDiferidaPorDom = listaPedidosParam;

            if (!esperandoMontajeDom && typeof document !== "undefined") {
                esperandoMontajeDom = true;
                document.addEventListener(
                    "modulosCargados",
                    () => {
                        esperandoMontajeDom = false;
                        const payloadPendiente = listaDiferidaPorDom || [];
                        listaDiferidaPorDom = null;
                        renderizarParadasZonificadasUI(payloadPendiente);
                    },
                    { once: true }
                );
            }
            return;
        }

        let listaPedidos = await Promise.resolve(listaPedidosParam);

        if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) {
            listaPedidos = (await obtenerParadasGuardadas()) || [];
        }

        const firmaActual = calcularFirmaLista(listaPedidos);
        const ahora = Date.now();
        if (
            contenedor.children.length > 0 &&
            firmaActual === ultimaFirmaRender &&
            ahora - ultimoTimestampRender < 60
        ) {
            return;
        }
        ultimaFirmaRender = firmaActual;
        ultimoTimestampRender = ahora;

        console.log(">>> [RUTAS_UI]: Ejecutando renderizarParadasZonificadasUI con sincronización reactiva...");

        const estadoAcordeonesPrevio = new Map();
        contenedor.querySelectorAll("details.cyber-accordion").forEach((det) => {
            if (det.dataset.zona) {
                estadoAcordeonesPrevio.set(det.dataset.zona, det.open);
            }
        });

        sincronizarCachesRAM(listaPedidos);
        contenedor.innerHTML = "";

        if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) {
            contenedor.innerHTML = `<p style="text-align:center; color:#aaa; font-family:monospace; padding:15px;">[SISTEMA]: No hay paradas en la ruta activa.</p>`;
            return;
        }

        const zonasMap = {};
        listaPedidos.forEach((ped) => {
            if (!ped || typeof ped !== "object") return;
            const claveCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(ped));
            if (!zonasMap[claveCanonica]) zonasMap[claveCanonica] = [];
            zonasMap[claveCanonica].push({ ...ped });
        });

        Object.entries(zonasMap).forEach(([claveCanonica, paradasZona]) => {
            paradasZona.sort((a, b) => {
                const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || 0, 10);
                const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || 0, 10);
                return seqA - seqB;
            });

            const totalParadas = paradasZona.length;
            const colorHex = escaparHTML(paradasZona[0]?.colorZona || "#00E5FF");
            const zonaSegura = escaparHTML(claveCanonica);
            const zonaIdSeguro = claveCanonica.replace(/[^a-zA-Z0-9_-]/g, "_");
            const nombreZonaDisplay = `ZONA ${zonaSegura}`;
            const estaAbierto = estadoAcordeonesPrevio.has(claveCanonica)
                ? estadoAcordeonesPrevio.get(claveCanonica)
                : true;

            const details = document.createElement("details");
            details.className = "cyber-accordion";
            details.dataset.zona = claveCanonica;
            details.style.cssText = `border: 1px solid ${colorHex}; margin-bottom: 12px; background: #0d1117; border-radius: 6px; padding: 6px;`;
            details.open = estaAbierto;

            const summary = document.createElement("summary");
            summary.className = "cyber-summary";
            summary.style.cssText = `border-left: 4px solid ${colorHex}; padding: 8px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; background: #161b22; list-style: none;`;
            summary.innerHTML = `
                <span style="color: ${colorHex}; font-weight: bold; font-family: monospace;"><span class="accordion-arrow">${estaAbierto ? "▼" : "▶"}</span> ${nombreZonaDisplay} (${totalParadas} Paradas)</span>
                <span class="badge-zone" style="background-color: ${colorHex}; color: #0d1117; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 0.75rem;">${zonaSegura}</span>
            `;

            details.addEventListener("toggle", () => {
                const arrow = summary.querySelector(".accordion-arrow");
                if (arrow) arrow.textContent = details.open ? "▼" : "▶";
            });

            const accionesContainer = document.createElement("div");
            accionesContainer.className = "zona-acciones-container";
            accionesContainer.style.cssText = "background: #080b10; border-bottom: 1px solid #30363d; padding: 8px; margin-top: 6px; margin-bottom: 8px;";

            const selectoresBar = document.createElement("div");
            selectoresBar.style.cssText = "display: flex; gap: 8px; margin-bottom: 8px; font-size: 0.75rem;";

            const selectInicio = document.createElement("select");
            selectInicio.id = `select-inicio-${zonaIdSeguro}`;
            selectInicio.className = "select-punto-fijo";
            selectInicio.style.cssText = "width:100%; background:#161b22; color:#fff; border:1px solid #30363d; padding:4px; border-radius:4px; font-size:0.75rem;";

            const selectFin = document.createElement("select");
            selectFin.id = `select-fin-${zonaIdSeguro}`;
            selectFin.className = "select-punto-fijo";
            selectFin.style.cssText = "width:100%; background:#161b22; color:#fff; border:1px solid #30363d; padding:4px; border-radius:4px; font-size:0.75rem;";

            selectInicio.add(new Option("-- Automático (Por Posición) --", ""));
            selectFin.add(new Option("-- Automático (Por Posición) --", ""));

            let inicioPersistido = null;
            let finPersistido = null;

            paradasZona.forEach((p, indexP) => {
                const pId = obtenerIdUnicoParada(p);
                const consec = indexP + 1;
                p.consecutivoZona = consec;
                const pNombre = p.destinatario || p.cliente || `Stop #${consec}`;

                selectInicio.add(new Option(`[#${consec}] ${pNombre}`, pId));
                selectFin.add(new Option(`[#${consec}] ${pNombre}`, pId));

                if (p.esInicioZona) inicioPersistido = pId;
                if (p.esFinZona) finPersistido = pId;
            });

            if (inicioPersistido) selectInicio.value = inicioPersistido;
            if (finPersistido) selectFin.value = finPersistido;

            selectInicio.addEventListener("change", async (e) => {
                const val = e.target.value;
                if (val && selectFin.value === val) selectFin.value = "";
                actualizarBadgesPuntoFijoDOM(details, val, selectFin.value);
                await actualizarPuntoFijoZona(claveCanonica, "inicio", val);
            });

            selectFin.addEventListener("change", async (e) => {
                const val = e.target.value;
                if (val && selectInicio.value === val) selectInicio.value = "";
                actualizarBadgesPuntoFijoDOM(details, selectInicio.value, val);
                await actualizarPuntoFijoZona(claveCanonica, "fin", val);
            });

            const divInicio = document.createElement("div");
            divInicio.style.flex = "1";
            divInicio.innerHTML = `<label style="color: #8b949e; display:block; margin-bottom:2px;">📍 Inicio Fijado:</label>`;
            divInicio.appendChild(selectInicio);

            const divFin = document.createElement("div");
            divFin.style.flex = "1";
            divFin.innerHTML = `<label style="color: #8b949e; display:block; margin-bottom:2px;">🏁 Fin Fijado:</label>`;
            divFin.appendChild(selectFin);

            selectoresBar.appendChild(divInicio);
            selectoresBar.appendChild(divFin);

            const botonesBar = document.createElement("div");
            botonesBar.className = "zona-acciones-bar";
            botonesBar.style.cssText = "display: flex; gap: 6px; overflow-x: auto;";
            botonesBar.innerHTML = `
                <button type="button" class="btn-zona-action btn-zona-iniciar" data-accion-ruta="iniciar" data-zona="${zonaSegura}" style="background: #0d1117; color: #00e5ff; border: 1px solid #00e5ff; font-weight: bold; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                    ► _INICIAR
                </button>
                <button type="button" class="btn-zona-action btn-zona-optimizar" data-accion-ruta="optimizar" data-zona="${zonaSegura}" style="background: #0d1117; color: #ffb300; border: 1px solid #ffb300; font-weight: bold; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                    ⚡ OPTIMIZAR
                </button>
                <button type="button" class="btn-zona-action btn-zona-planillar" data-accion-ruta="planillar" data-zona="${zonaSegura}" style="background: #0d1117; color: #8af7b3; border: 1px solid #8af7b3; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                    📝 _PLANILLAR
                </button>
                <button type="button" class="btn-zona-action btn-zona-mapa" data-accion-ruta="mapa" data-zona="${zonaSegura}" style="background: #0d1117; color: #ff3366; border: 1px solid #ff3366; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                    🗺 VER MAPA
                </button>
            `;

            accionesContainer.appendChild(selectoresBar);
            accionesContainer.appendChild(botonesBar);

            const listContainer = document.createElement("div");
            listContainer.className = "paradas-drag-list";
            listContainer.style.padding = "4px";

            let ultimoGrupoRenderizado = null;

            paradasZona.forEach((parada, idx) => {
                const rawId = obtenerIdUnicoParada(parada);
                const idSeguro = escaparHTML(rawId);
                const numSecuencia = idx + 1;

                if (parada.grupoId && parada.grupoId !== ultimoGrupoRenderizado) {
                    ultimoGrupoRenderizado = parada.grupoId;
                    const divisorGrupo = document.createElement("div");
                    divisorGrupo.className = "divisor-cluster-header";
                    divisorGrupo.style.cssText = "background: rgba(0, 229, 255, 0.12); border-left: 4px solid #00e5ff; color: #00e5ff; font-weight: bold; font-family: monospace; font-size: 0.78rem; padding: 4px 8px; margin: 8px 0 4px 0; border-radius: 2px;";
                    divisorGrupo.innerHTML = `⚡ BUCLE / CLUSTER: ${escaparHTML(parada.grupoId)}`;
                    listContainer.appendChild(divisorGrupo);
                }

                const card = document.createElement("div");
                card.className = "parada-card item-parada-lista";
                card.setAttribute("draggable", "true");
                card.dataset.id = rawId;
                card.dataset.idParada = rawId;
                card.dataset.zona = claveCanonica;
                card.dataset.consecutivo = String(numSecuencia);
                card.style.cssText = "background: #161b22; border: 1px solid #30363d; margin-bottom: 6px; padding: 8px; border-radius: 4px; transition: border-color 0.2s;";

                const esShopper = parada.subModalidad === "SHOPPER_TAREAS" || Boolean(parada.shopper?.habilitado);
                const badgeSubgrupo = parada.subgrupoId
                    ? `<span style="background: #ff3366; color: #fff; padding: 1px 5px; border-radius: 3px; font-size: 0.68rem; font-weight: bold; margin-left: 6px;">${escaparHTML(parada.subgrupoId)}</span>`
                    : "";

                const tipoParadaUpper = String(parada.tipoParada || "").toUpperCase();
                const contratoTexto = escaparHTML(parada.contratoId || "POOL");
                const badgeTipoOperacion =
                    tipoParadaUpper === "RECOGIDA"
                        ? `<span style="background: ${esShopper ? "#ffb300" : "#00e5ff"}; color: #0d1117; padding: 1px 6px; border-radius: 3px; font-size: 0.68rem; font-weight: bold; margin-left: 6px;">${esShopper ? `🛒 SHOPPER (${parada.shopper?.tareas?.length || 1} TAREAS)` : "🟢 RECOGIDA"} (${contratoTexto})</span>`
                        : tipoParadaUpper === "ENTREGA"
                          ? `<span style="background: #00ff66; color: #0d1117; padding: 1px 6px; border-radius: 3px; font-size: 0.68rem; font-weight: bold; margin-left: 6px;">🏁 ENTREGA (${contratoTexto})</span>`
                          : "";

                const badgePuntoFijoInicial = parada.esInicioZona
                    ? `<span style="background: rgba(0, 229, 255, 0.18); color: #00e5ff; border: 1px solid #00e5ff; padding: 1px 5px; border-radius: 3px; font-size: 0.66rem; font-weight: bold; margin-left: 6px;">📍 INICIO FIJO</span>`
                    : parada.esFinZona
                      ? `<span style="background: rgba(255, 179, 0, 0.18); color: #ffb300; border: 1px solid #ffb300; padding: 1px 5px; border-radius: 3px; font-size: 0.66rem; font-weight: bold; margin-left: 6px;">🏁 FIN FIJO</span>`
                      : "";

                // Checklist Shopper en parada RECOGIDA
                const bloqueShopperHTML =
                    tipoParadaUpper === "RECOGIDA" && esShopper && Array.isArray(parada.shopper?.tareas)
                        ? `<div style="background:#0d1117; border:1px dashed #ffb300; border-radius:4px; padding:6px; margin-top:6px; font-size:0.74rem;">
                            <div style="color:#ffb300; font-weight:bold; margin-bottom:4px;">
                                🛒 TAREAS EN BARRA / CAJA ${
                                    parada.shopper.requiereAdelantoMensajero
                                        ? `(Adelanto máx: $${Number(parada.shopper.topeAdelantoCop || 0).toLocaleString("es-CO")} COP · Pedir tirilla)`
                                        : "(No requiere adelanto)"
                                }
                            </div>
                            ${parada.shopper.tareas
                                .map(
                                    (t, tIdx) => `
                                <label style="display:flex; align-items:flex-start; gap:6px; color:${t.completada ? "#7ee787" : "#e6edf3"}; margin-bottom:3px; cursor:pointer;">
                                    <input type="checkbox" class="chk-tarea-shopper" data-id-parada="${idSeguro}" data-tarea-idx="${tIdx}" ${t.completada ? "checked" : ""} />
                                    <span style="${t.completada ? "text-decoration:line-through;" : ""}">${tIdx + 1}. ${escaparHTML(t.descripcion)}</span>
                                </label>`
                                )
                                .join("")}
                          </div>`
                        : "";

                // Visor de Voucher de Mercancía Ya Pagada
                const fin = parada.finanzasExternas || {};
                const bloqueVoucherHTML =
                    fin.estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE"
                        ? `<div style="background:rgba(0,229,255,0.08); border:1px solid #00e5ff; border-radius:4px; padding:5px 7px; margin-top:6px; font-size:0.72rem; display:flex; justify-content:space-between; align-items:center; gap:6px;">
                            <span style="color:#00e5ff;">🧾 <strong>MERCANCÍA YA PAGA</strong> (${escaparHTML(fin.canalPagoMercancia || "Externo")})</span>
                            ${
                                fin.voucherMercancia?.dataUrl
                                    ? `<button type="button" data-accion-parada="ver-voucher" data-id-parada="${idSeguro}" style="background:#00e5ff; color:#0d1117; border:none; border-radius:3px; padding:3px 7px; font-weight:bold; cursor:pointer;">VER VOUCHER</button>`
                                    : `<span style="color:#8b949e;">${escaparHTML(fin.voucherMercancia?.hashSha256 || "Verificado")}</span>`
                            }
                          </div>`
                        : "";

                // Alerta Antifraude en Entrega si el cobro al mensajero es por transferencia
                const bloqueAlertaTransferenciaHTML =
                    tipoParadaUpper === "ENTREGA" &&
                    (fin.alertaAntifraudeMensajero || fin.metodoPagoMensajero === "TRANSFERENCIA_AL_ENTREGAR")
                        ? `<div style="background:rgba(255,179,0,0.12); border:1px solid #ffb300; border-radius:4px; padding:5px 7px; margin-top:6px; font-size:0.72rem; color:#ffd54f;">
                            🛡️ <strong>COBRO POR TRANSFERENCIA AL ENTREGAR:</strong> Verifica el ingreso real en tu app bancaria antes de cerrar. No aceptes solo captura.
                          </div>`
                        : "";

                const destinatarioSeguro = escaparHTML(parada.destinatario || parada.cliente || "Cliente");
                const direccionSegura = escaparHTML(parada.direccion || "Sin Dirección");
                const sccSeguro = escaparHTML(parada.scc || parada.ssc || "N/A");
                const telefonoSeguro = escaparHTML(parada.telefono || "N/A");
                const estadoSeguro = escaparHTML(parada.causal || parada.estado || "PENDIENTE");

                card.innerHTML = `
                    <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                        <div style="flex:1; padding-right:8px;">
                            <strong style="color: #00ff66;">[#${numSecuencia}] ${destinatarioSeguro}</strong> ${badgeSubgrupo}${badgeTipoOperacion}<span class="badge-punto-fijo-slot">${badgePuntoFijoInicial}</span>
                            <div style="color: #c9d1d9; font-size: 0.8rem; margin-top: 2px;">📍 ${direccionSegura}</div>
                            <div style="font-size: 0.72rem; color: #8b949e; margin-top: 2px;">
                                SCC: <span style="color: #00e5ff;">${sccSeguro}</span> | Tel: ${telefonoSeguro} | Estado: <span style="color:#7ee787;">${estadoSeguro}</span>
                            </div>
                            ${bloqueShopperHTML}
                            ${bloqueVoucherHTML}
                            ${bloqueAlertaTransferenciaHTML}
                        </div>
                        <div class="btn-group-reorder" style="display:flex; gap:3px;">
                            <button type="button" class="btn-reorder" data-accion-parada="subir" data-id="${idSeguro}" data-id-parada="${idSeguro}" data-zona="${zonaSegura}" data-consecutivo="${numSecuencia}" style="background:#0d1117; color:#fff; border:1px solid #30363d; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">▲</button>
                            <button type="button" class="btn-reorder" data-accion-parada="bajar" data-id="${idSeguro}" data-id-parada="${idSeguro}" data-zona="${zonaSegura}" data-consecutivo="${numSecuencia}" style="background:#0d1117; color:#fff; border:1px solid #30363d; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">▼</button>
                            <button type="button" class="btn-reorder" data-accion-parada="mapa" data-id="${idSeguro}" data-id-parada="${idSeguro}" data-zona="${zonaSegura}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #00e5ff; color: #00e5ff; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">🗺</button>
                            <button type="button" class="btn-reorder" data-accion-parada="editar" data-id="${idSeguro}" data-id-parada="${idSeguro}" data-zona="${zonaSegura}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #ffb300; color: #ffb300; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">✏</button>
                            <button type="button" class="btn-reorder" data-accion-parada="eliminar" data-id="${idSeguro}" data-id-parada="${idSeguro}" data-zona="${zonaSegura}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #ff3366; color: #ff3366; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">🗑️</button>
                        </div>
                    </div>
                `;

                vincularEventosDragDrop(card, claveCanonica);
                listContainer.appendChild(card);
            });

            details.appendChild(summary);
            details.appendChild(accionesContainer);
            details.appendChild(listContainer);
            contenedor.appendChild(details);
        });

        vincularEventosGlobalesAcciones(contenedor);
        console.log("🟢 [RUTAS_UI]: Renderizado dinámico de acordeones completado con selectores reactivos.");
    } finally {
        renderEnCurso = false;
        if (listaPendienteRender !== null) {
            const siguienteLista = listaPendienteRender;
            listaPendienteRender = null;
            await renderizarParadasZonificadasUI(siguienteLista);
        }
    }
}

function vincularEventosGlobalesAcciones(contenedor) {
    contenedor.onchange = async (e) => {
        const chk = e.target.closest(".chk-tarea-shopper");
        if (!chk) return;
        const idP = chk.dataset.idParada;
        const tIdx = Number(chk.dataset.tareaIdx);
        if (typeof window.alternarTareaShopperEnParada === "function") {
            await window.alternarTareaShopperEnParada(idP, tIdx, chk.checked);
        }
    };

    contenedor.onclick = async (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;

        e.preventDefault();
        e.stopPropagation();

        const cardPadre = btn.closest(".parada-card");
        const detailsPadre = btn.closest(".cyber-accordion");

        const action = btn.dataset.accionRuta || btn.dataset.accionParada || btn.dataset.action;

        const zonaRaw =
            btn.dataset.zona ||
            cardPadre?.dataset.zona ||
            detailsPadre?.dataset.zona ||
            localStorage.getItem("zona_activa_operacion") ||
            "GENERAL";
        const zona = estandarizarZonaCanonica(zonaRaw);

        const rawId = btn.dataset.idParada || btn.dataset.id || cardPadre?.dataset.idParada || cardPadre?.dataset.id;
        const idParada = obtenerIdUnicoParada(rawId);
        const consecutivo = btn.dataset.consecutivo || cardPadre?.dataset.consecutivo;

        try {
            localStorage.setItem("zona_activa_operacion", zona);
        } catch (_) {}
        window.zonaActivaOperacion = zona;

        console.log(`⚡ [RUTAS_UI_ACTION]: Clic capturado -> Acción: ${action} | Zona: ${zona} | Target ID: ${idParada || "N/A"}`);

        switch (action) {
            case "ver-voucher": {
                const todas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];
                const pObj = todas.find((item) => obtenerIdUnicoParada(item) === idParada);
                const v = pObj?.finanzasExternas?.voucherMercancia;
                if (v?.dataUrl && typeof window.mostrarModalVoucherExterno === "function") {
                    window.mostrarModalVoucherExterno(v, pObj.finanzasExternas);
                }
                break;
            }

            case "mapa":
            case "ver-mapa":
                ejecutarNavegacionTransicion("#mapa-fullscreen-container");
                if (typeof window.verMapaZona === "function") {
                    await window.verMapaZona(zona);
                }
                if (idParada) {
                    ejecutarCentradoConRetry({
                        idParada,
                        zona,
                        consecutivoZona: consecutivo
                    });
                }
                break;

            case "optimizar":
            case "optimizar-ruta":
                if (typeof window.optimizarRutaPorProximidadZona === "function") {
                    await window.optimizarRutaPorProximidadZona(zona);
                }
                break;

            case "iniciar":
            case "iniciar-ruta":
                if (typeof window.iniciarRutaZona === "function") {
                    await window.iniciarRutaZona(zona);
                }
                break;

            case "planillar":
            case "planillar-ruta":
                if (typeof window.planillarRutaZona === "function") {
                    await window.planillarRutaZona(zona);
                }
                break;

            case "subir":
            case "arriba":
                if (typeof window.reordenarParadaManual === "function") {
                    await window.reordenarParadaManual(idParada, -1, zona);
                }
                break;

            case "bajar":
            case "abajo":
                if (typeof window.reordenarParadaManual === "function") {
                    await window.reordenarParadaManual(idParada, 1, zona);
                }
                break;

            case "editar":
            case "modificar":
                if (typeof window.editarParadaManual === "function") {
                    await window.editarParadaManual(idParada, zona);
                } else if (typeof window.mostrarModalGestionParadaUI === "function") {
                    await window.mostrarModalGestionParadaUI(idParada);
                }
                break;

            case "eliminar":
            case "borrar":
                if (typeof window.borrarParadaLocalUI === "function") {
                    await window.borrarParadaLocalUI(idParada);
                }
                break;

            default:
                break;
        }
    };
}

function vincularEventosDragDrop(cardElement, zonaNombre) {
    cardElement.addEventListener("dragstart", (e) => {
        itemArrastrado = cardElement;
        cardElement.classList.add("dragging");
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", cardElement.dataset.idParada || cardElement.dataset.id || "");
        }
    });

    cardElement.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (itemArrastrado && cardElement !== itemArrastrado && itemArrastrado.parentNode === cardElement.parentNode) {
            cardElement.classList.add("drag-over");
        }
    });

    cardElement.addEventListener("dragleave", () => {
        cardElement.classList.remove("drag-over");
    });

    cardElement.addEventListener("drop", async (e) => {
        e.preventDefault();
        cardElement.classList.remove("drag-over");

        if (itemArrastrado && itemArrastrado !== cardElement && itemArrastrado.parentNode === cardElement.parentNode) {
            const contenedorPadre = cardElement.parentNode;
            const tarjetas = Array.from(contenedorPadre.querySelectorAll(".parada-card"));
            const origenIndex = tarjetas.indexOf(itemArrastrado);
            const destinoIndex = tarjetas.indexOf(cardElement);

            if (origenIndex !== -1 && destinoIndex !== -1) {
                if (origenIndex < destinoIndex) {
                    contenedorPadre.insertBefore(itemArrastrado, cardElement.nextSibling);
                } else {
                    contenedorPadre.insertBefore(itemArrastrado, cardElement);
                }

                await guardarNuevaSecuenciaZona(contenedorPadre, zonaNombre);
            }
        }
    });

    cardElement.addEventListener("dragend", () => {
        cardElement.classList.remove("dragging");
        itemArrastrado = null;
        document.querySelectorAll(".parada-card").forEach((c) => c.classList.remove("drag-over"));
    });

    cardElement.addEventListener(
        "touchstart",
        () => {
            touchElementoInicial = cardElement;
            cardElement.classList.add("dragging");
        },
        { passive: true }
    );

    cardElement.addEventListener("touchcancel", () => {
        if (touchElementoInicial) {
            touchElementoInicial.classList.remove("dragging");
            touchElementoInicial = null;
        }
    });

    cardElement.addEventListener("touchend", async (e) => {
        cardElement.classList.remove("dragging");
        if (!touchElementoInicial) return;

        const touch = e.changedTouches?.[0];
        if (!touch) {
            touchElementoInicial = null;
            return;
        }

        const elementoDestino = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".parada-card");

        if (
            elementoDestino &&
            elementoDestino !== touchElementoInicial &&
            elementoDestino.parentNode === touchElementoInicial.parentNode
        ) {
            const contenedorPadre = elementoDestino.parentNode;
            const tarjetas = Array.from(contenedorPadre.querySelectorAll(".parada-card"));
            const origenIndex = tarjetas.indexOf(touchElementoInicial);
            const destinoIndex = tarjetas.indexOf(elementoDestino);

            if (origenIndex !== -1 && destinoIndex !== -1) {
                if (origenIndex < destinoIndex) {
                    contenedorPadre.insertBefore(touchElementoInicial, elementoDestino.nextSibling);
                } else {
                    contenedorPadre.insertBefore(touchElementoInicial, elementoDestino);
                }

                await guardarNuevaSecuenciaZona(contenedorPadre, zonaNombre);
            }
        }
        touchElementoInicial = null;
    });
}

async function guardarNuevaSecuenciaZona(contenedorPadre, zonaNombre) {
    const cards = contenedorPadre.querySelectorAll(".parada-card");
    const targetCanonico = estandarizarZonaCanonica(zonaNombre);

    const todasLasParadas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];

    const ordenMapa = new Map();
    cards.forEach((card, index) => {
        const id = obtenerIdUnicoParada(card.dataset.idParada || card.dataset.id);
        const strongEl = card.querySelector("strong");
        if (strongEl) {
            strongEl.textContent = strongEl.textContent.replace(/\[#\d+\]/, `[#${index + 1}]`);
        }
        card.dataset.consecutivo = String(index + 1);
        ordenMapa.set(String(id), index + 1);
    });

    const paradasZonaActualizadas = todasLasParadas
        .filter((p) => estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetCanonico)
        .map((p) => {
            const pId = obtenerIdUnicoParada(p);
            const nuevaSec = ordenMapa.has(pId) ? ordenMapa.get(pId) : (p.consecutivoZona || 1);
            return {
                ...p,
                consecutivoZona: nuevaSec,
                secuenciaZona: nuevaSec,
                updated_at: new Date().toISOString()
            };
        })
        .sort((a, b) => a.consecutivoZona - b.consecutivoZona);

    const otrasZonas = todasLasParadas
        .filter((p) => estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) !== targetCanonico)
        .map((p) => ({ ...p }));

    const listaGlobalActualizada = recalcularSecuenciasGlobales([...otrasZonas, ...paradasZonaActualizadas]);

    await guardarRutaZonificada(listaGlobalActualizada);
    sincronizarCachesRAM(listaGlobalActualizada);
    ultimaFirmaRender = "";

    console.log(`💾 [LOCAL_FIRST]: Secuencia reordenada guardada para ${targetCanonico}.`);

    if (typeof window.actualizarPuntosEnMapa === "function") {
        window.actualizarPuntosEnMapa(listaGlobalActualizada, 0);
    }

    await renderizarParadasZonificadasUI(listaGlobalActualizada);
}

if (typeof window !== "undefined") {
    window.renderizarParadasZonificadasUI = renderizarParadasZonificadasUI;
}