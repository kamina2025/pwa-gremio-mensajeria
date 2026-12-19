/**
 * PROTOCOLO MACONDO SOLAR - UI DE BITÁCORA, FILTROS Y CHIPS DEL RECEPTOR
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/receptor/bitacora-envios-ui.js
 */

import { obtenerEnviosLocales } from "../cliente-persistencia.js";
import {
    generarTokenDeterminista,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppDestinatario
} from "../cliente-tarifas-gps.js";
import { escaparHTML, setTextoSeguro } from "../cliente-dom-utils.js";
import { actualizarEstadoReceptorPGP } from "../cliente-rol-guard.js";
import {
    esContratoYaEntregado,
    normalizarListaTareasShopper,
    clasificarRolUsuarioEnContrato
} from "./receptor-dominio.js";

let filtroEstadoEnviosActivo = "TODOS";
let ultimoCallbackAbrirReceptor = null;

function inicializarFiltrosBitacoraEnvios(navegarFn) {
    const grupo = document.getElementById("filtros-estado-envios");
    if (!grupo || grupo.dataset.bound === "true") return;

    grupo.dataset.bound = "true";
    grupo.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-estado]");
        if (!btn) return;
        filtroEstadoEnviosActivo = String(btn.getAttribute("data-estado") || "TODOS").toUpperCase();

        grupo.querySelectorAll("[data-estado]").forEach((chip) => {
            const activo = chip === btn;
            chip.classList.toggle("active", activo);
            chip.setAttribute("aria-pressed", String(activo));
        });

        renderizarBitacoraEnvios(navegarFn, ultimoCallbackAbrirReceptor);
    });
}

export function renderizarChipsReceptor(onSeleccionarContrato) {
    actualizarEstadoReceptorPGP();

    const contenedor = document.getElementById("chips-envios-recientes-receptor");
    if (!contenedor) return;

    const enviosEntrantes = obtenerEnviosLocales().filter(
        (env) => !clasificarRolUsuarioEnContrato(env).soloLecturaReceptor
    );

    if (enviosEntrantes.length === 0) {
        contenedor.innerHTML = `<small class="texto-suave">No tienes paquetes entrantes pendientes. Ingresa arriba el código #SOL-XXXX que te compartieron.</small>`;
        return;
    }

    contenedor.innerHTML = enviosEntrantes
        .slice(0, 4)
        .map((env) => {
            const idSeguro = escaparHTML(env.id);
            const cargaSegura = escaparHTML(env.carga);
            const esShopper =
                env.subModalidad === "SHOPPER_TAREAS" ||
                Boolean(env.shopper?.habilitado) ||
                normalizarListaTareasShopper(env).length > 0;
            const prefijo = esShopper ? "🛒" : "📥";
            return `
                <button type="button" class="btn-pill-accion" data-contrato-id="${idSeguro}">
                    ${prefijo} ${idSeguro} · ${cargaSegura}
                </button>`;
        })
        .join("");

    contenedor.querySelectorAll("[data-contrato-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (typeof onSeleccionarContrato === "function") {
                onSeleccionarContrato(btn.getAttribute("data-contrato-id"));
            }
        });
    });
}

export function renderizarBitacoraEnvios(navegarFn, onAbrirReceptor = null) {
    if (typeof onAbrirReceptor === "function") {
        ultimoCallbackAbrirReceptor = onAbrirReceptor;
    }
    const callbackAbrir = onAbrirReceptor || ultimoCallbackAbrirReceptor;

    inicializarFiltrosBitacoraEnvios(navegarFn);

    const contenedor = document.getElementById("lista-mis-envios");
    const envios = obtenerEnviosLocales();

    setTextoSeguro("badge-contador-envios", envios.length);

    const totalAporteRed = envios.reduce(
        (acc, item) =>
            acc + (Number(item?.liquidacion?.tarifaServicioCop ?? item?.liquidacion?.tarifa_servicio_cop ?? 500) || 0),
        0
    );
    const totalAhorro = envios.reduce(
        (acc, item) => acc + (Number(item?.ahorroEstimadoCop) || 0),
        0
    );

    setTextoSeguro("stat-total-envios", envios.length);
    setTextoSeguro("stat-aporte-comunidad", `$${totalAporteRed.toLocaleString("es-CO")}`);
    setTextoSeguro("stat-ahorro-total", `$${totalAhorro.toLocaleString("es-CO")}`);

    if (!contenedor) return;

    if (envios.length === 0) {
        contenedor.innerHTML = `
            <div class="envio-item-card" style="text-align:center; padding: 24px;">
                <p class="texto-suave">Aún no tienes envíos ni domicilios registrados en este dispositivo.</p>
                <button type="button" class="btn-solar btn-solar-primario" style="max-width:260px; margin-top:12px;" data-vista="vista-solicitar">
                    🚲 Solicitar mi primer mensajero
                </button>
            </div>`;
        return;
    }

    const enviosFiltrados = envios.filter((env) => {
        if (filtroEstadoEnviosActivo === "ACTIVOS") return !esContratoYaEntregado(env);
        if (filtroEstadoEnviosActivo === "ENTREGADOS") return esContratoYaEntregado(env);
        return true;
    });

    if (enviosFiltrados.length === 0) {
        const textoFiltro = filtroEstadoEnviosActivo === "ACTIVOS" ? "en curso" : "entregados";
        contenedor.innerHTML = `
            <div class="envio-item-card" style="text-align:center; padding: 18px;">
                <p class="texto-suave">No hay envíos ${textoFiltro} en tu bitácora local.</p>
            </div>`;
        return;
    }

    contenedor.innerHTML = enviosFiltrados
        .map((env) => {
            const esEntregado = esContratoYaEntregado(env);
            const rolContrato = clasificarRolUsuarioEnContrato(env);
            const total = Number(env.liquidacion?.cobroTotalClienteCop ?? env.liquidacion?.cobro_total_cliente_cop ?? 0) || 0;
            const honorario = Number(env.liquidacion?.honorarioMensajeroCop ?? env.liquidacion?.honorario_mensajero_cop ?? 0) || 0;
            const tarifaRed = Number(env.liquidacion?.tarifaServicioCop ?? env.liquidacion?.tarifa_servicio_cop ?? 500) || 0;
            const urlWaMensajero = escaparHTML(construirUrlWhatsAppMensajero(env));
            const urlWaDestinatario = escaparHTML(construirUrlWhatsAppDestinatario(env));

            const idSeguro = escaparHTML(env.id);
            const cargaSegura = escaparHTML(env.carga);
            const estadoSeguro = escaparHTML(env.estadoOperativo || env.estado);
            const origenSeguro = escaparHTML(env.ruta?.origen?.direccion || env.puntoRecogida);
            const remitenteSeguro = escaparHTML(env.actores?.emisorNombre || env.remitente);
            const direccionSegura = escaparHTML(env.ruta?.destino?.direccion || env.direccion || env.destino);
            const destinatarioSeguro = escaparHTML(env.actores?.destinatarioNombre || env.destinatario);
            const tokenSeguro = escaparHTML(env.cierre?.tokenValidado || env.tokenCierre || generarTokenDeterminista(env.id));
            const tareasShopper = normalizarListaTareasShopper(env);
            const esShopper =
                env.subModalidad === "SHOPPER_TAREAS" ||
                Boolean(env.shopper?.habilitado) ||
                tareasShopper.length > 0;
            const etiquetaDireccion = rolContrato.esAutoenvio
                ? `🔄 AUTOENVÍO${esShopper ? " · 🛒 SHOPPER" : ""}`
                : rolContrato.soloLecturaReceptor
                ? `📤 ENVIADO${esShopper ? " · 🛒 SHOPPER" : ""}`
                : `📥 ENTRANTE${esShopper ? " · 🛒 SHOPPER" : ""}`;

            const novedadesShopper = tareasShopper.filter(
                (t) => (t?.estadoItem || (t?.novedad ? "NOVEDAD" : "")) === "NOVEDAD"
            ).length;
            const listosShopper = tareasShopper.filter(
                (t) => (t?.estadoItem || (t?.completada ? "COMPLETADO" : "")) === "COMPLETADO"
            ).length;

            const lineaShopperHtml = esShopper
                ? `<div>🛒 <strong>Checklist Origen:</strong> ${listosShopper}/${tareasShopper.length} listos${
                      novedadesShopper > 0 ? ` · <span style="color:var(--danger-coral);">⚠️ ${novedadesShopper} novedad(es)</span>` : ""
                  }</div>`
                : "";

            const accionReceptorHtml = rolContrato.soloLecturaReceptor
                ? `<button type="button" class="btn-pill-accion" data-abrir-receptor="${idSeguro}" title="Monitorear checklist y estado de entrega">
                       👁️ Monitorear Envío
                   </button>`
                : `<button type="button" class="btn-pill-accion" data-abrir-receptor="${idSeguro}">
                       🔑 Abrir en Receptor
                   </button>`;

            return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${etiquetaDireccion} · ${idSeguro} · ${cargaSegura}</strong>
                    <span class="envio-estado-pill ${esEntregado ? "entregado" : ""}">${estadoSeguro}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${origenSeguro} (${remitenteSeguro})</div>
                    <div>🏁 <strong>Destino:</strong> ${direccionSegura} (${destinatarioSeguro})</div>
                    ${lineaShopperHtml}
                    <div>💵 <strong>Total:</strong> $${total.toLocaleString("es-CO")} COP (Mensajero: $${honorario.toLocaleString("es-CO")} + $${tarifaRed.toLocaleString("es-CO")} Red)</div>
                    <div>🔑 <strong>Llave Token:</strong> <code style="color:var(--chlorophyll);">${tokenSeguro}</code></div>
                </div>
                <div class="envio-acciones-mini">
                    <a href="${urlWaMensajero}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📲 Orden Mensajero
                    </a>
                    <a href="${urlWaDestinatario}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📬 Link Destinatario
                    </a>
                    ${accionReceptorHtml}
                </div>
            </div>`;
        })
        .join("");

    contenedor.querySelectorAll("[data-abrir-receptor]").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (typeof callbackAbrir === "function") {
                callbackAbrir(btn.getAttribute("data-abrir-receptor"));
            }
        });
    });
}