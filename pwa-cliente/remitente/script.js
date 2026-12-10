/**
 * PROTOCOLO MACONDO SOLAR - TERMINAL CIUDADANA TIPO APP
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/remitente/script.js
 */

const STORAGE_POOL_PEDIDOS = 'macondo_pool_pedidos';
const STORAGE_PERFIL_CIUDADANO = 'macondo_cliente_perfil';
const STORAGE_CONFIG_CIUDADANO = 'macondo_cliente_config';

// Parámetros financieros transparentes (Honorario Mensajero + $500 Red)
const TARIFA_SERVICIO_RED_COP = 500;
const APORTE_DESARROLLADOR_COP = 250;
const APORTE_ARCA_COMUN_COP = 250;
const VALOR_KM_RODAMIENTO_COP = 1100;
const VALOR_MINUTO_OPERATIVO_COP = 150;
const HONORARIO_MINIMO_MENSAJERO_COP = 6000;

const estadoCliente = {
    coordsOrigen: null,
    coordsDestino: null,
    ultimaCotizacion: null
};

const TITULOS_VISTAS = {
    'vista-solicitar': 'Solicitar Mensajero',
    'vista-envios': 'Mis Envíos',
    'vista-perfil': 'Mi Perfil Ciudadano',
    'vista-config': 'Configuraciones'
};

// ============================================================================
// INICIALIZACIÓN DE LA APP
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
    iniciarRelojLocal();
    cargarConfiguracionesUI();
    cargarPerfilCiudadanoUI();
    aplicarPreferenciasIniciales();
    renderizarMisEnviosUI();
});

function iniciarRelojLocal() {
    const actualizar = () => {
        const ahora = new Date().toLocaleTimeString('es-CO', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        const topReloj = document.getElementById('reloj-nodo');
        const sideReloj = document.getElementById('sidebar-reloj');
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
    document.querySelectorAll('.app-view').forEach(v => v.classList.remove('active'));
    const vistaObjetivo = document.getElementById(idVista);
    if (vistaObjetivo) vistaObjetivo.classList.add('active');

    document.querySelectorAll('.nav-item, .bottom-tab').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-vista') === idVista);
    });

    const tituloEl = document.getElementById('topbar-titulo-vista');
    if (tituloEl && TITULOS_VISTAS[idVista]) {
        tituloEl.innerText = TITULOS_VISTAS[idVista];
    }

    if (idVista === 'vista-envios') {
        renderizarMisEnviosUI();
    }

    toggleSidebar(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleSidebar(abrir) {
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (!sidebar || !backdrop) return;

    sidebar.classList.toggle('open', abrir);
    backdrop.classList.toggle('visible', abrir);
}

// ============================================================================
// GEOLOCALIZACIÓN Y CÁLCULO DE TARIFA JUSTA
// ============================================================================
function capturarGeolocalizacion(campo) {
    const logElemento = document.getElementById(`geo-log-${campo}`);
    const inputElemento = document.getElementById(`comun-${campo}`);
    if (!logElemento || !inputElemento) return;

    if (!navigator.geolocation) {
        logElemento.innerText = "⚠️ Este navegador no soporta GPS.";
        logElemento.style.color = "var(--danger-coral)";
        return;
    }

    logElemento.innerText = "🛰️ Sincronizando coordenadas satelitales...";
    logElemento.style.color = "var(--solar-amber)";

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const lat = Number(position.coords.latitude.toFixed(6));
            const lon = Number(position.coords.longitude.toFixed(6));
            const precision = position.coords.accuracy ? position.coords.accuracy.toFixed(0) : "N/A";

            if (campo === 'origen') estadoCliente.coordsOrigen = { lat, lon };
            if (campo === 'destino') estadoCliente.coordsDestino = { lat, lon };

            inputElemento.value = `${lat}, ${lon}`;
            logElemento.innerText = `🌿 Ubicación fijada (+/- ${precision} m)`;
            logElemento.style.color = "var(--chlorophyll)";

            recalcularSiActivo();
        },
        () => {
            logElemento.innerText = "⚠️ No se obtuvo señal GPS. Escribe la dirección manualmente.";
            logElemento.style.color = "var(--danger-coral)";
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
}

function calcularDistanciaHaversineKm(coordA, coordB) {
    const R = 6371;
    const dLat = (coordB.lat - coordA.lat) * Math.PI / 180;
    const dLon = (coordB.lon - coordA.lon) * Math.PI / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(coordA.lat * Math.PI / 180) * Math.cos(coordB.lat * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c * 1.32).toFixed(1));
}

function calcularTarifaSoberanaReal() {
    const remNombre = document.getElementById('remitente-nombre')?.value.trim() || "";
    const remTel = document.getElementById('remitente-tel')?.value.trim() || "";
    const origen = document.getElementById('comun-origen')?.value.trim() || "";
    const destNombre = document.getElementById('destinatario-nombre')?.value.trim() || "";
    const destTel = document.getElementById('destinatario-tel')?.value.trim() || "";
    const destino = document.getElementById('comun-destino')?.value.trim() || "";
    const carga = document.getElementById('comun-carga')?.value.trim() || "";
    const tipoEnvio = document.getElementById('comun-tipo-envio')?.value || "paquete_pequeno";

    if (!remNombre || !remTel || !origen || !destNombre || !destTel || !destino || !carga) {
        alert("🌿 Completa los datos de recogida, entrega y descripción del paquete para calcular tu envío.");
        return;
    }

    let distanciaKm = parseFloat(document.getElementById('comun-distancia-est')?.value || "5.0");
    let fuenteTelemetria = "Estimación urbana";

    if (estadoCliente.coordsOrigen && estadoCliente.coordsDestino) {
        const kmGps = calcularDistanciaHaversineKm(estadoCliente.coordsOrigen, estadoCliente.coordsDestino);
        if (kmGps >= 0.5) {
            distanciaKm = kmGps;
            fuenteTelemetria = `GPS directo (${distanciaKm} km)`;
        }
    }

    const minutosEstimados = Math.round(distanciaKm * 2.8 + 6);
    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : (tipoEnvio === "diligencia" ? 2000 : 0);

    let costoRodamiento = Math.round((distanciaKm * VALOR_KM_RODAMIENTO_COP) / 100) * 100;
    let costoTiempo = Math.round((minutosEstimados * VALOR_MINUTO_OPERATIVO_COP + recargoTipo) / 100) * 100;

    if (costoRodamiento + costoTiempo < HONORARIO_MINIMO_MENSAJERO_COP) {
        costoTiempo = HONORARIO_MINIMO_MENSAJERO_COP - costoRodamiento;
    }

    const honorarioMensajeroCop = Math.round((costoRodamiento + costoTiempo) / 500) * 500;
    costoTiempo = honorarioMensajeroCop - costoRodamiento;

    const totalClienteCop = honorarioMensajeroCop + TARIFA_SERVICIO_RED_COP;
    const tarifaCorporativa = Math.round((totalClienteCop * 1.42) / 500) * 500;
    const ahorroReal = tarifaCorporativa - totalClienteCop;
    const porcentajeAhorro = Math.round((ahorroReal / tarifaCorporativa) * 100);

    estadoCliente.ultimaCotizacion = {
        distanciaKm,
        minutosEstimados,
        costoRodamiento,
        costoTiempo,
        honorarioMensajeroCop,
        tarifaServicioCop: TARIFA_SERVICIO_RED_COP,
        aporteDesarrolladorCop: APORTE_DESARROLLADOR_COP,
        aporteArcaComunCop: APORTE_ARCA_COMUN_COP,
        totalClienteCop,
        tarifaCorporativa,
        ahorroReal
    };

    const setTexto = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    };

    setTexto('badge-telemetria-ruta', `${fuenteTelemetria} · ~${minutosEstimados} min`);
    setTexto('precio-corpo', `$${tarifaCorporativa.toLocaleString('es-CO')} COP`);
    setTexto('precio-macondo', `$${totalClienteCop.toLocaleString('es-CO')} COP`);
    setTexto('precio-ahorro', `$${ahorroReal.toLocaleString('es-CO')} COP (${porcentajeAhorro}%)`);

    setTexto('calc-rodamiento', `$${costoRodamiento.toLocaleString('es-CO')} COP`);
    setTexto('calc-tiempo', `$${costoTiempo.toLocaleString('es-CO')} COP`);
    setTexto('calc-honorario', `$${honorarioMensajeroCop.toLocaleString('es-CO')} COP`);
    setTexto('calc-dev', `$${APORTE_DESARROLLADOR_COP.toLocaleString('es-CO')} COP`);
    setTexto('calc-arca', `$${APORTE_ARCA_COMUN_COP.toLocaleString('es-CO')} COP`);
    setTexto('calc-servicio', `$${TARIFA_SERVICIO_RED_COP.toLocaleString('es-CO')} COP`);

    const modulo = document.getElementById('modulo-contra-monopolio');
    const btnLanzar = document.getElementById('btn-comun-lanzar');
    if (modulo) modulo.style.display = 'block';
    if (btnLanzar) btnLanzar.disabled = false;
}

function recalcularSiActivo() {
    const modulo = document.getElementById('modulo-contra-monopolio');
    if (modulo && modulo.style.display === 'block') {
        calcularTarifaSoberanaReal();
    }
}

// ============================================================================
// PUBLICACIÓN DE ENVÍO Y GENERACIÓN DE ORDEN PARA MENSAJERO
// ============================================================================
function lanzarPedidoComun() {
    if (!estadoCliente.ultimaCotizacion) {
        calcularTarifaSoberanaReal();
        if (!estadoCliente.ultimaCotizacion) return;
    }

    const idContrato = "#SOL-" + Math.floor(1000 + Math.random() * 9000);
    const cot = estadoCliente.ultimaCotizacion;

    const payloadPedido = {
        id: idContrato,
        origenTipo: "CLIENTE_PARTICULAR",
        remitente: document.getElementById('remitente-nombre').value.trim(),
        telefonoRemitente: document.getElementById('remitente-tel').value.trim(),
        puntoRecogida: document.getElementById('comun-origen').value.trim(),
        destinatario: document.getElementById('destinatario-nombre').value.trim(),
        telefono: document.getElementById('destinatario-tel').value.trim(),
        direccion: document.getElementById('comun-destino').value.trim(),
        tipoEnvio: document.getElementById('comun-tipo-envio').value,
        carga: document.getElementById('comun-carga').value.trim(),
        metodoPago: document.getElementById('comun-pago').value,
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
        estado: "PENDIENTE",
        fechaCreacion: new Date().toISOString()
    };

    const logs = [
        "☀️ [NODO_SOLAR]: Preparando semilla de envío comunitario...",
        `🌱 [CONTRATO]: Identificador generado ${idContrato}`,
        "🔐 [PRIVACIDAD]: Blindando teléfonos y direcciones localmente...",
        `💚 [HONORARIO]: $${cot.honorarioMensajeroCop.toLocaleString('es-CO')} COP íntegros para el mensajero`,
        `🤝 [RED_LIBRE]: $${cot.tarifaServicioCop} COP ($250 dev + $250 fondo común)`,
        "✅ [LISTO]: Orden preparada para transmisión directa."
    ];

    const overlay = document.getElementById('overlay-cifrando');
    const consolaLogs = document.getElementById('log-consola-cifrado');
    if (overlay) overlay.style.display = 'flex';
    if (consolaLogs) consolaLogs.textContent = "";

    let i = 0;
    function animarLogs() {
        if (i < logs.length) {
            if (consolaLogs) {
                consolaLogs.textContent += logs[i] + "\n";
                consolaLogs.scrollTop = consolaLogs.scrollHeight;
            }
            i++;
            setTimeout(animarLogs, 220);
        } else {
            guardarPedidoEnPool(payloadPedido);
            setTimeout(() => {
                if (overlay) overlay.style.display = 'none';
                mostrarConfirmacionEnvio(payloadPedido);
                renderizarMisEnviosUI();
            }, 350);
        }
    }
    animarLogs();
}

function guardarPedidoEnPool(pedido) {
    try {
        const actuales = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');
        actuales.unshift(pedido);
        localStorage.setItem(STORAGE_POOL_PEDIDOS, JSON.stringify(actuales));
    } catch (e) {
        console.warn("Error guardando envío en localStorage:", e);
    }
}

function construirUrlWhatsAppPedido(pedido) {
    const payloadCodificado = encodeURIComponent(JSON.stringify([pedido]));
    const urlPwaMensajero = `https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-mensajero/?payload=${payloadCodificado}`;

    const texto =
        `🌿 *SOLICITUD DE ENVÍO CIUDADANO - ${pedido.id}*\n` +
        `👤 *Remitente:* ${pedido.remitente} (${pedido.telefonoRemitente})\n` +
        `📍 *Recoger en:* ${pedido.puntoRecogida}\n` +
        `🏁 *Entregar en:* ${pedido.direccion} (Recibe: ${pedido.destinatario} - ${pedido.telefono})\n` +
        `📦 *Paquete:* ${pedido.carga}\n` +
        `💵 *Total Cliente:* $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString('es-CO')} COP ` +
        `(Honorario íntegro: $${pedido.liquidacion.honorario_mensajero_cop.toLocaleString('es-CO')} | Aporte red: $500)\n` +
        `🔗 *Abrir ruta en PWA Mensajero:*\n${urlPwaMensajero}`;

    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
}

function mostrarConfirmacionEnvio(pedido) {
    const panel = document.getElementById('panel-contrato-activo');
    const badge = document.getElementById('contrato-id-badge');
    const resumen = document.getElementById('contrato-resumen-texto');
    const btnWa = document.getElementById('btn-whatsapp-directo');

    if (badge) badge.innerText = pedido.id;
    if (resumen) {
        resumen.innerText =
            `Recogida en ${pedido.puntoRecogida} hacia ${pedido.direccion}. ` +
            `Total a entregar al mensajero: $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString('es-CO')} COP ` +
            `($${pedido.liquidacion.honorario_mensajero_cop.toLocaleString('es-CO')} honorarios + $500 red).`;
    }
    if (btnWa) btnWa.href = construirUrlWhatsAppPedido(pedido);
    if (panel) {
        panel.style.display = 'block';
        panel.scrollIntoView({ behavior: 'smooth' });
    }
}

function reiniciarFormularioCliente() {
    ['destinatario-nombre', 'destinatario-tel', 'comun-destino', 'comun-carga'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    estadoCliente.coordsDestino = null;
    estadoCliente.ultimaCotizacion = null;

    const geoB = document.getElementById('geo-log-destino');
    if (geoB) {
        geoB.innerText = "Sensor GPS en espera";
        geoB.style.color = "";
    }

    const modContra = document.getElementById('modulo-contra-monopolio');
    const modConf = document.getElementById('panel-contrato-activo');
    const btnLanzar = document.getElementById('btn-comun-lanzar');

    if (modContra) modContra.style.display = 'none';
    if (modConf) modConf.style.display = 'none';
    if (btnLanzar) btnLanzar.disabled = true;

    aplicarPreferenciasIniciales();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================================================
// VISTA 2: MIS ENVÍOS
// ============================================================================
function renderizarMisEnviosUI() {
    const contenedor = document.getElementById('lista-mis-envios');
    const badgeContador = document.getElementById('badge-contador-envios');
    const envios = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');

    if (badgeContador) badgeContador.innerText = envios.length;

    const totalAporteRed = envios.reduce((acc, item) => acc + (item.liquidacion?.tarifa_servicio_cop || 500), 0);
    const totalAhorro = envios.reduce((acc, item) => acc + (item.ahorroEstimadoCop || 0), 0);

    const elTotal = document.getElementById('stat-total-envios');
    const elAporte = document.getElementById('stat-aporte-comunidad');
    const elAhorro = document.getElementById('stat-ahorro-total');

    if (elTotal) elTotal.innerText = envios.length;
    if (elAporte) elAporte.innerText = `$${totalAporteRed.toLocaleString('es-CO')}`;
    if (elAhorro) elAhorro.innerText = `$${totalAhorro.toLocaleString('es-CO')}`;

    if (!contenedor) return;

    if (envios.length === 0) {
        contenedor.innerHTML = `
            <div class="envio-item-card" style="text-align:center; padding: 24px;">
                <p class="texto-suave">Aún no has sembrado envíos desde este dispositivo.</p>
                <button type="button" class="btn-solar btn-solar-primario" style="max-width:260px; margin-top:12px;" onclick="navegarVista('vista-solicitar')">
                    🚲 Solicitar mi primer mensajero
                </button>
            </div>`;
        return;
    }

    contenedor.innerHTML = envios.map(env => {
        const esEntregado = env.estado === 'ENTREGADO';
        const total = env.liquidacion?.cobro_total_cliente_cop || 0;
        const honorario = env.liquidacion?.honorario_mensajero_cop || 0;
        const urlWa = construirUrlWhatsAppPedido(env);

        return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${env.id} · ${env.carga}</strong>
                    <span class="envio-estado-pill ${esEntregado ? 'entregado' : ''}">${env.estado}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${env.puntoRecogida}</div>
                    <div>🏁 <strong>Destino:</strong> ${env.direccion} (${env.destinatario})</div>
                    <div>💵 <strong>Total:</strong> $${total.toLocaleString('es-CO')} COP (Mensajero: $${honorario.toLocaleString('es-CO')} + $500 Red)</div>
                </div>
                <div class="envio-acciones-mini">
                    <a href="${urlWa}" target="_blank" rel="noopener" class="btn-pill-accion" style="text-decoration:none;">
                        📲 Reenviar WhatsApp
                    </a>
                    ${!esEntregado ? `
                        <button type="button" class="btn-pill-accion" onclick="marcarEnvioEntregado('${env.id}')">
                            ✅ Marcar entregado
                        </button>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

function marcarEnvioEntregado(idEnvio) {
    const envios = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');
    const idx = envios.findIndex(e => e.id === idEnvio);
    if (idx !== -1) {
        envios[idx].estado = 'ENTREGADO';
        localStorage.setItem(STORAGE_POOL_PEDIDOS, JSON.stringify(envios));
        renderizarMisEnviosUI();
    }
}

// ============================================================================
// VISTA 3: PERFIL CIUDADANO
// ============================================================================
function obtenerPerfilCiudadano() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_PERFIL_CIUDADANO) || '{}');
    } catch {
        return {};
    }
}

function cargarPerfilCiudadanoUI() {
    const perfil = obtenerPerfilCiudadano();
    if (perfil.nombre) document.getElementById('perfil-nombre').value = perfil.nombre;
    if (perfil.telefono) document.getElementById('perfil-telefono').value = perfil.telefono;
    if (perfil.direccion) document.getElementById('perfil-direccion').value = perfil.direccion;
    if (perfil.barrio) document.getElementById('perfil-barrio').value = perfil.barrio;

    const dispNombre = document.getElementById('perfil-display-nombre');
    const dispNodo = document.getElementById('perfil-display-nodo');
    if (dispNombre && perfil.nombre) dispNombre.innerText = perfil.nombre;
    if (dispNodo && perfil.barrio) dispNodo.innerText = `Nodo ciudadano · ${perfil.barrio}`;
}

function guardarPerfilCiudadano(event) {
    if (event) event.preventDefault();
    const perfil = {
        nombre: document.getElementById('perfil-nombre').value.trim(),
        telefono: document.getElementById('perfil-telefono').value.trim(),
        direccion: document.getElementById('perfil-direccion').value.trim(),
        barrio: document.getElementById('perfil-barrio').value.trim()
    };
    localStorage.setItem(STORAGE_PERFIL_CIUDADANO, JSON.stringify(perfil));
    cargarPerfilCiudadanoUI();
    alert("🌻 Perfil guardado localmente en tu dispositivo.");
}

function autocompletarDesdePerfil() {
    const perfil = obtenerPerfilCiudadano();
    if (!perfil.nombre && !perfil.telefono && !perfil.direccion) {
        alert("🌻 Aún no has guardado datos en 'Mi Perfil'. Complétalos una vez para usarlos con un toque.");
        navegarVista('vista-perfil');
        return;
    }
    if (perfil.nombre) document.getElementById('remitente-nombre').value = perfil.nombre;
    if (perfil.telefono) document.getElementById('remitente-tel').value = perfil.telefono;
    if (perfil.direccion) document.getElementById('comun-origen').value = perfil.direccion;
}

// ============================================================================
// VISTA 4: CONFIGURACIONES
// ============================================================================
function cargarConfiguracionesUI() {
    const cfg = JSON.parse(localStorage.getItem(STORAGE_CONFIG_CIUDADANO) || '{"autocompletar":true,"pagoDefault":"EFECTIVO_ORIGEN"}');
    const chkAuto = document.getElementById('cfg-autocompletar');
    const selPago = document.getElementById('cfg-pago-default');
    if (chkAuto) chkAuto.checked = cfg.autocompletar !== false;
    if (selPago && cfg.pagoDefault) selPago.value = cfg.pagoDefault;
}

function guardarConfiguraciones() {
    const cfg = {
        autocompletar: document.getElementById('cfg-autocompletar')?.checked ?? true,
        pagoDefault: document.getElementById('cfg-pago-default')?.value || 'EFECTIVO_ORIGEN'
    };
    localStorage.setItem(STORAGE_CONFIG_CIUDADANO, JSON.stringify(cfg));
    aplicarPreferenciasIniciales();
}

function aplicarPreferenciasIniciales() {
    const cfg = JSON.parse(localStorage.getItem(STORAGE_CONFIG_CIUDADANO) || '{"autocompletar":true,"pagoDefault":"EFECTIVO_ORIGEN"}');
    const selPagoForm = document.getElementById('comun-pago');
    if (selPagoForm && cfg.pagoDefault) selPagoForm.value = cfg.pagoDefault;

    if (cfg.autocompletar) {
        const perfil = obtenerPerfilCiudadano();
        if (perfil.nombre && !document.getElementById('remitente-nombre').value) {
            document.getElementById('remitente-nombre').value = perfil.nombre;
        }
        if (perfil.telefono && !document.getElementById('remitente-tel').value) {
            document.getElementById('remitente-tel').value = perfil.telefono;
        }
        if (perfil.direccion && !document.getElementById('comun-origen').value) {
            document.getElementById('comun-origen').value = perfil.direccion;
        }
    }
}

function exportarDatosLocales() {
    const respaldo = {
        fechaExportacion: new Date().toISOString(),
        perfil: obtenerPerfilCiudadano(),
        envios: JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]')
    };
    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `macondo-solar-respaldo-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

function limpiarHistorialEnvios() {
    if (confirm("¿Deseas borrar el historial de envíos guardado en este dispositivo?")) {
        localStorage.removeItem(STORAGE_POOL_PEDIDOS);
        renderizarMisEnviosUI();
    }
}

// Exposición global
window.navegarVista = navegarVista;
window.toggleSidebar = toggleSidebar;
window.capturarGeolocalizacion = capturarGeolocalizacion;
window.calcularTarifaSoberanaReal = calcularTarifaSoberanaReal;
window.recalcularSiActivo = recalcularSiActivo;
window.lanzarPedidoComun = lanzarPedidoComun;
window.reiniciarFormularioCliente = reiniciarFormularioCliente;
window.marcarEnvioEntregado = marcarEnvioEntregado;
window.guardarPerfilCiudadano = guardarPerfilCiudadano;
window.autocompletarDesdePerfil = autocompletarDesdePerfil;
window.guardarConfiguraciones = guardarConfiguraciones;
window.exportarDatosLocales = exportarDatosLocales;
window.limpiarHistorialEnvios = limpiarHistorialEnvios;