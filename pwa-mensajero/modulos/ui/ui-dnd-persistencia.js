/**
 * Módulo de Eventos Drag & Drop Nativo HTML5 y Persistencia de Secuencia
 * Ubicación: pwa-mensajero/modulos/ui/ui-dnd-persistencia.js
 */

import { guardarRutaZonificada } from "../mensajero-persistencia.js";

let itemArrastradoUI = null;
const TAMANO_CLUSTER = 4;

function obtenerIdParada(p) {
    if (!p) return "";
    return String(p.id || p.ssc || p.scc || p.idParada || p.id_parada || "").trim();
}

function sincronizarQuadRAM(lista) {
    if (typeof window === "undefined" || !Array.isArray(lista)) return;
    window.__CACHE_PARADAS_MACONDO__ = lista.map((p) => ({ ...p }));
    window.paradasMemoriaLocal = lista.map((p) => ({ ...p }));
    window.paradasRutaActiva = lista.map((p) => ({ ...p }));
    window.pedidosGlobales = lista.map((p) => ({ ...p }));
}

/**
 * Registra los eventos Drag & Drop Nativo sobre una tarjeta de parada.
 */
export function vincularDragDropUI(cardElement, zonaNombre, paradasMemoriaLocal, renderCallback) {
    if (!cardElement || cardElement.dataset.dndVinculado === "true") return;
    cardElement.dataset.dndVinculado = "true";

    cardElement.addEventListener("dragstart", (e) => {
        itemArrastradoUI = cardElement;
        cardElement.classList.add("dragging");
        if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", cardElement.getAttribute("data-id") || "");
        }
    });

    cardElement.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (cardElement !== itemArrastradoUI) {
            cardElement.classList.add("drag-over");
        }
    });

    cardElement.addEventListener("dragleave", () => {
        cardElement.classList.remove("drag-over");
    });

    cardElement.addEventListener("drop", async (e) => {
        e.preventDefault();
        cardElement.classList.remove("drag-over");

        if (itemArrastradoUI && itemArrastradoUI !== cardElement) {
            const contenedorPadre = cardElement.parentNode;
            if (!contenedorPadre) return;

            const tarjetas = Array.from(contenedorPadre.querySelectorAll(".item-parada-lista, .parada-card"));
            const origenIndex = tarjetas.indexOf(itemArrastradoUI);
            const destinoIndex = tarjetas.indexOf(cardElement);

            if (origenIndex < destinoIndex) {
                contenedorPadre.insertBefore(itemArrastradoUI, cardElement.nextSibling);
            } else {
                contenedorPadre.insertBefore(itemArrastradoUI, cardElement);
            }

            await recalcularYPersistirDragDrop(contenedorPadre, zonaNombre, paradasMemoriaLocal);

            if (typeof renderCallback === "function") {
                renderCallback();
            }
        }
    });

    cardElement.addEventListener("dragend", () => {
        cardElement.classList.remove("dragging");
        itemArrastradoUI = null;
        document.querySelectorAll(".item-parada-lista, .parada-card").forEach((c) => c.classList.remove("drag-over"));
    });
}

/**
 * Recalcula las secuencias según el DOM actual, actualiza cachés globales y persiste en IndexedDB.
 */
export async function recalcularYPersistirDragDrop(contenedorPadre, zonaNombre, paradasMemoriaLocal) {
    if (!contenedorPadre) return;

    const cards = Array.from(contenedorPadre.querySelectorAll(".item-parada-lista, .parada-card"));
    const mapaIdAParada = new Map();

    const listaOriginal =
        window.__CACHE_PARADAS_MACONDO__ ||
        window.paradasMemoriaLocal ||
        window.paradasRutaActiva ||
        paradasMemoriaLocal ||
        [];

    listaOriginal.forEach((p) => {
        const idUnico = obtenerIdParada(p);
        if (idUnico) {
            mapaIdAParada.set(idUnico, { ...p });
        }
    });

    const subListaZonaReordenada = [];

    cards.forEach((card, nuevoIndex) => {
        const cardId = String(card.getAttribute("data-id") || "").trim();
        const paradaObj = mapaIdAParada.get(cardId);

        if (paradaObj) {
            const nuevaSec = nuevoIndex + 1;
            paradaObj.secuencia = nuevaSec;
            paradaObj.secuenciaZona = nuevaSec;
            paradaObj.consecutivoZona = nuevaSec;
            paradaObj.orden = nuevaSec;
            paradaObj.grupoId = `GRUPO-${Math.ceil(nuevaSec / TAMANO_CLUSTER).toString().padStart(2, "0")}`;
            paradaObj.updated_at = new Date().toISOString();
            subListaZonaReordenada.push(paradaObj);
        }

        const strongEl = card.querySelector("strong");
        if (strongEl) {
            strongEl.textContent = strongEl.textContent.replace(/\[#\d+\]/, `[#${nuevoIndex + 1}]`);
        }
    });

    const idsZonaSet = new Set(subListaZonaReordenada.map(obtenerIdParada));
    const listaGlobalActualizada = [];
    let idxInsert = 0;

    listaOriginal.forEach((p) => {
        const idUnico = obtenerIdParada(p);
        if (idsZonaSet.has(idUnico) && idxInsert < subListaZonaReordenada.length) {
            listaGlobalActualizada.push(subListaZonaReordenada[idxInsert]);
            idxInsert++;
        } else {
            listaGlobalActualizada.push({ ...p });
        }
    });

    sincronizarQuadRAM(listaGlobalActualizada);

    try {
        await guardarRutaZonificada(listaGlobalActualizada);
        localStorage.setItem("ruta_zonificada", JSON.stringify(listaGlobalActualizada));
        console.log(`💾 [UI_DND]: Secuencia reordenada para '${zonaNombre}' sincronizada exitosamente.`);
    } catch (err) {
        console.error("❌ [UI_DND_ERROR]: Fallo al persistir secuencia reordenada:", err);
    }

    if (typeof window.actualizarPuntosEnMapa === "function") {
        window.actualizarPuntosEnMapa(listaGlobalActualizada, 0);
    }

    if (typeof window.dispatchEvent === "function") {
        window.dispatchEvent(
            new CustomEvent("rutasReordenadas", {
                detail: { zonaId: zonaNombre, nuevaSecuencia: listaGlobalActualizada }
            })
        );
    }
}

if (typeof window !== "undefined") {
    window.vincularDragDropUI = vincularDragDropUI;
    window.recalcularYPersistirDragDrop = recalcularYPersistirDragDrop;
}