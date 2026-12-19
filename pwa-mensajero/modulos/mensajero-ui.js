/**
 * PROTOCOLO MACONDO - SUBSISTEMA RENDERIZADOR DE INTERFAZ OPERACIONAL (TIRILLAS & ZONAS)
 * Ubicación: pwa-mensajero/modulos/mensajero-ui.js
 * Fachada principal modularizada y desacoplada para la consola operacional y modales PWA
 */

import { renderizarParadasZonificadasUI } from "./rutas/rutas-ui-acordeon.js";
import { guardarRutaZonificada, obtenerParadasGuardadas } from "./mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "./mapa/zonificacion/estandar-zonas.js";

// =========================================================================
// SECCIÓN 1: INMUNIZACIÓN ESTÁTICA, PRECARGA Y GESTIÓN DE MODALES UI
// =========================================================================

function sanitizarTextoInmune(val, maxLen = 150) {
    if (!val) return "";
    const str = String(val).trim();
    if (str.length > maxLen) {
        console.warn(
            `🛡️ [MENSAJERO_UI]: Texto recortado por superar límite de inmunidad (${str.length} > ${maxLen} chars)`
        );
        return str.substring(0, maxLen) + "...";
    }
    return str;
}

function normalizarIdParada(id) {
    if (!id) return "";
    return String(id)
        .trim()
        .replace(/^(?:#|PNT-)+/i, "")
        .trim();
}

function obtenerElementoInputMulti(claves) {
    const modalEl =
        document.getElementById("modal-gestion-parada") ||
        document.getElementById("modal-formulario-parada") ||
        document.getElementById("modal-editar-parada");
    const contexto = modalEl || document;

    for (const clave of claves) {
        let el = contexto.querySelector(`#${clave}`) || document.getElementById(clave);
        if (el) return el;

        el = contexto.querySelector(`[name="${clave}"]`);
        if (el) return el;

        el = contexto.querySelector(`.${clave}`);
        if (el) return el;

        const inputs = contexto.querySelectorAll("input, textarea, select");
        for (const input of inputs) {
            const ph = (input.placeholder || "").toLowerCase();
            const idLow = (input.id || "").toLowerCase();
            const nameLow = (input.name || "").toLowerCase();
            const claveLow = clave.toLowerCase();

            if (idLow.includes(claveLow) || nameLow.includes(claveLow) || ph.includes(claveLow)) {
                return input;
            }
        }
    }
    return null;
}

export function precargarFormularioParadaUI(paradaOId) {
    if (!paradaOId) return;

    let parada = paradaOId;

    if (typeof paradaOId === "string" || typeof paradaOId === "number") {
        const cleanTarget = normalizarIdParada(paradaOId);
        const listaRAM =
            window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || [];
        parada = listaRAM.find((p) => p && normalizarIdParada(p.id || p.ssc || p.scc) === cleanTarget);
    }

    if (!parada || typeof parada !== "object") {
        console.warn("⚠️ [MENSAJERO_UI]: No se pudo localizar el objeto de la parada para precargar:", paradaOId);
        return;
    }

    console.log("📝 [MENSAJERO_UI]: Precargando datos sanitizados en el formulario modal de parada:", parada);

    const setValMulti = (selectores, valor) => {
        const input = obtenerElementoInputMulti(selectores);
        if (input) {
            input.value = valor !== undefined && valor !== null ? valor : "";
        }
    };

    const idReal = normalizarIdParada(parada.id || parada.ssc || parada.scc || "");
    const zonaCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(parada));

    setValMulti(["input-parada-id", "input-id-parada", "input-id", "id_parada", "id"], idReal);
    setValMulti(
        [
            "input-parada-cliente",
            "input-destinatario",
            "input-cliente",
            "destinatario",
            "cliente",
            "nombre",
            "nombre_cliente"
        ],
        sanitizarTextoInmune(parada.destinatario || parada.cliente || parada.nombre_cliente || "", 100)
    );
    setValMulti(
        ["input-parada-direccion", "input-direccion", "input-direccion-entrega", "direccion", "dir"],
        sanitizarTextoInmune(parada.direccion || parada.dir || "", 150)
    );
    setValMulti(
        ["input-parada-telefono", "input-telefono", "input-telefono-contacto", "telefono", "tel"],
        sanitizarTextoInmune(parada.telefono || parada.tel || "", 30)
    );
    setValMulti(
        ["input-parada-ssc", "input-ssc", "input-scc", "input-guia", "ssc", "scc", "guia"],
        sanitizarTextoInmune(parada.ssc || parada.scc || idReal, 50)
    );
    setValMulti(
        ["input-parada-cuota", "input-cuota", "input-copago", "cuotaModeradora", "copago", "cuota"],
        sanitizarTextoInmune(parada.cuotaModeradora || parada.copago || "", 30)
    );
    setValMulti(
        ["input-parada-observaciones", "input-observaciones", "input-notas", "observaciones", "notas"],
        sanitizarTextoInmune(parada.observaciones || parada.notas || "", 200)
    );
    setValMulti(["input-parada-zona", "input-zona", "zona"], zonaCanonica);

    const modalEl =
        document.getElementById("modal-gestion-parada") ||
        document.getElementById("modal-formulario-parada") ||
        document.getElementById("modal-editar-parada");
    const formModal = modalEl ? modalEl.querySelector("form") || modalEl : null;
    if (formModal) {
        formModal.dataset.modo = "edicion";
        formModal.dataset.editId = idReal;
    }
}

export function limpiarFormularioParadaUI() {
    console.log("🧹 [MENSAJERO_UI]: Restableciendo formulario modal a modo creación.");
    const modalEl =
        document.getElementById("modal-gestion-parada") ||
        document.getElementById("modal-formulario-parada") ||
        document.getElementById("modal-editar-parada");
    const formModal = modalEl ? modalEl.querySelector("form") || modalEl : null;

    if (formModal) {
        if (typeof formModal.reset === "function") formModal.reset();
        delete formModal.dataset.modo;
        delete formModal.dataset.editId;
    }

    const clearMulti = (selectores) => {
        const input = obtenerElementoInputMulti(selectores);
        if (input) input.value = "";
    };

    clearMulti(["input-parada-id", "input-id-parada", "input-id", "id"]);
    clearMulti(["input-parada-cliente", "input-destinatario", "input-cliente", "destinatario", "cliente"]);
    clearMulti(["input-parada-direccion", "input-direccion", "direccion", "dir"]);
    clearMulti(["input-parada-telefono", "input-telefono", "telefono", "tel"]);
    clearMulti(["input-parada-ssc", "input-ssc", "input-scc", "input-guia", "ssc"]);
    clearMulti(["input-parada-cuota", "input-cuota", "input-copago", "cuota"]);
    clearMulti(["input-parada-observaciones", "input-observaciones", "observaciones", "notas"]);
    clearMulti(["input-parada-zona", "input-zona", "zona"]);
}

export async function guardarParadaManualUI() {
    console.log("💾 [MENSAJERO_UI]: Procesando guardado de parada desde ventana modal...");

    const modalEl =
        document.getElementById("modal-gestion-parada") ||
        document.getElementById("modal-formulario-parada") ||
        document.getElementById("modal-editar-parada");
    const formModal = modalEl ? modalEl.querySelector("form") || modalEl : null;

    const modo = formModal ? formModal.dataset.modo : null;
    const editIdOriginal = formModal ? formModal.dataset.editId : null;
    const esModoEdicion = modo === "edicion";

    const getValMulti = (selectores) => {
        const input = obtenerElementoInputMulti(selectores);
        return input ? input.value.trim() : "";
    };

    const idInput = sanitizarTextoInmune(
        getValMulti(["input-parada-id", "input-id-parada", "input-id", "id"]) || editIdOriginal,
        50
    );
    const clienteVal = sanitizarTextoInmune(
        getValMulti([
            "input-parada-cliente",
            "input-destinatario",
            "input-cliente",
            "destinatario",
            "cliente",
            "nombre"
        ]),
        100
    );
    const direccionVal = sanitizarTextoInmune(
        getValMulti(["input-parada-direccion", "input-direccion", "input-direccion-entrega", "direccion", "dir"]),
        150
    );
    const telefonoVal = sanitizarTextoInmune(
        getValMulti(["input-parada-telefono", "input-telefono", "input-telefono-contacto", "telefono", "tel"]),
        30
    );
    const sscVal = sanitizarTextoInmune(
        getValMulti(["input-parada-ssc", "input-ssc", "input-scc", "input-guia", "ssc", "scc"]),
        50
    );
    const cuotaVal = sanitizarTextoInmune(
        getValMulti(["input-parada-cuota", "input-cuota", "input-copago", "cuotaModeradora", "cuota"]),
        30
    );
    const observacionesVal = sanitizarTextoInmune(
        getValMulti(["input-parada-observaciones", "input-observaciones", "input-notas", "observaciones", "notas"]),
        200
    );

    const zonaRaw = getValMulti(["input-parada-zona", "input-zona", "zona"]) || "GENERAL";
    const zonaVal = estandarizarZonaCanonica(zonaRaw);

    let todasLasParadas =
        (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];

    const normEditId = normalizarIdParada(editIdOriginal || idInput);
    const idxExistente = todasLasParadas.findIndex(
        (p) => p && normalizarIdParada(p.id || p.ssc || p.scc) === normEditId
    );

    if (esModoEdicion && idxExistente !== -1) {
        const objetivo = todasLasParadas[idxExistente];
        if (clienteVal) {
            objetivo.destinatario = clienteVal;
            objetivo.cliente = clienteVal;
            objetivo.nombre_cliente = clienteVal;
        }
        if (direccionVal) {
            objetivo.direccion = direccionVal;
            objetivo.dir = direccionVal;
        }
        if (telefonoVal) {
            objetivo.telefono = telefonoVal;
            objetivo.tel = telefonoVal;
        }
        if (sscVal) {
            objetivo.ssc = sscVal;
            objetivo.scc = sscVal;
        }
        if (cuotaVal) {
            objetivo.cuotaModeradora = cuotaVal;
            objetivo.copago = cuotaVal;
        }
        if (observacionesVal) {
            objetivo.observaciones = observacionesVal;
            objetivo.notas = observacionesVal;
        }
        objetivo.zona = zonaVal || objetivo.zona;
        objetivo.zonaKey = zonaVal;
        objetivo.updated_at = new Date().toISOString();

        if (dbStore && typeof dbStore.actualizarParada === "function") {
            try {
                await dbStore.actualizarParada(objetivo);
            } catch (err) {
                console.warn("⚠️ [MENSAJERO_UI]: Error al actualizar parada en IndexedDB Store:", err);
            }
        }
    } else {
        const nuevoId = idInput || `PNT-${Math.floor(1000 + Math.random() * 9000)}`;
        const paradasMismaZona = todasLasParadas.filter(
            (p) => estandarizarZonaCanonica(obtenerZonaParadaCanonica(p)) === zonaVal
        );
        const nuevoConsecutivo = paradasMismaZona.length + 1;

        const nuevaParada = {
            id: nuevoId,
            ssc: sscVal || nuevoId,
            scc: sscVal || nuevoId,
            destinatario: clienteVal || "Cliente Nuevo",
            cliente: clienteVal || "Cliente Nuevo",
            nombre_cliente: clienteVal || "Cliente Nuevo",
            direccion: direccionVal || "Sin Dirección",
            dir: direccionVal || "Sin Dirección",
            telefono: telefonoVal || "",
            tel: telefonoVal || "",
            cuotaModeradora: cuotaVal || "",
            copago: cuotaVal || "",
            observaciones: observacionesVal || "",
            notas: observacionesVal || "",
            zona: zonaVal,
            zonaKey: zonaVal,
            consecutivoZona: nuevoConsecutivo,
            secuenciaZona: nuevoConsecutivo,
            orden: todasLasParadas.length + 1,
            secuencia: todasLasParadas.length + 1,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        todasLasParadas.push(nuevaParada);
    }

    if (typeof window.procesarNumeracionConsecutivaPorZona === "function") {
        todasLasParadas = await window.procesarNumeracionConsecutivaPorZona(todasLasParadas);
    } else {
        await guardarRutaZonificada(todasLasParadas);
    }

    sincronizarMemoriasGlobales(todasLasParadas);
    await renderizarConsolaOperaciones(todasLasParadas, 0, 0);

    limpiarFormularioParadaUI();
    console.log("✅ [MENSAJERO_UI]: Operación de guardado modal completada de forma segura.");
}

(function inmunizarModalesUIGlobales() {
    if (typeof window === "undefined") return;

    window.mostrarModalImportarRutaUI = function () {
        const modal = document.getElementById("modal-importar-ruta");
        if (modal) {
            if (typeof modal.showModal === "function") {
                modal.showModal();
            } else {
                modal.style.display = "block";
            }
        }
    };

    window.cerrarModalImportarRutaUI = function () {
        const modal = document.getElementById("modal-importar-ruta");
        if (modal) {
            if (typeof modal.close === "function") {
                modal.close();
            } else {
                modal.style.display = "none";
            }
        }
    };

    window.ejecutarImportacionYRutaUI = async function () {
        if (typeof window.procesarCargaManualEnlace === "function") {
            await window.procesarCargaManualEnlace();
        }
        window.cerrarModalImportarRutaUI();
    };

    window.mostrarModalGestionParadaUI = function (datosParada = null) {
        const modal =
            document.getElementById("modal-gestion-parada") ||
            document.getElementById("modal-formulario-parada") ||
            document.getElementById("modal-editar-parada");

        if (modal) {
            if (datosParada) {
                precargarFormularioParadaUI(datosParada);
            } else {
                limpiarFormularioParadaUI();
            }

            if (typeof modal.showModal === "function") {
                modal.showModal();
            } else {
                modal.style.display = "flex";
                modal.classList.add("active", "show");
                modal.classList.remove("is-hidden", "hidden");
            }
        }
    };

    window.cerrarModalGestionParadaUI = function () {
        limpiarFormularioParadaUI();
        const modal =
            document.getElementById("modal-gestion-parada") ||
            document.getElementById("modal-formulario-parada") ||
            document.getElementById("modal-editar-parada");
        if (modal) {
            if (typeof modal.close === "function") {
                modal.close();
            } else {
                modal.style.display = "none";
                modal.classList.remove("active", "show");
            }
        }
    };

    window.guardarYcerrarParadaManualUI = async function () {
        await guardarParadaManualUI();
        window.cerrarModalGestionParadaUI();
    };

    window.precargarFormularioParadaUI = precargarFormularioParadaUI;
    window.limpiarFormularioParadaUI = limpiarFormularioParadaUI;
    window.guardarParadaManualUI = guardarParadaManualUI;
    window.abrirModalEditarParada = window.mostrarModalGestionParadaUI;
    window.prepararEdicionParadaUI = window.mostrarModalGestionParadaUI;
})();

// =========================================================================
// SECCIÓN 2: CONTROL DE ESTADO LOCAL Y MÓDULOS DEPENDIENTES
// =========================================================================

let actualizarPuntosEnMapaFn = null;
let dbStore = null;
let renderizarTarjetaActivaUIFn = null;
let ejecutarZonificacionAutomaticaUIFn = null;
let moverParadaSecuenciaUIFn = null;

let paradasMemoriaLocal = [];

function compararIdsParada(idA, idB) {
    if (!idA || !idB) return false;
    return normalizarIdParada(idA) === normalizarIdParada(idB);
}

async function cargarModulosDependientes() {
    try {
        const mapaVisor = await import("./mapa/mapa-visor.js").catch(() => ({}));
        actualizarPuntosEnMapaFn = mapaVisor.actualizarPuntosEnMapa || null;

        const storeMod = await import("./db/indexed-store.js").catch(() => ({}));
        if (storeMod.IndexedStore) {
            dbStore = new storeMod.IndexedStore();
        }

        const uiTarjeta = await import("./ui/ui-tarjeta-activa.js").catch(() => ({}));
        renderizarTarjetaActivaUIFn = uiTarjeta.renderizarTarjetaActivaUI || null;

        const zonifMaint = await import("./ui/ui-zonificacion-mantenimiento.js").catch(() => ({}));
        ejecutarZonificacionAutomaticaUIFn = zonifMaint.ejecutarZonificacionAutomaticaUI || null;
        moverParadaSecuenciaUIFn = zonifMaint.moverParadaSecuenciaUI || null;
    } catch (e) {
        console.warn("⚠️ [MENSAJERO_UI]: Carga diferida de módulos requerida:", e);
    }
}

cargarModulosDependientes();

function resolverFn(fnModulo, nombreGlobal) {
    if (typeof fnModulo === "function") return fnModulo;
    if (typeof window !== "undefined" && typeof window[nombreGlobal] === "function") return window[nombreGlobal];
    return null;
}

function sincronizarMemoriasGlobales(listaActualizada) {
    const sanitizada = (Array.isArray(listaActualizada) ? listaActualizada : []).map((p) => {
        if (!p || typeof p !== "object") return p;
        const zonaCanonica = estandarizarZonaCanonica(obtenerZonaParadaCanonica(p));
        return {
            ...p,
            zona: zonaCanonica,
            zonaKey: zonaCanonica,
            destinatario: sanitizarTextoInmune(p.destinatario || p.cliente || p.nombre_cliente || "", 100),
            cliente: sanitizarTextoInmune(p.cliente || p.destinatario || "", 100),
            direccion: sanitizarTextoInmune(p.direccion || p.dir || "", 150),
            dir: sanitizarTextoInmune(p.dir || p.direccion || "", 150),
            observaciones: sanitizarTextoInmune(p.observaciones || p.notas || "", 200)
        };
    });

    paradasMemoriaLocal = [...sanitizada];
    if (typeof window !== "undefined") {
        window.__CACHE_PARADAS_MACONDO__ = [...paradasMemoriaLocal];
        window.paradasMemoriaLocal = [...paradasMemoriaLocal];
        window.paradasRutaActiva = [...paradasMemoriaLocal];
        window.pedidosGlobales = [...paradasMemoriaLocal];
    }

    try {
        localStorage.setItem("ruta_zonificada", JSON.stringify(paradasMemoriaLocal));
    } catch (e) {
        console.warn("⚠️ [MENSAJERO_UI]: Fallo al escribir en LocalStorage:", e);
    }
}

export function emitirHaptico(pattern = 30) {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
            navigator.vibrate(pattern);
        } catch (e) {
            console.warn("⚠️ [HAPTIC]: Vibración no soportada o denegada:", e);
        }
    }
}

// =========================================================================
// SECCIÓN 3: FUNCIONES DE RENDERIZADO DE CONSOLA Y ACCIONES OPERATIVAS
// =========================================================================

let _timerSyncMapaUI = null;

function notificarMapaConDebounce(listaPedidos, indiceActivo) {
    clearTimeout(_timerSyncMapaUI);
    _timerSyncMapaUI = setTimeout(() => {
        const fnActualizarMapa = resolverFn(actualizarPuntosEnMapaFn, "actualizarPuntosEnMapa");
        if (fnActualizarMapa) {
            fnActualizarMapa(listaPedidos, indiceActivo);
        }
    }, 60);
}

export async function renderizarConsolaOperaciones(listaPedidos, indiceActivo = 0, llamadasRealizadas = 0) {
    sincronizarMemoriasGlobales(listaPedidos);

    const contenedorActivo = document.getElementById("contenedor-tarjeta-activa");
    const txtTotal = document.getElementById("txt-total-paradas");

    if (txtTotal) txtTotal.innerText = `${paradasMemoriaLocal.length} PARADAS`;

    notificarMapaConDebounce(paradasMemoriaLocal, indiceActivo);

    if (paradasMemoriaLocal.length === 0) {
        const fnTarjetaActiva = resolverFn(renderizarTarjetaActivaUIFn, "renderizarTarjetaActivaUI");
        if (contenedorActivo && fnTarjetaActiva) {
            fnTarjetaActiva(contenedorActivo, null, 0, 0);
        }

        const fnAcordeon = resolverFn(renderizarParadasZonificadasUI, "renderizarParadasZonificadasUI");
        if (fnAcordeon) {
            await fnAcordeon([]);
        }
        return;
    }

    const pedido = paradasMemoriaLocal[indiceActivo] || paradasMemoriaLocal[0];

    const fnTarjetaActiva = resolverFn(renderizarTarjetaActivaUIFn, "renderizarTarjetaActivaUI");
    if (contenedorActivo && fnTarjetaActiva) {
        fnTarjetaActiva(contenedorActivo, pedido, indiceActivo, llamadasRealizadas);
    }

    const fnAcordeon = resolverFn(renderizarParadasZonificadasUI, "renderizarParadasZonificadasUI");
    if (fnAcordeon) {
        await fnAcordeon(paradasMemoriaLocal);
    }
}

export function refrescarConsolaOperaciones() {
    renderizarConsolaOperaciones(paradasMemoriaLocal, 0, 0);
}

export async function ejecutarZonificacionAutomatica() {
    emitirHaptico(30);
    const zonifFn = resolverFn(ejecutarZonificacionAutomaticaUIFn, "ejecutarZonificacionAutomaticaUI");
    if (typeof zonifFn === "function") {
        const resultado = await zonifFn(paradasMemoriaLocal, (p) => renderizarConsolaOperaciones(p, 0, 0));
        sincronizarMemoriasGlobales(resultado);
        if (typeof guardarRutaZonificada === "function") {
            await guardarRutaZonificada(resultado);
        }
    }
}

export async function moverParadaSecuencia(idParada, delta) {
    emitirHaptico(20);
    const moverFn = resolverFn(moverParadaSecuenciaUIFn, "moverParadaSecuenciaUI");
    if (typeof moverFn === "function") {
        await moverFn(paradasMemoriaLocal, idParada, delta, (p) => renderizarConsolaOperaciones(p, 0, 0));
    }
}

export function activarEdicionParadaUI(e, idx) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    emitirHaptico(20);
    const lectura = document.getElementById(`vista-lectura-${idx}`);
    const edicion = document.getElementById(`vista-edicion-${idx}`);
    if (lectura) lectura.style.display = "none";
    if (edicion) edicion.style.display = "flex";
}

export function cancelarEdicionParadaUI(e, idx) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    emitirHaptico(20);
    const lectura = document.getElementById(`vista-lectura-${idx}`);
    const edicion = document.getElementById(`vista-edicion-${idx}`);
    if (lectura) lectura.style.display = "flex";
    if (edicion) edicion.style.display = "none";
}

export async function guardarEdicionParadaUI(e, idx) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    emitirHaptico(40);

    if (paradasMemoriaLocal[idx]) {
        paradasMemoriaLocal[idx].destinatario = sanitizarTextoInmune(
            document.getElementById(`input-edit-destinatario-${idx}`)?.value || paradasMemoriaLocal[idx].destinatario,
            100
        );
        paradasMemoriaLocal[idx].cliente = paradasMemoriaLocal[idx].destinatario;
        paradasMemoriaLocal[idx].telefono = sanitizarTextoInmune(
            document.getElementById(`input-edit-telefono-${idx}`)?.value || paradasMemoriaLocal[idx].telefono,
            30
        );
        paradasMemoriaLocal[idx].tel = paradasMemoriaLocal[idx].telefono;
        paradasMemoriaLocal[idx].direccion = sanitizarTextoInmune(
            document.getElementById(`input-edit-direccion-${idx}`)?.value || paradasMemoriaLocal[idx].direccion,
            150
        );
        paradasMemoriaLocal[idx].dir = paradasMemoriaLocal[idx].direccion;
        paradasMemoriaLocal[idx].ssc = sanitizarTextoInmune(
            document.getElementById(`input-edit-ssc-${idx}`)?.value || paradasMemoriaLocal[idx].ssc,
            50
        );
        paradasMemoriaLocal[idx].cuotaModeradora = sanitizarTextoInmune(
            document.getElementById(`input-edit-cuota-${idx}`)?.value || paradasMemoriaLocal[idx].cuotaModeradora,
            30
        );

        const zonaEditadaRaw =
            document.getElementById(`input-edit-zona-${idx}`)?.value || paradasMemoriaLocal[idx].zona;
        const zonaCanonica = estandarizarZonaCanonica(zonaEditadaRaw);
        paradasMemoriaLocal[idx].zona = zonaCanonica;
        paradasMemoriaLocal[idx].zonaKey = zonaCanonica;
        paradasMemoriaLocal[idx].updated_at = new Date().toISOString();

        if (dbStore && typeof dbStore.actualizarParada === "function") {
            try {
                await dbStore.actualizarParada(paradasMemoriaLocal[idx]);
            } catch (err) {
                console.warn("⚠️ [MENSAJERO_UI]: Error guardando en IndexedDB:", err);
            }
        }

        if (typeof window !== "undefined" && typeof window.procesarNumeracionConsecutivaPorZona === "function") {
            paradasMemoriaLocal = await window.procesarNumeracionConsecutivaPorZona(paradasMemoriaLocal);
        } else if (typeof guardarRutaZonificada === "function") {
            await guardarRutaZonificada(paradasMemoriaLocal);
        }

        sincronizarMemoriasGlobales(paradasMemoriaLocal);
        renderizarConsolaOperaciones(paradasMemoriaLocal, 0, 0);
    }
}

export async function eliminarParadaUI(e, idxOId) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();

    let target = idxOId;
    if (typeof e === "number" || typeof e === "string") {
        target = e;
    }

    emitirHaptico([50, 30, 50]);

    if (typeof window !== "undefined" && window.confirm && !confirm("¿Desea eliminar esta parada de la ruta?")) {
        return;
    }

    let paradaRemovida = null;
    let paradasRestantes = [];

    if (typeof target === "number" && target >= 0 && target < paradasMemoriaLocal.length) {
        paradaRemovida = paradasMemoriaLocal[target];
        paradasRestantes = paradasMemoriaLocal.filter((_, i) => i !== target);
    } else {
        paradasRestantes = paradasMemoriaLocal.filter((p) => {
            if (p && compararIdsParada(p.id || p.ssc, target)) {
                paradaRemovida = p;
                return false;
            }
            return true;
        });
    }

    if (typeof window !== "undefined" && typeof window.procesarNumeracionConsecutivaPorZona === "function") {
        paradasRestantes = await window.procesarNumeracionConsecutivaPorZona(paradasRestantes);
    } else {
        paradasRestantes.forEach((p, idx) => {
            p.secuencia = idx + 1;
            p.secuenciaZona = idx + 1;
            p.orden = idx + 1;
            p.updated_at = new Date().toISOString();
        });
    }

    try {
        if (paradaRemovida && paradaRemovida.id && dbStore && typeof dbStore.eliminarParada === "function") {
            await dbStore.eliminarParada(paradaRemovida.id, "paradas_rutas");
            await dbStore.eliminarParada(paradaRemovida.id, "rutas_zonificadas").catch(() => {});
        }

        if (typeof guardarRutaZonificada === "function") {
            await guardarRutaZonificada(paradasRestantes);
        }
    } catch (err) {
        console.warn("⚠️ [MENSAJERO_UI]: Error actualizando la persistencia local:", err);
    }

    sincronizarMemoriasGlobales(paradasRestantes);
    await renderizarConsolaOperaciones(paradasRestantes, 0, 0);
}

if (typeof window !== "undefined") {
    window.renderizarConsolaOperaciones = renderizarConsolaOperaciones;
    window.refrescarConsolaOperaciones = refrescarConsolaOperaciones;
    window.refrescarConsolaOperacionesUI = refrescarConsolaOperaciones;
    window.ejecutarZonificacionAutomatica = ejecutarZonificacionAutomatica;
    window.moverParadaSecuencia = moverParadaSecuencia;
    window.activarEdicionParadaUI = activarEdicionParadaUI;
    window.cancelarEdicionParadaUI = cancelarEdicionParadaUI;
    window.guardarEdicionParadaUI = guardarEdicionParadaUI;
    window.eliminarParadaUI = eliminarParadaUI;
}