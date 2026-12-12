/**
 * PROTOCOLO MACONDO - CONTROLADOR DE EVENTOS DE NAVEGACIÓN, MODALES Y ACCIONES GLOBALES DE RUTAS
 * Ubicación: pwa-mensajero/modulos/rutas/rutas-handlers.js
 * Arquitectura: Event-Driven / Local-First / Cascada $0.00 COP / Sincronización Atómica
 */

import { calcularRutaAisladaPorZona } from "./rutas-aislamiento.js";
import { optimizarRutaPorProximidadZona, invertirSecuenciaRutaZona } from "./rutas-optimizacion.js";
import {
    obtenerIdUnicoParada,
    normalizarYOrdenarColeccionParadas,
    recalcularSecuenciasGlobales
} from "./rutas-normalizador.js";
import { obtenerParadasGuardadas, guardarRutaZonificada } from "../mensajero-persistencia.js";
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from "../mapa/zonificacion/estandar-zonas.js";
import { obtenerZonaPorCoordenadas } from "../mapa/zonificacion/geo-utils.js";
import { geocodificarDireccionGratis } from "../mapa/geocoding-service.js";

if (typeof window !== "undefined") {
    window.geocodificarDireccionGratis = geocodificarDireccionGratis;
}

let guardandoParadaManualEnCurso = false;

const VIAS_ESTANDAR_MENSAJERO = [
    { value: "Calle", label: "Calle (Cll)" },
    { value: "Carrera", label: "Carrera (Cra)" },
    { value: "Avenida", label: "Avenida (Av)" },
    { value: "Avenida Calle", label: "Av. Calle (AC)" },
    { value: "Avenida Carrera", label: "Av. Carrera (AK)" },
    { value: "Transversal", label: "Transversal (Tv)" },
    { value: "Diagonal", label: "Diagonal (Dg)" },
    { value: "Autopista", label: "Autopista (Aut)" },
    { value: "Circular", label: "Circular (Cir)" }
];

const SELECTORES_CAMPOS_PARADA = {
    id: ["#input-parada-id", "#modal-parada-id", "#edit-parada-id", "[name='input-parada-id']", "[name='id']"],
    destinatario: [
        "#input-parada-cliente",
        "#input-parada-destinatario",
        "#modal-parada-destinatario",
        "#edit-parada-destinatario",
        "[name='input-parada-cliente']",
        "[name='destinatario']"
    ],
    direccion: [
        "#input-parada-direccion",
        "#modal-parada-direccion",
        "#edit-parada-direccion",
        "[name='input-parada-direccion']",
        "[name='direccion']"
    ],
    telefono: [
        "#input-parada-telefono",
        "#modal-parada-telefono",
        "#edit-parada-telefono",
        "[name='input-parada-telefono']",
        "[name='telefono']"
    ],
    ssc: ["#input-parada-ssc", "#modal-parada-ssc", "#edit-parada-ssc", "[name='input-parada-ssc']", "[name='ssc']"],
    cuotaModeradora: [
        "#input-parada-cuota",
        "#modal-parada-cuota",
        "#edit-parada-cuota",
        "[name='input-parada-cuota']",
        "[name='cuotaModeradora']"
    ],
    zona: [
        "#input-parada-zona",
        "#modal-parada-zona",
        "#edit-parada-zona",
        "[name='input-parada-zona']",
        "[name='zona']"
    ],
    observaciones: [
        "#input-parada-observaciones",
        "#modal-parada-observaciones",
        "[name='input-parada-observaciones']",
        "[name='observaciones']"
    ]
};

function obtenerElementoModalParada() {
    return (
        document.getElementById("modal-gestion-parada") ||
        document.getElementById("modal-formulario-parada") ||
        document.getElementById("modal-editar-parada")
    );
}

function obtenerInputDireccionModal(modal) {
    for (const sel of SELECTORES_CAMPOS_PARADA.direccion) {
        const el = (modal && modal.querySelector(sel)) || document.querySelector(sel);
        if (el) return el;
    }
    return null;
}

function leerCampoFormularioParada(modal, selectores) {
    for (const sel of selectores) {
        const el = (modal && modal.querySelector(sel)) || document.querySelector(sel);
        if (el && typeof el.value === "string") {
            return el.value.trim();
        }
    }
    return "";
}

function escribirCampoFormularioParada(modal, selectores, valor) {
    for (const sel of selectores) {
        const el = (modal && modal.querySelector(sel)) || document.querySelector(sel);
        if (el && "value" in el) {
            el.value = valor ?? "";
            return;
        }
    }
}

function esCoordenadaNumericaValida(coords) {
    if (!coords || typeof coords !== "object") return false;
    const lat = Number(coords.lat);
    const lng = Number(coords.lng);
    return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
}

function inferirViaCruceMensajero(viaTipo) {
    const t = String(viaTipo || "").toLowerCase();
    if (t.includes("carrera") || t.includes("transversal")) return "Calle";
    if (t.includes("calle") || t.includes("diagonal") || t.includes("autopista")) return "Carrera";
    return "Calle";
}

function parsearDireccionModalCali(texto) {
    const match = String(texto || "")
        .trim()
        .match(
            /^(calle|cll|cl|carrera|cra|kr|cr|avenida\s+calle|ac|avenida\s+carrera|ak|avenida|av|transversal|tv|trv|diagonal|dg|diag|autopista|aut|circular|cir)\.?\s+([0-9a-zA-Z\s]+?)\s*(?:#|no\.?|n°)\s*([0-9a-zA-Z\s]+?)(?:\s*[-–]\s*([0-9a-zA-Z]+))?(?:,.*)?$/i
        );
    if (!match) return null;

    const mapa = {
        calle: "Calle",
        cll: "Calle",
        cl: "Calle",
        carrera: "Carrera",
        cra: "Carrera",
        kr: "Carrera",
        cr: "Carrera",
        "avenida calle": "Avenida Calle",
        ac: "Avenida Calle",
        "avenida carrera": "Avenida Carrera",
        ak: "Avenida Carrera",
        avenida: "Avenida",
        av: "Avenida",
        transversal: "Transversal",
        tv: "Transversal",
        trv: "Transversal",
        diagonal: "Diagonal",
        dg: "Diagonal",
        diag: "Diagonal",
        autopista: "Autopista",
        aut: "Autopista",
        circular: "Circular",
        cir: "Circular"
    };
    const viaTipo = mapa[match[1].toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim()];
    if (!viaTipo) return null;

    return {
        viaTipo,
        viaNum: match[2].trim(),
        cruceNum: match[3].trim(),
        placa: (match[4] || "").trim()
    };
}

function asegurarConstructorDireccionEnModal(modal) {
    const inputDir = obtenerInputDireccionModal(modal);
    if (!inputDir || inputDir.dataset.builderMounted === "1") return;
    inputDir.dataset.builderMounted = "1";

    const wrapper = document.createElement("div");
    wrapper.id = "macondo-modal-dir-builder";
    wrapper.style.cssText = "display:flex; flex-direction:column; gap:6px; margin-bottom:6px;";
    wrapper.innerHTML = `
        <div id="modal-dir-grid" style="display:grid; grid-template-columns:1.25fr 1fr auto 0.9fr auto 0.9fr; gap:5px; align-items:center;">
            <select id="modal-dir-via" style="padding:8px 4px; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:0.85rem;">
                ${VIAS_ESTANDAR_MENSAJERO.map((v) => `<option value="${v.value}">${v.label}</option>`).join("")}
            </select>
            <input type="text" id="modal-dir-num1" placeholder="7T Bis" style="padding:8px 6px; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:0.85rem; width:100%;" />
            <span style="color:#94a3b8; font-weight:700;">#</span>
            <input type="text" id="modal-dir-num2" placeholder="77" style="padding:8px 6px; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:0.85rem; width:100%;" />
            <span style="color:#94a3b8; font-weight:700;">-</span>
            <input type="text" id="modal-dir-placa" placeholder="137" style="padding:8px 6px; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:0.85rem; width:100%;" />
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <small id="modal-dir-preview" style="color:#38bdf8; font-family:monospace; font-size:0.75rem;">Nomenclatura estándar Cali</small>
            <button type="button" id="modal-dir-toggle" style="background:none; border:none; color:#fbbf24; font-size:0.75rem; text-decoration:underline; cursor:pointer; padding:0;">
                Escribir texto libre
            </button>
        </div>
    `;

    inputDir.parentNode.insertBefore(wrapper, inputDir);
    inputDir.style.display = "none";

    const selVia = wrapper.querySelector("#modal-dir-via");
    const inpNum1 = wrapper.querySelector("#modal-dir-num1");
    const inpNum2 = wrapper.querySelector("#modal-dir-num2");
    const inpPlaca = wrapper.querySelector("#modal-dir-placa");
    const preview = wrapper.querySelector("#modal-dir-preview");
    const grid = wrapper.querySelector("#modal-dir-grid");
    const btnToggle = wrapper.querySelector("#modal-dir-toggle");

    const actualizarDesdeBuilder = () => {
        const viaTipo = selVia.value.trim();
        const viaNum = inpNum1.value.replace(/[#\-_,]/g, " ").trim();
        const cruceNum = inpNum2.value.replace(/[#\-_,]/g, " ").trim();
        const placa = inpPlaca.value.replace(/[#\-_,]/g, " ").trim();

        let texto = viaNum ? `${viaTipo} ${viaNum}` : "";
        if (texto && cruceNum) texto += ` # ${cruceNum}`;
        if (texto && placa) texto += ` - ${placa}`;

        inputDir.value = texto;
        inputDir.dataset.viaTipo = viaTipo;
        inputDir.dataset.viaNum = viaNum;
        inputDir.dataset.cruceNum = cruceNum;
        inputDir.dataset.placa = placa;
        preview.textContent = texto ? `📍 ${texto}` : "Nomenclatura estándar Cali";
    };

    [selVia, inpNum1, inpNum2, inpPlaca].forEach((el) => {
        el.addEventListener("input", actualizarDesdeBuilder);
        el.addEventListener("change", actualizarDesdeBuilder);
    });

    btnToggle.addEventListener("click", () => {
        const enLibre = grid.style.display === "none";
        if (enLibre) {
            grid.style.display = "grid";
            preview.style.display = "block";
            inputDir.style.display = "none";
            btnToggle.textContent = "Escribir texto libre";
            actualizarDesdeBuilder();
        } else {
            grid.style.display = "none";
            preview.style.display = "none";
            inputDir.style.display = "block";
            inputDir.focus();
            btnToggle.textContent = "Usar constructor (Cra/Cll)";
            delete inputDir.dataset.viaTipo;
        }
    });
}

function sincronizarConstructorModal(modal, direccionTexto = "") {
    asegurarConstructorDireccionEnModal(modal);
    const inputDir = obtenerInputDireccionModal(modal);
    const grid = document.getElementById("modal-dir-grid");
    const preview = document.getElementById("modal-dir-preview");
    const btnToggle = document.getElementById("modal-dir-toggle");
    const selVia = document.getElementById("modal-dir-via");
    const inpNum1 = document.getElementById("modal-dir-num1");
    const inpNum2 = document.getElementById("modal-dir-num2");
    const inpPlaca = document.getElementById("modal-dir-placa");

    if (!inputDir || !grid) return;

    const limpia = String(direccionTexto || "").trim();
    if (!limpia) {
        inpNum1.value = "";
        inpNum2.value = "";
        inpPlaca.value = "";
        delete inputDir.dataset.viaTipo;
        grid.style.display = "grid";
        preview.style.display = "block";
        preview.textContent = "Nomenclatura estándar Cali";
        inputDir.style.display = "none";
        btnToggle.textContent = "Escribir texto libre";
        return;
    }

    const parsed = parsearDireccionModalCali(limpia);
    if (parsed) {
        selVia.value = parsed.viaTipo;
        inpNum1.value = parsed.viaNum;
        inpNum2.value = parsed.cruceNum;
        inpPlaca.value = parsed.placa;
        inputDir.dataset.viaTipo = parsed.viaTipo;
        inputDir.dataset.viaNum = parsed.viaNum;
        inputDir.dataset.cruceNum = parsed.cruceNum;
        inputDir.dataset.placa = parsed.placa;
        grid.style.display = "grid";
        preview.style.display = "block";
        preview.textContent = `📍 ${limpia}`;
        inputDir.style.display = "none";
        btnToggle.textContent = "Escribir texto libre";
    } else {
        delete inputDir.dataset.viaTipo;
        grid.style.display = "none";
        preview.style.display = "none";
        inputDir.style.display = "block";
        btnToggle.textContent = "Usar constructor (Cra/Cll)";
    }
}

async function geocodificarConVariantesCali(direccionRaw, estructura = null) {
    const limpia = String(direccionRaw || "")
        .replace(/\s+/g, " ")
        .trim();
    if (!limpia) return null;

    const candidatos = [];

    if (estructura && estructura.viaTipo && estructura.viaNum && estructura.cruceNum) {
        const { viaTipo, viaNum, cruceNum, placa } = estructura;
        const viaCruce = inferirViaCruceMensajero(viaTipo);
        if (placa) {
            candidatos.push(`${viaTipo} ${viaNum} ${cruceNum}-${placa}`);
        }
        candidatos.push(`${viaTipo} ${viaNum} & ${viaCruce} ${cruceNum}`);
        candidatos.push(`${viaTipo} ${viaNum} con ${viaCruce} ${cruceNum}`);

        const numSimple = viaNum
            .replace(/\b(bis|norte|sur|oeste|este)\b/gi, "")
            .replace(/[a-z]+/gi, "")
            .trim();
        const cruceSimple = cruceNum
            .replace(/\b(bis|norte|sur|oeste|este)\b/gi, "")
            .replace(/[a-z]+/gi, "")
            .trim();
        if (numSimple && cruceSimple) {
            candidatos.push(`${viaTipo} ${numSimple} & ${viaCruce} ${cruceSimple}`);
        }
    }

    const sinBis = limpia
        .replace(/\b(t\s*)?bis\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();
    const conNumeral = limpia.replace(/\s+(\d{1,3})\s*-\s*(\d{1,3})\b/, " #$1-$2");
    const ejePrincipal = limpia.split(/#| - /)[0]?.trim();

    candidatos.push(
        limpia,
        conNumeral,
        sinBis,
        ejePrincipal && ejePrincipal.length > 4 ? ejePrincipal : null
    );

    const unicos = Array.from(new Set(candidatos.filter(Boolean)));

    for (const candidato of unicos) {
        try {
            const res = await geocodificarDireccionGratis(candidato, "Cali, Valle del Cauca, Colombia");
            if (esCoordenadaNumericaValida(res)) {
                return { lat: Number(res.lat), lng: Number(res.lng) };
            }
        } catch (_) {
            // Continuar con el siguiente candidato de normalización
        }
    }

    return null;
}

// =========================================================================
// SECCIÓN 1: HANDLERS DE MODALES UI (INYECCIÓN DIRECTA EN WINDOW)
// =========================================================================

export function vincularHandlersModalesGlobales() {
    window.limpiarFormularioParadaUI = function () {
        const modal = obtenerElementoModalParada();
        const form = document.getElementById("form-gestion-parada");
        if (form && typeof form.reset === "function") {
            form.reset();
        }
        Object.values(SELECTORES_CAMPOS_PARADA).forEach((listaSelectores) => {
            escribirCampoFormularioParada(modal, listaSelectores, "");
        });
        sincronizarConstructorModal(modal, "");
    };

    window.mostrarModalImportarRutaUI = function () {
        const modal = document.getElementById("modal-importar-ruta");
        if (modal) {
            modal.classList.add("active");
            if (typeof modal.showModal === "function") {
                if (!modal.open) modal.showModal();
            } else {
                modal.style.display = "block";
            }
        }
    };

    window.cerrarModalImportarRutaUI = function () {
        const modal = document.getElementById("modal-importar-ruta");
        if (modal) {
            modal.classList.remove("active");
            if (typeof modal.close === "function" && modal.open) modal.close();
            else modal.style.display = "none";
        }
    };

    window.ejecutarImportacionYRutaUI = async function () {
        if (typeof window.procesarCargaManualEnlace === "function") {
            await window.procesarCargaManualEnlace();
        }
        window.cerrarModalImportarRutaUI();
    };

    window.precargarFormularioParadaUI = async function (datosOId) {
        const modal = obtenerElementoModalParada();
        let paradaObj = typeof datosOId === "object" && datosOId !== null ? datosOId : null;

        if (!paradaObj && datosOId) {
            const cleanId = obtenerIdUnicoParada(datosOId);
            const todas = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];
            paradaObj = todas.find((p) => obtenerIdUnicoParada(p) === cleanId) || null;
        }

        if (!paradaObj) return;

        const dirCargada = paradaObj.direccion || paradaObj.dir || "";

        escribirCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.id, obtenerIdUnicoParada(paradaObj));
        escribirCampoFormularioParada(
            modal,
            SELECTORES_CAMPOS_PARADA.destinatario,
            paradaObj.destinatario || paradaObj.cliente || ""
        );
        escribirCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.direccion, dirCargada);
        sincronizarConstructorModal(modal, dirCargada);

        escribirCampoFormularioParada(
            modal,
            SELECTORES_CAMPOS_PARADA.telefono,
            paradaObj.telefono || paradaObj.tel || ""
        );
        escribirCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.ssc, paradaObj.ssc || paradaObj.scc || "");
        escribirCampoFormularioParada(
            modal,
            SELECTORES_CAMPOS_PARADA.cuotaModeradora,
            paradaObj.cuotaModeradora || paradaObj.copago || ""
        );
        escribirCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.zona, paradaObj.zona || "");
        escribirCampoFormularioParada(
            modal,
            SELECTORES_CAMPOS_PARADA.observaciones,
            paradaObj.observaciones || paradaObj.notas || ""
        );
    };

    window.mostrarModalGestionParadaUI = async function (datosParada = null) {
        const modal = obtenerElementoModalParada();
        if (!modal) {
            console.warn("⚠️ [UI_MODAL]: No se encontró #modal-gestion-parada en el DOM.");
            return;
        }

        asegurarConstructorDireccionEnModal(modal);

        if (!modal.dataset.escListenerBound) {
            modal.addEventListener("close", () => {
                modal.classList.remove("active", "show");
                window.limpiarFormularioParadaUI?.();
            });
            modal.dataset.escListenerBound = "1";
        }

        window.limpiarFormularioParadaUI();

        if (datosParada) {
            await window.precargarFormularioParadaUI(datosParada);
        }

        modal.classList.add("active", "show");
        if (typeof modal.showModal === "function") {
            if (!modal.open) modal.showModal();
        } else {
            modal.style.display = "block";
        }
    };

    window.cerrarModalGestionParadaUI = function () {
        window.limpiarFormularioParadaUI();
        const modal = obtenerElementoModalParada();
        if (modal) {
            modal.classList.remove("active", "show");
            if (typeof modal.close === "function" && modal.open) {
                modal.close();
            } else {
                modal.style.display = "none";
            }
        }
    };

    window.guardarYcerrarParadaManualUI = async function () {
        if (guardandoParadaManualEnCurso) return;
        guardandoParadaManualEnCurso = true;

        const modal = obtenerElementoModalParada();
        const toastId = "guardar-parada-modal";

        try {
            const idExistente = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.id);
            const destinatario = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.destinatario);
            const direccion = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.direccion);
            const telefono = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.telefono);
            const ssc = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.ssc);
            const cuotaModeradora = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.cuotaModeradora);
            const zonaInput = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.zona);
            const observaciones = leerCampoFormularioParada(modal, SELECTORES_CAMPOS_PARADA.observaciones);

            if (!destinatario || !direccion) {
                window.mostrarAvisoProceso?.({
                    id: "alerta-modal-parada",
                    titulo: "Campos Requeridos",
                    mensaje: "Ingrese al menos el Destinatario y la Dirección.",
                    estado: "error",
                    progreso: 100
                });
                window.cerrarAvisoProceso?.("alerta-modal-parada", 2200);
                return;
            }

            window.mostrarAvisoProceso?.({
                id: toastId,
                titulo: idExistente ? "Actualizando Parada" : "Creando Parada",
                mensaje: "Geocodificando y guardando en IndexedDB...",
                estado: "procesando",
                progreso: 45
            });

            let rutaActual = (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || [];
            rutaActual = Array.isArray(rutaActual) ? structuredClone(rutaActual) : [];

            const inputDirEl = obtenerInputDireccionModal(modal);
            const estructuraDir = inputDirEl?.dataset?.viaTipo
                ? {
                      viaTipo: inputDirEl.dataset.viaTipo,
                      viaNum: inputDirEl.dataset.viaNum || "",
                      cruceNum: inputDirEl.dataset.cruceNum || "",
                      placa: inputDirEl.dataset.placa || ""
                  }
                : null;

            const coords = await geocodificarConVariantesCali(direccion, estructuraDir);
            let zonaCanon = zonaInput ? estandarizarZonaCanonica(zonaInput) : "GENERAL";

            if (zonaCanon === "GENERAL" && coords) {
                const featZona = obtenerZonaPorCoordenadas(coords.lat, coords.lng);
                if (featZona?.properties?.key) {
                    zonaCanon = estandarizarZonaCanonica(featZona.properties.key);
                }
            }

            if (idExistente) {
                const cleanId = obtenerIdUnicoParada(idExistente);
                rutaActual = rutaActual.map((p) => {
                    if (obtenerIdUnicoParada(p) !== cleanId) return p;
                    const dirCambio = (p.direccion || p.dir || "").trim().toLowerCase() !== direccion.toLowerCase();
                    return {
                        ...p,
                        destinatario,
                        cliente: destinatario,
                        direccion,
                        dir: direccion,
                        telefono: telefono || p.telefono || "3000000000",
                        ssc: ssc || p.ssc || cleanId,
                        scc: ssc || p.scc || cleanId,
                        cuotaModeradora: cuotaModeradora || p.cuotaModeradora || "$0",
                        observaciones: observaciones || p.observaciones || "",
                        lat: coords ? coords.lat : dirCambio ? null : p.lat ?? null,
                        lng: coords ? coords.lng : dirCambio ? null : p.lng ?? null,
                        zona: zonaCanon !== "GENERAL" ? zonaCanon : p.zona || "GENERAL",
                        updated_at: new Date().toISOString()
                    };
                });
            } else {
                const nuevoId =
                    obtenerIdUnicoParada(ssc) ||
                    `PNT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
                rutaActual.push({
                    id: nuevoId,
                    ssc: ssc || nuevoId,
                    scc: ssc || nuevoId,
                    destinatario,
                    cliente: destinatario,
                    direccion,
                    dir: direccion,
                    telefono: telefono || "3000000000",
                    cuotaModeradora: cuotaModeradora || "$0",
                    observaciones: observaciones || "",
                    estado: "ASIGNADO",
                    status: "asignado",
                    lat: coords ? coords.lat : null,
                    lng: coords ? coords.lng : null,
                    zona: zonaCanon,
                    registroOperaciones: {},
                    updated_at: new Date().toISOString()
                });
            }

            const rutaNormalizada = normalizarYOrdenarColeccionParadas(rutaActual);
            await guardarRutaZonificada(rutaNormalizada);

            window.__CACHE_PARADAS_MACONDO__ = structuredClone(rutaNormalizada);
            window.paradasMemoriaLocal = structuredClone(rutaNormalizada);
            window.paradasRutaActiva = structuredClone(rutaNormalizada);
            window.pedidosGlobales = structuredClone(rutaNormalizada);

            window.cerrarModalGestionParadaUI();

            if (typeof window.inicializarRutaPayload === "function") {
                await window.inicializarRutaPayload();
            } else if (typeof window.refrescarUI === "function") {
                await window.refrescarUI();
            } else if (typeof window.renderizarParadasZonificadasUI === "function") {
                await window.renderizarParadasZonificadasUI(rutaNormalizada);
            }

            window.actualizarProgresoProceso?.(toastId, 100, "¡Parada guardada y sincronizada!", "exito");
            window.cerrarAvisoProceso?.(toastId, 1500);
        } catch (err) {
            console.error("❌ [UI_MODAL]: Error al guardar parada manual:", err);
            window.actualizarProgresoProceso?.(toastId, 100, "Error guardando parada", "error");
            window.cerrarAvisoProceso?.(toastId, 2200);
        } finally {
            guardandoParadaManualEnCurso = false;
        }
    };
}

vincularHandlersModalesGlobales();

// =========================================================================
// SECCIÓN 2: CONTROLADOR Y REGISTRO GLOBAL DE EVENTOS DE RUTA
// =========================================================================

export function registrarHandlersGlobales() {
    if (typeof window === "undefined") return;

    // Reafirmar siempre los handlers modales desacoplados sobre posibles definiciones legadas de mensajero-ui.js
    vincularHandlersModalesGlobales();

    if (window.__RUTAS_HANDLERS_INITIALIZED__) {
        return;
    }

    window.reordenarParadaManual = async function (paradaId, direccion, zonaNombre) {
        if (!paradaId) return;
        const delta = direccion === "arriba" || direccion === -1 ? -1 : 1;
        const targetCanonico = estandarizarZonaCanonica(zonaNombre);
        const cleanTargetId = obtenerIdUnicoParada(paradaId);

        const todasLasParadas =
            (await obtenerParadasGuardadas()) || window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
        if (!todasLasParadas || todasLasParadas.length === 0) return;

        const paradasZona = todasLasParadas
            .filter((p) => p && obtenerZonaParadaCanonica(p) === targetCanonico)
            .map((p) => structuredClone(p));

        paradasZona.sort(
            (a, b) =>
                parseInt(a.consecutivoZona || a.secuenciaZona || a.secuencia || 0, 10) -
                parseInt(b.consecutivoZona || b.secuenciaZona || b.secuencia || 0, 10)
        );

        const idxActual = paradasZona.findIndex((p) => obtenerIdUnicoParada(p) === cleanTargetId);
        if (idxActual === -1) return;

        const idxNuevo = idxActual + delta;
        if (idxNuevo < 0 || idxNuevo >= paradasZona.length) return;

        const itemMover = paradasZona.splice(idxActual, 1)[0];
        paradasZona.splice(idxNuevo, 0, itemMover);

        paradasZona.forEach((p, idx) => {
            p.consecutivoZona = idx + 1;
            p.secuenciaZona = idx + 1;
        });

        const mapaActualizados = new Map(paradasZona.map((p) => [obtenerIdUnicoParada(p), p]));
        const otrasZonas = todasLasParadas
            .filter((p) => !mapaActualizados.has(obtenerIdUnicoParada(p)))
            .map((p) => structuredClone(p));

        const listaGlobalActualizada = recalcularSecuenciasGlobales([...otrasZonas, ...paradasZona]);

        await guardarRutaZonificada(listaGlobalActualizada);
        try {
            localStorage.setItem("ruta_zonificada", JSON.stringify(listaGlobalActualizada));
        } catch (e) {
            console.warn("⚠️ [REORDER_MANUAL]: No se pudo escribir en localStorage:", e);
        }

        window.__CACHE_PARADAS_MACONDO__ = structuredClone(listaGlobalActualizada);
        window.paradasMemoriaLocal = structuredClone(listaGlobalActualizada);
        window.paradasRutaActiva = structuredClone(listaGlobalActualizada);
        window.pedidosGlobales = structuredClone(listaGlobalActualizada);

        if (typeof window.renderizarParadasZonificadasUI === "function") {
            await window.renderizarParadasZonificadasUI(listaGlobalActualizada);
        }
        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI(listaGlobalActualizada);
        }
        if (typeof window.calcularRutaAisladaPorZona === "function") {
            await window.calcularRutaAisladaPorZona(targetCanonico, true);
        }
    };

    window.verMapaZona = async function (zonaNombre) {
        const targetCanonico = estandarizarZonaCanonica(zonaNombre);
        localStorage.setItem("zona_activa_operacion", targetCanonico);
        window.zonaActivaOperacion = targetCanonico;
        await calcularRutaAisladaPorZona(targetCanonico, true);
    };

    window.iniciarRutaZona = async function (zonaNombre) {
        await window.verMapaZona(zonaNombre);
        if (typeof window.iniciarRutaCompleta === "function") {
            await window.iniciarRutaCompleta();
        }
    };

    window.planillarRutaZona = async function (zonaNombre) {
        const targetCanonico = estandarizarZonaCanonica(zonaNombre);
        localStorage.setItem("zona_activa_operacion", targetCanonico);
        if (typeof window.generarPlanillaDesdeRuta === "function") {
            await window.generarPlanillaDesdeRuta(targetCanonico);
        }
    };

    window.editarParadaManual = async function (idParada) {
        await window.mostrarModalGestionParadaUI(idParada);
    };

    window.moverParadaManual = window.reordenarParadaManual;
    window.optimizarRutaPorProximidadZona = optimizarRutaPorProximidadZona;
    window.invertirSecuenciaRutaZona = invertirSecuenciaRutaZona;
    window.__RUTAS_HANDLERS_INITIALIZED__ = true;
}

if (typeof window !== "undefined") {
    registrarHandlersGlobales();
}