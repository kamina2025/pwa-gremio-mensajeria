/**
 * PROTOCOLO MACONDO SOLAR - ATAJOS UX, LIBRETA CONTACTOS, ORIGEN Y ENTREGA
 * COLAPSABLES, PARADAS Y REPETIR ÚLTIMO EN SOLICITAR.HTML
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-solicitar-ux.js
 */

import { estadoCliente } from "./cliente-config.js";
import {
    obtenerUltimoEnvioRemitente,
    obtenerLugaresFrecuentes,
    obtenerDestinatariosRecientes
} from "./cliente-persistencia.js";
import {
    inicializarLibretaContactos,
    abrirLibretaContactos,
    guardarActualEnLibreta
} from "./cliente-libreta-contactos.js";
import {
    actualizarMapaVerificacionCliente,
    sincronizarDireccionesConMapa
} from "./cliente-mapa-verificacion.js";
import { sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { agregarParadaAdicionalUI } from "./cliente-paradas-ui.js";
import { setTextoSeguro } from "./cliente-dom-utils.js";
import { calcularTarifaSoberanaReal, recalcularSiActivo } from "./cliente-envios-remitente.js";
import { irAPasoOnboarding, revelarSubpaso } from "./cliente-onboarding-3pasos.js";

let timerCotizacionReactiva = null;

function destinoEstaCompleto() {
    const destNom = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const destTel = document.getElementById("destinatario-tel")?.value.replace(/\D/g, "") || "";
    const destDir = document.getElementById("comun-destino")?.value.trim() || "";
    return destNom.length > 0 && destTel.length === 10 && destDir.length > 0;
}

function setOrigenColapsado(colapsar) {
    const cuerpo = document.getElementById("cuerpo-paso-origen");
    const btnToggle = document.getElementById("btn-toggle-origen");
    if (!cuerpo || !btnToggle) return;

    cuerpo.style.display = colapsar ? "none" : "";
    btnToggle.setAttribute("aria-expanded", String(!colapsar));
    btnToggle.textContent = colapsar ? "Cambiar" : "Ocultar";
}

function setDestinoColapsado(colapsar) {
    const cuerpo = document.getElementById("cuerpo-editable-destino");
    const btnToggle = document.getElementById("btn-toggle-destino");
    if (!cuerpo || !btnToggle) return;

    cuerpo.style.display = colapsar ? "none" : "";
    btnToggle.setAttribute("aria-expanded", String(!colapsar));

    if (colapsar) {
        btnToggle.textContent = destinoEstaCompleto() ? "Cambiar" : "+ Nuevo";
    } else {
        btnToggle.textContent = "Ocultar";
    }
}

function actualizarTarjetaEstadoDestino() {
    const card = document.getElementById("estado-destino-card");
    const titulo = document.getElementById("estado-destino-titulo");
    const detalle = document.getElementById("estado-destino-detalle");
    if (!card || !titulo || !detalle) return;

    const nom = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const tel = document.getElementById("destinatario-tel")?.value.replace(/\D/g, "") || "";
    const dir = document.getElementById("comun-destino")?.value.trim() || "";

    if (nom && dir) {
        card.style.border = "1.5px solid #2ee59d";
        card.style.background = "rgba(46, 229, 157, 0.1)";
        titulo.style.color = "#e9fff6";
        titulo.style.fontSize = "1.12rem";
        titulo.textContent = `✅ ${nom}`;
        detalle.style.color = "#c8f5e3";
        detalle.style.fontSize = "0.95rem";
        detalle.textContent = `${tel ? `📱 ${tel}  ·  ` : ""}📍 ${dir}`;
    } else {
        card.style.border = "1.5px dashed rgba(246, 185, 59, 0.55)";
        card.style.background = "rgba(246, 185, 59, 0.08)";
        titulo.style.color = "#f6b93b";
        titulo.style.fontSize = "1rem";
        titulo.textContent = "👆 Selecciona un contacto o crea uno nuevo";
        detalle.style.color = "";
        detalle.style.fontSize = "0.9rem";
        detalle.textContent = "Elige un frecuente abajo, toca 📒 Contactos o pulsa + Nuevo.";
    }
}

function actualizarResumenPaso2() {
    const remNom = document.getElementById("remitente-nombre")?.value.trim() || "Remitente";
    const remDir = document.getElementById("comun-origen")?.value.trim() || "";
    const destNom = document.getElementById("destinatario-nombre")?.value.trim() || "Destinatario";
    const destDir = document.getElementById("comun-destino")?.value.trim() || "";

    if (remDir) {
        setTextoSeguro("resumen-paso-1", `${remNom} · ${remDir}`);
    }
    if (destDir) {
        setTextoSeguro("resumen-paso-2", `${destNom} · ${destDir}`);
    }
    actualizarTarjetaEstadoDestino();
}

function marcarChipsDestinatarioActivo() {
    const telActual = document.getElementById("destinatario-tel")?.value.replace(/\D/g, "") || "";
    const dirActual = (document.getElementById("comun-destino")?.value || "").trim().toLowerCase();

    document.querySelectorAll("#chips-destinatarios-recientes .btn-chip-rapido").forEach((btn) => {
        const chipTel = btn.dataset.chipTel || "";
        const chipDir = btn.dataset.chipDir || "";
        const activo = Boolean(dirActual && chipDir === dirActual && (!chipTel || chipTel === telActual));
        btn.style.borderColor = activo ? "#2ee59d" : "";
        btn.style.boxShadow = activo ? "0 0 0 1px #2ee59d" : "";
        btn.setAttribute("aria-pressed", String(activo));
    });
}

export function autoColapsarOrigenSiCompleto() {
    const remNom = document.getElementById("remitente-nombre")?.value.trim() || "";
    const remTel = document.getElementById("remitente-tel")?.value.replace(/\D/g, "") || "";
    const remDir = document.getElementById("comun-origen")?.value.trim() || "";
    const completo = remNom.length > 0 && remTel.length === 10 && remDir.length > 0;
    if (completo) {
        actualizarResumenPaso2();
        setOrigenColapsado(true);
    }
}

export function autoColapsarDestinoSiCompleto() {
    actualizarResumenPaso2();
    setDestinoColapsado(true);
}

async function aplicarContactoEnFormulario(contacto, target) {
    const esOrigen = target === "origen";
    const elNom = document.getElementById(esOrigen ? "remitente-nombre" : "destinatario-nombre");
    const elTel = document.getElementById(esOrigen ? "remitente-tel" : "destinatario-tel");
    const elDir = document.getElementById(esOrigen ? "comun-origen" : "comun-destino");

    if (elNom && contacto.nombre) elNom.value = contacto.nombre;
    if (elTel && contacto.telefono) elTel.value = contacto.telefono;
    if (elDir && contacto.direccion) {
        elDir.value = contacto.direccion;
        sincronizarValorEnConstructor(elDir.id, contacto.direccion);

        if (Number.isFinite(Number(contacto.lat)) && Number.isFinite(Number(contacto.lng))) {
            if (esOrigen) {
                estadoCliente.coordsOrigen = { lat: Number(contacto.lat), lng: Number(contacto.lng) };
            } else {
                estadoCliente.coordsDestino = { lat: Number(contacto.lat), lng: Number(contacto.lng) };
            }
            await actualizarMapaVerificacionCliente({ mantenerZoom: false });
        } else {
            if (esOrigen) estadoCliente.coordsOrigen = null;
            else estadoCliente.coordsDestino = null;
            await sincronizarDireccionesConMapa(true);
        }
    }

    actualizarResumenPaso2();
    marcarChipsDestinatarioActivo();
    if (esOrigen) autoColapsarOrigenSiCompleto();
    else autoColapsarDestinoSiCompleto();
    recalcularSiActivo();
}

export async function intercambiarOrigenDestino() {
    const campos = [
        ["remitente-nombre", "destinatario-nombre"],
        ["remitente-tel", "destinatario-tel"],
        ["comun-origen", "comun-destino"]
    ];

    campos.forEach(([idA, idB]) => {
        const elA = document.getElementById(idA);
        const elB = document.getElementById(idB);
        if (!elA || !elB) return;
        const tmp = elA.value;
        elA.value = elB.value;
        elB.value = tmp;
    });

    const tmpCoords = estadoCliente.coordsOrigen;
    estadoCliente.coordsOrigen = estadoCliente.coordsDestino;
    estadoCliente.coordsDestino = tmpCoords;
    estadoCliente.distanciaOsrmKm = null;

    const dirOrig = document.getElementById("comun-origen")?.value || "";
    const dirDest = document.getElementById("comun-destino")?.value || "";
    sincronizarValorEnConstructor("comun-origen", dirOrig);
    sincronizarValorEnConstructor("comun-destino", dirDest);

    actualizarResumenPaso2();
    marcarChipsDestinatarioActivo();
    await actualizarMapaVerificacionCliente({ mantenerZoom: false });
    recalcularSiActivo();
}

export function manejarAnadirParadaAdicional() {
    return agregarParadaAdicionalUI({
        contenedorListaId: "lista-paradas-adicionales",
        onParadasActualizadas: async () => {
            await actualizarMapaVerificacionCliente({ mantenerZoom: false });
            recalcularSiActivo();
        }
    });
}

export function renderizarAtajosSolicitarUI() {
    const btnRepetir = document.getElementById("btn-repetir-ultimo-pedido");
    if (btnRepetir) {
        btnRepetir.style.display = obtenerUltimoEnvioRemitente() ? "inline-flex" : "none";
    }

    const contLugares = document.getElementById("chips-lugares-frecuentes");
    if (contLugares) {
        contLugares.replaceChildren();
        obtenerLugaresFrecuentes(4).forEach((lugar) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn-chip-rapido";
            btn.textContent = `📍 ${lugar.etiqueta}`;
            btn.addEventListener("click", async () => {
                await aplicarContactoEnFormulario(lugar, "origen");
            });
            contLugares.appendChild(btn);
        });
    }

    const contDest = document.getElementById("chips-destinatarios-recientes");
    if (contDest) {
        contDest.replaceChildren();
        obtenerDestinatariosRecientes(4).forEach((d) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn-chip-rapido";
            btn.dataset.chipTel = String(d.telefono || "").replace(/\D/g, "");
            btn.dataset.chipDir = String(d.direccion || "").trim().toLowerCase();
            btn.textContent = `⭐ ${d.etiqueta}`;
            btn.addEventListener("click", async () => {
                await aplicarContactoEnFormulario(d, "destino");
            });
            contDest.appendChild(btn);
        });
    }

    marcarChipsDestinatarioActivo();
    autoColapsarOrigenSiCompleto();
    autoColapsarDestinoSiCompleto();
}

export async function repetirUltimoPedido() {
    const ultimo = obtenerUltimoEnvioRemitente();
    if (!ultimo) return;

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined && val !== null && val !== "") el.value = val;
    };

    setVal("remitente-nombre", ultimo.remitente);
    setVal("remitente-tel", ultimo.telefonoRemitente);
    setVal("comun-origen", ultimo.puntoRecogida);
    setVal("destinatario-nombre", ultimo.destinatario);
    setVal("destinatario-tel", ultimo.telefono || ultimo.telefonoDestinatario);
    setVal("comun-destino", ultimo.direccion || ultimo.destino);
    setVal("comun-carga", ultimo.carga);
    setVal("comun-pago", ultimo.metodoPago || ultimo.finanzasExternas?.metodoPagoMensajero);

    sincronizarValorEnConstructor("comun-origen", ultimo.puntoRecogida || "");
    sincronizarValorEnConstructor("comun-destino", ultimo.direccion || ultimo.destino || "");

    actualizarResumenPaso2();
    marcarChipsDestinatarioActivo();

    estadoCliente.coordsOrigen = null;
    estadoCliente.coordsDestino = null;
    estadoCliente.paradasAdicionales = [];
    document.getElementById("lista-paradas-adicionales")?.replaceChildren();

    await sincronizarDireccionesConMapa(true);

    // Salta directo al Paso 3 -> Subpaso 5 (Mapa + Confirmación)
    irAPasoOnboarding(3);
    [2, 3, 4, 5].forEach((s) => revelarSubpaso(s, s - 1));
    calcularTarifaSoberanaReal();
}

export function inicializarUXRapidaSolicitar(onAbrirContrato) {
    const form = document.getElementById("form-solicitar-envio");
    if (!form || form.dataset.uxRapidaLista === "1") return;
    form.dataset.uxRapidaLista = "1";

    inicializarLibretaContactos({
        onSeleccionar: aplicarContactoEnFormulario,
        onCambio: renderizarAtajosSolicitarUI
    });

    // Botones "📒 Contactos" (siempre visibles en PC, iOS y Android)
    document.querySelectorAll("[data-libreta-target]").forEach((btn) => {
        btn.addEventListener("click", () => {
            abrirLibretaContactos(btn.getAttribute("data-libreta-target") || "destino");
        });
    });

    // Botón "💾 Guardar contacto"
    document.querySelectorAll("[data-guardar-contacto]").forEach((btn) => {
        btn.addEventListener("click", () => {
            guardarActualEnLibreta(btn.getAttribute("data-guardar-contacto") || "destino");
        });
    });

    // Botón para expandir / colapsar tarjeta de Origen
    const btnToggleOrigen = document.getElementById("btn-toggle-origen");
    if (btnToggleOrigen) {
        btnToggleOrigen.addEventListener("click", () => {
            const cuerpo = document.getElementById("cuerpo-paso-origen");
            const estaOculto = cuerpo?.style.display === "none";
            setOrigenColapsado(!estaOculto);
        });
    }

    // Botón para expandir / colapsar campos editables de Entrega
    const btnToggleDestino = document.getElementById("btn-toggle-destino");
    if (btnToggleDestino) {
        btnToggleDestino.addEventListener("click", () => {
            const cuerpo = document.getElementById("cuerpo-editable-destino");
            const estaOculto = cuerpo?.style.display === "none";
            setDestinoColapsado(!estaOculto);
        });
    }

    // Botón invertir Origen ⇄ Entrega (fallback directo si no pasa por UI router)
    const btnSwap = document.getElementById("btn-intercambiar-origen-destino");
    if (btnSwap && !btnSwap.hasAttribute("data-action")) {
        btnSwap.addEventListener("click", () => intercambiarOrigenDestino());
    }

    // Botones de navegación entre los 3 pasos (data-onb-nav)
    document.querySelectorAll("[data-onb-nav]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const destinoPaso = Number(btn.getAttribute("data-onb-nav"));
            irAPasoOnboarding(destinoPaso);
            if (destinoPaso === 2) {
                autoColapsarOrigenSiCompleto();
                autoColapsarDestinoSiCompleto();
            }
        });
    });

    // Sincronizar ficha de Entrega y chips activos al editar manualmente
    ["destinatario-nombre", "destinatario-tel", "comun-destino"].forEach((id) => {
        document.getElementById(id)?.addEventListener("input", () => {
            actualizarResumenPaso2();
            marcarChipsDestinatarioActivo();
        });
    });

    // Auto-foco al completar 10 dígitos de teléfono
    [["remitente-tel", "comun-origen"], ["destinatario-tel", "comun-destino"]].forEach(([idTel, idSig]) => {
        const inputTel = document.getElementById(idTel);
        if (!inputTel) return;
        inputTel.addEventListener("input", () => {
            if (inputTel.value.replace(/\D/g, "").length === 10) {
                document.getElementById(idSig)?.focus();
            }
        });
    });

    // Cotización reactiva
    const dispararRecalculo = () => {
        if (timerCotizacionReactiva) clearTimeout(timerCotizacionReactiva);
        timerCotizacionReactiva = setTimeout(() => {
            const orig = document.getElementById("comun-origen")?.value?.trim();
            const dest = document.getElementById("comun-destino")?.value?.trim();
            if (orig && dest) recalcularSiActivo();
        }, 350);
    };

    form.addEventListener("change", (e) => {
        if (e.target?.classList?.contains("chk-confirmar-parada") || ["chk-confirmar-pin-a", "chk-confirmar-pin-b"].includes(e.target?.id)) {
            return;
        }
        dispararRecalculo();
    });
    form.addEventListener("input", (e) => {
        if (["comun-origen", "comun-destino", "shopper-monto-adelanto"].includes(e.target?.id)) {
            dispararRecalculo();
        }
    });

    const badgeContrato = document.getElementById("contrato-id-badge");
    if (badgeContrato && badgeContrato.dataset.clickMonitorListo !== "1") {
        badgeContrato.dataset.clickMonitorListo = "1";
        badgeContrato.addEventListener("click", async () => {
            if (typeof onAbrirContrato === "function") {
                const idLimpio = String(badgeContrato.textContent || "").replace(/↗/g, "").trim();
                await onAbrirContrato(idLimpio);
            }
        });
    }

    autoColapsarOrigenSiCompleto();
    autoColapsarDestinoSiCompleto();
}