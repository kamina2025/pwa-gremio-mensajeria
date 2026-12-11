/**
 * PROTOCOLO MACONDO - SUBSISTEMA MENSAJERO: PERSISTENCIA LOCAL-FIRST & RELEVO FIREBASE
 * Ubicación: pwa-mensajero/modulos/mensajero-persistencia.js
 * Arquitectura: Híbrida (IndexedDB + LocalStorage Fallback) sincronizada con pwa-cliente vía Firebase RTDB
 */
import { indexedStore, guardarUltimoEstadoNavegacion, obtenerUltimoEstadoNavegacion } from "./db/indexed-store.js";
import {
    FIREBASE_DB_URL,
    sanitizarClaveFirebase,
    leerColeccionFirebase,
    guardarRegistroFirebase,
    eliminarRegistroFirebase
} from "./firebase-pool-config.js";

// --- NODOS DE COLECCIÓN EN FIREBASE REALTIME DATABASE ---
const NODO_POOL = "pool_pedidos";
const NODO_TRANSITO = "transito_pedidos";
const NODO_FINALIZADOS = "finalizados_pedidos";

// --- CLAVES DE ALMACENAMIENTO LOCAL-FIRST ---
const CLAVE_RUTA_ACTIVA = "pwa_mensajero_paradas_zonificadas";
const CLAVE_STORAGE_PARADAS = "macondo_paradas_cache_v1";
const CLAVE_POOL_LOCAL = "MACONDO_POOL";
const CLAVE_TRANSITO_LOCAL = "MACONDO_TRANSITO_LOCAL";
const CLAVE_FINALIZADOS_LOCAL = "MACONDO_FINALIZADOS_LOCAL";

function actualizarCachesRAMGlobales(paradas = []) {
    if (!Array.isArray(paradas)) return;
    window.__CACHE_PARADAS_MACONDO__ = paradas;
    window.paradasMemoriaLocal = paradas;
    window.paradasRutaActiva = paradas;
    window.pedidosGlobales = paradas;
}

function escaparAtributoHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

/**
 * Normaliza un contrato publicado por pwa-cliente preservando con prioridad
 * las coordenadas exactas verificadas en el mapa ciudadano.
 */
export function normalizarContratoMacondo(raw = {}, keyFallback = "") {
    const idCanonico = String(raw.id || keyFallback || "#SOL-0000").trim();
    const claveFirebase = sanitizarClaveFirebase(idCanonico);

    const honorarioMensajero = Number(raw.liquidacion?.honorario_mensajero_cop ?? raw.neto ?? raw.tarifa ?? 0);
    const tarifaRed = Number(raw.liquidacion?.tarifa_servicio_cop ?? raw.mutual ?? 0);
    const totalCliente = Number(raw.liquidacion?.cobro_total_cliente_cop ?? honorarioMensajero + tarifaRed);

    // Extraer coordenadas de origen desde cualquier variante de esquema
    const latOrig = Number(raw.latOrigen ?? raw.coordsOrigen?.lat ?? 0);
    const lngOrig = Number(raw.lngOrigen ?? raw.coordsOrigen?.lng ?? raw.coordsOrigen?.lon ?? 0);

    // Extraer coordenadas de destino desde cualquier variante de esquema
    const latDest = Number(raw.lat ?? raw.coordsDestino?.lat ?? 0);
    const lngDest = Number(raw.lng ?? raw.coordsDestino?.lng ?? raw.coordsDestino?.lon ?? 0);

    const tieneOrigValido = Math.abs(latOrig) > 0.1 && Math.abs(lngOrig) > 0.1;
    const tieneDestValido = Math.abs(latDest) > 0.1 && Math.abs(lngDest) > 0.1;

    return {
        ...raw,
        id: idCanonico,
        _firebaseKey: claveFirebase,
        tokenCierre: raw.tokenCierre || "",
        origenTipo: raw.origenTipo || "PARTICULAR",
        remitente: raw.remitente || "Cliente Macondo",
        puntoRecogida: raw.puntoRecogida || raw.origen || "Punto de Origen Cali",
        destinatario: raw.destinatario || "Destinatario",
        direccion: raw.direccion || raw.destino || "Cali",
        destino: raw.direccion || raw.destino || "Cali",
        carga: raw.carga || "Paquete Estándar",
        masaTotal: raw.masaTotal || "1.5 kg",
        paradas: raw.paradas || (Array.isArray(raw.puntos) ? raw.puntos.length : 1),
        latOrigen: tieneOrigValido ? latOrig : 0,
        lngOrigen: tieneOrigValido ? lngOrig : 0,
        coordsOrigen: tieneOrigValido ? { lat: latOrig, lng: lngOrig } : null,
        lat: tieneDestValido ? latDest : 0,
        lng: tieneDestValido ? lngDest : 0,
        coordsDestino: tieneDestValido ? { lat: latDest, lng: lngDest } : null,
        liquidacion: {
            honorario_mensajero_cop: honorarioMensajero,
            tarifa_servicio_cop: tarifaRed,
            cobro_total_cliente_cop: totalCliente
        },
        tarifa: honorarioMensajero,
        neto: honorarioMensajero,
        estado: raw.estado || "POOL_DISPONIBLE"
    };
}
// =============================================================================
// 1. GESTIÓN Y PERSISTENCIA DE LA MÁQUINA DE ESTADOS LOCAL
// =============================================================================

export async function guardarRutaZonificada(ruta) {
    if (!Array.isArray(ruta)) {
        console.error("❌ [PERSISTENCIA_ERROR]: Se esperaba un arreglo de paradas.");
        return false;
    }

    console.log(`>>> [PERSISTENCIA]: Guardando ${ruta.length} parada(s) en la base local...`);

    try {
        if (indexedStore && typeof indexedStore.guardarColeccionParadas === "function") {
            await indexedStore.guardarColeccionParadas(ruta);
            console.log("✅ [PERSISTENCIA_INDEXED_OK]: Ruta sincronizada en IndexedDB.");
        }
    } catch (errIndexed) {
        console.error("❌ [PERSISTENCIA_INDEXED_FAIL]: Falló la escritura en IndexedDB:", errIndexed);
    }

    // Resguardo ligero en localStorage (evita QuotaExceededError por fotos Base64)
    try {
        const rutaLigera = ruta.map((p) => {
            if (!p?.registroOperaciones?.novedad) return p;
            return {
                ...p,
                registroOperaciones: {
                    ...p.registroOperaciones,
                    novedad: {
                        ...p.registroOperaciones.novedad,
                        fotoTirilla: p.registroOperaciones.novedad.fotoTirilla ? "[STORED_IN_IDB]" : null,
                        fotoFachada: p.registroOperaciones.novedad.fotoFachada ? "[STORED_IN_IDB]" : null
                    }
                }
            };
        });
        const payloadJson = JSON.stringify(rutaLigera);
        localStorage.setItem(CLAVE_RUTA_ACTIVA, payloadJson);
        localStorage.setItem(CLAVE_STORAGE_PARADAS, payloadJson);
        actualizarCachesRAMGlobales(ruta);
    } catch (errStorage) {
        console.warn("⚠️ [PERSISTENCIA_STORAGE_WARN]: No se pudo escribir en localStorage:", errStorage);
        actualizarCachesRAMGlobales(ruta);
    }

    return true;
}

export async function obtenerParadasGuardadas() {
    try {
        if (indexedStore && typeof indexedStore.obtenerParadas === "function") {
            const registros = await indexedStore.obtenerParadas();
            if (Array.isArray(registros) && registros.length > 0) {
                actualizarCachesRAMGlobales(registros);
                return registros;
            }
        } else if (indexedStore && typeof indexedStore._execTx === "function") {
            const registros = await indexedStore._execTx("paradas_rutas", "readonly", (store) => {
                return new Promise((resolve, reject) => {
                    const req = store.getAll();
                    req.onsuccess = () => resolve(req.result || []);
                    req.onerror = () => reject(req.error);
                });
            });
            if (Array.isArray(registros) && registros.length > 0) {
                actualizarCachesRAMGlobales(registros);
                return registros;
            }
        }
    } catch (err) {
        console.warn(
            "⚠️ [PERSISTENCIA_WARN]: Falló la lectura de IndexedDB. Conmutando a localStorage:",
            err.message || err
        );
    }

    const resultadoFallback = obtenerParadasLocalStorage();
    actualizarCachesRAMGlobales(resultadoFallback);
    return resultadoFallback;
}

export async function obtenerRutaZonificada() {
    return await obtenerParadasGuardadas();
}

function obtenerParadasLocalStorage() {
    try {
        const data = localStorage.getItem(CLAVE_RUTA_ACTIVA) || localStorage.getItem(CLAVE_STORAGE_PARADAS);
        if (data) {
            const parsed = JSON.parse(data);
            return Array.isArray(parsed) ? parsed : [];
        }
    } catch (e) {
        console.error("❌ [PERSISTENCIA_ERROR]: Error leyendo de localStorage:", e);
    }
    return window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || [];
}

function normalizarIdContratoBase(rawId) {
    return String(rawId || "")
        .trim()
        .replace(/^#+/, "")
        .replace(/-(INICIO|FINAL)$/i, "")
        .toUpperCase();
}

export async function actualizarEstadoPedido(idPedido, nuevoEstado, metadataExtra = {}) {
    const ruta = await obtenerParadasGuardadas();
    const idBuscado = String(idPedido || "")
        .trim()
        .replace(/^#+/, "");
    const index = ruta.findIndex(
        (p) =>
            String(p.id || p.ssc || "")
                .trim()
                .replace(/^#+/, "") === idBuscado
    );
    if (index === -1) return ruta;

    const parada = ruta[index];
    const estadoUpper = String(nuevoEstado).toUpperCase();
    const ahoraIso = new Date().toISOString();
    const contratoBaseId = normalizarIdContratoBase(parada.contratoId || parada.id);
    const claveFirebase = sanitizarClaveFirebase(contratoBaseId);
    const esContratoPool = Boolean(parada.contratoId) || /^(SOL|MAC|CTR)-/i.test(contratoBaseId);

    // 1. Validación criptográfica obligatoria si se finaliza la parada de ENTREGA de un contrato Pool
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

    // 2. Actualizar estado de la parada actual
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

    // 3. Si finalizó la ENTREGA de un contrato Pool: purgar sus paradas y archivar en Firebase
    if (esContratoPool && estadoUpper === "FINALIZADO" && parada.tipoParada === "ENTREGA") {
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

        const gpsCierre = await capturarCoordenadasGPS();
        const contratoFinalizado = {
            ...normalizarContratoMacondo(contratoOriginal, claveFirebase),
            id: contratoBaseId,
            estado: "FINALIZADA",
            fechaFinalizacion: ahoraIso,
            gpsCierre
        };

        try {
            await Promise.all([
                eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase),
                guardarRegistroFirebase(NODO_FINALIZADOS, claveFirebase, contratoFinalizado)
            ]);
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
    }

    await guardarRutaZonificada(ruta);

    // 4. Sincronizar avance intermedio con Firebase RTDB
    if (esContratoPool) {
        try {
            await fetch(`${FIREBASE_DB_URL}/transito_pedidos/${encodeURIComponent(claveFirebase)}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    estadoOperativoDetalle: `${parada.tipoParada || "PARADA"}_${estadoUpper}`,
                    ultimaActualizacion: ahoraIso
                })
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
export async function eliminarParadaLocal(idParada) {
    console.log(`>>> [PERSISTENCIA]: Eliminando parada local con ID: ${idParada}`);
    const rutaActual = await obtenerParadasGuardadas();
    const rutaFiltrada = rutaActual.filter((p) => String(p.id || p.ssc) !== String(idParada));

    await guardarRutaZonificada(rutaFiltrada);

    try {
        if (indexedStore && typeof indexedStore.eliminarParada === "function") {
            await indexedStore.eliminarParada(idParada);
        }
    } catch (e) {
        console.warn("⚠️ Error limpiando registro individual en IndexedDB:", e);
    }

    return rutaFiltrada;
}

export async function borrarRutaCompletaLocal() {
    console.log(">>> [PERSISTENCIA]: Purgando todos los datos de ruta de la base local...");
    localStorage.removeItem(CLAVE_RUTA_ACTIVA);
    localStorage.removeItem(CLAVE_STORAGE_PARADAS);
    actualizarCachesRAMGlobales([]);

    try {
        if (indexedStore && typeof indexedStore.limpiarStore === "function") {
            await indexedStore.limpiarStore("paradas_rutas");
        }
    } catch (e) {
        console.warn("⚠️ Error purgando IndexedDB:", e);
    }

    return [];
}

export async function capturarCoordenadasGPS() {
    return new Promise((resolve) => {
        if (!navigator.geolocation) {
            resolve({ lat: 0, lng: 0, error: "Geolocalización no soportada" });
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            (err) => resolve({ lat: 0, lng: 0, error: err.message }),
            { enableHighAccuracy: true, timeout: 10000 }
        );
    });
}

export function convertirArchivoBase64(file) {
    return new Promise((resolve, reject) => {
        if (!file) {
            resolve(null);
            return;
        }
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result);
        reader.onerror = (error) => reject(error);
    });
}

// =============================================================================
// 2. SINCRONIZACIÓN Y CONSULTA DE LA POOL ABIERTA (FIREBASE REALTIME DB)
// =============================================================================

export async function sincronizarYRenderizarPool() {
    const contenedor = document.getElementById("pool-pedidos-dinamico");
    const badgeContador = document.getElementById("badge-pool-contador");
    if (!contenedor) return;

    let poolRaw = {};
    const estaOnline = window.estaOnline !== undefined ? window.estaOnline : navigator.onLine;

    if (estaOnline) {
        try {
            poolRaw = await leerColeccionFirebase(NODO_POOL);
            localStorage.setItem(CLAVE_POOL_LOCAL, JSON.stringify(poolRaw));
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

    if (badgeContador) {
        badgeContador.textContent = `${disponibles.length} DISPONIBLE${disponibles.length === 1 ? "" : "S"}`;
    }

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
}

// =============================================================================
// 3. CONMUTADOR DE CUSTODIA, DESDOBLE DE PARADAS E INYECCIÓN EN RUTA ACTIVA
// =============================================================================

function buscarContratoEnDiccionario(diccionario, idBuscado) {
    const claveSegura = sanitizarClaveFirebase(idBuscado);
    if (diccionario[claveSegura]) {
        return { clave: claveSegura, contrato: diccionario[claveSegura] };
    }
    if (diccionario[idBuscado]) {
        return { clave: idBuscado, contrato: diccionario[idBuscado] };
    }
    const entrada = Object.entries(diccionario).find(
        ([k, v]) => sanitizarClaveFirebase(k) === claveSegura || String(v?.id) === String(idBuscado)
    );
    return entrada ? { clave: entrada[0], contrato: entrada[1] } : null;
}

/**
 * Desdobla un contrato aceptado de la Pool en 2 paradas operativas (Inicio Recogida -> Final Entrega)
 * y las persiste en la Ruta Activa (IndexedDB + localStorage) para Pedido Actual y el Mapa.
 */
/**
 * Desdobla un contrato aceptado de la Pool en 2 paradas operativas (Recogida -> Entrega)
 * conservando las coordenadas exactas fijadas por el cliente.
 */
export function convertirContratoAParadasRuta(contratoRaw) {
    const c = normalizarContratoMacondo(contratoRaw);
    const zonaOperativa = c.zona || "ZONA_ACTIVA";

    const latInicio = Number(c.latOrigen || c.coordsOrigen?.lat || 0);
    const lngInicio = Number(c.lngOrigen || c.coordsOrigen?.lng || 0);
    const origVerificado = Math.abs(latInicio) > 0.1 && Math.abs(lngInicio) > 0.1;

    const latFinal = Number(c.lat || c.coordsDestino?.lat || 0);
    const lngFinal = Number(c.lng || c.coordsDestino?.lng || 0);
    const destVerificado = Math.abs(latFinal) > 0.1 && Math.abs(lngFinal) > 0.1;

    const paradaInicio = {
        id: `${c.id}-INICIO`,
        contratoId: c.id,
        tipoParada: "RECOGIDA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        consecutivoZona: 1,
        secuenciaZona: 1,
        destinatario: `RECOGIDA: ${c.remitente}`,
        direccion: c.puntoRecogida,
        telefono: c.telefonoRemitente || c.telefono || "N/A",
        carga: `[RECOGER] ${c.carga}`,
        lat: origVerificado ? latInicio : 0,
        lng: origVerificado ? lngInicio : 0,
        coordenadasVerificadasCliente: origVerificado,
        estado: "ASIGNADO",
        tokenCierre: ""
    };

    const paradaFinal = {
        id: `${c.id}-FINAL`,
        contratoId: c.id,
        tipoParada: "ENTREGA",
        zona: zonaOperativa,
        zonaKey: zonaOperativa,
        consecutivoZona: 2,
        secuenciaZona: 2,
        destinatario: `ENTREGA: ${c.destinatario}`,
        direccion: c.direccion,
        telefono: c.telefonoDestinatario || c.telefono || "N/A",
        carga: `[ENTREGAR] ${c.carga}`,
        lat: destVerificado ? latFinal : 0,
        lng: destVerificado ? lngFinal : 0,
        coordenadasVerificadasCliente: destVerificado,
        estado: "ASIGNADO",
        tokenCierre: c.tokenCierre,
        liquidacion: c.liquidacion
    };

    return [paradaInicio, paradaFinal];
}
export async function inyectarContratoEnRutaActiva(contratoEnTransito) {
    const nuevasParadas = convertirContratoAParadasRuta(contratoEnTransito);
    const actuales = await obtenerParadasGuardadas();

    // Evitar duplicados si el contrato ya está cargado en la ruta activa
    const filtradas = actuales.filter((p) => p.contratoId !== contratoEnTransito.id);
    const rutaActualizada = [...filtradas, ...nuevasParadas].map((item, idx) => ({
        ...item,
        consecutivoZona: idx + 1,
        secuenciaZona: idx + 1
    }));

    await guardarRutaZonificada(rutaActualizada);

    // Hidratar coordenadas GPS y refrescar UI + Mapa inmediatamente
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

    const loteEnTransito = {
        ...normalizado,
        estado: "TRANSITO",
        transportador: "Unidad Custodio Activa",
        fechaTransito: new Date().toISOString()
    };

    // 1. Actualización inmediata Local-First
    const poolLocal = JSON.parse(localStorage.getItem(CLAVE_POOL_LOCAL) || "{}");
    delete poolLocal[claveFirebase];
    delete poolLocal[normalizado.id];
    localStorage.setItem(CLAVE_POOL_LOCAL, JSON.stringify(poolLocal));

    const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
    transitoLocal[claveFirebase] = loteEnTransito;
    localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoLocal));

    if (!estaOnline) {
        console.log(`📴 [OFFLINE_CUSTODY]: Contrato ${normalizado.id} asignado en modo offline.`);
        await inyectarContratoEnRutaActiva(loteEnTransito);
        sincronizarYRenderizarPool();
        sincronizarYRenderizarTransito();
        return true;
    }

    // 2. Migración atómica en Firebase: DELETE /pool_pedidos/{clave} + PUT /transito_pedidos/{clave}
    try {
        await Promise.all([
            eliminarRegistroFirebase(NODO_POOL, claveFirebase),
            guardarRegistroFirebase(NODO_TRANSITO, claveFirebase, loteEnTransito)
        ]);

        console.log(`>>> [FIREBASE_IO]: Contrato ${normalizado.id} migrado de Pool a Tránsito.`);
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

// =============================================================================
// 4. RENDIMIENTO Y VISUALIZACIÓN DE PEDIDOS EN TRÁNSITO
// =============================================================================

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

// =============================================================================
// 5. LIQUIDACIÓN DE ENTREGA CON VERIFICACIÓN DE LLAVE TOKEN (MCD-XXXXX-SIG)
// =============================================================================

export async function liquidarEntregaEnAsfalto(idLote) {
    const transitoLocal = JSON.parse(localStorage.getItem(CLAVE_TRANSITO_LOCAL) || "{}");
    const hallado = buscarContratoEnDiccionario(transitoLocal, idLote);

    if (!hallado) {
        alert(`⚠️ El contrato ${idLote} no se encuentra activo en tránsito.`);
        return false;
    }

    const contrato = normalizarContratoMacondo(hallado.contrato, hallado.clave);
    const claveFirebase = sanitizarClaveFirebase(contrato.id);

    // Verificación criptográfica de entrega si el contrato tiene tokenCierre de pwa-cliente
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

    const gpsCierre = await capturarCoordenadasGPS();
    const contratoFinalizado = {
        ...contrato,
        estado: "FINALIZADA",
        fechaFinalizacion: new Date().toISOString(),
        gpsCierre
    };

    // 1. Actualizar almacenamiento local (tránsito y paradas activas)
    delete transitoLocal[hallado.clave];
    delete transitoLocal[claveFirebase];
    localStorage.setItem(CLAVE_TRANSITO_LOCAL, JSON.stringify(transitoLocal));

    const paradasActuales = await obtenerParadasGuardadas();
    const paradasRestantes = paradasActuales.filter((p) => p.contratoId !== contrato.id);
    await guardarRutaZonificada(paradasRestantes);

    // 2. Migrar en Firebase: DELETE /transito_pedidos/{clave} + PUT /finalizados_pedidos/{clave}
    try {
        await Promise.all([
            eliminarRegistroFirebase(NODO_TRANSITO, claveFirebase),
            guardarRegistroFirebase(NODO_FINALIZADOS, claveFirebase, contratoFinalizado)
        ]);
        alert(
            `>>> REDENCIÓN EXITOSA:\n\nContrato ${contrato.id} validado y archivado en Firebase.\nHonorario liberado: $${Math.round(contrato.liquidacion.honorario_mensajero_cop).toLocaleString("es-CO")} COP.`
        );
    } catch (e) {
        console.error("⚠️ Error sincronizando cierre en Firebase:", e);
        alert(
            `>>> CIERRE LOCAL REGISTRADO:\n\nContrato ${contrato.id} cerrado localmente (pendiente de red para sincronizar).`
        );
    }

    if (typeof window.refrescarConsolaOperacionesUI === "function") {
        await window.refrescarConsolaOperacionesUI();
    }
    if (typeof window.renderizarParadasZonificadasUI === "function") {
        await window.renderizarParadasZonificadasUI();
    }
    sincronizarYRenderizarTransito();
    return true;
}

// =============================================================================
// 6. HISTORIAL AUDITADO DE PEDIDOS FINALIZADOS
// =============================================================================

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

    // Actualizar KPIs globales (sobre todos los finalizados)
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

    // Aplicar filtro de búsqueda si existe
    const termino = String(filtroTexto || "")
        .trim()
        .toLowerCase();
    const filtrados = termino
        ? todos.filter((item) =>
              [item.id, item.destinatario, item.direccion, item.puntoRecogida, item.tokenCierre].some((campo) =>
                  String(campo || "")
                      .toLowerCase()
                      .includes(termino)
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

// =============================================================================
// 7. MONITORES AUTOMÁTICOS DE VISTAS Y BINDINGS GLOBALES (WINDOW)
// =============================================================================

if (typeof window !== "undefined") {
    let intervaloPoolActivo = null;

    const iniciarMonitorPool = () => {
        sincronizarYRenderizarPool();
        sincronizarYRenderizarFinalizados();

        if (intervaloPoolActivo) clearInterval(intervaloPoolActivo);
        intervaloPoolActivo = setInterval(() => {
            const cont = document.getElementById("pool-pedidos-dinamico");
            if (cont && cont.offsetParent !== null && navigator.onLine) {
                sincronizarYRenderizarPool();
            }
        }, 10000);
    };

    document.addEventListener("modulosCargados", iniciarMonitorPool);

    // Detectar cambios de vista en el menú lateral / barra inferior de pwa-mensajero
    document.addEventListener("click", (e) => {
        const trigger = e.target.closest("[data-vista], [data-target], .nav-item, .menu-item");
        if (trigger) {
            setTimeout(() => {
                if (document.getElementById("pool-pedidos-dinamico")) {
                    sincronizarYRenderizarPool();
                }
                if (document.getElementById("finalizados-pedidos-dinamico")) {
                    sincronizarYRenderizarFinalizados();
                }
            }, 80);
        }
    });

    Object.assign(window, {
        normalizarContratoMacondo,
        convertirContratoAParadasRuta,
        inyectarContratoEnRutaActiva,
        guardarRutaZonificada,
        obtenerParadasGuardadas,
        obtenerParadasLocalStorage,
        obtenerRutaZonificada,
        actualizarEstadoPedido,
        capturarCoordenadasGPS,
        convertirArchivoBase64,
        eliminarParadaLocal,
        borrarRutaCompletaLocal,
        sincronizarYRenderizarPool,
        procesarCustodiaPorId,
        procesarCustodiaEnServidor,
        sincronizarYRenderizarTransito,
        liquidarEntregaEnAsfalto,
        sincronizarYRenderizarFinalizados,
        guardarUltimoEstadoNavegacion,
        obtenerUltimoEstadoNavegacion
    });
}
