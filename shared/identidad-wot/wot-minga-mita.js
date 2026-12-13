/**
 * ECOSISTEMA MACONDO P2P - CONTROL COOPERATIVO (MINGA) Y RESTAURATIVO (MITA)
 * Ubicación: shared/identidad-wot/wot-minga-mita.js
 */

import { STORAGE_KEYS_MACONDO, firmarDeclaracionLocal } from "./wot-crypto-core.js";
import { leerCarneBase } from "./wot-identidad-respaldo.js";

function normalizarChecklist(pasos = []) {
    return pasos
        .map((p) =>
            typeof p === "string"
                ? { texto: p.trim(), hecho: false }
                : { texto: String(p.texto || "").trim(), hecho: Boolean(p.hecho) }
        )
        .filter((p) => p.texto.length > 0);
}

export async function registrarMingaVoluntaria({
    tituloTarea,
    descripcion = "",
    pasosChecklist = [],
    puntosConfianza = 5,
    abonoDeudaSocialCop = 1000
}) {
    const carne = leerCarneBase();
    if (!carne) throw new Error("Carné Digital no encontrado.");

    const checklist = normalizarChecklist(
        pasosChecklist.length
            ? pasosChecklist
            : [
                  "Preparar y coordinar el aporte en el sector",
                  "Ejecutar la tarea comunitaria",
                  "Validar cumplimiento por QR con un compañero de la red"
              ]
    );

    const registro = await firmarDeclaracionLocal(
        {
            tipo: "MINGA_COOPERATIVA",
            tarea: String(tituloTarea || "Minga Comunitaria").trim(),
            detalle: String(descripcion || "").trim(),
            checklist,
            estado: "EN_PROGRESO",
            recompensa_confianza: puntosConfianza,
            reduccion_deuda_cop: abonoDeudaSocialCop,
            recompensa_aplicada: false
        },
        carne
    );

    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    historial.unshift(registro);
    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

    return registro;
}

export async function acordarMitaRestaurativa({
    motivoIncidente,
    compromisoReparacion,
    pasosChecklist = []
}) {
    const carne = leerCarneBase();
    if (!carne) throw new Error("Carné Digital no encontrado.");

    const compromisoLimpio = String(compromisoReparacion || "").trim();
    const checklist = normalizarChecklist(
        pasosChecklist.length
            ? pasosChecklist
            : [
                  "Reportar y reconocer el incidente sin ocultarlo",
                  "Acordar la reparación justa con el afectado o grupo",
                  compromisoLimpio || "Cumplir acción restaurativa acordada",
                  "Confirmar cierre limpio por QR con la comunidad"
              ]
    );

    const registro = await firmarDeclaracionLocal(
        {
            tipo: "MITA_RESTAURATIVA",
            motivo: String(motivoIncidente || "Acuerdo restaurativo").trim(),
            compromiso: compromisoLimpio,
            checklist,
            estado: "EN_REPARACION",
            recompensa_aplicada: false
        },
        carne
    );

    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    historial.unshift(registro);
    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));

    return registro;
}

function recalcularEstadoMingaMita(historial, indiceHistorial) {
    const carne = leerCarneBase();
    const item = historial[indiceHistorial];
    if (!item || !Array.isArray(item.payload?.checklist)) return { ok: false };

    const total = item.payload.checklist.length;
    const hechos = item.payload.checklist.filter((p) => p.hecho).length;
    const todoCompleto = total > 0 && hechos === total;

    let recienCompletado = false;

    if (item.payload.tipo === "MITA_RESTAURATIVA") {
        if (todoCompleto && item.payload.estado !== "REPARADO_SIN_MANCHA") {
            item.payload.estado = "REPARADO_SIN_MANCHA";
            item.fecha_cierre = new Date().toISOString();
            if (!item.payload.recompensa_aplicada) {
                item.payload.recompensa_aplicada = true;
                recienCompletado = true;
                if (carne) {
                    carne.reputacion.cumplimiento_operativo = Math.min(100, (carne.reputacion.cumplimiento_operativo || 90) + 8);
                    carne.reputacion.confianza_comunitaria = Math.min(100, (carne.reputacion.confianza_comunitaria || 60) + 5);
                    carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 4);
                    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
                }
            }
        } else if (!todoCompleto) {
            item.payload.estado = "EN_REPARACION";
        }
    } else if (item.payload.tipo === "MINGA_COOPERATIVA") {
        if (todoCompleto && item.payload.estado !== "MINGA_COMPLETADA_VALIDADA") {
            item.payload.estado = "MINGA_COMPLETADA_VALIDADA";
            item.fecha_cierre = new Date().toISOString();
            if (!item.payload.recompensa_aplicada) {
                item.payload.recompensa_aplicada = true;
                recienCompletado = true;
                if (carne) {
                    carne.reputacion.confianza_comunitaria = Math.min(
                        100,
                        (carne.reputacion.confianza_comunitaria || 60) + (item.payload.recompensa_confianza || 5)
                    );
                    carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 3);
                    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
                }
            }
        } else if (!todoCompleto) {
            item.payload.estado = "EN_PROGRESO";
        }
    }

    localStorage.setItem(STORAGE_KEYS_MACONDO.MINGA_MITA, JSON.stringify(historial));
    return { ok: true, recienCompletado, estado: item.payload.estado };
}

export function alternarPasoChecklistMingaMita(indiceHistorial, indicePaso) {
    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    const item = historial[indiceHistorial];

    if (!item || !Array.isArray(item.payload?.checklist) || !item.payload.checklist[indicePaso]) {
        return { ok: false };
    }

    item.payload.checklist[indicePaso].hecho = !item.payload.checklist[indicePaso].hecho;
    return recalcularEstadoMingaMita(historial, indiceHistorial);
}

export function completarMitaRestaurativa(indiceHistorial) {
    const historial = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.MINGA_MITA) || "[]");
    const item = historial[indiceHistorial];
    if (!item || !Array.isArray(item.payload?.checklist)) return false;

    item.payload.checklist.forEach((p) => {
        p.hecho = true;
    });
    return recalcularEstadoMingaMita(historial, indiceHistorial).ok;
}