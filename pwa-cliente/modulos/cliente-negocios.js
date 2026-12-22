/**
 * PROTOCOLO MACONDO SOLAR - DIRECTORIO PGP Y PEDIDO A NEGOCIOS ALIADOS
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-negocios.js
 */

import { STORAGE_KEYS, NEGOCIOS_ALIADOS_BASE, estadoCliente } from "./cliente-config.js";
import { obtenerPerfilCiudadano, guardarPedidoEnPool } from "./cliente-persistencia.js";
import {
    obtenerCoordenadasGPS,
    geocodificarInversaGratis,
    calcularDistanciaHaversineKm,
    calcularLiquidacionTrayecto,
    generarTokenDeterminista,
    generarIdContratoPrefijo,
    construirUrlWhatsAppMensajero,
    construirUrlWhatsAppComercio
} from "./cliente-tarifas-gps.js";
import {
    geocodificarDireccionEstructuradaCali,
    obtenerEstructuraDesdeInput,
    sincronizarValorEnConstructor
} from "./cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "./cliente-geocode-db.js";
import { escaparHTML } from "./cliente-dom-utils.js";
import { obtenerCarnePGPLocal } from "./cliente-rol-guard.js";

let timerDebounceDirNegocio = null;
let distanciaNegocioCacheKm = null;
let direccionEvaluadaCache = "";
let confirmandoComanda = false;

function limpiarTelefonoColombia(telRaw) {
    return String(telRaw || "").replace(/\D/g, "");
}

function esCelularColombiaValido(telLimpio) {
    return /^3\d{9}$/.test(telLimpio);
}

export function inicializarNegociosAliados() {
    if (!localStorage.getItem(STORAGE_KEYS.NEGOCIOS_ALIADOS)) {
        localStorage.setItem(STORAGE_KEYS.NEGOCIOS_ALIADOS, JSON.stringify(NEGOCIOS_ALIADOS_BASE));
    }
    renderizarNegociosAliadosUI();

    const inputDirNeg = document.getElementById("neg-cliente-direccion");
    const tieneBuilder = Boolean(document.getElementById("builder-neg-cliente-direccion"));

    if (inputDirNeg && !tieneBuilder && !inputDirNeg.dataset.geoBound) {
        inputDirNeg.dataset.geoBound = "1";
        inputDirNeg.addEventListener("input", () => {
            estadoCliente.coordsNegocioCliente = null;
            distanciaNegocioCacheKm = null;
            direccionEvaluadaCache = "";
            clearTimeout(timerDebounceDirNegocio);
            timerDebounceDirNegocio = setTimeout(() => {
                actualizarResumenPedidoNegocio();
            }, 850);
        });
    }
}

export function obtenerNegociosOrdenadosPGP() {
    let lista = [];
    try {
        lista = JSON.parse(localStorage.getItem(STORAGE_KEYS.NEGOCIOS_ALIADOS) || "[]");
    } catch {
        lista = [...NEGOCIOS_ALIADOS_BASE];
    }
    if (!Array.isArray(lista) || lista.length === 0) lista = [...NEGOCIOS_ALIADOS_BASE];

    return lista.sort((a, b) => b.reputacionPgp - a.reputacionPgp || b.entregasVerificadas - a.entregasVerificadas);
}

function persistirCoordenadasNegocio(idNegocio, lat, lng) {
    try {
        const lista = obtenerNegociosOrdenadosPGP();
        const idx = lista.findIndex((n) => n.id === idNegocio);
        if (idx !== -1) {
            lista[idx].lat = lat;
            lista[idx].lng = lng;
            localStorage.setItem(STORAGE_KEYS.NEGOCIOS_ALIADOS, JSON.stringify(lista));
        }
    } catch {
        // Ignorar fallo de caché de coordenadas de comercio
    }
}

export function seleccionarCategoriaNegocio(categoria) {
    estadoCliente.categoriaNegocioActiva = categoria;
    document.querySelectorAll("#filtros-categorias-negocios .chip-filtro").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-cat") === categoria);
    });
    renderizarNegociosAliadosUI();
}

export function renderizarNegociosAliadosUI() {
    const contenedor = document.getElementById("grid-negocios-aliados");
    const badgeAliados = document.getElementById("badge-contador-aliados");
    if (!contenedor) return;

    const todos = obtenerNegociosOrdenadosPGP();
    if (badgeAliados) badgeAliados.textContent = todos.length;

    const textoBusqueda = (document.getElementById("buscador-negocios")?.value || "").toLowerCase().trim();
    const catActiva = estadoCliente.categoriaNegocioActiva;

    const filtrados = todos.filter((neg) => {
        const coincideCat = catActiva === "TODOS" || neg.categoria === catActiva;
        const textoCatalogo = (neg.catalogo || [])
            .map((i) => i.nombre)
            .join(" ")
            .toLowerCase();
        const coincideTexto =
            !textoBusqueda ||
            neg.nombre.toLowerCase().includes(textoBusqueda) ||
            neg.direccion.toLowerCase().includes(textoBusqueda) ||
            textoCatalogo.includes(textoBusqueda);
        return coincideCat && coincideTexto;
    });

    if (filtrados.length === 0) {
        contenedor.innerHTML = `<p class="texto-suave">No se encontraron comercios asociados con ese criterio.</p>`;
        return;
    }

    contenedor.innerHTML = filtrados
        .map(
            (neg, index) => `
        <div class="negocio-card">
            <div>
                <div class="negocio-card-top">
                    <div>
                        <div class="negocio-titulo">#${index + 1} · ${escaparHTML(neg.nombre)}</div>
                        <span class="negocio-cat-tag">${escaparHTML(neg.categoriaLabel)}</span>
                    </div>
                    <span class="badge-pgp-score" title="Reputación verificada por firmas PGP">
                        🛡️ PGP ${Number(neg.reputacionPgp) || 0}%
                    </span>
                </div>
                <div class="negocio-emblemas" style="margin-top:8px;">
                    ${(neg.emblemas || []).map((emb) => `<span class="emblema-pgp">${escaparHTML(emb)}</span>`).join("")}
                </div>
                <p class="negocio-dir" style="margin-top:8px;">📍 ${escaparHTML(neg.direccion)}</p>
                <span class="negocio-pgp-hash">${escaparHTML(neg.fingerprintPgp)} · ${Number(neg.entregasVerificadas) || 0} entregas cumplidas</span>
            </div>
            <button type="button" class="btn-solar btn-solar-primario" style="padding:10px;" data-abrir-negocio="${escaparHTML(neg.id)}">
                🛒 Pedir a Precio Real ($0 Comisión)
            </button>
        </div>`
        )
        .join("");

    contenedor.querySelectorAll("[data-abrir-negocio]").forEach((btn) => {
        btn.addEventListener("click", () => abrirPedidoNegocio(btn.getAttribute("data-abrir-negocio")));
    });
}

export async function abrirPedidoNegocio(idNegocio) {
    const negocio = obtenerNegociosOrdenadosPGP().find((n) => n.id === idNegocio);
    if (!negocio) return;

    estadoCliente.negocioSeleccionado = negocio;
    estadoCliente.carritoNegocio = {};
    distanciaNegocioCacheKm = null;
    direccionEvaluadaCache = "";

    const elNombre = document.getElementById("negocio-activo-nombre");
    const elMeta = document.getElementById("negocio-activo-meta");
    if (elNombre) elNombre.textContent = negocio.nombre;
    if (elMeta) {
        elMeta.textContent = `📍 Origen: ${negocio.direccion} · 🛡️ Reputación PGP: ${negocio.reputacionPgp}% (${negocio.fingerprintPgp})`;
    }

    const perfil = obtenerPerfilCiudadano();
    const inpNombre = document.getElementById("neg-cliente-nombre");
    const inpTel = document.getElementById("neg-cliente-tel");
    const inpDir = document.getElementById("neg-cliente-direccion");

    if (inpNombre && perfil.nombre && !inpNombre.value) inpNombre.value = perfil.nombre;
    if (inpTel && perfil.telefono && !inpTel.value) inpTel.value = perfil.telefono;
    if (inpDir && perfil.direccion && !inpDir.value) {
        const dirPerfil =
            perfil.barrio && !perfil.direccion.includes("(")
                ? `${perfil.direccion} (${perfil.barrio})`
                : perfil.direccion;
        inpDir.value = dirPerfil;
        sincronizarValorEnConstructor("neg-cliente-direccion", dirPerfil);
    }

    renderizarCatalogoNegocioUI();

    const panelConf = document.getElementById("panel-confirmacion-negocio");
    if (panelConf) panelConf.style.display = "none";

    const panelPedido = document.getElementById("panel-pedido-negocio");
    if (panelPedido) {
        panelPedido.style.display = "block";
        panelPedido.scrollIntoView({ behavior: "smooth" });
    }

    await actualizarResumenPedidoNegocio();
}

export function cerrarPedidoNegocio() {
    estadoCliente.negocioSeleccionado = null;
    estadoCliente.carritoNegocio = {};
    distanciaNegocioCacheKm = null;
    direccionEvaluadaCache = "";
    const panelPedido = document.getElementById("panel-pedido-negocio");
    if (panelPedido) panelPedido.style.display = "none";
}

function renderizarCatalogoNegocioUI() {
    const contenedor = document.getElementById("negocio-catalogo-items");
    const neg = estadoCliente.negocioSeleccionado;
    if (!contenedor || !neg) return;

    contenedor.innerHTML = neg.catalogo
        .map((prod) => {
            const qty = estadoCliente.carritoNegocio[prod.id] || 0;
            const idProdSeguro = escaparHTML(prod.id);
            return `
            <div class="item-carta-card">
                <div class="item-carta-info">
                    <strong>${escaparHTML(prod.nombre)}</strong>
                    <span>$${Number(prod.precio).toLocaleString("es-CO")} COP</span>
                </div>
                <div class="item-carta-controles">
                    <button type="button" class="btn-qty" data-prod-id="${idProdSeguro}" data-delta="-1">−</button>
                    <span class="qty-valor">${qty}</span>
                    <button type="button" class="btn-qty" data-prod-id="${idProdSeguro}" data-delta="1">+</button>
                </div>
            </div>`;
        })
        .join("");

    contenedor.querySelectorAll("[data-prod-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
            cambiarCantidadProductoNegocio(btn.getAttribute("data-prod-id"), Number(btn.getAttribute("data-delta")));
        });
    });
}

export function cambiarCantidadProductoNegocio(idProd, delta) {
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

async function resolverCoordenadasTrayectoNegocio(negocio, direccionCliente) {
    let coordsOrigen = negocio.lat && negocio.lng ? { lat: Number(negocio.lat), lon: Number(negocio.lng) } : null;

    if (!coordsOrigen && negocio.direccion) {
        const resOrig = await geocodificarDireccionEstructuradaCali(null, negocio.direccion);
        if (resOrig) {
            coordsOrigen = { lat: resOrig.lat, lon: resOrig.lon };
            negocio.lat = resOrig.lat;
            negocio.lng = resOrig.lon;
            persistirCoordenadasNegocio(negocio.id, resOrig.lat, resOrig.lon);
        }
    }

    let coordsDestino = estadoCliente.coordsNegocioCliente;
    if (!coordsDestino && direccionCliente) {
        const inputEl = document.getElementById("neg-cliente-direccion");
        const estructura = obtenerEstructuraDesdeInput(inputEl);
        const resDest = await geocodificarDireccionEstructuradaCali(estructura, direccionCliente);
        if (resDest) {
            coordsDestino = { lat: resDest.lat, lon: resDest.lon };
            estadoCliente.coordsNegocioCliente = coordsDestino;
        }
    }

    return { coordsOrigen, coordsDestino };
}

export async function actualizarResumenPedidoNegocio() {
    const neg = estadoCliente.negocioSeleccionado;
    if (!neg) return;

    const subtotalProductos = neg.catalogo.reduce(
        (acc, prod) => acc + prod.precio * (estadoCliente.carritoNegocio[prod.id] || 0),
        0
    );

    const logEl = document.getElementById("geo-log-negocio");
    const clienteDir = document.getElementById("neg-cliente-direccion")?.value.trim() || "";
    const claveEvaluacion = `${neg.id}|${clienteDir}|${estadoCliente.coordsNegocioCliente?.lat ?? ""},${estadoCliente.coordsNegocioCliente?.lon ?? ""}`;
    let distanciaKm = parseFloat(document.getElementById("neg-distancia-est")?.value || "5.0");

    if (clienteDir) {
        if (direccionEvaluadaCache === claveEvaluacion && distanciaNegocioCacheKm !== null) {
            distanciaKm = distanciaNegocioCacheKm;
        } else {
            const { coordsOrigen, coordsDestino } = await resolverCoordenadasTrayectoNegocio(neg, clienteDir);
            if (coordsOrigen && coordsDestino) {
                const kmReales = calcularDistanciaHaversineKm(coordsOrigen, coordsDestino);
                if (kmReales >= 0.3) {
                    distanciaKm = kmReales;
                    distanciaNegocioCacheKm = kmReales;
                    direccionEvaluadaCache = claveEvaluacion;
                    if (logEl) {
                        logEl.textContent = `🛰️ Distancia real calculada al comercio: ${distanciaKm} km`;
                        logEl.style.color = "var(--chlorophyll)";
                    }
                }
            }
        }
    }

    // Dentro de actualizarResumenPedidoNegocio():
    const liq = calcularLiquidacionTrayecto(distanciaKm, 0, {
        tipoContrato: "EXPRES",
        solicitadoPorNegocioAliado: false,
        nivelAliado: Number(neg.nivelAliado ?? 0)
    });
    const totalGeneral = subtotalProductos + liq.totalClienteCop;

    const elProd = document.getElementById("neg-resumen-productos");
    const elHon = document.getElementById("neg-resumen-honorario");
    const elTotal = document.getElementById("neg-resumen-total");
    if (elProd) elProd.textContent = `$${subtotalProductos.toLocaleString("es-CO")} COP`;
    if (elHon) elHon.textContent = `$${liq.honorarioMensajeroCop.toLocaleString("es-CO")} COP`;
    if (elTotal) elTotal.textContent = `$${totalGeneral.toLocaleString("es-CO")} COP`;
}

export async function capturarGpsNegocio() {
    const logEl = document.getElementById("geo-log-negocio");
    const inputEl = document.getElementById("neg-cliente-direccion");
    if (logEl) {
        logEl.textContent = "🛰️ Obteniendo coordenadas de entrega...";
        logEl.style.color = "var(--solar-amber)";
    }

    try {
        const coords = await obtenerCoordenadasGPS();
        estadoCliente.coordsNegocioCliente = { lat: coords.lat, lon: coords.lon };
        distanciaNegocioCacheKm = null;
        direccionEvaluadaCache = "";

        const direccionLegible = await geocodificarInversaGratis(coords.lat, coords.lon);
        const valorFinal = direccionLegible || `${coords.lat}, ${coords.lon}`;
        if (inputEl) {
            inputEl.value = valorFinal;
            sincronizarValorEnConstructor("neg-cliente-direccion", valorFinal);
        }

        if (logEl) {
            logEl.textContent = direccionLegible
                ? `🌿 Ubicación fijada: ${direccionLegible} (+/- ${coords.precision} m)`
                : `🌿 Coordenadas fijadas (+/- ${coords.precision} m)`;
            logEl.style.color = "var(--chlorophyll)";
        }

        await actualizarResumenPedidoNegocio();
    } catch {
        if (logEl) {
            logEl.textContent = "⚠️ No se pudo leer GPS. Escribe tu dirección.";
            logEl.style.color = "var(--danger-coral)";
        }
    }
}

export async function confirmarPedidoNegocioAliado(onPedidoCreadoCallback) {
    if (confirmandoComanda) return;
    const neg = estadoCliente.negocioSeleccionado;
    if (!neg) return;

    const clienteNombre = document.getElementById("neg-cliente-nombre")?.value.trim() || "";
    const clienteTel = limpiarTelefonoColombia(document.getElementById("neg-cliente-tel")?.value);
    const clienteDir = document.getElementById("neg-cliente-direccion")?.value.trim() || "";
    const notaComanda = document.getElementById("neg-nota-comanda")?.value.trim() || "";

    const itemsSeleccionados = neg.catalogo
        .filter((p) => (estadoCliente.carritoNegocio[p.id] || 0) > 0)
        .map((p) => ({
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

    if (!esCelularColombiaValido(clienteTel)) {
        alert("📱 Verifica tu número de WhatsApp: debe tener 10 dígitos y empezar en 3 (ej. 3001234567).");
        return;
    }

    confirmandoComanda = true;
    try {
        const { coordsOrigen, coordsDestino } = await resolverCoordenadasTrayectoNegocio(neg, clienteDir);
        let distanciaKm = parseFloat(document.getElementById("neg-distancia-est")?.value || "5.0");

        if (coordsOrigen && coordsDestino) {
            const kmReales = calcularDistanciaHaversineKm(coordsOrigen, coordsDestino);
            if (kmReales >= 0.3) distanciaKm = kmReales;
        }

        if (coordsDestino) {
            const inputDirEl = document.getElementById("neg-cliente-direccion");
            registrarCoordenadaVerificada({
                direccion: clienteDir,
                estructura: obtenerEstructuraDesdeInput(inputDirEl) || {},
                lat: coordsDestino.lat,
                lng: coordsDestino.lon,
                fuente: "PEDIDO_NEGOCIO_CONFIRMADO"
            });
        }

        const subtotalProductos = itemsSeleccionados.reduce((acc, i) => acc + i.subtotal, 0);
        // Dentro de confirmarPedidoNegocioAliado():
        const liq = calcularLiquidacionTrayecto(distanciaKm, 0, {
            tipoContrato: "EXPRES",
            solicitadoPorNegocioAliado: false,
            nivelAliado: Number(neg.nivelAliado ?? 0)
        });
        const totalGeneralCliente = subtotalProductos + liq.totalClienteCop;

        const idContrato = generarIdContratoPrefijo("ALI");
        const tokenCierre = generarTokenDeterminista(idContrato);
        const resumenComanda = itemsSeleccionados.map((i) => `${i.cantidad}x ${i.nombre}`).join(", ");
        const carneCliente = obtenerCarnePGPLocal();

        let payloadPedido = {
            id: idContrato,
            tokenCierre,
            origenTipo: "NEGOCIO_ALIADO",
            tipoContrato: "EXPRES",
            negocioId: neg.id,
            nivelAliado: Number(neg.nivelAliado ?? 0),
            negocioId: neg.id,
            emisorCodigoMcn: carneCliente?.codigo || neg.id,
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
            latOrigen: coordsOrigen ? coordsOrigen.lat : null,
            lngOrigen: coordsOrigen ? coordsOrigen.lon : null,
            coordsOrigen: coordsOrigen ? { lat: coordsOrigen.lat, lng: coordsOrigen.lon } : null,
            lat: coordsDestino ? coordsDestino.lat : null,
            lng: coordsDestino ? coordsDestino.lon : null,
            coordsDestino: coordsDestino ? { lat: coordsDestino.lat, lng: coordsDestino.lon } : null,
            ahorroEstimadoCop: liq.ahorroReal,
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
            estado: "POOL_DISPONIBLE",
            fechaCreacion: new Date().toISOString()
        };

        if (window.MacondoHandshakePedido?.firmarContratoPedidoMacondo) {
            try {
                payloadPedido = await window.MacondoHandshakePedido.firmarContratoPedidoMacondo(payloadPedido);
            } catch (err) {
                console.warn("⚠️ [HANDSHAKE_FIRMA_NEGOCIO]:", err);
            }
        } else if (carneCliente && window.MacondoIdentidad?.generarSelloPedidoCliente) {
            try {
                const selloPgp = await window.MacondoIdentidad.generarSelloPedidoCliente(payloadPedido);
                payloadPedido.handshakePgp = selloPgp;
                payloadPedido.hashContratoPgp = selloPgp.hash_contrato;
            } catch (err) {
                console.warn("⚠️ [PGP_FIRMA_NEGOCIO]:", err);
            }
        }

        await guardarPedidoEnPool(payloadPedido, true).catch((err) => {
            console.warn("⚠️ [NEGOCIOS_SYNC_POOL]: Pedido guardado localmente, fallo al publicar en Firebase:", err);
        });
        if (typeof onPedidoCreadoCallback === "function") onPedidoCreadoCallback();

        const elId = document.getElementById("neg-contrato-id");
        const elTexto = document.getElementById("neg-confirmacion-texto");
        const btnComercio = document.getElementById("btn-wa-comercio-comanda");
        const btnMensajero = document.getElementById("btn-wa-mensajero-aliado");

        if (elId) elId.textContent = idContrato;
        if (elTexto) {
            elTexto.textContent =
                `Comanda lista para ${neg.nombre} ($${subtotalProductos.toLocaleString("es-CO")} COP limpios para el local) ` +
                `+ Envío (${distanciaKm} km · $${liq.honorarioMensajeroCop.toLocaleString("es-CO")} honorarios mensajero + $500 red). ` +
                `Tu Llave de Recepción es ${tokenCierre}.`;
        }
        if (btnComercio) {
            btnComercio.href = construirUrlWhatsAppComercio(
                neg,
                payloadPedido,
                resumenComanda,
                notaComanda,
                subtotalProductos
            );
        }
        if (btnMensajero) {
            btnMensajero.href = construirUrlWhatsAppMensajero(payloadPedido);
        }

        const panelConf = document.getElementById("panel-confirmacion-negocio");
        if (panelConf) {
            panelConf.style.display = "block";
            panelConf.scrollIntoView({ behavior: "smooth" });
        }
    } finally {
        confirmandoComanda = false;
    }
}
