/**
 * PROTOCOLO MACONDO - SINCRONIZACIÓN DE POOL, TRÁNSITO, CUSTODIA Y CIERRE EN FIREBASE
 * Ubicación: pwa-mensajero/modulos/persistencia/pool-transito-sync.js
 */

import {
    sanitizarClaveFirebase,
    leerColeccionFirebase,
    leerRegistroFirebase,
    guardarRegistroFirebase,
    actualizarRegistroFirebase,
    eliminarRegistroFirebase
} from "../firebase-pool-config.js";
import {
    escaparAtributoHTML,
    normalizarIdContratoBase,
    buscarContratoEnDiccionario,
    obtenerIdentidadCustodioActivo,
    normalizarContratoMacondo,
    convertirContratoAParadasRuta
} from "./contrato-normalizador.js";
import {
    guardarRutaZonificada,
    obtenerParadasGuardadas,
    capturarCoordenadasGPS
} from "./ruta-local-store.js";

const NODO_POOL = "pool_pedidos";
const NODO_TRANSITO = "transito_pedidos";
const NODO_FINALIZADOS = "finalizados_pedidos";
const NODO_NOTIFICACIONES_PEDIDOS = "notificaciones_pedidos";

const CLAVE_POOL_LOCAL = "MACONDO_POOL";
const CLAVE_TRANSITO_LOCAL = "MACONDO_TRANSITO_LOCAL";
const CLAVE_FINALIZADOS_LOCAL = "MACONDO_FINALIZADOS_LOCAL";

const RADIO_GEOCERCA_METROS = 80;
const liquidacionesEnCurso = new Set();

function calcularDistanciaMetrosHaversine(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function extraerCoordenadasParadaNormalizadas(parada, etapaUpper = "") {
    if (!parada || typeof parada !== "object") return null;

    const esRecogida =
        etapaUpper === "RECOGIENDO" ||
        String(parada.tipoParada || "").toUpperCase() === "RECOGIDA";

    const origenObj = parada.coordsOrigen || parada.origenCoords || null;
    const destinoObj = parada.coordsDestino || parada.destinoCoords || null;

    const candidatos = esRecogida
        ? [
              { lat: parada.latOrigen, lng: parada.lngOrigen ?? parada.lonOrigen },
              { lat: origenObj?.lat, lng: origenObj?.lng ?? origenObj?.lon },
              { lat: parada.lat, lng: parada.lng ?? parada.lon }
          ]
        : [
              { lat: parada.latDestino, lng: parada.lngDestino ?? parada.lonDestino },
              { lat: destinoObj?.lat, lng: destinoObj?.lng ?? destinoObj?.lon },
              { lat: parada.lat, lng: parada.lng ?? parada.lon }
          ];

    for (const c of candidatos) {
        const lat = Number(c.lat);
        const lng = Number(c.lng);
        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1
        ) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6))
            };
        }
    }
    return null;
}

async function obtenerGpsMensajeroActual(opciones = {}) {
    const { rechazarFallback = false } = opciones;
    const fuentesMemoria = [window.ultimaUbicacionGpsMensajero, window.posicionActualMensajero];

    for (const pos of fuentesMemoria) {
        if (!pos) continue;
        const esEstimado = Boolean(pos.esFallback || pos.esEstimado || window.gpsEsEstimado === true);
        if (rechazarFallback && esEstimado) continue;

        const lat = Number(pos.lat);
        const lng = Number(pos.lng ?? pos.lon);
        const antiguedadMs = pos.timestamp ? Date.now() - Number(pos.timestamp) : 0;

        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1 &&
            (!rechazarFallback || antiguedadMs < 30000)
        ) {
            return {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                accuracy: Number(pos.accuracy || 15),
                fuente: esEstimado ? "MAPA_FALLBACK" : "MAPA_LIVE"
            };
        }
    }

    const raw = await capturarCoordenadasGPS().catch(() => null);
    if (raw) {
        const esEstimadoRaw = Boolean(raw.esFallback || raw.esEstimado);
        if (rechazarFallback && esEstimadoRaw) return null;

        const lat = Number(raw.lat);
        const lng = Number(raw.lng ?? raw.lon);
        if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) > 0.1 &&
            Math.abs(lng) > 0.1
        ) {
            const lectura = {
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                accuracy: Number(raw.accuracy || 20),
                timestamp: Date.now(),
                fuente: "SENSOR_GPS"
            };
            window.ultimaUbicacionGpsMensajero = lectura;
            window.posicionActualMensajero = lectura;
            return lectura;
        }
    }
    return null;
}

function registrarIngresoEnLibroContable(contratoFinalizado) {
    if (typeof window.registrarMovimientoContable !== "function") return;
    const liq = contratoFinalizado.liquidacion || {};
    const tarifaTotal = Number(liq.cobro_total_cliente_cop ?? liq.honorario_mensajero_cop ?? 0);
    const aporteRed = Number(liq.tarifa_servicio_cop ?? 0);
    const neto = Number(liq.honorario_mensajero_cop ?? Math.max(0, tarifaTotal - aporteRed));

    window.registrarMovimientoContable({
        id: contratoFinalizado.id,
        tipo: "PAGO",
        concepto: `Entrega ${contratoFinalizado.destinatario} (${contratoFinalizado.direccion})`,
        tarifa: tarifaTotal,
        rodamiento: 0,
        mutual: aporteRed,
        neto
    });
}

async function archivarContratoFinalizadoIdempotente(claveFirebase, contratoFinalizado) {
    try {
        await guardarRegistroFirebase(NODO_FINALIZADOS, claveFirebase, contratoFinalizado);
    } catch (errPut) {
        const yaArchivado = await leerRegistroFirebase(NODO_FINALIZADOS, claveFirebase).catch(() => null);
        if (!yaArchivado) {
            throw errPut;
        }
    }
    await eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase);
}

function actualizarBadgesEstadoPool(enVivo, totalDisponibles) {
    const badgeRed = document.getElementById("badge-pool-estado-red");
    const badgeContador = document.getElementById("badge-pool-contador");
    const badgeSync = document.getElementById("badge-pool-ultima-sync");

    if (badgeRed) {
        badgeRed.textContent = enVivo ? "[NODO_POOL: FIREBASE_LIVE]" : "[NODO_POOL: CACHÉ_OFFLINE]";
        badgeRed.style.color = enVivo ? "var(--crypto-secure, #00ff66)" : "var(--amber-alert, #ffaa00)";
    }
    if (badgeContador) {
        badgeContador.textContent = `${totalDisponibles} DISPONIBLE${totalDisponibles === 1 ? "" : "S"}`;
    }
    if (badgeSync) {
        const hora = new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        badgeSync.textContent = `Última sincronización: ${hora} (${enVivo ? "Nube" : "Local"})`;
    }
}

/**
 * Garantiza que cualquier variante de ID ("SOL-KHF335", "#SOL-KHF335", "_SOL-KHF335")
 * se normalice al formato canónico "#SOL-KHF335" antes de sanitizar -> "_SOL-KHF335".
 */
function obtenerClaveContratoFirebase(idCrudo) {
    const limpio = String(idCrudo || "")
        .trim()
        .replace(/-(INICIO|FINAL|REC|ENT)$/i, "")
        .replace(/^[#_]+/, "")
        .toUpperCase();
    return limpio ? sanitizarClaveFirebase(`#${limpio}`) : "";
}

/**
 * Valida cercanía real (<= 80 m) mediante Haversine y notifica vía Firebase PWA
 * al remitente y destinatario cuando el mensajero marca RECOGIENDO o LLEGANDO.
 */
export async function validarGeocercaYNotificarPresencia(parada, nuevaEtapa) {
    const etapaUpper = String(nuevaEtapa || "").toUpperCase();
    if (!["RECOGIENDO", "LLEGANDO"].includes(etapaUpper)) return { ok: true };

    const idBase = parada?.contratoId || parada?.ssc || parada?.id || "";
    const claveContrato = obtenerClaveContratoFirebase(idBase);
    if (!claveContrato) return { ok: false, motivo: "SIN_ID_CONTRATO" };

    const idLegible = `#${claveContrato.replace(/^_+/, "")}`;
    const coordsObjetivo = extraerCoordenadasParadaNormalizadas(parada, etapaUpper);
    const gpsActual = await obtenerGpsMensajeroActual({ rechazarFallback: true });

    let distanciaMetros = null;
    let overrideGpsManual = false;
    let motivoOverride = null;

    if (coordsObjetivo && gpsActual) {
        distanciaMetros = Math.round(
            calcularDistanciaMetrosHaversine(
                gpsActual.lat,
                gpsActual.lng,
                coordsObjetivo.lat,
                coordsObjetivo.lng
            )
        );

        if (distanciaMetros > RADIO_GEOCERCA_METROS) {
            const nombrePunto = etapaUpper === "RECOGIENDO" ? "punto de recogida" : "punto de entrega";
            const msgBloqueo =
                `⛔ RESTRICCIÓN DE PROXIMIDAD (${distanciaMetros} m)\n\n` +
                `Debes estar a máximo ${RADIO_GEOCERCA_METROS} metros del ${nombrePunto} para marcar [${etapaUpper}].\n` +
                `Distancia actual detectada: ${distanciaMetros} m.`;

            window.notificarMensajeroUI?.(`⛔ ${etapaUpper} bloqueada (${distanciaMetros} m > ${RADIO_GEOCERCA_METROS} m)`, "error");
            alert(msgBloqueo);
            return {
                ok: false,
                motivo: "FUERA_DE_RANGO",
                distanciaMetros,
                radioPermitido: RADIO_GEOCERCA_METROS
            };
        }
    } else {
        const causa = !gpsActual
            ? "No se detectó señal GPS satelital activa (modo escritorio o sensor sin fijación)."
            : "La parada no tiene coordenadas geográficas verificadas.";

        const justificacion = prompt(
            `📡 RESTRICCIÓN DE GEOCERCA GPS (${etapaUpper} - máx. ${RADIO_GEOCERCA_METROS} m):\n\n` +
                `${causa}\n\n` +
                `Si ya estás físicamente en el sitio, escribe el motivo de campo (mín. 8 caracteres) para auditar el avance o pulsa Cancelar:`
        );

        if (!justificacion || justificacion.trim().length < 8) {
            window.notificarMensajeroUI?.(`⛔ ${etapaUpper} cancelada: validación de proximidad requerida.`, "error");
            return {
                ok: false,
                motivo: !gpsActual ? "SIN_SENAL_GPS" : "SIN_COORDS_PARADA"
            };
        }

        overrideGpsManual = true;
        motivoOverride = justificacion.trim();
    }

    const ahoraIso = new Date().toISOString();

    const mensajeRemitente =
        etapaUpper === "RECOGIENDO"
            ? `🛵 El mensajero ya está en el punto de recogida de tu envío ${idLegible}.`
            : `📍 El mensajero va llegando al destino de tu envío ${idLegible}.`;

    const mensajeDestinatario =
        etapaUpper === "RECOGIENDO"
            ? `📦 El mensajero está recogiendo tu paquete (${idLegible}). Pronto irá en camino.`
            : `🔔 ¡Tu mensajero está llegando con el pedido ${idLegible}! Ten lista tu Llave Token.`;

    const payloadNotificacion = {
        contratoId: idLegible,
        etapa: etapaUpper,
        distanciaMetros,
        overrideGpsManual,
        motivoOverride,
        gpsMensajero: gpsActual ? { lat: gpsActual.lat, lng: gpsActual.lng, fuente: gpsActual.fuente } : null,
        mensajeRemitente,
        mensajeDestinatario,
        timestamp: ahoraIso
    };

    try {
        await Promise.all([
            actualizarRegistroFirebase(NODO_TRANSITO, claveContrato, {
                presenciaMensajero: payloadNotificacion,
                ultimaActualizacion: ahoraIso
            }),
            guardarRegistroFirebase(NODO_NOTIFICACIONES_PEDIDOS, claveContrato, payloadNotificacion).catch(() => null)
        ]);
        console.log(
            `📡 [PRESENCIA_SYNC_OK]: Aviso ${etapaUpper} emitido en /transito_pedidos/${claveContrato} (${
                distanciaMetros !== null ? `${distanciaMetros} m` : "OVERRIDE_AUDITADO"
            })`
        );
        return { ok: true, distanciaMetros, overrideGpsManual, gpsMensajero: gpsActual };
    } catch (err) {
        console.warn("⚠️ [PRESENCIA_SYNC_WARN]: No se pudo emitir notificación remota:", err);
        return { ok: true, offline: true, distanciaMetros, overrideGpsManual, error: err };
    }
}

export async function sincronizarYRenderizarPool() {
    const contenedor = document.getElementById("pool-pedidos-dinamico");
    if (!contenedor) return;

    const btnActualizar = document.getElementById("btn-actualizar-pool");
    if (btnActualizar) btnActualizar.disabled = true;

    let poolRaw = {};
    let sincronizadoEnVivo = false;
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;

    try {
        if (estaOnline) {
            try {
                poolRaw = await leerColeccionFirebase(NODO_POOL);
                localStorage.setItem(CLAVE_POOL_LOCAL, JSON.stringify(poolRaw));
                sincronizadoEnVivo = true;
            } catch (error) {
                console.warn(">>> [RED_FIREBASE]: Nube inaccesible. Conmutando a buffer LocalStorage.", error);
                poolRaw = JSON.parse(localStorage.getItem(CLAVE_POOL_LOCAL) || "{}");
            }
        } else {
            poolRaw = JSON.parse(localStorage.getItem(CLAVE_POOL_LOCAL) || "{}");
        }

        const entradas = Object.entries(poolRaw || {});
        const disponibles = entradas
            .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
            .filter((lote) => lote && (lote.estado === "POOL_DISPONIBLE" || !lote.estado))
            .sort((a, b) => new Date(b.fechaCreacion || 0) - new Date(a.fechaCreacion || 0));

        actualizarBadgesEstadoPool(sincronizadoEnVivo, disponibles.length);
        contenedor.innerHTML = "";

        if (disponibles.length === 0) {
            contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted)">[POOL_IDLE] No hay contratos disponibles en la red en este momento.</div>`;
            return;
        }

        disponibles.forEach((lote) => {
            const idSeguro = escaparAtributoHTML(lote.id);
            const tipoSeguro = escaparAtributoHTML(lote.origenTipo);
            const remitenteSeguro = escaparAtributoHTML(lote.remitente);
            const recogidaSegura = escaparAtributoHTML(lote.puntoRecogida);
            const destinoSeguro = escaparAtributoHTML(lote.direccion);
            const destinatarioSeguro = escaparAtributoHTML(lote.destinatario);
            const cargaSegura = escaparAtributoHTML(lote.carga);
            const honorario = Math.round(lote.liquidacion?.honorario_mensajero_cop || 0);
            const totalCliente = Math.round(lote.liquidacion?.cobro_total_cliente_cop || honorario);

            const tarjeta = document.createElement("div");
            tarjeta.className = "panel-maquina tarjeta-pedido";
            tarjeta.style.marginBottom = "10px";
            tarjeta.innerHTML = `
                <div class="header-status">
                    <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">[ID: ${idSeguro}]</span>
                    <span style="color: var(--neon-blue, #00e5ff); font-size: 0.75rem;">[${tipoSeguro}]</span>
                </div>
                <div style="font-family:monospace; font-size:0.8rem; margin: 8px 0; color:#bbb; line-height: 1.45;">
                    • Origen: <strong style="color:#fff;">${remitenteSeguro}</strong> (${recogidaSegura})<br>
                    • Entrega: <span style="color:var(--crypto-secure, #00ff66);">${destinoSeguro}</span> (${destinatarioSeguro})<br>
                    • Detalle: ${cargaSegura}<br>
                    • Cobro Cliente: $${totalCliente.toLocaleString("es-CO")} COP<br>
                    • Tu Honorario Íntegro: <span style="color:var(--crypto-secure, #00ff66); font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span>
                </div>
                <button class="btn-terminal btn-crypto" style="width:100%;" onclick="procesarCustodiaPorId('${idSeguro}')">
                    EXECUTE_CUSTODY_ASIGNATION (TOMAR PEDIDO)
                </button>
            `;
            contenedor.appendChild(tarjeta);
        });
    } finally {
        if (btnActualizar) btnActualizar.disabled = false;
    }
}

export async function inyectarContratoEnRutaActiva(contratoEnTransito) {
    const nuevasParadas = convertirContratoAParadasRuta(contratoEnTransito);
    const actuales = await obtenerParadasGuardadas();

    const filtradas = actuales.filter((p) => p.contratoId !== contratoEnTransito.id);
    const rutaActualizada = [...filtradas, ...nuevasParadas].map((item, idx) => ({
        ...item,
        consecutivoZona: idx + 1,
        secuenciaZona: idx + 1
    }));

    await guardarRutaZonificada(rutaActualizada);

    if (typeof window.hidratarCoordenadasRutaActiva === "function") {
        await window.hidratarCoordenadasRutaActiva();
    }
    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI();
    }
    if (typeof window.renderizarParadasZonificadasUI === "function") {
        await window.renderizarParadasZonificadasUI();
    }
    if (typeof window.enfocarRecorridoContratoEnMapa === "function") {
        await window.enfocarRecorridoContratoEnMapa();
    }

    return rutaActualizada;
}

export async function procesarCustodiaPorId(idLote) {
    const poolLocal = JSON.parse(localStorage.getItem(CLAVE_POOL_LOCAL) || "{}");
    const hallado = buscarContratoEnDiccionario(poolLocal, idLote);

    if (!hallado) {
        console.warn(`⚠️ [CUSTODIA]: Lote ${idLote} no encontrado en caché local.`);
        return false;
    }

    const normalizado = normalizarContratoMacondo(hallado.contrato, hallado.clave);
    return await procesarCustodiaEnServidor(normalizado.id, normalizado);
}

export async function procesarCustodiaEnServidor(idLote, loteObjeto) {
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    const normalizado = normalizarContratoMacondo(loteObjeto, idLote);
    const claveFirebase = sanitizarClaveFirebase(normalizado.id);
    const custodio = obtenerIdentidadCustodioActivo();

    if (estaOnline) {
        try {
            const enPoolRemoto = await leerRegistroFirebase(NODO_POOL, claveFirebase);
            if (!enPoolRemoto) {
                console.warn(`⚠️ [CUSTODIA_CONFLICTO]: El contrato ${normalizado.id} ya no está disponible en /pool_pedidos.`);
                alert(`⚠️ El pedido ${normalizado.id} acaba de ser tomado por otro compañero de la red.`);
                await sincronizarYRenderizarPool();
                return false;
            }
        } catch (errCheck) {
            console.warn("⚠️ [CUSTODIA_CHECK]: No se pudo verificar disponibilidad previa en nube, continuando Local-First:", errCheck);
        }
    }

    const loteEnTransito = {
        ...normalizado,
        estado: "TRANSITO",
        transportador: custodio.etiqueta,
        transportadorNombre: custodio.nombre,
        transportadorCodigo: custodio.codigo,
        fechaTransito: new Date().toISOString()
    };

    const poolLocal = JSON.parse(localStorage.getItem(CLAVE_POOL_LOCAL) || "{}");
    delete poolLocal[claveFirebase];
    delete poolLocal[normalizado.id];
    localStorage.setItem(CLAVE_POOL_LOCAL, JSON.stringify(poolLocal));

    const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
    transitoLocal[claveFirebase] = loteEnTransito;
    localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoLocal));

    if (!estaOnline) {
        console.log(`📴 [OFFLINE_CUSTODY]: Contrato ${normalizado.id} asignado en modo offline por ${custodio.etiqueta}.`);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    }

    try {
        await Promise.all([
            eliminarRegistroFirebase(NODO_POOL, claveFirebase),
            guardarRegistroFirebase(NODO_TRANSITO, claveFirebase, loteEnTransito)
        ]);

        console.log(`>>> [FIREBASE_IO]: Contrato ${normalizado.id} migrado de Pool a Tránsito por ${custodio.etiqueta}.`);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    } catch (e) {
        console.error(">>> [FIREBASE_WRITE_ERROR]: Falló sincronización en nube. Conservado localmente.", e);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return false;
    }
}

export async function actualizarEstadoPedido(idPedido, nuevoEstado, metadataExtra = {}) {
    const ruta = await obtenerParadasGuardadas();
    const idBuscado = String(idPedido || "").trim().replace(/^#+/, "");
    const index = ruta.findIndex(
        (p) => String(p.id || p.ssc || "").trim().replace(/^#+/, "") === idBuscado
    );
    if (index === -1) return ruta;

    const parada = ruta[index];
    const estadoUpper = String(nuevoEstado).toUpperCase();
    const ahoraIso = new Date().toISOString();
    const contratoBaseId = normalizarIdContratoBase(parada.contratoId || parada.id);
    const claveFirebase = sanitizarClaveFirebase(contratoBaseId);
    const esContratoPool = Boolean(parada.contratoId) || /^(SOL|MAC|CTR)-/i.test(contratoBaseId);

    // Exigir geocerca también al marcar LLEGADO desde cualquier flujo directo
    if (esContratoPool && estadoUpper === "LLEGADO") {
        const etapa = String(parada.tipoParada || "").toUpperCase() === "RECOGIDA" ? "RECOGIENDO" : "LLEGANDO";
        const checkGeocerca = await validarGeocercaYNotificarPresencia(parada, etapa);
        if (!checkGeocerca?.ok) return ruta;
    }

    if (estadoUpper === "FINALIZADO" && parada.tipoParada === "ENTREGA" && parada.tokenCierre) {
        const tokenIngresado = prompt(
            `>>> PROTOCOLO DE CIERRE MACONDO (${contratoBaseId}):\n\n` +
                `Solicite al destinatario su LLAVE TOKEN de entrega (Formato: MCD-XXXXX-SIG):`
        );

        if (tokenIngresado === null) return ruta;

        if (tokenIngresado.trim().toUpperCase() !== String(parada.tokenCierre).trim().toUpperCase()) {
            alert(
                `❌ LLAVE TOKEN INVÁLIDA.\n\nEl código ingresado no coincide con el sello del contrato ${contratoBaseId}. Entrega no liquidada.`
            );
            return ruta;
        }
    }

    parada.estado = estadoUpper;
    parada.status = estadoUpper.toLowerCase();
    parada.causal = estadoUpper;
    parada.ultimaActualizacion = ahoraIso;
    parada.updated_at = ahoraIso;

    if (Object.keys(metadataExtra).length > 0) {
        parada.registroOperaciones = {
            ...(parada.registroOperaciones || {}),
            ...metadataExtra
        };
    }

    if (esContratoPool && estadoUpper === "FINALIZADO" && parada.tipoParada === "ENTREGA") {
        if (liquidacionesEnCurso.has(claveFirebase)) return ruta;
        liquidacionesEnCurso.add(claveFirebase);

        try {
            const rutaRestante = ruta
                .filter((p) => normalizarIdContratoBase(p.contratoId || p.id) !== contratoBaseId)
                .map((item, idx) => ({
                    ...item,
                    consecutivoZona: idx + 1,
                    secuenciaZona: idx + 1
                }));

            await guardarRutaZonificada(rutaRestante);

            const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
            const contratoOriginal = transitoLocal[claveFirebase] || transitoLocal[`#${claveFirebase}`] || parada;
            delete transitoLocal[claveFirebase];
            delete transitoLocal[`#${claveFirebase}`];
            localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoLocal));

            const gpsCierre = await obtenerGpsMensajeroActual();
            const contratoFinalizado = {
                ...normalizarContratoMacondo(contratoOriginal, claveFirebase),
                id: contratoBaseId,
                estado: "FINALIZADA",
                fechaFinalizacion: ahoraIso,
                gpsCierre
            };

            registrarIngresoEnLibroContable(contratoFinalizado);

            try {
                await archivarContratoFinalizadoIdempotente(claveFirebase, contratoFinalizado);
                alert(
                    `>>> REDENCIÓN EXITOSA:\n\nContrato ${contratoBaseId} validado y archivado en Firebase.\nHonorario liberado: $${Math.round(contratoFinalizado.liquidacion.honorario_mensajero_cop).toLocaleString("es-CO")} COP.`
                );
            } catch (e) {
                console.warn("⚠️ [CIERRE_NUBE_WARN]: Cierre guardado localmente:", e);
            }

            if (typeof window.limpiarRutaNavegacionGPS === "function") {
                window.limpiarRutaNavegacionGPS();
            }
            sincronizarYRenderizarTransito();
            sincronizarYRenderizarFinalizados();
            return rutaRestante;
        } finally {
            liquidacionesEnCurso.delete(claveFirebase);
        }
    }

    await guardarRutaZonificada(ruta);

    if (esContratoPool) {
        try {
            await actualizarRegistroFirebase(NODO_TRANSITO, claveFirebase, {
                estadoOperativoDetalle: `${parada.tipoParada || "PARADA"}_${estadoUpper}`,
                ultimaActualizacion: ahoraIso
            });
        } catch (e) {
            console.warn("⚠️ [SYNC_ETAPA_OFFLINE]: Avance guardado localmente:", e);
        }

        if (estadoUpper === "FINALIZADO" && parada.tipoParada === "RECOGIDA") {
            const paradaEntrega = ruta.find(
                (p) =>
                    normalizarIdContratoBase(p.contratoId || p.id) === contratoBaseId &&
                    p.tipoParada === "ENTREGA" &&
                    p.estado !== "FINALIZADO"
            );
            if (paradaEntrega && typeof window.trazarRutaNavegacionInternaGPS === "function") {
                window.trazarRutaNavegacionInternaGPS(paradaEntrega, true);
            }
        }
    }

    return ruta;
}

export async function sincronizarYRenderizarTransito() {
    const contenedor = document.getElementById("transito-pedidos-dinamico");
    if (!contenedor) return;

    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    let transitoRaw = {};

    try {
        if (estaOnline) {
            try {
                transitoRaw = await leerColeccionFirebase(NODO_TRANSITO);
                localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoRaw));
            } catch {
                transitoRaw = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
            }
        } else {
            transitoRaw = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
        }

        const lotes = Object.entries(transitoRaw || {})
            .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
            .filter(Boolean);

        if (lotes.length === 0) {
            contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted)">[CONTRATO_VACÍO] No tiene vectores en tránsito sobre el asfalto.</div>`;
            return;
        }

        contenedor.innerHTML = lotes
            .map((lote) => {
                const idSeguro = escaparAtributoHTML(lote.id);
                const recogidaSegura = escaparAtributoHTML(lote.puntoRecogida);
                const destinoSeguro = escaparAtributoHTML(lote.direccion);
                const destinatarioSeguro = escaparAtributoHTML(lote.destinatario);
                const honorario = Math.round(lote.liquidacion?.honorario_mensajero_cop || 0);

                return `
                <div class="panel-maquina tarjeta-pedido" style="border-color: var(--neon-blue, #00e5ff); box-shadow: 0 0 10px rgba(0,229,255,0.1);">
                    <div class="header-status">
                        <span style="color: var(--neon-blue, #00e5ff);">[EN_MOTO: ${idSeguro}]</span>
                        <span style="color: #fff;">${destinatarioSeguro}</span>
                    </div>
                    <div style="font-family:monospace; font-size:0.75rem; margin:6px 0; color:#aaa;">
                        • Origen: ${recogidaSegura}<br>
                        • Destino: <span style="color:#fff;">${destinoSeguro}</span><br>
                        • Honorario Retenido: <span style="color:var(--crypto-secure, #00ff66); font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span>
                    </div>
                    <button class="btn-terminal" onclick="liquidarEntregaEnAsfalto('${idSeguro}')" style="border-color: var(--crypto-secure, #00ff66); color: var(--crypto-secure, #00ff66); width: 100%; font-weight: bold; margin-top: 4px;">
                        [✅] VALIDAR_TOKEN_Y_LIQUIDAR_ENTREGA
                    </button>
                </div>
            `;
            })
            .join("");
    } catch (e) {
        console.error("Fallo leyendo pedidos en tránsito:", e);
    }
}

export async function liquidarEntregaEnAsfalto(idLote, evidenciaPrevalidada = null) {
    const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
    const hallado = buscarContratoEnDiccionario(transitoLocal, idLote);

    if (!hallado) {
        if (!evidenciaPrevalidada) {
            alert(`⚠️ El contrato ${idLote} no se encuentra activo en tránsito.`);
        }
        return false;
    }

    const contrato = normalizarContratoMacondo(hallado.contrato, hallado.clave);
    const claveFirebase = sanitizarClaveFirebase(contrato.id);

    if (liquidacionesEnCurso.has(claveFirebase)) {
        return false;
    }

    if (!evidenciaPrevalidada) {
        const checkGeocerca = await validarGeocercaYNotificarPresencia(contrato, "LLEGANDO");
        if (!checkGeocerca?.ok) return false;

        if (contrato.tokenCierre) {
            const tokenIngresado = prompt(
                `>>> PROTOCOLO DE CIERRE MACONDO (${contrato.id}):\n\n` +
                    `Solicite al destinatario (${contrato.destinatario}) su LLAVE TOKEN de entrega (Formato: MCD-XXXXX-SIG):`
            );

            if (tokenIngresado === null) return false;

            if (tokenIngresado.trim().toUpperCase() !== contrato.tokenCierre.trim().toUpperCase()) {
                alert(
                    `❌ LLAVE TOKEN INVÁLIDA.\n\nEl código ingresado no coincide con el sello del contrato ${contrato.id}. Entrega no liquidada.`
                );
                return false;
            }
        } else {
            const confirmar = confirm(
                `>>> PROTOCOLO DE REDENCIÓN:\n\n¿Confirma la entrega física del contrato ${contrato.id} y la liberación de los fondos?`
            );
            if (!confirmar) return false;
        }
    }

    liquidacionesEnCurso.add(claveFirebase);

    try {
        const gpsCierre = evidenciaPrevalidada?.gpsEntrega || (await obtenerGpsMensajeroActual());
        const contratoFinalizado = {
            ...contrato,
            estado: "FINALIZADA",
            fechaFinalizacion: new Date().toISOString(),
            gpsCierre,
            ...(evidenciaPrevalidada
                ? {
                      tokenCierreValidado: evidenciaPrevalidada.tokenValidado || contrato.tokenCierre || "",
                      testigoOpticoEntrega: {
                          hashSha256: evidenciaPrevalidada.hashSha256 || null,
                          capturadaEn: evidenciaPrevalidada.capturadaEn || new Date().toISOString()
                      },
                      fotoEntregaBase64: evidenciaPrevalidada.fotoBase64 || null,
                      gpsEntrega: evidenciaPrevalidada.gpsEntrega || gpsCierre,
                      handshakePgp: evidenciaPrevalidada.resumenPgp || null
                  }
                : {})
        };

        delete transitoLocal[hallado.clave];
        delete transitoLocal[claveFirebase];
        localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoLocal));

        const paradasActuales = await obtenerParadasGuardadas();
        const paradasRestantes = paradasActuales.filter(
            (p) => normalizarIdContratoBase(p.contratoId || p.id) !== normalizarIdContratoBase(contrato.id)
        );
        await guardarRutaZonificada(paradasRestantes);

        window.__CACHE_PARADAS_MACONDO__ = structuredClone(paradasRestantes);
        window.paradasMemoriaLocal = structuredClone(paradasRestantes);
        window.paradasRutaActiva = structuredClone(paradasRestantes);
        window.pedidosGlobales = structuredClone(paradasRestantes);

        registrarIngresoEnLibroContable(contratoFinalizado);

        try {
            await archivarContratoFinalizadoIdempotente(claveFirebase, contratoFinalizado);
            if (!evidenciaPrevalidada) {
                alert(
                    `>>> REDENCIÓN EXITOSA:\n\nContrato ${contrato.id} validado y archivado en Firebase.\nHonorario liberado: $${Math.round(contrato.liquidacion.honorario_mensajero_cop).toLocaleString("es-CO")} COP.`
                );
            }
        } catch (e) {
            console.error("⚠️ Error sincronizando cierre en Firebase:", e);
            alert(
                `>>> CIERRE LOCAL REGISTRADO:\n\nContrato ${contrato.id} cerrado localmente (pendiente de red para sincronizar).`
            );
        }

        if (typeof window.limpiarRutaNavegacionGPS === "function") {
            window.limpiarRutaNavegacionGPS();
        }
        if (typeof window.refrescarConsolaOperacionesUI === "function") {
            await window.refrescarConsolaOperacionesUI();
        }
        if (typeof window.renderizarParadasZonificadasUI === "function") {
            await window.renderizarParadasZonificadasUI();
        }
        if (typeof window.sincronizarBarraInferiorMapa === "function") {
            await window.sincronizarBarraInferiorMapa();
        }
        sincronizarYRenderizarTransito();
        sincronizarYRenderizarFinalizados();
        return true;
    } finally {
        liquidacionesEnCurso.delete(claveFirebase);
    }
}

/**
 * Puente global invocado desde rutas-orquestador-flujo.js y modo-pedido-hud.js
 * para purgar definitivamente el contrato en IndexedDB, RAM y Firebase.
 */
export async function completarRedencionContrato(contratoId, omitirPromptSiPrevalidado = false) {
    const baseId = normalizarIdContratoBase(contratoId);
    const claveFirebase = sanitizarClaveFirebase(baseId);
    const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
    const hallado = buscarContratoEnDiccionario(transitoLocal, baseId);

    const evidenciaFallback = omitirPromptSiPrevalidado
        ? {
              tokenValidado: hallado?.contrato?.tokenCierre || "CIERRE_CONSOLA_OPERATIVA",
              hashSha256: null,
              fotoBase64: null,
              gpsEntrega: await obtenerGpsMensajeroActual(),
              resumenPgp: "Cierre confirmado desde Consola de Pedido Actual"
          }
        : null;

    if (hallado) {
        return await liquidarEntregaEnAsfalto(baseId, evidenciaFallback);
    }

    const paradasActuales = await obtenerParadasGuardadas();
    const paradasRestantes = paradasActuales.filter(
        (p) => normalizarIdContratoBase(p.contratoId || p.id) !== baseId
    );
    await guardarRutaZonificada(paradasRestantes);

    window.__CACHE_PARADAS_MACONDO__ = structuredClone(paradasRestantes);
    window.paradasMemoriaLocal = structuredClone(paradasRestantes);
    window.paradasRutaActiva = structuredClone(paradasRestantes);
    window.pedidosGlobales = structuredClone(paradasRestantes);

    await eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase).catch(() => null);

    if (typeof window.limpiarRutaNavegacionGPS === "function") {
        window.limpiarRutaNavegacionGPS();
    }
    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI();
    }
    if (typeof window.sincronizarBarraInferiorMapa === "function") {
        await window.sincronizarBarraInferiorMapa();
    }
    sincronizarYRenderizarTransito();
    sincronizarYRenderizarFinalizados();
    return true;
}

export async function sincronizarYRenderizarFinalizados(filtroTexto = "") {
    const contenedor = document.getElementById("finalizados-pedidos-dinamico");
    if (!contenedor) return;

    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;
    let finalizadosRaw = {};

    if (estaOnline) {
        try {
            finalizadosRaw = await leerColeccionFirebase(NODO_FINALIZADOS);
            localStorage.setItem(CLAVE_FINALIZADOS_LOCAL, JSON.stringify(finalizadosRaw));
        } catch (error) {
            console.warn(">>> [FIREBASE_WARN]: Sin red para finalizados. Usando caché local:", error);
            finalizadosRaw = JSON.parse(localStorage.getItem(CLAVE_FINALIZADOS_LOCAL) || "{}");
        }
    } else {
        finalizadosRaw = JSON.parse(localStorage.getItem(CLAVE_FINALIZADOS_LOCAL) || "{}");
    }

    const todos = Object.entries(finalizadosRaw || {})
        .map(([key, raw]) => (raw && typeof raw === "object" ? normalizarContratoMacondo(raw, key) : null))
        .filter(Boolean)
        .sort((a, b) => new Date(b.fechaFinalizacion || 0) - new Date(a.fechaFinalizacion || 0));

    const totalHonorarios = todos.reduce(
        (acc, item) => acc + Number(item.liquidacion?.honorario_mensajero_cop || 0),
        0
    );
    const totalAporteRed = todos.reduce((acc, item) => acc + Number(item.liquidacion?.tarifa_servicio_cop || 0), 0);

    const elTotal = document.getElementById("kpi-finalizados-total");
    const elHon = document.getElementById("kpi-finalizados-honorarios");
    const elRed = document.getElementById("kpi-finalizados-red");

    if (elTotal) elTotal.textContent = String(todos.length);
    if (elHon) elHon.textContent = `$${Math.round(totalHonorarios).toLocaleString("es-CO")}`;
    if (elRed) elRed.textContent = `$${Math.round(totalAporteRed).toLocaleString("es-CO")}`;

    const termino = String(filtroTexto || "").trim().toLowerCase();
    const filtrados = termino
        ? todos.filter((item) =>
              [item.id, item.destinatario, item.direccion, item.puntoRecogida, item.tokenCierre].some((campo) =>
                  String(campo || "").toLowerCase().includes(termino)
              )
          )
        : todos;

    if (filtrados.length === 0) {
        contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted, #aaa)">[HISTORIAL_VACÍO] No hay entregas finalizadas que coincidan.</div>`;
        return;
    }

    contenedor.innerHTML = filtrados
        .map((item) => {
            const idSeguro = escaparAtributoHTML(item.id);
            const destSeguro = escaparAtributoHTML(item.destinatario);
            const dirSegura = escaparAtributoHTML(item.direccion);
            const tokenSeguro = escaparAtributoHTML(item.tokenCierre || "N/A");
            const fechaTexto = item.fechaFinalizacion
                ? new Date(item.fechaFinalizacion).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })
                : "Sin fecha";
            const honorario = Math.round(item.liquidacion?.honorario_mensajero_cop || 0);

            return `
                <div class="panel-maquina tarjeta-pedido" style="border-color: rgba(0,255,102,0.35); margin-bottom: 8px;">
                    <div class="header-status">
                        <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">[✅ ${idSeguro}]</span>
                        <span style="font-size: 0.75rem; color: #aaa;">${escaparAtributoHTML(fechaTexto)}</span>
                    </div>
                    <div style="font-family: monospace; font-size: 0.78rem; margin-top: 6px; color: #ccc;">
                        • Destinatario: <strong style="color:#fff;">${destSeguro}</strong><br>
                        • Entrega: ${dirSegura}<br>
                        • Sello Token: <span style="color: var(--neon-blue, #00e5ff);">${tokenSeguro}</span><br>
                        • Honorario Liberado: <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">$${honorario.toLocaleString("es-CO")} COP</span>
                    </div>
                </div>
            `;
        })
        .join("");
}

if (typeof window !== "undefined") {
    Object.assign(window, {
        validarGeocercaYNotificarPresencia,
        sincronizarYRenderizarPool,
        inyectarContratoEnRutaActiva,
        procesarCustodiaPorId,
        procesarCustodiaEnServidor,
        actualizarEstadoPedido,
        sincronizarYRenderizarTransito,
        liquidarEntregaEnAsfalto,
        completarRedencionContrato,
        sincronizarYRenderizarFinalizados
    });
}