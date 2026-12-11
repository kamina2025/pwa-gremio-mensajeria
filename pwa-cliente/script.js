/**
 * PROTOCOLO MACONDO SOLAR - ORQUESTADOR PRINCIPAL DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

import { TITULOS_VISTAS, estadoCliente } from "./modulos/cliente-config.js";
import {
    obtenerEnviosLocales,
    guardarPedidoEnPool,
    limpiarEnviosLocales,
    notificarRecepcionEnFirebase,
    obtenerPerfilCiudadano,
    guardarPerfilLocal,
    obtenerConfigCiudadano,
    guardarConfigLocal
} from "./modulos/cliente-persistencia.js";
import {
    obtenerCoordenadasGPS,
    calcularDistanciaHaversineKm,
    calcularLiquidacionTrayecto,
    generarTokenDeterminista,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppDestinatario
} from "./modulos/cliente-tarifas-gps.js";
import {
    inicializarNegociosAliados,
    seleccionarCategoriaNegocio,
    renderizarNegociosAliadosUI,
    abrirPedidoNegocio,
    cerrarPedidoNegocio,
    cambiarCantidadProductoNegocio,
    actualizarResumenPedidoNegocio,
    capturarGpsNegocio,
    confirmarPedidoNegocioAliado
} from "./modulos/cliente-negocios.js";

// ============================================================================
// INICIALIZACIÓN DE LA APP
// ============================================================================
document.addEventListener("DOMContentLoaded", () => {
    iniciarRelojLocal();
    inicializarNegociosAliados();
    cargarConfiguracionesUI();
    cargarPerfilCiudadanoUI();
    aplicarPreferenciasIniciales();
    renderizarMisEnviosUI();
    procesarEnlaceEntranteDestinatario();

    if ("serviceWorker" in navigator) {
        window.addEventListener("load", () => {
            navigator.serviceWorker.register("./sw.js").catch(() => {});
        });
    }
});

function iniciarRelojLocal() {
    const actualizar = () => {
        const ahora = new Date().toLocaleTimeString("es-CO", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });
        const topReloj = document.getElementById("reloj-nodo");
        const sideReloj = document.getElementById("sidebar-reloj");
        if (topReloj) topReloj.innerText = `${ahora.slice(0, 5)} COT`;
        if (sideReloj) sideReloj.innerText = `${ahora} COT`;
    };
    actualizar();
    setInterval(actualizar, 1000);
}

// ============================================================================
// NAVEGACIÓN MULTI-VISTA Y SIDEBAR
// ============================================================================
function navegarVista(idVista) {
    document.querySelectorAll(".app-view").forEach((v) => v.classList.remove("active"));
    const vistaObjetivo = document.getElementById(idVista);
    if (vistaObjetivo) vistaObjetivo.classList.add("active");

    document.querySelectorAll(".nav-item, .bottom-tab").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-vista") === idVista);
    });

    const tituloEl = document.getElementById("topbar-titulo-vista");
    if (tituloEl && TITULOS_VISTAS[idVista]) {
        tituloEl.innerText = TITULOS_VISTAS[idVista];
    }

    if (idVista === "vista-negocios") renderizarNegociosAliadosUI();
    if (idVista === "vista-envios") renderizarMisEnviosUI();
    if (idVista === "vista-recibir") renderizarChipsRapidosReceptor();

    toggleSidebar(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function toggleSidebar(abrir) {
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (!sidebar || !backdrop) return;

    sidebar.classList.toggle("open", abrir);
    backdrop.classList.toggle("visible", abrir);
}

// ============================================================================
// ROL REMITENTE: GEOLOCALIZACIÓN, TARIFA JUSTA Y PUBLICACIÓN
// ============================================================================
async function capturarGeolocalizacion(campo) {
    const logElemento = document.getElementById(`geo-log-${campo}`);
    const inputElemento = document.getElementById(`comun-${campo}`);
    if (!logElemento || !inputElemento) return;

    logElemento.innerText = "🛰️ Sincronizando coordenadas satelitales...";
    logElemento.style.color = "var(--solar-amber)";

    try {
        const coords = await obtenerCoordenadasGPS();
        if (campo === "origen") estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
        if (campo === "destino") estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };

        inputElemento.value = `${coords.lat}, ${coords.lon}`;
        logElemento.innerText = `🌿 Ubicación fijada (+/- ${coords.precision} m)`;
        logElemento.style.color = "var(--chlorophyll)";
        recalcularSiActivo();
    } catch {
        logElemento.innerText = "⚠️ No se obtuvo señal GPS. Escribe la dirección manualmente.";
        logElemento.style.color = "var(--danger-coral)";
    }
}

function calcularTarifaSoberanaReal() {
    const remNombre = document.getElementById("remitente-nombre")?.value.trim() || "";
    const remTel = document.getElementById("remitente-tel")?.value.trim() || "";
    const origen = document.getElementById("comun-origen")?.value.trim() || "";
    const destNombre = document.getElementById("destinatario-nombre")?.value.trim() || "";
    const destTel = document.getElementById("destinatario-tel")?.value.trim() || "";
    const destino = document.getElementById("comun-destino")?.value.trim() || "";
    const carga = document.getElementById("comun-carga")?.value.trim() || "";
    const tipoEnvio = document.getElementById("comun-tipo-envio")?.value || "paquete_pequeno";

    if (!remNombre || !remTel || !origen || !destNombre || !destTel || !destino || !carga) {
        alert("🌿 Completa los datos de recogida, entrega y descripción del paquete para calcular tu envío.");
        return;
    }

    let distanciaKm = parseFloat(document.getElementById("comun-distancia-est")?.value || "5.0");
    let fuenteTelemetria = "Estimación urbana";

    if (estadoCliente.coordsOrigen && estadoCliente.coordsDestino) {
        const kmGps = calcularDistanciaHaversineKm(estadoCliente.coordsOrigen, estadoCliente.coordsDestino);
        if (kmGps >= 0.5) {
            distanciaKm = kmGps;
            fuenteTelemetria = `GPS directo (${distanciaKm} km)`;
        }
    }

    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : tipoEnvio === "diligencia" ? 2000 : 0;
    const cot = calcularLiquidacionTrayecto(distanciaKm, recargoTipo);
    estadoCliente.ultimaCotizacion = cot;

    const setTexto = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    };

    setTexto("badge-telemetria-ruta", `${fuenteTelemetria} · ~${cot.minutosEstimados} min`);
    setTexto("precio-corpo", `$${cot.tarifaCorporativa.toLocaleString("es-CO")} COP`);
    setTexto("precio-macondo", `$${cot.totalClienteCop.toLocaleString("es-CO")} COP`);
    setTexto("precio-ahorro", `$${cot.ahorroReal.toLocaleString("es-CO")} COP (${cot.porcentajeAhorro}%)`);

    setTexto("calc-rodamiento", `$${cot.costoRodamiento.toLocaleString("es-CO")} COP`);
    setTexto("calc-tiempo", `$${cot.costoTiempo.toLocaleString("es-CO")} COP`);
    setTexto("calc-honorario", `$${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP`);
    setTexto("calc-dev", `$${cot.aporteDesarrolladorCop.toLocaleString("es-CO")} COP`);
    setTexto("calc-arca", `$${cot.aporteArcaComunCop.toLocaleString("es-CO")} COP`);
    setTexto("calc-servicio", `$${cot.tarifaServicioCop.toLocaleString("es-CO")} COP`);

    const modulo = document.getElementById("modulo-contra-monopolio");
    const btnLanzar = document.getElementById("btn-comun-lanzar");
    if (modulo) modulo.style.display = "block";
    if (btnLanzar) btnLanzar.disabled = false;
}

function recalcularSiActivo() {
    const modulo = document.getElementById("modulo-contra-monopolio");
    if (modulo && modulo.style.display === "block") {
        calcularTarifaSoberanaReal();
    }
}

function lanzarPedidoComun() {
    if (!estadoCliente.ultimaCotizacion) {
        calcularTarifaSoberanaReal();
        if (!estadoCliente.ultimaCotizacion) return;
    }

    const idContrato = "#SOL-" + Math.floor(1000 + Math.random() * 9000);
    const tokenCierre = generarTokenDeterminista(idContrato);
    const cot = estadoCliente.ultimaCotizacion;

    const payloadPedido = {
        id: idContrato,
        tokenCierre,
        origenTipo: "CLIENTE_PARTICULAR",
        remitente: document.getElementById("remitente-nombre").value.trim(),
        telefonoRemitente: document.getElementById("remitente-tel").value.trim(),
        puntoRecogida: document.getElementById("comun-origen").value.trim(),
        destinatario: document.getElementById("destinatario-nombre").value.trim(),
        telefono: document.getElementById("destinatario-tel").value.trim(),
        direccion: document.getElementById("comun-destino").value.trim(),
        tipoEnvio: document.getElementById("comun-tipo-envio").value,
        carga: document.getElementById("comun-carga").value.trim(),
        metodoPago: document.getElementById("comun-pago").value,
        lat: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lat : null,
        lng: estadoCliente.coordsDestino ? estadoCliente.coordsDestino.lon : null,
        ahorroEstimadoCop: cot.ahorroReal,
        liquidacion: {
            honorario_mensajero_cop: cot.honorarioMensajeroCop,
            tarifa_servicio_cop: cot.tarifaServicioCop,
            cobro_total_cliente_cop: cot.totalClienteCop,
            pendiente_reportar_cop: cot.tarifaServicioCop,
            desglose_reporte: {
                desarrollo_mantenimiento_cop: cot.aporteDesarrolladorCop,
                arca_comun_cop: cot.aporteArcaComunCop
            }
        },
        estado: "POOL_DISPONIBLE",
        fechaCreacion: new Date().toISOString()
    };

    const logs = [
        "☀️ [NODO_SOLAR]: Preparando semilla de envío comunitario...",
        `🌱 [CONTRATO]: Identificador generado ${idContrato}`,
        `🔑 [LLAVE_RECEPTOR]: Token de liberación ${tokenCierre} vinculado`,
        `💚 [HONORARIO]: $${cot.honorarioMensajeroCop.toLocaleString("es-CO")} COP íntegros para el mensajero`,
        `🤝 [RED_LIBRE]: $${cot.tarifaServicioCop} COP ($250 dev + $250 fondo común)`,
        "☁️ [FIREBASE_POOL]: Publicando contrato en pool abierto..."
    ];

    const overlay = document.getElementById("overlay-cifrando");
    const consolaLogs = document.getElementById("log-consola-cifrado");
    if (overlay) overlay.style.display = "flex";
    if (consolaLogs) consolaLogs.textContent = "";

    let i = 0;
    const animarLogs = () => {
        if (i < logs.length) {
            if (consolaLogs) {
                consolaLogs.textContent += logs[i] + "\n";
                consolaLogs.scrollTop = consolaLogs.scrollHeight;
            }
            i++;
            setTimeout(animarLogs, 200);
        } else {
            guardarPedidoEnPool(payloadPedido, true);
            setTimeout(() => {
                if (overlay) overlay.style.display = "none";
                mostrarConfirmacionEnvio(payloadPedido);
                renderizarMisEnviosUI();
            }, 300);
        }
    };
    animarLogs();
}

function mostrarConfirmacionEnvio(pedido) {
    const panel = document.getElementById("panel-contrato-activo");
    const badge = document.getElementById("contrato-id-badge");
    const resumen = document.getElementById("contrato-resumen-texto");
    const btnWaMensajero = document.getElementById("btn-whatsapp-directo");
    const btnWaDestinatario = document.getElementById("btn-whatsapp-destinatario");

    if (badge) badge.innerText = pedido.id;
    if (resumen) {
        resumen.innerText =
            `Recogida en ${pedido.puntoRecogida} hacia ${pedido.direccion}. ` +
            `Total a pagar al mensajero: $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString("es-CO")} COP ` +
            `($${pedido.liquidacion.honorario_mensajero_cop.toLocaleString("es-CO")} honorarios + $500 red). ` +
            `Llave de entrega del destinatario: ${pedido.tokenCierre}.`;
    }
    if (btnWaMensajero) btnWaMensajero.href = construirUrlWhatsAppMensajero(pedido);
    if (btnWaDestinatario) btnWaDestinatario.href = construirUrlWhatsAppDestinatario(pedido);

    if (panel) {
        panel.style.display = "block";
        panel.scrollIntoView({ behavior: "smooth" });
    }
}

function reiniciarFormularioCliente() {
    ["destinatario-nombre", "destinatario-tel", "comun-destino", "comun-carga"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    estadoCliente.coordsDestino = null;
    estadoCliente.ultimaCotizacion = null;

    const geoB = document.getElementById("geo-log-destino");
    if (geoB) {
        geoB.innerText = "Sensor GPS en espera";
        geoB.style.color = "";
    }

    const modContra = document.getElementById("modulo-contra-monopolio");
    const modConf = document.getElementById("panel-contrato-activo");
    const btnLanzar = document.getElementById("btn-comun-lanzar");

    if (modContra) modContra.style.display = "none";
    if (modConf) modConf.style.display = "none";
    if (btnLanzar) btnLanzar.disabled = true;

    aplicarPreferenciasIniciales();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

// ============================================================================
// ROL DESTINATARIO: RASTREO DE CUSTODIA ENTRANTE Y LLAVE DE CIERRE
// ============================================================================
function procesarEnlaceEntranteDestinatario() {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get("track");
    const dataRaw = params.get("data");

    if (dataRaw) {
        try {
            const pedidoEntrante = JSON.parse(decodeURIComponent(dataRaw));
            if (pedidoEntrante && pedidoEntrante.id) {
                guardarPedidoEnPool(pedidoEntrante, false);
                renderizarMisEnviosUI();
            }
        } catch (e) {
            console.warn("No se pudo decodificar el paquete entrante:", e);
        }
    }

    if (trackId) {
        navegarVista("vista-recibir");
        const inputBuscar = document.getElementById("id-contrato-buscar");
        if (inputBuscar) inputBuscar.value = trackId;
        buscarContratoEntrante(trackId);
    }
}

function renderizarChipsRapidosReceptor() {
    const contenedor = document.getElementById("chips-envios-recientes-receptor");
    if (!contenedor) return;

    const envios = obtenerEnviosLocales();
    contenedor.innerHTML = envios
        .slice(0, 4)
        .map(
            (env) => `
        <button type="button" class="btn-pill-accion" onclick="cargarContratoEnReceptor('${env.id}')">
            📦 ${env.id} · ${env.carga}
        </button>`
        )
        .join("");
}

function cargarContratoEnReceptor(idContrato) {
    const input = document.getElementById("id-contrato-buscar");
    if (input) input.value = idContrato;
    buscarContratoEntrante(idContrato);
}

function buscarContratoEntrante(idOpcional = null) {
    const rawInput = idOpcional || document.getElementById("id-contrato-buscar")?.value.trim() || "";
    if (!rawInput) {
        alert("📬 Ingresa un código de contrato válido (ej. #SOL-4821).");
        return;
    }

    const idNormalizado = rawInput.startsWith("#") ? rawInput.toUpperCase() : `#${rawInput.toUpperCase()}`;
    const encontrado = obtenerEnviosLocales().find((e) => e.id.toUpperCase() === idNormalizado);

    const panelEntrega = document.getElementById("panel-estado-entrega");
    const txtIdActivo = document.getElementById("txt-id-activo");
    const recEstado = document.getElementById("rec-estado-texto");
    const recOrigen = document.getElementById("rec-origen-texto");
    const recDestino = document.getElementById("rec-destino-texto");
    const recCarga = document.getElementById("rec-carga-texto");
    const recRecaudo = document.getElementById("rec-recaudo-texto");
    const tokenDisplay = document.getElementById("token-display");
    const btnConfirmar = document.getElementById("btn-confirmar-recepcion-fisica");

    estadoCliente.contratoEnRecepcionId = idNormalizado;

    if (encontrado) {
        const esEntregado = encontrado.estado === "ENTREGADO";
        const total = encontrado.liquidacion?.cobro_total_cliente_cop || 0;
        const textoPago =
            encontrado.metodoPago === "EFECTIVO_DESTINO" || encontrado.origenTipo === "NEGOCIO_ALIADO"
                ? `$${total.toLocaleString("es-CO")} COP (Pagar al recibir)`
                : `$0 COP (Saldado en origen / Transferencia)`;

        if (txtIdActivo) txtIdActivo.innerText = encontrado.id;
        if (recEstado) recEstado.innerText = esEntregado ? "ENTREGADO_Y_LIBERADO" : encontrado.estado || "EN_CUSTODIA";
        if (recOrigen) recOrigen.innerText = `${encontrado.remitente} (${encontrado.puntoRecogida})`;
        if (recDestino) recDestino.innerText = `${encontrado.direccion} (${encontrado.destinatario})`;
        if (recCarga) recCarga.innerText = encontrado.carga;
        if (recRecaudo) recRecaudo.innerText = textoPago;
        if (tokenDisplay) tokenDisplay.innerText = encontrado.tokenCierre || generarTokenDeterminista(encontrado.id);
        if (btnConfirmar) {
            btnConfirmar.disabled = esEntregado;
            btnConfirmar.innerText = esEntregado
                ? "✅ Entrega Física Ya Confirmada"
                : "✅ Confirmar Pedido Recibido en Mano";
        }
    } else {
        if (txtIdActivo) txtIdActivo.innerText = idNormalizado;
        if (recEstado) recEstado.innerText = "CUSTODIO_EN_RUTA (Verificación Nodal)";
        if (recOrigen) recOrigen.innerText = "Nodo Remitente / Comercio Macondo";
        if (recDestino) recDestino.innerText = "Tu punto de entrega registrado";
        if (recCarga) recCarga.innerText = "Pedido bajo custodia";
        if (recRecaudo) recRecaudo.innerText = "Verificar acuerdo con origen";
        if (tokenDisplay) tokenDisplay.innerText = generarTokenDeterminista(idNormalizado);
        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.innerText = "✅ Confirmar Pedido Recibido en Mano";
        }
    }

    if (panelEntrega) {
        panelEntrega.style.display = "block";
        panelEntrega.scrollIntoView({ behavior: "smooth" });
    }
}

async function confirmarRecepcionDestinatario() {
    const id = estadoCliente.contratoEnRecepcionId;
    if (!id) return;

    const envios = obtenerEnviosLocales();
    const encontrado = envios.find((e) => e.id.toUpperCase() === id.toUpperCase());
    const fechaEntrega = new Date().toISOString();

    if (encontrado) {
        encontrado.estado = "ENTREGADO";
        encontrado.fechaEntrega = fechaEntrega;
        guardarPedidoEnPool(encontrado, false);
    }

    await notificarRecepcionEnFirebase(id, fechaEntrega);
    renderizarMisEnviosUI();
    buscarContratoEntrante(id);
    alert(`✅ Recepción confirmada para ${id}. El contrato ha sido cerrado con éxito.`);
}

// ============================================================================
// VISTA BITÁCORA UNIFICADA
// ============================================================================
function renderizarMisEnviosUI() {
    const contenedor = document.getElementById("lista-mis-envios");
    const badgeContador = document.getElementById("badge-contador-envios");
    const envios = obtenerEnviosLocales();

    if (badgeContador) badgeContador.innerText = envios.length;

    const totalAporteRed = envios.reduce((acc, item) => acc + (item.liquidacion?.tarifa_servicio_cop || 500), 0);
    const totalAhorro = envios.reduce((acc, item) => acc + (item.ahorroEstimadoCop || 0), 0);

    const elTotal = document.getElementById("stat-total-envios");
    const elAporte = document.getElementById("stat-aporte-comunidad");
    const elAhorro = document.getElementById("stat-ahorro-total");

    if (elTotal) elTotal.innerText = envios.length;
    if (elAporte) elAporte.innerText = `$${totalAporteRed.toLocaleString("es-CO")}`;
    if (elAhorro) elAhorro.innerText = `$${totalAhorro.toLocaleString("es-CO")}`;

    if (!contenedor) return;

    if (envios.length === 0) {
        contenedor.innerHTML = `
            <div class="envio-item-card" style="text-align:center; padding: 24px;">
                <p class="texto-suave">Aún no tienes envíos ni domicilios registrados en este dispositivo.</p>
                <button type="button" class="btn-solar btn-solar-primario" style="max-width:260px; margin-top:12px;" onclick="navegarVista('vista-solicitar')">
                    🚲 Solicitar mi primer mensajero
                </button>
            </div>`;
        return;
    }

    contenedor.innerHTML = envios
        .map((env) => {
            const esEntregado = env.estado === "ENTREGADO";
            const total = env.liquidacion?.cobro_total_cliente_cop || 0;
            const honorario = env.liquidacion?.honorario_mensajero_cop || 0;
            const urlWaMensajero = construirUrlWhatsAppMensajero(env);
            const urlWaDestinatario = construirUrlWhatsAppDestinatario(env);

            return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${env.id} · ${env.carga}</strong>
                    <span class="envio-estado-pill ${esEntregado ? "entregado" : ""}">${env.estado}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${env.puntoRecogida} (${env.remitente})</div>
                    <div>🏁 <strong>Destino:</strong> ${env.direccion} (${env.destinatario})</div>
                    <div>💵 <strong>Total:</strong> $${total.toLocaleString("es-CO")} COP (Mensajero: $${honorario.toLocaleString("es-CO")} + $500 Red)</div>
                    <div>🔑 <strong>Llave Token:</strong> <code style="color:var(--chlorophyll);">${env.tokenCierre || generarTokenDeterminista(env.id)}</code></div>
                </div>
                <div class="envio-acciones-mini">
                    <a href="${urlWaMensajero}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📲 Orden Mensajero
                    </a>
                    <a href="${urlWaDestinatario}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📬 Link Destinatario
                    </a>
                    <button type="button" class="btn-pill-accion" onclick="abrirEnEstacionRecepcion('${env.id}')">
                        🔑 Abrir en Receptor
                    </button>
                </div>
            </div>`;
        })
        .join("");
}

function abrirEnEstacionRecepcion(idEnvio) {
    navegarVista("vista-recibir");
    cargarContratoEnReceptor(idEnvio);
}

// ============================================================================
// PERFIL Y CONFIGURACIONES
// ============================================================================
function cargarPerfilCiudadanoUI() {
    const perfil = obtenerPerfilCiudadano();
    if (perfil.nombre) document.getElementById("perfil-nombre").value = perfil.nombre;
    if (perfil.telefono) document.getElementById("perfil-telefono").value = perfil.telefono;
    if (perfil.direccion) document.getElementById("perfil-direccion").value = perfil.direccion;
    if (perfil.barrio) document.getElementById("perfil-barrio").value = perfil.barrio;

    const dispNombre = document.getElementById("perfil-display-nombre");
    const dispNodo = document.getElementById("perfil-display-nodo");
    if (dispNombre && perfil.nombre) dispNombre.innerText = perfil.nombre;
    if (dispNodo && perfil.barrio) dispNodo.innerText = `Nodo ciudadano dual · ${perfil.barrio}`;
}

function guardarPerfilCiudadano(event) {
    if (event) event.preventDefault();
    guardarPerfilLocal({
        nombre: document.getElementById("perfil-nombre").value.trim(),
        telefono: document.getElementById("perfil-telefono").value.trim(),
        direccion: document.getElementById("perfil-direccion").value.trim(),
        barrio: document.getElementById("perfil-barrio").value.trim()
    });
    cargarPerfilCiudadanoUI();
    alert("🌻 Perfil guardado localmente en tu dispositivo.");
}

function autocompletarDesdePerfil() {
    const perfil = obtenerPerfilCiudadano();
    if (!perfil.nombre && !perfil.telefono && !perfil.direccion) {
        alert("🌻 Aún no has guardado datos en 'Mi Perfil'. Complétalos una vez para usarlos con un toque.");
        navegarVista("vista-perfil");
        return;
    }
    if (perfil.nombre) document.getElementById("remitente-nombre").value = perfil.nombre;
    if (perfil.telefono) document.getElementById("remitente-tel").value = perfil.telefono;
    if (perfil.direccion) document.getElementById("comun-origen").value = perfil.direccion;
}

function cargarConfiguracionesUI() {
    const cfg = obtenerConfigCiudadano();
    const chkAuto = document.getElementById("cfg-autocompletar");
    const selPago = document.getElementById("cfg-pago-default");
    if (chkAuto) chkAuto.checked = cfg.autocompletar !== false;
    if (selPago && cfg.pagoDefault) selPago.value = cfg.pagoDefault;
}

function guardarConfiguraciones() {
    guardarConfigLocal({
        autocompletar: document.getElementById("cfg-autocompletar")?.checked ?? true,
        pagoDefault: document.getElementById("cfg-pago-default")?.value || "EFECTIVO_ORIGEN"
    });
    aplicarPreferenciasIniciales();
}

function aplicarPreferenciasIniciales() {
    const cfg = obtenerConfigCiudadano();
    const selPagoForm = document.getElementById("comun-pago");
    if (selPagoForm && cfg.pagoDefault) selPagoForm.value = cfg.pagoDefault;

    if (cfg.autocompletar) {
        const perfil = obtenerPerfilCiudadano();
        if (perfil.nombre && !document.getElementById("remitente-nombre").value) {
            document.getElementById("remitente-nombre").value = perfil.nombre;
        }
        if (perfil.telefono && !document.getElementById("remitente-tel").value) {
            document.getElementById("remitente-tel").value = perfil.telefono;
        }
        if (perfil.direccion && !document.getElementById("comun-origen").value) {
            document.getElementById("comun-origen").value = perfil.direccion;
        }
    }
}

function exportarDatosLocales() {
    const respaldo = {
        fechaExportacion: new Date().toISOString(),
        perfil: obtenerPerfilCiudadano(),
        envios: obtenerEnviosLocales()
    };
    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `macondo-solar-respaldo-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

function limpiarHistorialEnvios() {
    if (confirm("¿Deseas borrar el historial local guardado en este dispositivo?")) {
        limpiarEnviosLocales();
        renderizarMisEnviosUI();
        renderizarChipsRapidosReceptor();
    }
}

// ============================================================================
// EXPOSICIÓN AL ÁMBITO GLOBAL (COMPATIBILIDAD CON EVENTOS INLINE EN HTML)
// ============================================================================
window.navegarVista = navegarVista;
window.toggleSidebar = toggleSidebar;
window.seleccionarCategoriaNegocio = seleccionarCategoriaNegocio;
window.filtrarNegociosAliados = renderizarNegociosAliadosUI;
window.abrirPedidoNegocio = abrirPedidoNegocio;
window.cerrarPedidoNegocio = cerrarPedidoNegocio;
window.cambiarCantidadProductoNegocio = cambiarCantidadProductoNegocio;
window.actualizarResumenPedidoNegocio = actualizarResumenPedidoNegocio;
window.capturarGpsNegocio = capturarGpsNegocio;
window.confirmarPedidoNegocioAliado = () => confirmarPedidoNegocioAliado(renderizarMisEnviosUI);
window.capturarGeolocalizacion = capturarGeolocalizacion;
window.calcularTarifaSoberanaReal = calcularTarifaSoberanaReal;
window.recalcularSiActivo = recalcularSiActivo;
window.lanzarPedidoComun = lanzarPedidoComun;
window.reiniciarFormularioCliente = reiniciarFormularioCliente;
window.buscarContratoEntrante = buscarContratoEntrante;
window.cargarContratoEnReceptor = cargarContratoEnReceptor;
window.confirmarRecepcionDestinatario = confirmarRecepcionDestinatario;
window.abrirEnEstacionRecepcion = abrirEnEstacionRecepcion;
window.guardarPerfilCiudadano = guardarPerfilCiudadano;
window.autocompletarDesdePerfil = autocompletarDesdePerfil;
window.guardarConfiguraciones = guardarConfiguraciones;
window.exportarDatosLocales = exportarDatosLocales;
window.limpiarHistorialEnvios = limpiarHistorialEnvios;