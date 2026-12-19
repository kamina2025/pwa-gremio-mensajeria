/**
 * PROTOCOLO MACONDO - CONSULTA Y PERSISTENCIA LOCAL DE PLANILLAS
 * Ubicación: pwa-mensajero/modulos/procesamiento-datos/planillas-db.js
 */

import { obtenerDB } from "./base-de-datos.js";

const CLAVE_CACHE_PLANILLAS = "planillas_reportadas_cache";

function leerBackupPlanillasSeguro() {
    try {
        const raw = localStorage.getItem(CLAVE_CACHE_PLANILLAS);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export async function obtenerPlanillasReportadas() {
    try {
        const db = await obtenerDB();
        const tx = db.transaction("planillas", "readonly");
        const store = tx.objectStore("planillas");
        const request = store.getAll();

        return await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = (err) => reject("Error consultando planillas localmente: " + err);
        });
    } catch (error) {
        console.warn("⚠️ [Planillas DB]: Fallo en IndexedDB. Recuperando de respaldo local...", error);
        return leerBackupPlanillasSeguro();
    }
}

export async function guardarPlanillaReportada(nuevaPlanilla) {
    try {
        const db = await obtenerDB();
        const tx = db.transaction("planillas", "readwrite");
        const store = tx.objectStore("planillas");
        const request = store.add(nuevaPlanilla);

        return await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = (err) => reject("Error guardando planilla: " + err);
        });
    } catch (error) {
        console.warn("⚠️ [Planillas DB]: Guardando respaldo en localStorage...", error);
        const actual = leerBackupPlanillasSeguro();
        actual.push(nuevaPlanilla);
        localStorage.setItem(CLAVE_CACHE_PLANILLAS, JSON.stringify(actual));
        return Date.now();
    }
}

/**
 * Sincroniza la modificación de una parada dentro del objeto de la planilla activa en IndexedDB.
 * @param {Object} paradaActualizada
 * @returns {Promise<number>} Cantidad de planillas actualizadas
 */
export async function actualizarParadaEnPlanillaLocal(paradaActualizada) {
    if (!paradaActualizada || typeof paradaActualizada !== "object") return 0;

    const rawTarget = paradaActualizada.id ?? paradaActualizada.ssc ?? "";
    const targetId = String(rawTarget).trim();
    if (!targetId) return 0;

    try {
        const db = await obtenerDB();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction("planillas", "readwrite");
            const store = tx.objectStore("planillas");
            const request = store.getAll();
            let actualizadas = 0;

            request.onsuccess = () => {
                const planillas = request.result || [];
                planillas.forEach((planilla) => {
                    if (!Array.isArray(planilla.paradas)) return;
                    const idx = planilla.paradas.findIndex((p) => {
                        const rawP = p?.id ?? p?.ssc ?? "";
                        return String(rawP).trim() === targetId;
                    });
                    if (idx !== -1) {
                        planilla.paradas[idx] = { ...planilla.paradas[idx], ...paradaActualizada };
                        store.put(planilla);
                        actualizadas++;
                        console.log(`💾 [Planillas DB]: Parada #${targetId} actualizada dentro de Planilla ID: ${planilla.id}`);
                    }
                });
            };

            tx.oncomplete = () => resolve(actualizadas);
            tx.onerror = () => reject(tx.error || new Error("Error actualizando parada en planilla local"));
            tx.onabort = () => reject(tx.error || new Error("Transacción abortada en IndexedDB"));
        });
    } catch (err) {
        console.warn("⚠️ [Planillas DB]: No se pudo actualizar la parada en la planilla local:", err);
        return 0;
    }
}