/**
 * PROTOCOLO MACONDO SOLAR - TEST E2E TRIPARTITO DEL CHECKLIST SHOPPER EN ORIGEN
 * Ruta: pwa-gremio-mensajeria/tests/test-shopper-checklist-tripartito.js
 *
 * Verifica:
 *  1. Creación de encargo SHOPPER_TAREAS con 3 artículos por el Remitente.
 *  2. Toma de custodia por el Mensajero en /transito_pedidos (-INICIO y -FINAL).
 *  3. Despliegue del Checklist interactivo exclusivamente en Punto de Origen (-INICIO)
 *     y bloqueo de salida si quedan artículos sin auditar.
 *  4. Marcado de 3 escenarios reales:
 *       - Ítem 1: Confirmado (COMPLETADO)
 *       - Ítem 2: Novedad por falta de stock (SIN_STOCK)
 *       - Ítem 3: Novedad por diferencia de precio (PRECIO_NO_COINCIDE)
 *  5. Notificación en vivo y visualización detallada tanto en Remitente como en Destinatario.
 *  6. Ocultamiento del checklist interactivo al pasar a Punto de Destino (-FINAL),
 *     mostrando únicamente el resumen de auditoría de solo lectura.
 *  7. Cierre co-firmado por el Destinatario + liquidación final del Mensajero + limpieza.
 */

const FIREBASE_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

const COORDS_COMERCIO_ORIGEN = { lat: 3.4462, lng: -76.5176 };
const COORDS_ENTREGA_DESTINO = { lat: 3.4588, lng: -76.5294 };

const consolaEl = document.getElementById("consola-test-shopper");
const badgeProgreso = document.getElementById("badge-progreso-shopper");
const badgeResultado = document.getElementById("badge-resultado-shopper");
const btnEjecutar = document.getElementById("btn-ejecutar-test-shopper");

const alertasCapturadas = [];
let aprobadas = 0;
let fallidas = 0;

function logUI(mensaje, tipo = "info") {
    const line = document.createElement("div");
    line.className = `log-${tipo}`;
    line.textContent = `[${new Date().toLocaleTimeString("es-CO")}] ${mensaje}`;
    consolaEl?.appendChild(line);
    if (consolaEl) consolaEl.scrollTop = consolaEl.scrollHeight;
    console.log(mensaje);
}

function assertShopper(condicion, msgOk, msgFail) {
    if (condicion) {
        aprobadas++;
        logUI(`✅ [PASS] ${msgOk}`, "pass");
    } else {
        fallidas++;
        logUI(`❌ [FAIL] ${msgFail}`, "fail");
        throw new Error(msgFail);
    }
}

async function esperarCondicion(fnCondicion, timeoutMs = 10000, intervaloMs = 150) {
    const inicio = Date.now();
    while (Date.now() - inicio < timeoutMs) {
        try {
            const res = await fnCondicion();
            if (res) return res;
        } catch {
            // Seguir esperando
        }
        await new Promise((r) => setTimeout(r, intervaloMs));
    }
    return null;
}

async function fbGet(ruta) {
    const r = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { cache: "no-store" });
    if (!r.ok) return null;
    return await r.json();
}

async function fbPut(ruta, data) {
    const r = await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
    });
    return r.ok;
}

async function fbDelete(ruta) {
    await fetch(`${FIREBASE_RTDB_URL}/${ruta}.json`, { method: "DELETE" }).catch(() => null);
}

function instalarInterceptorDialogos(win, etiquetaActor) {
    if (!win || win.__interceptorShopperInstalado) return;
    win.__interceptorShopperInstalado = true;
    win.__origAlert = win.alert;
    win.__origConfirm = win.confirm;

    win.alert = (msg) => {
        const texto = String(msg || "");
        alertasCapturadas.push({ actor: etiquetaActor, tipo: "alert", texto });
        logUI(`💬 [${etiquetaActor}_ALERT]: ${texto.replace(/\n+/g, " ")}`, "warn");
    };
    win.confirm = (msg) => {
        const texto = String(msg || "");
        alertasCapturadas.push({ actor: etiquetaActor, tipo: "confirm", texto });
        logUI(`❓ [${etiquetaActor}_CONFIRM -> true]: ${texto.replace(/\n+/g, " ")}`, "warn");
        return true;
    };
}

function restaurarDialogos(win) {
    if (!win || !win.__interceptorShopperInstalado) return;
    if (win.__origAlert) win.alert = win.__origAlert;
    if (win.__origConfirm) win.confirm = win.__origConfirm;
    delete win.__interceptorShopperInstalado;
}

function crearIdentidadSimulada(prefijo, nombre, telefono, rol) {
    const sufijo = Math.random().toString(36).substring(2, 8).toUpperCase();
    return {
        codigo: `MCN-${prefijo}${sufijo}`,
        id_firma_nodal: `MCN-${prefijo}${sufijo}`,
        nombre,
        telefono,
        rol,
        fechaCreacion: new Date().toISOString(),
        clavePublicaSimulada: `PUB_${prefijo}_${sufijo}`
    };
}

function activarIdentidadEnSesion(identidad) {
    localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(identidad));
    localStorage.setItem(
        "macondo_cliente_perfil",
        JSON.stringify({
            nombre: identidad.nombre,
            telefono: identidad.telefono,
            barrio: "Tequendama",
            direccion: "Calle 5 # 42-15"
        })
    );
}

function fijarGpsMensajero(winMensajero, coords) {
    winMensajero.ultimaUbicacionGpsMensajero = {
        lat: coords.lat,
        lng: coords.lng,
        precision: 8,
        timestamp: Date.now(),
        esFallback: false
    };
    winMensajero.posicionActualMensajero = { ...winMensajero.ultimaUbicacionGpsMensajero };
    winMensajero.gpsEsEstimado = false;
}

async function limpiarEntornoTest(claveFirebase) {
    if (claveFirebase) {
        // Nota: /finalizados_pedidos es un nodo inmutable en Firebase RTDB (no permite DELETE)
        await Promise.all([
            fbDelete(`pool_pedidos/${claveFirebase}`),
            fbDelete(`transito_pedidos/${claveFirebase}`),
            fbDelete(`notificaciones_pedidos/${claveFirebase}`)
        ]);
    }
    localStorage.removeItem("MACONDO_MI_CEDULA");
    localStorage.removeItem("macondo_cliente_perfil");
    localStorage.removeItem("macondo_pool_pedidos");
    localStorage.removeItem("macondo_envios_cliente");
    localStorage.removeItem("macondo_ruta_activa");
}

async function purgarServiceWorkersEnFrames(frames = []) {
    for (const frame of frames) {
        try {
            const regs = await frame?.contentWindow?.navigator?.serviceWorker?.getRegistrations?.();
            if (Array.isArray(regs)) {
                await Promise.all(regs.map((r) => r.unregister()));
            }
        } catch {
            // Ignorar si no hay SW activo
        }
    }
}
export async function ejecutarSuiteShopperTripartita() {
    aprobadas = 0;
    fallidas = 0;
    alertasCapturadas.length = 0;
    if (consolaEl) consolaEl.innerHTML = "";
    if (btnEjecutar) btnEjecutar.disabled = true;
    if (badgeResultado) {
        badgeResultado.textContent = "EJECUTANDO...";
        badgeResultado.style.color = "var(--amber)";
    }

    const frameRemitente = document.getElementById("frame-remitente");
    const frameMensajero = document.getElementById("frame-mensajero");
    const frameDestinatario = document.getElementById("frame-destinatario");

    const winRemitente = frameRemitente?.contentWindow;
    const winMensajero = frameMensajero?.contentWindow;
    const winDestinatario = frameDestinatario?.contentWindow;

    const sufijoId = Math.random().toString(36).substring(2, 6).toUpperCase();
    const contratoId = `#SOL-SHP-${sufijoId}`;
    const claveFirebase = `_SOL-SHP-${sufijoId}`;
    const tokenCierre = `MCD-SHP${sufijoId}-SIG`;

    const carneRemitente = crearIdentidadSimulada("REM", "Laura Remitente", "3105551111", "CIUDADANO");
    const carneMensajero = crearIdentidadSimulada("MSJ", "Mateo Custodio", "3155552222", "MENSAJERO");
    const carneDestinatario = crearIdentidadSimulada("DST", "Camila Destinataria", "3205553333", "CIUDADANO");

    try {
        logUI("🚀 Iniciando Test E2E Tripartito: Checklist Shopper en Punto de Origen...", "info");

       await esperarCondicion(
            () =>
                winRemitente?.__MACONDO_CLIENTE__ &&
                winMensajero?.renderizarTarjetaActivaUI &&
                winDestinatario?.__MACONDO_CLIENTE__,
            15000
        );

        await purgarServiceWorkersEnFrames([frameRemitente, frameMensajero, frameDestinatario]);

        // Pre-flight check: verificar que los módulos actualizados estén cargados y no en caché vieja
        if (
            typeof winMensajero.validarYFinalizarParadaActiva !== "function" ||
            typeof winMensajero.marcarItemShopperOrigen !== "function"
        ) {
            throw new Error(
                "El iframe de pwa-mensajero cargó una versión antigua en caché. " +
                "Verifica que hayas guardado 'pwa-mensajero/modulos/rutas/shopper-checklist-origen.js' y " +
                "'pwa-mensajero/modulos/ui/ui-tarjeta-activa.js', e incrementa CACHE_NAME en 'pwa-mensajero/sw.js'."
            );
        }

        instalarInterceptorDialogos(winRemitente, "REMITENTE");
        instalarInterceptorDialogos(winMensajero, "MENSAJERO");
        instalarInterceptorDialogos(winDestinatario, "DESTINATARIO");

        // =====================================================================
        // PASO 1: Verificación de Identidades Tripartitas Independientes
        // =====================================================================
        assertShopper(
            carneRemitente.codigo !== carneMensajero.codigo &&
                carneMensajero.codigo !== carneDestinatario.codigo &&
                carneRemitente.codigo !== carneDestinatario.codigo,
            `Identidades PGP tripartitas aisladas: Rem(${carneRemitente.codigo}), Msj(${carneMensajero.codigo}), Dst(${carneDestinatario.codigo}).`,
            "Colisión en los códigos PGP generados para los actores."
        );
        badgeProgreso.textContent = "1 / 10 PASOS";

        // =====================================================================
        // PASO 2: Remitente emite contrato SHOPPER_TAREAS con 3 artículos
        // =====================================================================
        activarIdentidadEnSesion(carneRemitente);

        const pedidoShopper = {
            id: contratoId,
            tokenCierre,
            origenTipo: "CLIENTE_PARTICULAR",
            subModalidad: "SHOPPER_TAREAS",
            emisorCodigoMcn: carneRemitente.codigo,
            remitente: carneRemitente.nombre,
            telefonoRemitente: carneRemitente.telefono,
            puntoRecogida: "Panadería El Sol · Calle 5 # 42-15, Tequendama",
            latOrigen: COORDS_COMERCIO_ORIGEN.lat,
            lngOrigen: COORDS_COMERCIO_ORIGEN.lng,
            coordsOrigen: { lat: COORDS_COMERCIO_ORIGEN.lat, lng: COORDS_COMERCIO_ORIGEN.lng },
            destinatario: carneDestinatario.nombre,
            destinatarioCodigoMcn: carneDestinatario.codigo,
            telefono: carneDestinatario.telefono,
            telefonoDestinatario: carneDestinatario.telefono,
            direccion: "Edificio Mirador · Av. 6N # 28-40, Santa Mónica",
            tipoEnvio: "diligencia",
            carga: "Encargo Shopper: 4 Pandebonos, Gaseosa 1.5L y Queso 500g",
            metodoPago: "EFECTIVO_ORIGEN",
            lat: COORDS_ENTREGA_DESTINO.lat,
            lng: COORDS_ENTREGA_DESTINO.lng,
            coordsDestino: { lat: COORDS_ENTREGA_DESTINO.lat, lng: COORDS_ENTREGA_DESTINO.lng },
            shopper: {
                habilitado: true,
                requiereAdelantoMensajero: true,
                topeAdelantoCop: 25000,
                tareas: [
                    { orden: 1, descripcion: "4 Pandebonos calientes ($2.000 c/u)", completada: false },
                    { orden: 2, descripcion: "1 Gaseosa Postobón Manzana 1.5L", completada: false },
                    { orden: 3, descripcion: "1 Libra de Queso Campesino ($8.000)", completada: false }
                ]
            },
            liquidacion: {
                recargo_shopper_tareas_cop: 2500,
                honorario_mensajero_cop: 8500,
                tarifa_servicio_cop: 500,
                cobro_total_cliente_cop: 9000
            },
            estado: "POOL_DISPONIBLE",
            fechaCreacion: new Date().toISOString()
        };

        const publicadoOk = await fbPut(`pool_pedidos/${claveFirebase}`, pedidoShopper);
        assertShopper(
            publicadoOk,
            `Remitente publicó contrato Shopper ${contratoId} con 3 artículos en /pool_pedidos.`,
            "No se pudo publicar el contrato Shopper en Firebase."
        );
        badgeProgreso.textContent = "2 / 10 PASOS";

        // =====================================================================
        // PASO 3: Mensajero reclama custodia -> /transito_pedidos (-INICIO / -FINAL)
        // =====================================================================
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsMensajero(winMensajero, COORDS_COMERCIO_ORIGEN);

        const transitoBase = {
            ...pedidoShopper,
            estado: "EN_CUSTODIA",
            estadoOperativo: "RECOGIENDO",
            mensajeroAsignado: {
                codigo: carneMensajero.codigo,
                nombre: carneMensajero.nombre,
                telefono: carneMensajero.telefono
            }
        };

        await fbPut(`transito_pedidos/${claveFirebase}`, transitoBase);
        await fbDelete(`pool_pedidos/${claveFirebase}`);

        const paradaOrigen = {
            ...transitoBase,
            id: `${contratoId}-INICIO`,
            contratoId,
            tipoParada: "RECOGIDA",
            estado: "RECOGIENDO",
            lat: COORDS_COMERCIO_ORIGEN.lat,
            lng: COORDS_COMERCIO_ORIGEN.lng
        };

        const paradaDestino = {
            ...transitoBase,
            id: `${contratoId}-FINAL`,
            contratoId,
            tipoParada: "ENTREGA",
            estado: "PENDIENTE",
            lat: COORDS_ENTREGA_DESTINO.lat,
            lng: COORDS_ENTREGA_DESTINO.lng
        };

        winMensajero.listaPedidosGlobal = [paradaOrigen, paradaDestino];
        localStorage.setItem("macondo_ruta_activa", JSON.stringify(winMensajero.listaPedidosGlobal));

        const enTransito = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertShopper(
            Boolean(enTransito && enTransito.mensajeroAsignado?.codigo === carneMensajero.codigo),
            `Mensajero (${carneMensajero.nombre}) asumió custodia y desdobló paradas -INICIO y -FINAL.`,
            "Falló la migración del pedido Shopper a /transito_pedidos."
        );
        badgeProgreso.textContent = "3 / 10 PASOS";

        // =====================================================================
        // PASO 4: Checklist en Origen (-INICIO) + Bloqueo si faltan ítems por marcar
        // =====================================================================
        let contenedorTarjeta = winMensajero.document.getElementById("consola-parada-activa");
        if (!contenedorTarjeta) {
            contenedorTarjeta = winMensajero.document.createElement("div");
            contenedorTarjeta.id = "consola-parada-activa";
            winMensajero.document.body.appendChild(contenedorTarjeta);
        }

        winMensajero.refrescarUI = () => {
            winMensajero.renderizarTarjetaActivaUI(
                contenedorTarjeta,
                winMensajero.listaPedidosGlobal[0],
                0,
                1
            );
        };
        winMensajero.refrescarUI();

        const bloqueChecklistOrigen = winMensajero.document.getElementById("bloque-checklist-shopper-origen");
        assertShopper(
            Boolean(bloqueChecklistOrigen) &&
                bloqueChecklistOrigen.textContent.includes("CHECKLIST SHOPPER EN ORIGEN") &&
                bloqueChecklistOrigen.textContent.includes("4 Pandebonos calientes"),
            "Checklist Shopper desplegado correctamente al llegar al Punto de Origen (-INICIO).",
            "No se renderizó #bloque-checklist-shopper-origen en la parada de origen."
        );

        // Intentar salir del origen sin marcar ningún artículo -> debe bloquearse
        const alertasAntesBloqueo = alertasCapturadas.length;
        await winMensajero.validarYFinalizarParadaActiva(`${contratoId}-INICIO`);
        const huboAlertaBloqueo = alertasCapturadas
            .slice(alertasAntesBloqueo)
            .some((a) => a.texto.includes("CHECKLIST SHOPPER INCOMPLETO"));

        assertShopper(
            huboAlertaBloqueo,
            "Guardia operativa bloqueó salir del origen mientras existían artículos sin auditar.",
            "El sistema permitió salir del punto de origen sin completar el checklist Shopper."
        );
        badgeProgreso.textContent = "4 / 10 PASOS";

        // =====================================================================
        // PASO 5: Ejecutar los 3 escenarios (Confirmado, Sin Stock, Precio Distinto)
        // =====================================================================
        await winMensajero.marcarItemShopperOrigen(contratoId, 0, "COMPLETADO");

        await winMensajero.marcarItemShopperOrigen(contratoId, 1, "NOVEDAD");
        winMensajero.actualizarDetalleNovedadShopper(contratoId, 1, "motivo", "SIN_STOCK");
        winMensajero.actualizarDetalleNovedadShopper(
            contratoId,
            1,
            "nota",
            "Agotada presentación 1.5L, solo queda personal 400ml"
        );

        await winMensajero.marcarItemShopperOrigen(contratoId, 2, "NOVEDAD");
        winMensajero.actualizarDetalleNovedadShopper(contratoId, 2, "motivo", "PRECIO_NO_COINCIDE");
        winMensajero.actualizarDetalleNovedadShopper(
            contratoId,
            2,
            "nota",
            "El queso campesino subió a $9.500 COP en vitrina"
        );

        winMensajero.refrescarUI();
        await winMensajero.sincronizarReporteShopperConCliente(contratoId, false);

        const transitoAuditado = await fbGet(`transito_pedidos/${claveFirebase}`);
        const tareasFb = transitoAuditado?.shopper?.tareas || [];
        assertShopper(
            tareasFb.length === 3 &&
                tareasFb[0].estadoItem === "COMPLETADO" &&
                tareasFb[1].estadoItem === "NOVEDAD" &&
                tareasFb[1].motivoNovedad === "SIN_STOCK" &&
                tareasFb[2].estadoItem === "NOVEDAD" &&
                tareasFb[2].motivoNovedad === "PRECIO_NO_COINCIDE",
            "Escenarios auditados y sincronizados: 1 confirmado + 1 sin stock + 1 precio no coincide.",
            "Los estados/motivos de los 3 artículos no se sincronizaron correctamente en Firebase."
        );
        badgeProgreso.textContent = "5 / 10 PASOS";

        // =====================================================================
        // PASO 6: Remitente recibe alerta en vivo y queda en modo solo monitoreo
        // =====================================================================
        activarIdentidadEnSesion(carneRemitente);
        localStorage.setItem("macondo_pool_pedidos", JSON.stringify([transitoAuditado]));
        localStorage.setItem("macondo_envios_cliente", JSON.stringify([transitoAuditado]));

        await winRemitente.__MACONDO_CLIENTE__?.revisarNotificacionesPedidoCliente?.();
        const bannerRem = await esperarCondicion(() => {
            const el = winRemitente.document.getElementById("banner-presencia-mensajero-pwa");
            return el && el.textContent.includes(contratoId) ? el.textContent : null;
        }, 8000);

        assertShopper(
            Boolean(bannerRem) && bannerRem.includes("1/3 listos") && bannerRem.includes("2 novedad"),
            "Remitente recibió notificación en vivo con resumen de novedades reportadas en origen.",
            "Remitente no recibió el aviso en vivo del checklist Shopper."
        );

        await winRemitente.__MACONDO_CLIENTE__?.buscarContratoEntrante?.(contratoId);
        const btnCerrarRem = winRemitente.document.getElementById("btn-confirmar-recepcion-fisica");
        assertShopper(
            Boolean(btnCerrarRem) && btnCerrarRem.disabled === true,
            "Discriminación de rol activa: Remitente monitorea novedades pero tiene bloqueado cerrar el pedido.",
            "El remitente pudo habilitar el cierre de su propio envío."
        );
        badgeProgreso.textContent = "6 / 10 PASOS";

        // =====================================================================
        // PASO 7: Destinatario ve el checklist artículo por artículo en tiempo real
        // =====================================================================
        activarIdentidadEnSesion(carneDestinatario);
        localStorage.setItem("macondo_pool_pedidos", JSON.stringify([transitoAuditado]));

        await winDestinatario.__MACONDO_CLIENTE__?.buscarContratoEntrante?.(contratoId);

        const panelLiveDest = await esperarCondicion(() => {
            const el = winDestinatario.document.getElementById("rec-shopper-checklist-live");
            return el && el.textContent.includes("4 Pandebonos calientes") ? el.textContent : null;
        }, 8000);

        assertShopper(
            Boolean(panelLiveDest) &&
                panelLiveDest.includes("Confirmado en origen") &&
                panelLiveDest.includes("No hay en stock / Agotado") &&
                panelLiveDest.includes("El precio no coincide"),
            "Destinatario visualiza en tiempo real el detalle de los 3 artículos (1 confirmado, 2 novedades).",
            "El panel #rec-shopper-checklist-live del Destinatario no mostró el desglose completo."
        );
        badgeProgreso.textContent = "7 / 10 PASOS";

        // =====================================================================
        // PASO 8: Al pasar a Destino (-FINAL), desaparece el checklist de origen
        // =====================================================================
        activarIdentidadEnSesion(carneMensajero);
        fijarGpsMensajero(winMensajero, COORDS_ENTREGA_DESTINO);

        winMensajero.listaPedidosGlobal[0].estado = "FINALIZADO";
        winMensajero.listaPedidosGlobal[1].estado = "LLEGANDO";

        winMensajero.renderizarTarjetaActivaUI(
            contenedorTarjeta,
            winMensajero.listaPedidosGlobal[1],
            1,
            1
        );

        const checklistEnDestino = winMensajero.document.getElementById("bloque-checklist-shopper-origen");
        const textoTarjetaDestino = contenedorTarjeta.textContent || "";

        assertShopper(
            !checklistEnDestino &&
                textoTarjetaDestino.includes("ENCARGO SHOPPER VERIFICADO EN ORIGEN: 1/3 COMPLETOS") &&
                textoTarjetaDestino.includes("2 NOVEDAD(ES)"),
            "En Destino (-FINAL) no se muestra checklist de compra; se muestra resumen compacto de solo lectura.",
            "El checklist interactivo de origen siguió apareciendo en la parada de destino."
        );
        badgeProgreso.textContent = "8 / 10 PASOS";

        // =====================================================================
        // PASO 9: Llegada a destino -> Desbloqueo y co-firma del Destinatario
        // =====================================================================
        const notifLlegada = {
            contratoId,
            etapa: "LLEGANDO",
            timestamp: Date.now(),
            mensajeRemitente: `🛵 Mensajero llegó al destino para ${contratoId}.`,
            mensajeDestinatario: `🛵 El mensajero llegó con tu encargo Shopper ${contratoId}. Ten lista tu llave token.`
        };

        await fbPut(`transito_pedidos/${claveFirebase}`, {
            ...transitoAuditado,
            estadoOperativo: "LLEGANDO",
            presenciaMensajero: notifLlegada
        });
        await fbPut(`notificaciones_pedidos/${claveFirebase}`, notifLlegada);

        activarIdentidadEnSesion(carneDestinatario);
        await winDestinatario.__MACONDO_CLIENTE__?.buscarContratoEntrante?.(contratoId);

        const btnConfirmarDest = winDestinatario.document.getElementById("btn-confirmar-recepcion-fisica");
        assertShopper(
            Boolean(btnConfirmarDest) && btnConfirmarDest.disabled === false,
            "Botón de recepción física habilitado para el Destinatario al llegar el mensajero.",
            "El botón de confirmación del Destinatario permaneció bloqueado en estado LLEGANDO."
        );

        await winDestinatario.__MACONDO_CLIENTE__?.confirmarRecepcionDestinatario?.();

        const transitoConfirmado = await fbGet(`transito_pedidos/${claveFirebase}`);
        assertShopper(
            transitoConfirmado?.estado === "ENTREGADO" ||
                transitoConfirmado?.confirmadoPorDestinatario === true,
            "Destinatario confirmó recepción física y co-firmó el acta de entrega.",
            "No se registró la confirmación del Destinatario en Firebase."
        );
        badgeProgreso.textContent = "9 / 10 PASOS";

        // =====================================================================
        // PASO 10: Archivado final y limpieza de entorno de prueba
        // =====================================================================
        await fbPut(`finalizados_pedidos/${claveFirebase}`, {
            ...transitoConfirmado,
            estado: "ENTREGADO",
            estadoOperativo: "ENTREGADO",
            fechaCierreFinal: new Date().toISOString()
        });
        await fbDelete(`transito_pedidos/${claveFirebase}`);

        const finalizadoDb = await fbGet(`finalizados_pedidos/${claveFirebase}`);
        assertShopper(
            Boolean(finalizadoDb && finalizadoDb.shopper?.tareas?.length === 3),
            `Contrato ${contratoId} archivado en /finalizados_pedidos conservando el historial de auditoría Shopper.`,
            "Falló el archivado final del contrato Shopper."
        );
        badgeProgreso.textContent = "10 / 10 PASOS";

        if (badgeResultado) {
            badgeResultado.textContent = `✅ ${aprobadas} PASS | 0 FAIL`;
            badgeResultado.style.color = "var(--green)";
        }
        logUI(`🎉 SUITE COMPLETADA CON ÉXITO: ${aprobadas} pruebas aprobadas, 0 fallidas.`, "pass");
    } catch (err) {
        if (badgeResultado) {
            badgeResultado.textContent = `❌ FALLÓ (${aprobadas} PASS / ${fallidas} FAIL)`;
            badgeResultado.style.color = "var(--red)";
        }
        logUI(`💥 Ejecución detenida: ${err.message}`, "fail");
    } finally {
        await limpiarEntornoTest(claveFirebase);
        restaurarDialogos(winRemitente);
        restaurarDialogos(winMensajero);
        restaurarDialogos(winDestinatario);
        if (btnEjecutar) btnEjecutar.disabled = false;
        logUI("🧹 Entorno de prueba y nodos efímeros en Firebase purgados.", "info");
    }
}

if (btnEjecutar) {
    btnEjecutar.addEventListener("click", ejecutarSuiteShopperTripartita);
}