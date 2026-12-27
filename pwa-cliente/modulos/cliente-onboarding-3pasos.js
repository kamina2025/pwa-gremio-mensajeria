/**
 * CONTROLADOR DE ONBOARDING 3 PASOS + 6 SUBPASOS HORIZONTALES (SOLICITAR.HTML)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-onboarding-3pasos.js
 */

import {
    seleccionarSubModalidadEnvio,
    calcularTarifaSoberanaReal
} from "./cliente-envios-remitente.js";

const TOTAL_SUBPASOS = 6;

const NOMBRES_SUBPASO = {
    1: "¿Quién paga?",
    2: "¿Cómo pagas?",
    3: "¿Qué llevamos?",
    4: "¿Hay más paradas?",
    5: "Verifica tu ruta en el mapa",
    6: "Elige tu tarifa y publica"
};

export const estadoOnboarding = {
    pasoActual: 1,
    subPasoActual: 1,
    subPasoCompletados: new Set(),
    contrato: "ENVIO_DIRECTO",
    quienPaga: null,
    metodoPago: null,
    conParadas: null
};

export function irAPasoOnboarding(numPaso) {
    const paso = Number(numPaso);
    if (![1, 2, 3].includes(paso)) return;
    estadoOnboarding.pasoActual = paso;

    [1, 2, 3].forEach((n) => {
        document.getElementById(`onb-paso-${n}`)?.classList.toggle("activa", n === paso);
        const pill = document.querySelector(`.stepper-3 [data-onb-step="${n}"]`);
        if (pill) {
            pill.classList.toggle("activo", n === paso);
            pill.classList.toggle("hecho", n < paso);
        }
    });

    if (paso === 3) {
        adaptarTextosSubpaso3();
        irASubpaso(estadoOnboarding.subPasoActual || 1);
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
}

export function elegirContratoPrePaso(modo) {
    const esShopper = modo === "SHOPPER_TAREAS" || modo === "SHOPPER";
    estadoOnboarding.contrato = esShopper ? "SHOPPER_TAREAS" : "ENVIO_DIRECTO";

    seleccionarSubModalidadEnvio(estadoOnboarding.contrato);

    document.getElementById("btn-onb-expres")?.classList.toggle("seleccionado", !esShopper);
    document.getElementById("btn-onb-shopper")?.classList.toggle("seleccionado", esShopper);

    setTimeout(() => irAPasoOnboarding(2), 200);
}

export function adaptarTextosSubpaso3() {
    const esShopper = estadoOnboarding.contrato === "SHOPPER_TAREAS";
    const titulo = document.getElementById("titulo-sub-3");
    const bloqueShopper = document.getElementById("bloque-shopper-subpaso");
    if (titulo) {
        titulo.textContent = esShopper
            ? "3. ¿Qué debemos comprar?"
            : "3. ¿Qué vamos a llevar?";
    }
    if (bloqueShopper) {
        bloqueShopper.classList.toggle("onb-hidden", !esShopper);
    }
}

/**
 * Inspecciona los campos obligatorios del flujo y devuelve el detalle exacto
 * de lo que falta, con su paso/subpaso e ID del DOM para saltar directo.
 */
export function obtenerFaltantesSolicitud() {
    const faltantes = [];
    const val = (id) => String(document.getElementById(id)?.value || "").trim();
    const soloDigitos = (id) => val(id).replace(/\D/g, "");

    // PASO 2: Origen
    if (!val("remitente-nombre")) {
        faltantes.push({ label: "Nombre de origen", paso: 2, subpaso: null, inputId: "remitente-nombre" });
    }
    if (!/^\d{10}$/.test(soloDigitos("remitente-tel"))) {
        faltantes.push({ label: "Celular de origen (10 dígitos)", paso: 2, subpaso: null, inputId: "remitente-tel" });
    }
    if (!val("comun-origen")) {
        faltantes.push({ label: "Dirección de origen", paso: 2, subpaso: null, inputId: "comun-origen" });
    }

    // PASO 2: Destino
    if (!val("destinatario-nombre")) {
        faltantes.push({ label: "Nombre de quien recibe", paso: 2, subpaso: null, inputId: "destinatario-nombre" });
    }
    if (!/^\d{10}$/.test(soloDigitos("destinatario-tel"))) {
        faltantes.push({ label: "Celular destinatario (10 dígitos)", paso: 2, subpaso: null, inputId: "destinatario-tel" });
    }
    if (!val("comun-destino")) {
        faltantes.push({ label: "Dirección de entrega", paso: 2, subpaso: null, inputId: "comun-destino" });
    }

    // PASO 3.3: Descripción de carga (y tareas si es Shopper)
    if (!val("comun-carga")) {
        faltantes.push({ label: "Descripción del envío/encargo", paso: 3, subpaso: 3, inputId: "comun-carga" });
    }

    if (estadoOnboarding.contrato === "SHOPPER_TAREAS") {
        const tareas = Array.from(
            document.querySelectorAll(".input-tarea-shopper, #lista-tareas-shopper-inputs input[type='text']")
        );
        const tieneTarea = tareas.some((el) => String(el.value || "").trim().length > 0);
        if (!tieneTarea) {
            faltantes.push({
                label: "Al menos 1 tarea Shopper",
                paso: 3,
                subpaso: 3,
                inputId: tareas[0]?.id || "lista-tareas-shopper-inputs"
            });
        }
    }

    return faltantes;
}

/**
 * Navega directamente al paso/subpaso del campo faltante, hace scroll,
 * enfoca el input y aplica un resaltado visual temporal.
 */
export function irACampoFaltante(paso, subpaso = null, inputId = null) {
    irAPasoOnboarding(Number(paso));
    if (Number(paso) === 3 && subpaso) {
        irASubpaso(Number(subpaso));
    }

    if (!inputId) return;
    setTimeout(() => {
        const targetEl = document.getElementById(inputId);
        if (!targetEl) return;
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        targetEl.classList.remove("campo-faltante-foco");
        void targetEl.offsetWidth;
        targetEl.classList.add("campo-faltante-foco");
        if (typeof targetEl.focus === "function") {
            targetEl.focus({ preventScroll: true });
        }
        setTimeout(() => targetEl.classList.remove("campo-faltante-foco"), 2600);
    }, 180);
}

/**
 * Actualiza el panel interactivo de datos faltantes en 3.6.
 * Devuelve true si todo está completo y listo para cotizar.
 */
export function actualizarPanelFaltantes() {
    const faltantes = obtenerFaltantesSolicitud();
    const box = document.getElementById("alerta-pasos-faltantes");
    const chipsCont = document.getElementById("lista-chips-faltantes");
    const btnPrimero = document.getElementById("btn-ir-primer-faltante");
    const feedback = document.getElementById("solicitar-feedback-validacion");
    const btnLanzar = document.getElementById("btn-comun-lanzar");

    if (!box || !chipsCont) return faltantes.length === 0;

    if (faltantes.length === 0) {
        box.classList.add("onb-hidden");
        chipsCont.innerHTML = "";
        return true;
    }

    box.classList.remove("onb-hidden");
    chipsCont.innerHTML = "";

    faltantes.forEach((item) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip-faltante";
        const ubicacion = item.subpaso ? `Paso 3.${item.subpaso}` : `Paso ${item.paso}`;
        chip.textContent = `${ubicacion}: ${item.label}`;
        chip.addEventListener("click", () => irACampoFaltante(item.paso, item.subpaso, item.inputId));
        chipsCont.appendChild(chip);
    });

    if (btnPrimero) {
        const primero = faltantes[0];
        const ubicacion = primero.subpaso ? `Paso 3.${primero.subpaso}` : `Paso ${primero.paso}`;
        btnPrimero.textContent = `👉 Completar: ${primero.label} (${ubicacion})`;
        btnPrimero.onclick = () => irACampoFaltante(primero.paso, primero.subpaso, primero.inputId);
    }

    if (feedback) {
        feedback.textContent = `Faltan ${faltantes.length} dato(s) obligatorio(s) para mostrar tu cotización y publicar.`;
    }
    if (btnLanzar) btnLanzar.disabled = true;

    return false;
}

export function irASubpaso(numSub, numCompletado = null) {
    const target = Number(numSub);
    if (!Number.isInteger(target) || target < 1 || target > TOTAL_SUBPASOS) return;

    if (numCompletado && numCompletado >= 1 && numCompletado <= TOTAL_SUBPASOS) {
        estadoOnboarding.subPasoCompletados.add(numCompletado);
    }

    estadoOnboarding.subPasoActual = target;

    // Mostrar únicamente el subpaso activo en horizontal
    for (let i = 1; i <= TOTAL_SUBPASOS; i++) {
        const card = document.getElementById(`sub-3-${i}`);
        if (card) {
            card.classList.remove("onb-hidden");
            card.classList.toggle("activo-horiz", i === target);
        }

        const tab = document.querySelector(`[data-sub-tab="${i}"]`);
        if (tab) {
            const esActual = i === target;
            tab.classList.toggle("actual", esActual);
            tab.classList.toggle("hecho", !esActual && estadoOnboarding.subPasoCompletados.has(i));
            tab.setAttribute("aria-selected", String(esActual));
        }

        const badge = document.getElementById(`badge-sub-${i}`);
        if (badge && estadoOnboarding.subPasoCompletados.has(i)) {
            badge.classList.remove("onb-hidden");
        }
    }

    const label = document.getElementById("sub-progreso-texto");
    if (label) {
        label.innerHTML = `<strong>Paso 3.${target} de ${TOTAL_SUBPASOS}:</strong> ${NOMBRES_SUBPASO[target]}`;
    }

    // Doble refresco de Leaflet para evitar el mapa cortado al pasar a 3.5
    if (target === 5) {
        const refrescarMapa = () => {
            window.dispatchEvent(new Event("resize"));
            window.mapaVerificacionCliente?.invalidateSize?.(true);
        };
        setTimeout(refrescarMapa, 80);
        setTimeout(refrescarMapa, 320);
    }

    // Validación guiada + cotización automática en vivo al entrar a 3.6
    if (target === 6) {
        estadoOnboarding.subPasoCompletados.add(5);
        document.getElementById("badge-sub-5")?.classList.remove("onb-hidden");

        const completo = actualizarPanelFaltantes();
        if (completo) {
            calcularTarifaSoberanaReal({ silencioso: true });
        }
    }
}

// Compatibilidad con cliente-solicitar-ux.js (repetirUltimoPedido)
export function revelarSubpaso(numSiguiente, numCompletado) {
    irASubpaso(numSiguiente, numCompletado);
}

function sincronizarSelectPago() {
    const selPago = document.getElementById("comun-pago");
    if (!selPago) return;
    if (estadoOnboarding.metodoPago === "TRANSFERENCIA") {
        selPago.value = "TRANSFERENCIA_AL_ENTREGAR";
    } else if (estadoOnboarding.quienPaga === "DESTINATARIO") {
        selPago.value = "EFECTIVO_DESTINO";
    } else {
        selPago.value = "EFECTIVO_ORIGEN";
    }
    selPago.dispatchEvent(new Event("change", { bubbles: true }));
}

export function inicializarOnboarding3Pasos() {
    const root = document.querySelector(".stepper-3");
    if (!root || root.dataset.onbBound === "1") return;
    root.dataset.onbBound = "1";

    // Pills superiores (1 Servicio · 2 Personas · 3 Detalles)
    document.querySelectorAll(".stepper-3 [data-onb-step]").forEach((btn) => {
        btn.addEventListener("click", () => irAPasoOnboarding(Number(btn.getAttribute("data-onb-step"))));
    });

    // Tabs horizontales de Detalles (3.1 -> 3.6)
    document.querySelectorAll("[data-sub-tab]").forEach((btn) => {
        btn.addEventListener("click", () => irASubpaso(Number(btn.getAttribute("data-sub-tab"))));
    });

    // Botones ← Anterior / Siguiente → dentro de cada subpaso
    document.querySelectorAll("[data-sub-nav]").forEach((btn) => {
        btn.addEventListener("click", () => irASubpaso(Number(btn.getAttribute("data-sub-nav"))));
    });

    // Pre-paso 1: Exprés / Shopper
    document.getElementById("btn-onb-expres")?.addEventListener("click", () => elegirContratoPrePaso("ENVIO_DIRECTO"));
    document.getElementById("btn-onb-shopper")?.addEventListener("click", () => elegirContratoPrePaso("SHOPPER_TAREAS"));

    // 3.1: ¿Quién paga?
    document.getElementById("btn-onb-paga-rem")?.addEventListener("click", () => {
        estadoOnboarding.quienPaga = "REMITENTE";
        document.getElementById("grupo-quien-paga")?.classList.remove("alternando");
        document.getElementById("btn-onb-paga-rem")?.classList.add("seleccionado");
        document.getElementById("btn-onb-paga-des")?.classList.remove("seleccionado");
        sincronizarSelectPago();
        setTimeout(() => irASubpaso(2, 1), 180);
    });

    document.getElementById("btn-onb-paga-des")?.addEventListener("click", () => {
        estadoOnboarding.quienPaga = "DESTINATARIO";
        document.getElementById("grupo-quien-paga")?.classList.remove("alternando");
        document.getElementById("btn-onb-paga-des")?.classList.add("seleccionado");
        document.getElementById("btn-onb-paga-rem")?.classList.remove("seleccionado");
        sincronizarSelectPago();
        setTimeout(() => irASubpaso(2, 1), 180);
    });

    // 3.2: ¿Efectivo o transferencia?
    document.getElementById("btn-onb-efectivo")?.addEventListener("click", () => {
        estadoOnboarding.metodoPago = "EFECTIVO";
        document.getElementById("btn-onb-efectivo")?.classList.add("seleccionado");
        document.getElementById("btn-onb-transferencia")?.classList.remove("seleccionado");
        sincronizarSelectPago();
        const escena = document.getElementById("escena-pago");
        escena?.classList.add("elevado");
        setTimeout(() => {
            escena?.classList.remove("elevado");
            irASubpaso(3, 2);
        }, 280);
    });

    document.getElementById("btn-onb-transferencia")?.addEventListener("click", () => {
        estadoOnboarding.metodoPago = "TRANSFERENCIA";
        document.getElementById("btn-onb-transferencia")?.classList.add("seleccionado");
        document.getElementById("btn-onb-efectivo")?.classList.remove("seleccionado");
        sincronizarSelectPago();
        const escena = document.getElementById("escena-pago");
        escena?.classList.add("elevado");
        setTimeout(() => {
            escena?.classList.remove("elevado");
            irASubpaso(3, 2);
        }, 280);
    });

    // 3.3: Tarjetas gráficas de categoría
    document.querySelectorAll("[data-carga-tipo]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const val = btn.getAttribute("data-carga-tipo");
            const selTipo = document.getElementById("comun-tipo-envio");
            if (selTipo && val) {
                selTipo.value = val;
                selTipo.dispatchEvent(new Event("change", { bubbles: true }));
            }
            document.querySelectorAll("[data-carga-tipo]").forEach((b) => b.classList.toggle("seleccionado", b === btn));
        });
    });

    document.getElementById("btn-onb-carga-ok")?.addEventListener("click", () => {
        const tieneCarga = String(document.getElementById("comun-carga")?.value || "").trim().length > 0;
        irASubpaso(4, tieneCarga ? 3 : null);
    });

    // 3.4: ¿Agregas nuevas paradas? (Oculta el panel hasta que toquen "Sí, agregar")
    const panelParadas = document.getElementById("panel-paradas-adicionales");
    if (panelParadas) panelParadas.classList.add("onb-hidden");

    document.getElementById("btn-onb-paradas-no")?.addEventListener("click", () => {
        estadoOnboarding.conParadas = false;
        panelParadas?.classList.add("onb-hidden");
        irASubpaso(5, 4);
    });

    document.getElementById("btn-onb-paradas-si")?.addEventListener("click", () => {
        estadoOnboarding.conParadas = true;
        panelParadas?.classList.remove("onb-hidden");
        estadoOnboarding.subPasoCompletados.add(4);
    });

    // Arranca limpio en Paso 1 (Servicio)
    irAPasoOnboarding(1);
}