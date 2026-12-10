/**
 * PROTOCOLO MACONDO - MÓDULO DE RENDERIZADO DE UI ACORDEONES Y DRAG & DROP
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-ui-acordeon.js
 * Arquitectura: Async Local-First / Cyberpunk UI / Multi-Zone Mapping
 */

import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import { obtenerIdUnicoParada, recalcularSecuenciasGlobales } from "./rutas-normalizador.js";

let itemArrastrado = null;
let touchElementoInicial = null;

function ejecutarNavegacionTransicion(targetContainer) {
    console.log(`🔄 [NAVEGACION_ROBUSTA]: Redirigiendo atómicamente a -> ${targetContainer}`);

    window.__BLOQUEAR_REBOOT_VISTA__ = true;
    localStorage.setItem("vista_activa", targetContainer);

    const selectorLimpio = targetContainer.replace("#", "");

    if (typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña(selectorLimpio);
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

    setTimeout(() => {
        window.dispatchEvent(new Event("resize"));
        if (typeof window.refrescarLienzoMapa === "function") {
            window.refrescarLienzoMapa();
        } else if (typeof window.refrescarMapaPWA === "function") {
            window.refrescarMapaPWA();
        }
        window.__BLOQUEAR_REBOOT_VISTA__ = false;
    }, 150);
}

function ejecutarCentradoConRetry(paramsTarget, maxIntentos = 12, intervaloMs = 300) {
    let intentos = 0;

    const timer = setInterval(() => {
        intentos++;
        const mapaInstancia = window.mapaInstanciaGlobal || window.mapaMensajero || window.mapaInstancia || window.mapaGoogle || window.mapaLienzo;

        if (mapaInstancia) {
            clearInterval(timer);
            console.log(`🎯 [RUTAS_UI_RETRY]: Visor de mapa detectado al intento #${intentos}. Ejecutando centrado de parada...`);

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

export async function renderizarParadasZonificadasUI(listaPedidosParam = []) {
    console.log(">>> [RUTAS_UI]: Ejecutando renderizarParadasZonificadasUI con sincronización reactiva...");

    const contenedor = document.getElementById("lista-paradas-zonificadas") || document.getElementById("contenedor-acordeones-zonas");
    if (!contenedor) {
        console.warn(">>> [RUTAS_WARN]: Contenedor de acordeones no hallado en el DOM.");
        return;
    }

    let listaPedidos = await Promise.resolve(listaPedidosParam);

    if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) {
        listaPedidos = (await obtenerParadasGuardadas()) || [];
    }

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaPedidos);
    window.paradasMemoriaLocal = structuredClone(listaPedidos);
    window.paradasRutaActiva = structuredClone(listaPedidos);
    window.pedidosGlobales = structuredClone(listaPedidos);

    contenedor.innerHTML = "";

    if (!Array.isArray(listaPedidos) || listaPedidos.length === 0) {
        contenedor.innerHTML = `<p style="text-align:center; color:#aaa; font-family:monospace; padding:15px;">[SISTEMA]: No hay paradas en la ruta activa.</p>`;
        return;
    }

    const zonasMap = {};
    listaPedidos.forEach((ped) => {
        const claveCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(ped));
        if (!zonasMap[claveCanonica]) zonasMap[claveCanonica] = [];
        zonasMap[claveCanonica].push(ped);
    });

    Object.entries(zonasMap).forEach(([claveCanonica, paradasZona]) => {
        paradasZona.sort((a, b) => {
            const seqA = parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || 0, 10);
            const seqB = parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || 0, 10);
            return seqA - seqB;
        });

        const totalParadas = paradasZona.length;
        const colorHex = paradasZona[0]?.colorZona || "#00E5FF";
        const nombreZonaDisplay = `ZONA ${claveCanonica}`;

        const details = document.createElement("details");
        details.className = "cyber-accordion";
        details.dataset.zona = claveCanonica;
        details.style.cssText = `border: 1px solid ${colorHex}; margin-bottom: 12px; background: #0d1117; border-radius: 6px; padding: 6px;`;
        details.open = true;

        const summary = document.createElement("summary");
        summary.className = "cyber-summary";
        summary.style.cssText = `border-left: 4px solid ${colorHex}; padding: 8px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; background: #161b22;`;
        summary.innerHTML = `
            <span style="color: ${colorHex}; font-weight: bold; font-family: monospace;">▼ ${nombreZonaDisplay} (${totalParadas} Paradas)</span>
            <span class="badge-zone" style="background-color: ${colorHex}; color: #0d1117; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 0.75rem;">${claveCanonica}</span>
        `;

        const accionesContainer = document.createElement("div");
        accionesContainer.className = "zona-acciones-container";
        accionesContainer.style.cssText = "background: #080b10; border-bottom: 1px solid #30363d; padding: 8px; margin-top: 6px; margin-bottom: 8px;";

        const selectoresBar = document.createElement("div");
        selectoresBar.style.cssText = "display: flex; gap: 8px; margin-bottom: 8px; font-size: 0.75rem;";

        const selectInicio = document.createElement("select");
        selectInicio.id = `select-inicio-${claveCanonica}`;
        selectInicio.className = "select-punto-fijo";
        selectInicio.style.cssText = "width:100%; background:#161b22; color:#fff; border:1px solid #30363d; padding:4px; border-radius:4px; font-size:0.75rem;";

        const selectFin = document.createElement("select");
        selectFin.id = `select-fin-${claveCanonica}`;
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
            <button type="button" class="btn-zona-action btn-zona-iniciar" data-accion-ruta="iniciar" data-zona="${claveCanonica}" style="background: #0d1117; color: #00e5ff; border: 1px solid #00e5ff; font-weight: bold; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                ► _INICIAR
            </button>
            <button type="button" class="btn-zona-action btn-zona-optimizar" data-accion-ruta="optimizar" data-zona="${claveCanonica}" style="background: #0d1117; color: #ffb300; border: 1px solid #ffb300; font-weight: bold; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                ⚡ OPTIMIZAR
            </button>
            <button type="button" class="btn-zona-action btn-zona-planillar" data-accion-ruta="planillar" data-zona="${claveCanonica}" style="background: #0d1117; color: #8af7b3; border: 1px solid #8af7b3; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
                📝 _PLANILLAR
            </button>
            <button type="button" class="btn-zona-action btn-zona-mapa" data-accion-ruta="mapa" data-zona="${claveCanonica}" style="background: #0d1117; color: #ff3366; border: 1px solid #ff3366; cursor: pointer; padding: 6px 10px; border-radius: 4px; min-height: 38px;">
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
            const numSecuencia = idx + 1;

            if (parada.grupoId && parada.grupoId !== ultimoGrupoRenderizado) {
                ultimoGrupoRenderizado = parada.grupoId;
                const divisorGrupo = document.createElement("div");
                divisorGrupo.className = "divisor-cluster-header";
                divisorGrupo.style.cssText = "background: rgba(0, 229, 255, 0.12); border-left: 4px solid #00e5ff; color: #00e5ff; font-weight: bold; font-family: monospace; font-size: 0.78rem; padding: 4px 8px; margin: 8px 0 4px 0; border-radius: 2px;";
                divisorGrupo.innerHTML = `⚡ BUCLE / CLUSTER: ${parada.grupoId}`;
                listContainer.appendChild(divisorGrupo);
            }

            const card = document.createElement("div");
            card.className = "parada-card item-parada-lista";
            card.setAttribute("draggable", "true");
            card.dataset.id = rawId;
            card.dataset.idParada = rawId;
            card.dataset.zona = claveCanonica;
            card.dataset.consecutivo = numSecuencia;
            card.style.cssText = "background: #161b22; border: 1px solid #30363d; margin-bottom: 6px; padding: 8px; border-radius: 4px; transition: border-color 0.2s;";

            const badgeSubgrupo = parada.subgrupoId ? `<span style="background: #ff3366; color: #fff; padding: 1px 5px; border-radius: 3px; font-size: 0.68rem; font-weight: bold; margin-left: 6px;">${parada.subgrupoId}</span>` : "";

            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="flex:1; padding-right:8px;">
                        <strong style="color: #00ff66;">[#${numSecuencia}] ${parada.destinatario || parada.cliente || "Cliente"}</strong> ${badgeSubgrupo}
                        <div style="color: #c9d1d9; font-size: 0.8rem; margin-top: 2px;">📍 ${parada.direccion || "Sin Dirección"}</div>
                        <div style="font-size: 0.72rem; color: #8b949e; margin-top: 2px;">
                            SCC: <span style="color: #00e5ff;">${parada.scc || parada.ssc || "N/A"}</span> | Tel: ${parada.telefono || "N/A"} | Estado: <span style="color:#7ee787;">${parada.causal || parada.estado || "PENDIENTE"}</span>
                        </div>
                    </div>
                    <div class="btn-group-reorder" style="display:flex; gap:3px;">
                        <button type="button" class="btn-reorder" data-accion-parada="subir" data-id="${rawId}" data-id-parada="${rawId}" data-zona="${claveCanonica}" data-consecutivo="${numSecuencia}" style="background:#0d1117; color:#fff; border:1px solid #30363d; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">▲</button>
                        <button type="button" class="btn-reorder" data-accion-parada="bajar" data-id="${rawId}" data-id-parada="${rawId}" data-zona="${claveCanonica}" data-consecutivo="${numSecuencia}" style="background:#0d1117; color:#fff; border:1px solid #30363d; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">▼</button>
                        <button type="button" class="btn-reorder" data-accion-parada="mapa" data-id="${rawId}" data-id-parada="${rawId}" data-zona="${claveCanonica}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #00e5ff; color: #00e5ff; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">🗺</button>
                        <button type="button" class="btn-reorder" data-accion-parada="editar" data-id="${rawId}" data-id-parada="${rawId}" data-zona="${claveCanonica}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #ffb300; color: #ffb300; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">✏</button>
                        <button type="button" class="btn-reorder" data-accion-parada="eliminar" data-id="${rawId}" data-id-parada="${rawId}" data-zona="${claveCanonica}" data-consecutivo="${numSecuencia}" style="background:#0d1117; border-color: #ff3366; color: #ff3366; cursor:pointer; padding:4px 8px; border-radius:3px; min-height: 36px;">🗑️</button>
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
}

function vincularEventosGlobalesAcciones(contenedor) {
    contenedor.onclick = async (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;

        e.preventDefault();
        e.stopPropagation();

        const cardPadre = btn.closest(".parada-card");
        const detailsPadre = btn.closest(".cyber-accordion");

        const action = btn.dataset.accionRuta || btn.dataset.accionParada || btn.dataset.action;

        const zonaRaw = btn.dataset.zona || cardPadre?.dataset.zona || detailsPadre?.dataset.zona || localStorage.getItem("zona_activa_operacion") || "GENERAL";
        const zona = estandarizarZonaCanonica(zonaRaw);

        const rawId = btn.dataset.idParada || btn.dataset.id || cardPadre?.dataset.idParada || cardPadre?.dataset.id;
        const idParada = obtenerIdUnicoParada(rawId);
        const consecutivo = btn.dataset.consecutivo || cardPadre?.dataset.consecutivo;

        localStorage.setItem("zona_activa_operacion", zona);
        window.zonaActivaOperacion = zona;

        console.log(`⚡ [RUTAS_UI_ACTION]: Clic capturado -> Acción: ${action} | Zona: ${zona} | Target ID: ${idParada || "N/A"}`);

        switch (action) {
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
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", cardElement.dataset.idParada || cardElement.dataset.id);
    });

    cardElement.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (cardElement !== itemArrastrado) {
            cardElement.classList.add("drag-over");
        }
    });

    cardElement.addEventListener("dragleave", () => {
        cardElement.classList.remove("drag-over");
    });

    cardElement.addEventListener("drop", async (e) => {
        e.preventDefault();
        cardElement.classList.remove("drag-over");

        if (itemArrastrado && itemArrastrado !== cardElement) {
            const contenedorPadre = cardElement.parentNode;
            const tarjetas = Array.from(contenedorPadre.querySelectorAll(".parada-card"));
            const origenIndex = tarjetas.indexOf(itemArrastrado);
            const destinoIndex = tarjetas.indexOf(cardElement);

            if (origenIndex < destinoIndex) {
                contenedorPadre.insertBefore(itemArrastrado, cardElement.nextSibling);
            } else {
                contenedorPadre.insertBefore(itemArrastrado, cardElement);
            }

            await guardarNuevaSecuenciaZona(contenedorPadre, zonaNombre);
        }
    });

    cardElement.addEventListener("dragend", () => {
        cardElement.classList.remove("dragging");
        itemArrastrado = null;
        document.querySelectorAll(".parada-card").forEach((c) => c.classList.remove("drag-over"));
    });

    cardElement.addEventListener("touchstart", () => {
        touchElementoInicial = cardElement;
        cardElement.classList.add("dragging");
    }, { passive: true });

    cardElement.addEventListener("touchend", async (e) => {
        cardElement.classList.remove("dragging");
        if (!touchElementoInicial) return;

        const touch = e.changedTouches[0];
        const elementoDestino = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".parada-card");

        if (elementoDestino && elementoDestino !== touchElementoInicial) {
            const contenedorPadre = cardElement.parentNode;
            const tarjetas = Array.from(contenedorPadre.querySelectorAll(".parada-card"));
            const origenIndex = tarjetas.indexOf(touchElementoInicial);
            const destinoIndex = tarjetas.indexOf(elementoDestino);

            if (origenIndex < destinoIndex) {
                contenedorPadre.insertBefore(touchElementoInicial, elementoDestino.nextSibling);
            } else {
                contenedorPadre.insertBefore(touchElementoInicial, elementoDestino);
            }

            await guardarNuevaSecuenciaZona(contenedorPadre, zonaNombre);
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
        card.dataset.consecutivo = index + 1;
        ordenMapa.set(String(id), index + 1);
    });

    const paradasZonaActualizadas = todasLasParadas
        .filter((p) => estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === targetCanonico)
        .map((p) => {
            const pId = obtenerIdUnicoParada(p);
            const nuevaSec = ordenMapa.get(pId) || p.consecutivoZona || 1;
            return {
                ...structuredClone(p),
                consecutivoZona: nuevaSec,
                secuenciaZona: nuevaSec,
                updated_at: new Date().toISOString()
            };
        })
        .sort((a, b) => a.consecutivoZona - b.consecutivoZona);

    const otrasZonas = todasLasParadas
        .filter((p) => estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) !== targetCanonico)
        .map((p) => structuredClone(p));

    const listaGlobalActualizada = recalcularSecuenciasGlobales([...otrasZonas, ...paradasZonaActualizadas]);

    await guardarRutaZonificada(listaGlobalActualizada);

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaGlobalActualizada);
    window.paradasMemoriaLocal = structuredClone(listaGlobalActualizada);
    window.paradasRutaActiva = structuredClone(listaGlobalActualizada);
    window.pedidosGlobales = structuredClone(listaGlobalActualizada);

    console.log(`💾 [LOCAL_FIRST]: Secuencia reordenada guardada para ${targetCanonico}.`);

    if (typeof window.actualizarPuntosEnMapa === "function") {
        window.actualizarPuntosEnMapa(listaGlobalActualizada, 0);
    }

    await renderizarParadasZonificadasUI(listaGlobalActualizada);
}

if (typeof window !== "undefined") {
    window.renderizarParadasZonificadasUI = renderizarParadasZonificadasUI;
}