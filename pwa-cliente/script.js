/**
 * PROTOCOLO MACONDO SOLAR - TERMINAL CIUDADANA DUAL + NEGOCIOS ASOCIADOS
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/script.js
 */

const STORAGE_POOL_PEDIDOS = 'macondo_pool_pedidos';
const STORAGE_PERFIL_CIUDADANO = 'macondo_cliente_perfil';
const STORAGE_CONFIG_CIUDADANO = 'macondo_cliente_config';
const STORAGE_NEGOCIOS_ALIADOS = 'macondo_negocios_aliados';

// Parámetros financieros transparentes (Honorario Mensajero + $500 Red)
const TARIFA_SERVICIO_RED_COP = 500;
const APORTE_DESARROLLADOR_COP = 250;
const APORTE_ARCA_COMUN_COP = 250;
const VALOR_KM_RODAMIENTO_COP = 1100;
const VALOR_MINUTO_OPERATIVO_COP = 150;
const HONORARIO_MINIMO_MENSAJERO_COP = 6000;

// Directorio inicial de Negocios / Restaurantes Asociados (Ordenados por Reputación PGP)
const NEGOCIOS_ALIADOS_BASE = [
    {
        id: "NEG-001",
        nombre: "Restaurante El Fogón del Barrio",
        categoria: "RESTAURANTE",
        categoriaLabel: "🍽️ Restaurante Casero",
        direccion: "Calle 9 # 12-40, Barrio Obrero, Cali",
        telefono: "3164401122",
        reputacionPgp: 99,
        entregasVerificadas: 142,
        fingerprintPgp: "PGP:9A4F...E21B",
        emblemas: ["🏅 Sello PGP 99%", "⚡ Cocina Ágil", "🌿 Empaque Ecológico"],
        catalogo: [
            { id: "P1", nombre: "Almuerzo Ejecutivo del Día", precio: 14000 },
            { id: "P2", nombre: "Sancocho de Gallina (Porción)", precio: 18000 },
            { id: "P3", nombre: "Arroz Atollado Valluno", precio: 17000 },
            { id: "P4", nombre: "Jugo Natural en Agua (16 oz)", precio: 4000 }
        ]
    },
    {
        id: "NEG-002",
        nombre: "Panadería y Café La Espiga Solar",
        categoria: "PANADERIA_CAFE",
        categoriaLabel: "🥖 Panadería Artesanal",
        direccion: "Cra 15 # 26-18, Comuna 8, Cali",
        telefono: "3185529088",
        reputacionPgp: 97,
        entregasVerificadas: 98,
        fingerprintPgp: "PGP:4C81...7D09",
        emblemas: ["🏅 Sello PGP 97%", "🔥 Horneado Fresco"],
        catalogo: [
            { id: "B1", nombre: "Combo Pandebonos x6 + Café", precio: 12000 },
            { id: "B2", nombre: "Pan Masa Madre Integral", precio: 9500 },
            { id: "B3", nombre: "Empanadas Vallunas x5 + Ají", precio: 10000 }
        ]
    },
    {
        id: "NEG-003",
        nombre: "Despensa Comunitaria La Huerta",
        categoria: "TIENDA_MERCADO",
        categoriaLabel: "🛒 Tienda y Fruver Local",
        direccion: "Calle 28 # 11B-05, Benjamín Herrera, Cali",
        telefono: "3127783344",
        reputacionPgp: 95,
        entregasVerificadas: 76,
        fingerprintPgp: "PGP:7E12...B54A",
        emblemas: ["🏅 Sello PGP 95%", "🥬 Productor Local"],
        catalogo: [
            { id: "M1", nombre: "Canasta Verduras y Frutas (4 kg)", precio: 22000 },
            { id: "M2", nombre: "Cubeta Huevos Campesinos x30", precio: 19500 },
            { id: "M3", nombre: "Kit Básico Granos y Panela", precio: 25000 }
        ]
    }
];

const estadoCliente = {
    coordsOrigen: null,
    coordsDestino: null,
    coordsNegocioCliente: null,
    ultimaCotizacion: null,
    contratoEnRecepcionId: null,
    categoriaNegocioActiva: "TODOS",
    negocioSeleccionado: null,
    carritoNegocio: {}
};

const TITULOS_VISTAS = {
    'vista-solicitar': 'Solicitar Mensajero',
    'vista-negocios': 'Negocios y Restaurantes Aliados',
    'vista-recibir': 'Recibir y Rastrear Envío',
    'vista-envios': 'Bitácora de Envíos',
    'vista-perfil': 'Mi Perfil Ciudadano',
    'vista-config': 'Configuraciones'
};

// ============================================================================
// INICIALIZACIÓN DE LA APP
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
    iniciarRelojLocal();
    inicializarNegociosAliados();
    cargarConfiguracionesUI();
    cargarPerfilCiudadanoUI();
    aplicarPreferenciasIniciales();
    renderizarMisEnviosUI();
    procesarEnlaceEntranteDestinatario();

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js').catch(() => {});
        });
    }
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

    if (idVista === 'vista-negocios') renderizarNegociosAliadosUI();
    if (idVista === 'vista-envios') renderizarMisEnviosUI();
    if (idVista === 'vista-recibir') renderizarChipsRapidosReceptor();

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
// SECCIÓN NEGOCIOS Y RESTAURANTES ASOCIADOS (0% COMISIÓN + REPUTACIÓN PGP)
// ============================================================================
function inicializarNegociosAliados() {
    if (!localStorage.getItem(STORAGE_NEGOCIOS_ALIADOS)) {
        localStorage.setItem(STORAGE_NEGOCIOS_ALIADOS, JSON.stringify(NEGOCIOS_ALIADOS_BASE));
    }
    renderizarNegociosAliadosUI();
}

function obtenerNegociosOrdenadosPGP() {
    let lista = [];
    try {
        lista = JSON.parse(localStorage.getItem(STORAGE_NEGOCIOS_ALIADOS) || '[]');
    } catch {
        lista = [...NEGOCIOS_ALIADOS_BASE];
    }
    if (!Array.isArray(lista) || lista.length === 0) lista = [...NEGOCIOS_ALIADOS_BASE];

    // Ordenamiento estricto por Reputación PGP y entregas verificadas (nunca por pago)
    return lista.sort((a, b) => (b.reputacionPgp - a.reputacionPgp) || (b.entregasVerificadas - a.entregasVerificadas));
}

function seleccionarCategoriaNegocio(categoria) {
    estadoCliente.categoriaNegocioActiva = categoria;
    document.querySelectorAll('#filtros-categorias-negocios .chip-filtro').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-cat') === categoria);
    });
    renderizarNegociosAliadosUI();
}

function filtrarNegociosAliados() {
    renderizarNegociosAliadosUI();
}

function renderizarNegociosAliadosUI() {
    const contenedor = document.getElementById('grid-negocios-aliados');
    const badgeAliados = document.getElementById('badge-contador-aliados');
    if (!contenedor) return;

    const todos = obtenerNegociosOrdenadosPGP();
    if (badgeAliados) badgeAliados.innerText = todos.length;

    const textoBusqueda = (document.getElementById('buscador-negocios')?.value || "").toLowerCase().trim();
    const catActiva = estadoCliente.categoriaNegocioActiva;

    const filtrados = todos.filter(neg => {
        const coincideCat = catActiva === "TODOS" || neg.categoria === catActiva;
        const textoCatalogo = neg.catalogo.map(i => i.nombre).join(" ").toLowerCase();
        const coincideTexto = !textoBusqueda ||
            neg.nombre.toLowerCase().includes(textoBusqueda) ||
            neg.direccion.toLowerCase().includes(textoBusqueda) ||
            textoCatalogo.includes(textoBusqueda);
        return coincideCat && coincideTexto;
    });

    if (filtrados.length === 0) {
        contenedor.innerHTML = `<p class="texto-suave">No se encontraron comercios asociados con ese criterio.</p>`;
        return;
    }

    contenedor.innerHTML = filtrados.map((neg, index) => `
        <div class="negocio-card">
            <div>
                <div class="negocio-card-top">
                    <div>
                        <div class="negocio-titulo">#${index + 1} · ${neg.nombre}</div>
                        <span class="negocio-cat-tag">${neg.categoriaLabel}</span>
                    </div>
                    <span class="badge-pgp-score" title="Reputación verificada por firmas PGP">
                        🛡️ PGP ${neg.reputacionPgp}%
                    </span>
                </div>
                <div class="negocio-emblemas" style="margin-top:8px;">
                    ${neg.emblemas.map(emb => `<span class="emblema-pgp">${emb}</span>`).join('')}
                </div>
                <p class="negocio-dir" style="margin-top:8px;">📍 ${neg.direccion}</p>
                <span class="negocio-pgp-hash">${neg.fingerprintPgp} · ${neg.entregasVerificadas} entregas cumplidas</span>
            </div>
            <button type="button" class="btn-solar btn-solar-primario" style="padding:10px;" onclick="abrirPedidoNegocio('${neg.id}')">
                🛒 Pedir a Precio Real ($0 Comisión)
            </button>
        </div>
    `).join('');
}

function abrirPedidoNegocio(idNegocio) {
    const negocios = obtenerNegociosOrdenadosPGP();
    const negocio = negocios.find(n => n.id === idNegocio);
    if (!negocio) return;

    estadoCliente.negocioSeleccionado = negocio;
    estadoCliente.carritoNegocio = {};

    document.getElementById('negocio-activo-nombre').innerText = negocio.nombre;
    document.getElementById('negocio-activo-meta').innerText =
        `📍 Origen: ${negocio.direccion} · 🛡️ Reputación PGP: ${negocio.reputacionPgp}% (${negocio.fingerprintPgp})`;

    // Precargar datos del ciudadano si tiene perfil
    const perfil = obtenerPerfilCiudadano();
    if (perfil.nombre && !document.getElementById('neg-cliente-nombre').value) {
        document.getElementById('neg-cliente-nombre').value = perfil.nombre;
    }
    if (perfil.telefono && !document.getElementById('neg-cliente-tel').value) {
        document.getElementById('neg-cliente-tel').value = perfil.telefono;
    }
    if (perfil.direccion && !document.getElementById('neg-cliente-direccion').value) {
        document.getElementById('neg-cliente-direccion').value = perfil.direccion;
    }

    renderizarCatalogoNegocioUI();
    actualizarResumenPedidoNegocio();

    const panelConf = document.getElementById('panel-confirmacion-negocio');
    if (panelConf) panelConf.style.display = 'none';

    const panelPedido = document.getElementById('panel-pedido-negocio');
    if (panelPedido) {
        panelPedido.style.display = 'block';
        panelPedido.scrollIntoView({ behavior: 'smooth' });
    }
}

function cerrarPedidoNegocio() {
    estadoCliente.negocioSeleccionado = null;
    estadoCliente.carritoNegocio = {};
    const panelPedido = document.getElementById('panel-pedido-negocio');
    if (panelPedido) panelPedido.style.display = 'none';
}

function renderizarCatalogoNegocioUI() {
    const contenedor = document.getElementById('negocio-catalogo-items');
    const neg = estadoCliente.negocioSeleccionado;
    if (!contenedor || !neg) return;

    contenedor.innerHTML = neg.catalogo.map(prod => {
        const qty = estadoCliente.carritoNegocio[prod.id] || 0;
        return `
            <div class="item-carta-card">
                <div class="item-carta-info">
                    <strong>${prod.nombre}</strong>
                    <span>$${prod.precio.toLocaleString('es-CO')} COP</span>
                </div>
                <div class="item-carta-controles">
                    <button type="button" class="btn-qty" onclick="cambiarCantidadProductoNegocio('${prod.id}', -1)">−</button>
                    <span class="qty-valor">${qty}</span>
                    <button type="button" class="btn-qty" onclick="cambiarCantidadProductoNegocio('${prod.id}', 1)">+</button>
                </div>
            </div>
        `;
    }).join('');
}

function cambiarCantidadProductoNegocio(idProd, delta) {
    const actual = estadoCliente.carritoNegocio[idProd] || 0;
    const nuevo = Math.max(0, actual + delta);
    if (nuevo === 0) {
        delete estadoCliente.carritoNegocio[idProd];
    } else {
        estadoCliente.carritoNegocio[idProd] = nuevo;
    }
    renderizarCatalogoNegocioUI();
    actualizarResumenPedidoNegocio();
}

function calcularLiquidacionTrayecto(distanciaKm, recargoTipo = 0) {
    const minutosEstimados = Math.round(distanciaKm * 2.8 + 6);
    let costoRodamiento = Math.round((distanciaKm * VALOR_KM_RODAMIENTO_COP) / 100) * 100;
    let costoTiempo = Math.round((minutosEstimados * VALOR_MINUTO_OPERATIVO_COP + recargoTipo) / 100) * 100;

    if (costoRodamiento + costoTiempo < HONORARIO_MINIMO_MENSAJERO_COP) {
        costoTiempo = HONORARIO_MINIMO_MENSAJERO_COP - costoRodamiento;
    }

    const honorarioMensajeroCop = Math.round((costoRodamiento + costoTiempo) / 500) * 500;
    costoTiempo = honorarioMensajeroCop - costoRodamiento;

    return {
        distanciaKm,
        minutosEstimados,
        costoRodamiento,
        costoTiempo,
        honorarioMensajeroCop,
        tarifaServicioCop: TARIFA_SERVICIO_RED_COP,
        aporteDesarrolladorCop: APORTE_DESARROLLADOR_COP,
        aporteArcaComunCop: APORTE_ARCA_COMUN_COP
    };
}

function actualizarResumenPedidoNegocio() {
    const neg = estadoCliente.negocioSeleccionado;
    if (!neg) return;

    let subtotalProductos = 0;
    neg.catalogo.forEach(prod => {
        const qty = estadoCliente.carritoNegocio[prod.id] || 0;
        subtotalProductos += prod.precio * qty;
    });

    const distanciaKm = parseFloat(document.getElementById('neg-distancia-est')?.value || "5.0");
    const liq = calcularLiquidacionTrayecto(distanciaKm, 0);
    const totalGeneral = subtotalProductos + liq.honorarioMensajeroCop + liq.tarifaServicioCop;

    document.getElementById('neg-resumen-productos').innerText = `$${subtotalProductos.toLocaleString('es-CO')} COP`;
    document.getElementById('neg-resumen-honorario').innerText = `$${liq.honorarioMensajeroCop.toLocaleString('es-CO')} COP`;
    document.getElementById('neg-resumen-total').innerText = `$${totalGeneral.toLocaleString('es-CO')} COP`;
}

function capturarGpsNegocio() {
    const logEl = document.getElementById('geo-log-negocio');
    const inputEl = document.getElementById('neg-cliente-direccion');
    if (!navigator.geolocation) {
        if (logEl) logEl.innerText = "⚠️ GPS no disponible en este navegador.";
        return;
    }
    if (logEl) logEl.innerText = "🛰️ Obteniendo coordenadas de entrega...";
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const lat = Number(pos.coords.latitude.toFixed(6));
            const lon = Number(pos.coords.longitude.toFixed(6));
            estadoCliente.coordsNegocioCliente = { lat, lon };
            if (inputEl) inputEl.value = `${lat}, ${lon}`;
            if (logEl) {
                logEl.innerText = "🌿 Ubicación de entrega fijada por GPS.";
                logEl.style.color = "var(--chlorophyll)";
            }
        },
        () => {
            if (logEl) logEl.innerText = "⚠️ No se pudo leer GPS. Escribe tu dirección.";
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function confirmarPedidoNegocioAliado() {
    const neg = estadoCliente.negocioSeleccionado;
    if (!neg) return;

    const clienteNombre = document.getElementById('neg-cliente-nombre')?.value.trim() || "";
    const clienteTel = document.getElementById('neg-cliente-tel')?.value.trim() || "";
    const clienteDir = document.getElementById('neg-cliente-direccion')?.value.trim() || "";
    const notaComanda = document.getElementById('neg-nota-comanda')?.value.trim() || "";

    const itemsSeleccionados = neg.catalogo
        .filter(p => (estadoCliente.carritoNegocio[p.id] || 0) > 0)
        .map(p => ({
            nombre: p.nombre,
            cantidad: estadoCliente.carritoNegocio[p.id],
            subtotal: p.precio * estadoCliente.carritoNegocio[p.id]
        }));

    if (itemsSeleccionados.length === 0) {
        alert("🛒 Selecciona al menos un producto de la carta del negocio.");
        return;
    }

    if (!clienteNombre || !clienteTel || !clienteDir) {
        alert("🌿 Completa tu nombre, teléfono y dirección de entrega.");
        return;
    }

    const subtotalProductos = itemsSeleccionados.reduce((acc, i) => acc + i.subtotal, 0);
    const distanciaKm = parseFloat(document.getElementById('neg-distancia-est')?.value || "5.0");
    const liq = calcularLiquidacionTrayecto(distanciaKm, 0);
    const totalDomicilio = liq.honorarioMensajeroCop + liq.tarifaServicioCop;
    const totalGeneralCliente = subtotalProductos + totalDomicilio;

    const idContrato = "#ALI-" + Math.floor(1000 + Math.random() * 9000);
    const tokenCierre = generarTokenDeterminista(idContrato);
    const resumenComanda = itemsSeleccionados.map(i => `${i.cantidad}x ${i.nombre}`).join(", ");

    const payloadPedido = {
        id: idContrato,
        tokenCierre,
        origenTipo: "NEGOCIO_ALIADO",
        negocioId: neg.id,
        remitente: neg.nombre,
        telefonoRemitente: neg.telefono,
        puntoRecogida: neg.direccion,
        destinatario: clienteNombre,
        telefono: clienteTel,
        direccion: clienteDir,
        tipoEnvio: "domicilio_aliado",
        carga: `${resumenComanda}${notaComanda ? ` (${notaComanda})` : ""}`,
        valorProductosComercioCop: subtotalProductos,
        metodoPago: "EFECTIVO_DESTINO",
        lat: estadoCliente.coordsNegocioCliente ? estadoCliente.coordsNegocioCliente.lat : null,
        lng: estadoCliente.coordsNegocioCliente ? estadoCliente.coordsNegocioCliente.lon : null,
        ahorroEstimadoCop: Math.round(totalDomicilio * 0.42),
        liquidacion: {
            comision_negocio_cop: 0,
            valor_productos_comercio_cop: subtotalProductos,
            honorario_mensajero_cop: liq.honorarioMensajeroCop,
            tarifa_servicio_cop: liq.tarifaServicioCop,
            cobro_total_cliente_cop: totalGeneralCliente,
            pendiente_reportar_cop: liq.tarifaServicioCop,
            desglose_reporte: {
                desarrollo_mantenimiento_cop: liq.aporteDesarrolladorCop,
                arca_comun_cop: liq.aporteArcaComunCop
            }
        },
        estado: "CUSTODIO_EN_RUTA",
        fechaCreacion: new Date().toISOString()
    };

    guardarPedidoEnPool(payloadPedido);
    renderizarMisEnviosUI();

    // Preparar enlaces WhatsApp duales (Comercio + Mensajero)
    const msgComercio =
        `🏪 *NUEVO PEDIDO MACONDO (0% COMISIÓN) - ${idContrato}*\n` +
        `👤 *Cliente:* ${clienteNombre} (${clienteTel})\n` +
        `📍 *Entregar en:* ${clienteDir}\n` +
        `🍽️ *Comanda:* ${resumenComanda}\n` +
        `${notaComanda ? `📝 *Nota:* ${notaComanda}\n` : ""}` +
        `💰 *Valor limpio para tu negocio:* $${subtotalProductos.toLocaleString('es-CO')} COP (Sin descuentos)\n` +
        `🔑 *Llave de entrega:* ${tokenCierre}`;

    const telComercio = neg.telefono.replace(/\D/g, "");
    const telComercioCO = telComercio.length === 10 ? `57${telComercio}` : telComercio;

    document.getElementById('neg-contrato-id').innerText = idContrato;
    document.getElementById('neg-confirmacion-texto').innerText =
        `Comanda lista para ${neg.nombre} ($${subtotalProductos.toLocaleString('es-CO')} COP limpios para el local) ` +
        `+ Envío ($${liq.honorarioMensajeroCop.toLocaleString('es-CO')} honorarios mensajero + $500 red). ` +
        `Tu Llave de Recepción es ${tokenCierre}.`;

    document.getElementById('btn-wa-comercio-comanda').href =
        `https://wa.me/${telComercioCO}?text=${encodeURIComponent(msgComercio)}`;
    document.getElementById('btn-wa-mensajero-aliado').href =
        construirUrlWhatsAppMensajero(payloadPedido);

    const panelConf = document.getElementById('panel-confirmacion-negocio');
    if (panelConf) {
        panelConf.style.display = 'block';
        panelConf.scrollIntoView({ behavior: 'smooth' });
    }
}

// ============================================================================
// ROL REMITENTE: GEOLOCALIZACIÓN Y CÁLCULO DE TARIFA JUSTA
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

    const recargoTipo = tipoEnvio === "encomienda_mediana" ? 1500 : (tipoEnvio === "diligencia" ? 2000 : 0);
    const liq = calcularLiquidacionTrayecto(distanciaKm, recargoTipo);

    const totalClienteCop = liq.honorarioMensajeroCop + liq.tarifaServicioCop;
    const tarifaCorporativa = Math.round((totalClienteCop * 1.42) / 500) * 500;
    const ahorroReal = tarifaCorporativa - totalClienteCop;
    const porcentajeAhorro = Math.round((ahorroReal / tarifaCorporativa) * 100);

    estadoCliente.ultimaCotizacion = {
        ...liq,
        totalClienteCop,
        tarifaCorporativa,
        ahorroReal
    };

    const setTexto = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    };

    setTexto('badge-telemetria-ruta', `${fuenteTelemetria} · ~${liq.minutosEstimados} min`);
    setTexto('precio-corpo', `$${tarifaCorporativa.toLocaleString('es-CO')} COP`);
    setTexto('precio-macondo', `$${totalClienteCop.toLocaleString('es-CO')} COP`);
    setTexto('precio-ahorro', `$${ahorroReal.toLocaleString('es-CO')} COP (${porcentajeAhorro}%)`);

    setTexto('calc-rodamiento', `$${liq.costoRodamiento.toLocaleString('es-CO')} COP`);
    setTexto('calc-tiempo', `$${liq.costoTiempo.toLocaleString('es-CO')} COP`);
    setTexto('calc-honorario', `$${liq.honorarioMensajeroCop.toLocaleString('es-CO')} COP`);
    setTexto('calc-dev', `$${liq.aporteDesarrolladorCop.toLocaleString('es-CO')} COP`);
    setTexto('calc-arca', `$${liq.aporteArcaComunCop.toLocaleString('es-CO')} COP`);
    setTexto('calc-servicio', `$${liq.tarifaServicioCop.toLocaleString('es-CO')} COP`);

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
// PUBLICACIÓN DE ENVÍO Y GENERACIÓN DE LLAVE DE CIERRE
// ============================================================================
function generarTokenDeterminista(idContrato) {
    let hash = 0;
    const limpio = String(idContrato).toUpperCase().trim();
    for (let i = 0; i < limpio.length; i++) {
        hash = ((hash << 5) - hash) + limpio.charCodeAt(i);
        hash |= 0;
    }
    const codigo = Math.abs(hash).toString(36).toUpperCase().padStart(5, '0').slice(0, 5);
    return `MCD-${codigo}-SIG`;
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
        estado: "CUSTODIO_EN_RUTA",
        fechaCreacion: new Date().toISOString()
    };

    const logs = [
        "☀️ [NODO_SOLAR]: Preparando semilla de envío comunitario...",
        `🌱 [CONTRATO]: Identificador generado ${idContrato}`,
        `🔑 [LLAVE_RECEPTOR]: Token de liberación ${tokenCierre} vinculado`,
        `💚 [HONORARIO]: $${cot.honorarioMensajeroCop.toLocaleString('es-CO')} COP íntegros para el mensajero`,
        `🤝 [RED_LIBRE]: $${cot.tarifaServicioCop} COP ($250 dev + $250 fondo común)`,
        "✅ [LISTO]: Orden preparada para mensajero y destinatario."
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
        const idx = actuales.findIndex(p => p.id === pedido.id);
        if (idx !== -1) {
            actuales[idx] = pedido;
        } else {
            actuales.unshift(pedido);
        }
        localStorage.setItem(STORAGE_POOL_PEDIDOS, JSON.stringify(actuales));
    } catch (e) {
        console.warn("Error guardando envío en localStorage:", e);
    }
}

function construirUrlWhatsAppMensajero(pedido) {
    const payloadCodificado = encodeURIComponent(JSON.stringify([pedido]));
    const urlPwaMensajero = `https://kamina2025.github.io/pwa-gremio-mensajeria/pwa-mensajero/?payload=${payloadCodificado}`;

    const esAliado = pedido.origenTipo === "NEGOCIO_ALIADO";
    const encabezado = esAliado
        ? `🏪 *DOMICILIO NEGOCIO ALIADO - ${pedido.id}*`
        : `🌿 *SOLICITUD DE ENVÍO CIUDADANO - ${pedido.id}*`;

    const texto =
        `${encabezado}\n` +
        `👤 *Origen:* ${pedido.remitente} (${pedido.telefonoRemitente})\n` +
        `📍 *Recoger en:* ${pedido.puntoRecogida}\n` +
        `🏁 *Entregar en:* ${pedido.direccion} (Recibe: ${pedido.destinatario} - ${pedido.telefono})\n` +
        `📦 *Detalle:* ${pedido.carga}\n` +
        `💵 *Total Cliente:* $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString('es-CO')} COP ` +
        `(Tu honorario íntegro: $${pedido.liquidacion.honorario_mensajero_cop.toLocaleString('es-CO')} | Aporte red: $500)\n` +
        `🔗 *Abrir ruta en PWA Mensajero:*\n${urlPwaMensajero}`;

    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
}

function construirUrlWhatsAppDestinatario(pedido) {
    const baseUrl = window.location.href.split('?')[0];
    const trackingPayload = encodeURIComponent(JSON.stringify(pedido));
    const urlRastreo = `${baseUrl}?track=${encodeURIComponent(pedido.id)}&data=${trackingPayload}`;

    const texto =
        `📬 *¡Tienes un envío en camino! (${pedido.id})*\n` +
        `👤 *Envía:* ${pedido.remitente}\n` +
        `📦 *Paquete:* ${pedido.carga}\n` +
        `🔑 *Tu Llave de Recepción:* *${pedido.tokenCierre}*\n` +
        `📲 *Rastrea y muestra tu llave al mensajero aquí:*\n${urlRastreo}`;

    const telLimpio = (pedido.telefono || "").replace(/\D/g, "");
    const prefijoTel = telLimpio.length === 10 ? `57${telLimpio}` : telLimpio;
    return `https://wa.me/${prefijoTel}?text=${encodeURIComponent(texto)}`;
}

function mostrarConfirmacionEnvio(pedido) {
    const panel = document.getElementById('panel-contrato-activo');
    const badge = document.getElementById('contrato-id-badge');
    const resumen = document.getElementById('contrato-resumen-texto');
    const btnWaMensajero = document.getElementById('btn-whatsapp-directo');
    const btnWaDestinatario = document.getElementById('btn-whatsapp-destinatario');

    if (badge) badge.innerText = pedido.id;
    if (resumen) {
        resumen.innerText =
            `Recogida en ${pedido.puntoRecogida} hacia ${pedido.direccion}. ` +
            `Total a pagar al mensajero: $${pedido.liquidacion.cobro_total_cliente_cop.toLocaleString('es-CO')} COP ` +
            `($${pedido.liquidacion.honorario_mensajero_cop.toLocaleString('es-CO')} honorarios + $500 red). ` +
            `Llave de entrega del destinatario: ${pedido.tokenCierre}.`;
    }
    if (btnWaMensajero) btnWaMensajero.href = construirUrlWhatsAppMensajero(pedido);
    if (btnWaDestinatario) btnWaDestinatario.href = construirUrlWhatsAppDestinatario(pedido);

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
// ROL DESTINATARIO: RASTREO DE CUSTODIA ENTRANTE Y LLAVE DE CIERRE
// ============================================================================
function procesarEnlaceEntranteDestinatario() {
    const params = new URLSearchParams(window.location.search);
    const trackId = params.get('track');
    const dataRaw = params.get('data');

    if (dataRaw) {
        try {
            const pedidoEntrante = JSON.parse(decodeURIComponent(dataRaw));
            if (pedidoEntrante && pedidoEntrante.id) {
                guardarPedidoEnPool(pedidoEntrante);
                renderizarMisEnviosUI();
            }
        } catch (e) {
            console.warn("No se pudo decodificar el paquete entrante:", e);
        }
    }

    if (trackId) {
        navegarVista('vista-recibir');
        const inputBuscar = document.getElementById('id-contrato-buscar');
        if (inputBuscar) inputBuscar.value = trackId;
        buscarContratoEntrante(trackId);
    }
}

function renderizarChipsRapidosReceptor() {
    const contenedor = document.getElementById('chips-envios-recientes-receptor');
    if (!contenedor) return;

    const envios = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');
    if (envios.length === 0) {
        contenedor.innerHTML = "";
        return;
    }

    contenedor.innerHTML = envios.slice(0, 4).map(env => `
        <button type="button" class="btn-pill-accion" onclick="cargarContratoEnReceptor('${env.id}')">
            📦 ${env.id} · ${env.carga}
        </button>
    `).join('');
}

function cargarContratoEnReceptor(idContrato) {
    const input = document.getElementById('id-contrato-buscar');
    if (input) input.value = idContrato;
    buscarContratoEntrante(idContrato);
}

function buscarContratoEntrante(idOpcional = null) {
    const rawInput = idOpcional || document.getElementById('id-contrato-buscar')?.value.trim() || "";
    if (!rawInput) {
        alert("📬 Ingresa un código de contrato válido (ej. #SOL-4821).");
        return;
    }

    const idNormalizado = rawInput.startsWith('#') ? rawInput.toUpperCase() : `#${rawInput.toUpperCase()}`;
    const envios = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');
    const encontrado = envios.find(e => e.id.toUpperCase() === idNormalizado);

    const panelEntrega = document.getElementById('panel-estado-entrega');
    const txtIdActivo = document.getElementById('txt-id-activo');
    const recEstado = document.getElementById('rec-estado-texto');
    const recOrigen = document.getElementById('rec-origen-texto');
    const recDestino = document.getElementById('rec-destino-texto');
    const recCarga = document.getElementById('rec-carga-texto');
    const recRecaudo = document.getElementById('rec-recaudo-texto');
    const tokenDisplay = document.getElementById('token-display');
    const btnConfirmar = document.getElementById('btn-confirmar-recepcion-fisica');

    estadoCliente.contratoEnRecepcionId = idNormalizado;

    if (encontrado) {
        const esEntregado = encontrado.estado === 'ENTREGADO';
        const total = encontrado.liquidacion?.cobro_total_cliente_cop || 0;
        const textoPago = (encontrado.metodoPago === 'EFECTIVO_DESTINO' || encontrado.origenTipo === 'NEGOCIO_ALIADO')
            ? `$${total.toLocaleString('es-CO')} COP (Pagar al recibir)`
            : `$0 COP (Saldado en origen / Transferencia)`;

        if (txtIdActivo) txtIdActivo.innerText = encontrado.id;
        if (recEstado) recEstado.innerText = esEntregado ? 'ENTREGADO_Y_LIBERADO' : 'CUSTODIO_EN_RUTA';
        if (recOrigen) recOrigen.innerText = `${encontrado.remitente} (${encontrado.puntoRecogida})`;
        if (recDestino) recDestino.innerText = `${encontrado.direccion} (${encontrado.destinatario})`;
        if (recCarga) recCarga.innerText = encontrado.carga;
        if (recRecaudo) recRecaudo.innerText = textoPago;
        if (tokenDisplay) tokenDisplay.innerText = encontrado.tokenCierre || generarTokenDeterminista(encontrado.id);
        if (btnConfirmar) {
            btnConfirmar.disabled = esEntregado;
            btnConfirmar.innerText = esEntregado ? '✅ Entrega Física Ya Confirmada' : '✅ Confirmar Pedido Recibido en Mano';
        }
    } else {
        const tokenDerivado = generarTokenDeterminista(idNormalizado);
        if (txtIdActivo) txtIdActivo.innerText = idNormalizado;
        if (recEstado) recEstado.innerText = 'CUSTODIO_EN_RUTA (Verificación Nodal)';
        if (recOrigen) recOrigen.innerText = 'Nodo Remitente / Comercio Macondo';
        if (recDestino) recDestino.innerText = 'Tu punto de entrega registrado';
        if (recCarga) recCarga.innerText = 'Pedido bajo custodia';
        if (recRecaudo) recRecaudo.innerText = 'Verificar acuerdo con origen';
        if (tokenDisplay) tokenDisplay.innerText = tokenDerivado;
        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.innerText = '✅ Confirmar Pedido Recibido en Mano';
        }
    }

    if (panelEntrega) {
        panelEntrega.style.display = 'block';
        panelEntrega.scrollIntoView({ behavior: 'smooth' });
    }
}

function confirmarRecepcionDestinatario() {
    const id = estadoCliente.contratoEnRecepcionId;
    if (!id) return;

    const envios = JSON.parse(localStorage.getItem(STORAGE_POOL_PEDIDOS) || '[]');
    const idx = envios.findIndex(e => e.id.toUpperCase() === id.toUpperCase());

    if (idx !== -1) {
        envios[idx].estado = 'ENTREGADO';
        envios[idx].fechaEntrega = new Date().toISOString();
        localStorage.setItem(STORAGE_POOL_PEDIDOS, JSON.stringify(envios));
    }

    renderizarMisEnviosUI();
    buscarContratoEntrante(id);
    alert(`✅ Recepción confirmada para ${id}. El contrato ha sido cerrado con éxito.`);
}

// ============================================================================
// VISTA 4: MIS ENVÍOS (BITÁCORA UNIFICADA)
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
                <p class="texto-suave">Aún no tienes envíos ni domicilios registrados en este dispositivo.</p>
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
        const urlWaMensajero = construirUrlWhatsAppMensajero(env);
        const urlWaDestinatario = construirUrlWhatsAppDestinatario(env);

        return `
            <div class="envio-item-card">
                <div class="envio-item-top">
                    <strong style="color: var(--solar-amber); font-family: var(--font-mono);">${env.id} · ${env.carga}</strong>
                    <span class="envio-estado-pill ${esEntregado ? 'entregado' : ''}">${env.estado}</span>
                </div>
                <div class="envio-ruta">
                    <div>📍 <strong>Origen:</strong> ${env.puntoRecogida} (${env.remitente})</div>
                    <div>🏁 <strong>Destino:</strong> ${env.direccion} (${env.destinatario})</div>
                    <div>💵 <strong>Total:</strong> $${total.toLocaleString('es-CO')} COP (Mensajero: $${honorario.toLocaleString('es-CO')} + $500 Red)</div>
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
            </div>
        `;
    }).join('');
}

function abrirEnEstacionRecepcion(idEnvio) {
    navegarVista('vista-recibir');
    cargarContratoEnReceptor(idEnvio);
}

// ============================================================================
// VISTA 5: PERFIL CIUDADANO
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
    if (dispNodo && perfil.barrio) dispNodo.innerText = `Nodo ciudadano dual · ${perfil.barrio}`;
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
// VISTA 6: CONFIGURACIONES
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
    if (confirm("¿Deseas borrar el historial local guardado en este dispositivo?")) {
        localStorage.removeItem(STORAGE_POOL_PEDIDOS);
        renderizarMisEnviosUI();
        renderizarChipsRapidosReceptor();
    }
}

// Exposición global
window.navegarVista = navegarVista;
window.toggleSidebar = toggleSidebar;
window.seleccionarCategoriaNegocio = seleccionarCategoriaNegocio;
window.filtrarNegociosAliados = filtrarNegociosAliados;
window.abrirPedidoNegocio = abrirPedidoNegocio;
window.cerrarPedidoNegocio = cerrarPedidoNegocio;
window.cambiarCantidadProductoNegocio = cambiarCantidadProductoNegocio;
window.actualizarResumenPedidoNegocio = actualizarResumenPedidoNegocio;
window.capturarGpsNegocio = capturarGpsNegocio;
window.confirmarPedidoNegocioAliado = confirmarPedidoNegocioAliado;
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