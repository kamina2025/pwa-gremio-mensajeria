/**
 * PROTOCOLO MACONDO - PERSISTENCIA Y SINCRONIZACIÓN DEL PERFIL DE CONDUCTOR
 * Ubicación: pwa-mensajero/modulos/procesamiento-datos/perfil-db.js
 * Arquitectura: Async Local-First (IndexedDB + LocalStorage) + Sync Keyserver WoT / Firebase RTDB
 */

import { obtenerDB } from "./base-de-datos.js";

const KEY_PERFIL = "perfil_activo";
const STORE_PERFIL = "perfil_conductor";
const KEY_LOCALSTORAGE_CACHE = "perfil_conductor_cache";
const DEFAULT_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

function obtenerCarneActivo() {
    try {
        return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
    } catch {
        return null;
    }
}

function evaluarEstadoVigencia(fechaStr) {
    if (!fechaStr) return "NO_REGISTRADO";
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const venc = new Date(`${fechaStr}T00:00:00`);
    if (Number.isNaN(venc.getTime())) return "NO_REGISTRADO";
    return venc >= hoy ? "VIGENTE" : "VENCIDO";
}

/**
 * Consulta y obtiene los datos del perfil guardado en IndexedDB / localStorage.
 *
 * @returns {Promise<Object|null>} Datos del perfil
 */
export async function obtenerPerfilLocal() {
    console.log(">>> [Perfil DB]: Consultando perfil de conductor local...");
    try {
        const db = await obtenerDB();
        return await new Promise((resolve) => {
            const tx = db.transaction(STORE_PERFIL, "readonly");
            const store = tx.objectStore(STORE_PERFIL);
            const request = store.get(KEY_PERFIL);

            request.onsuccess = () => {
                if (request.result) {
                    console.log("✅ [Perfil DB]: Perfil recuperado exitosamente desde IndexedDB.");
                    resolve(request.result);
                } else {
                    console.log("ℹ️ [Perfil DB]: No hay registro en IndexedDB. Verificando localStorage...");
                    const fallback = localStorage.getItem(KEY_LOCALSTORAGE_CACHE);
                    resolve(fallback ? JSON.parse(fallback) : null);
                }
            };

            request.onerror = (evt) => {
                console.warn("⚠️ [Perfil DB]: Error leyendo IndexedDB. Recurriendo a localStorage...", evt.target?.error);
                const fallback = localStorage.getItem(KEY_LOCALSTORAGE_CACHE);
                resolve(fallback ? JSON.parse(fallback) : null);
            };
        });
    } catch (error) {
        console.warn("⚠️ [Perfil DB]: Fallo en motor IndexedDB. Consultando fallback...", error);
        try {
            const fallback = localStorage.getItem(KEY_LOCALSTORAGE_CACHE);
            return fallback ? JSON.parse(fallback) : null;
        } catch {
            return null;
        }
    }
}

/**
 * Guarda los datos del perfil localmente en IndexedDB y sincroniza metadatos públicos con Firebase / WoT.
 *
 * @param {Object} datosPerfil
 * @returns {Promise<boolean>}
 */
export async function guardarPerfilLocal(datosPerfil) {
    if (!datosPerfil || typeof datosPerfil !== "object") return false;

    const registro = {
        id: KEY_PERFIL,
        ...datosPerfil,
        actualizadoEn: new Date().toISOString()
    };

    console.log(">>> [Perfil DB]: Persistiendo perfil de conductor localmente...");

    // 1. Guardado Atómico Local-First en IndexedDB
    let guardadoExitoso = false;
    try {
        const db = await obtenerDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_PERFIL, "readwrite");
            const store = tx.objectStore(STORE_PERFIL);
            store.put(registro);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error("Error en transacción IndexedDB"));
        });
        guardadoExitoso = true;
    } catch (err) {
        console.error("❌ [Perfil DB]: Error al guardar en IndexedDB. Usando respaldo localStorage:", err);
    }

    // 2. Respaldo rápido en localStorage (con degradación segura sin binarios si hay cuota llena)
    try {
        localStorage.setItem(KEY_LOCALSTORAGE_CACHE, JSON.stringify(registro));
        guardadoExitoso = true;
    } catch {
        try {
            const { docPropiedad, docSoat, docTecno, ...registroLigero } = registro;
            localStorage.setItem(KEY_LOCALSTORAGE_CACHE, JSON.stringify(registroLigero));
            guardadoExitoso = true;
        } catch {
            /* Ignorar si localStorage está completamente lleno */
        }
    }

    if (datosPerfil.nombre) localStorage.setItem("nombreMensajero", datosPerfil.nombre);
    if (datosPerfil.placa) localStorage.setItem("placaMensajero", datosPerfil.placa);

    if (guardadoExitoso) {
        console.log("💾 [Perfil DB]: Perfil guardado exitosamente en almacenamiento local.");
    }

    // 3. Sincronización transparente de metadatos públicos con Keyserver WoT / Firebase RTDB
    sincronizarPerfilCloud(registro).catch((err) => {
        console.warn("🌐 [Perfil DB]: Sin conexión para sincronizar metadatos públicos:", err);
    });

    return guardadoExitoso;
}

/**
 * Sincroniza únicamente metadatos públicos no sensibles hacia el Keyserver WoT / Firebase RTDB.
 * Los documentos adjuntos (SOAT, Tecnomecánica, Propiedad) permanecen estrictamente en el dispositivo.
 *
 * @param {Object} datosPerfil
 */
export async function sincronizarPerfilCloud(datosPerfil) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
        console.log("🌐 [Perfil Sync]: Sin red. Sincronización pospuesta.");
        return { ok: false, offline: true };
    }

    const carne = obtenerCarneActivo();
    const codigoMcn = String(carne?.id_firma_nodal || carne?.codigo || "").trim();
    const nombrePublico = String(datosPerfil.nombre || carne?.nombre || carne?.alias || "Runner Macondo")
        .trim()
        .slice(0, 120);

    // 1. Actualizar nodo público en el Keyserver WoT (respeta entorno activo PRUEBA / PRODUCCION)
    if (typeof window !== "undefined" && window.MacondoWoTKeyserver?.registrarNodoEnKeyserver) {
        await window.MacondoWoTKeyserver.registrarNodoEnKeyserver({
            ...(carne || {}),
            codigo: codigoMcn,
            id_firma_nodal: codigoMcn,
            nombre: nombrePublico,
            rol: "MENSAJERO"
        });
    }

    if (!codigoMcn) {
        return { ok: true, localOnly: true };
    }

    // Evitar escribir perfiles de laboratorio en /cedulas_registro de producción si el entorno activo es PRUEBA
    const entornoWoT =
        typeof window !== "undefined" ? window.MacondoWoTKeyserver?.obtenerEntornoActivo?.() : "PRODUCCION";
    if (entornoWoT === "PRUEBA") {
        console.log(`🧪 [Perfil Sync]: Entorno PRUEBA activo. Nodo ${codigoMcn} sincronizado en sandbox WoT.`);
        return { ok: true, entorno: "PRUEBA", codigo: codigoMcn };
    }

    // 2. Publicar ficha pública mínima cumpliendo la regla Firebase: hasChildren(['id_firma_nodal', 'nombre'])
    const baseUrl = (
        (typeof window !== "undefined" &&
            (window.MacondoWoTKeyserver?.obtenerBaseUrl?.() || window.MACONDO_FIREBASE_RTDB_URL)) ||
        DEFAULT_RTDB_URL
    ).replace(/\/+$/, "");

    const metadatosPublicos = {
        id_firma_nodal: codigoMcn.slice(0, 64),
        codigo: codigoMcn.slice(0, 64),
        nombre: nombrePublico,
        alias: nombrePublico,
        rol: "MENSAJERO",
        placa: String(datosPerfil.placa || "").trim().slice(0, 16),
        estado_soat: evaluarEstadoVigencia(datosPerfil.soatVencimiento),
        estado_tecno: evaluarEstadoVigencia(datosPerfil.tecnoVencimiento),
        tiene_tarjeta_propiedad: Boolean(datosPerfil.docPropiedad),
        actualizado_ts: Date.now()
    };

    try {
        const resp = await fetch(`${baseUrl}/cedulas_registro/${encodeURIComponent(codigoMcn)}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(metadatosPublicos)
        });

        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`);
        }

        console.log(`✅ [Perfil Sync]: Metadatos públicos sincronizados en Firebase (${codigoMcn}).`);
        return { ok: true, codigo: codigoMcn };
    } catch (err) {
        console.warn("⚠️ [Perfil Sync]: No se pudo actualizar ficha pública en Firebase:", err.message);
        return { ok: false, error: err.message };
    }
}

/**
 * Elimina el perfil local del dispositivo (útil al cambiar de cuenta o limpiar entorno de pruebas).
 */
export async function eliminarPerfilLocal() {
    localStorage.removeItem(KEY_LOCALSTORAGE_CACHE);
    localStorage.removeItem("nombreMensajero");
    localStorage.removeItem("placaMensajero");
    try {
        const db = await obtenerDB();
        await new Promise((resolve) => {
            const tx = db.transaction(STORE_PERFIL, "readwrite");
            tx.objectStore(STORE_PERFIL).delete(KEY_PERFIL);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
        });
    } catch {
        /* Ignorar si IndexedDB no está disponible */
    }
}

// Alias de exportación para compatibilidad completa con el ecosistema PWA
export const obtenerPerfilConductorLocal = obtenerPerfilLocal;
export const guardarPerfilConductorLocal = guardarPerfilLocal;

// Bindings globales en window
if (typeof window !== "undefined") {
    window.obtenerPerfilLocal = obtenerPerfilLocal;
    window.guardarPerfilLocal = guardarPerfilLocal;
    window.obtenerPerfilConductorLocal = obtenerPerfilConductorLocal;
    window.guardarPerfilConductorLocal = guardarPerfilConductorLocal;
    window.eliminarPerfilLocal = eliminarPerfilLocal;
}