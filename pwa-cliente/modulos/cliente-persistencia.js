/**
 * PROTOCOLO MACONDO SOLAR - PERSISTENCIA LOCAL-FIRST Y NODO FIREBASE
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-persistencia.js
 */

import { FIREBASE_DB_URL, STORAGE_KEYS } from "./cliente-config.js";

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

const REQUEST_TIMEOUT_MS = 10000;
const KEY_LIBRETA_CONTACTOS = STORAGE_KEYS.LIBRETA_CONTACTOS || "MACONDO_LIBRETA_CONTACTOS";

export function sanitizarClaveFirebase(idContrato) {
    return encodeURIComponent(
        String(idContrato ?? "").trim().replace(/[.#$\[\]\/]/g, "_")
    );
}

function normalizarIdComparable(idContrato) {
    return String(idContrato ?? "")
        .trim()
        .replace(/^#+/, "")
        .toUpperCase();
}

export function normalizarTelefonoComparable(telRaw) {
    let digitos = String(telRaw ?? "").replace(/\D/g, "");
    if (digitos.length === 12 && digitos.startsWith("573")) {
        digitos = digitos.slice(2);
    }
    return digitos;
}

function extraerEtiquetaCortaDireccion(dirRaw) {
    const dir = String(dirRaw || "").trim();
    if (!dir) return "";
    const matchBarrio = dir.match(/\(([^)]+)\)/);
    if (matchBarrio && matchBarrio[1]) return matchBarrio[1].trim().slice(0, 22);
    return dir.split(",")[0].slice(0, 22);
}

async function fetchConTimeout(url, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        return await fetch(url, {
            ...init,
            signal: controller ? controller.signal : undefined
        });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// ============================================================================
// FIREBASE REALTIME DATABASE (SINCRONIZACIÓN Y CONSULTA DE CONTRATOS)
// ============================================================================
function normalizarParadasAdicionales(paradas) {
    if (!Array.isArray(paradas)) return [];
    return paradas.map((parada, idx) => {
        if (!parada || typeof parada !== "object") return parada;
        return {
            ...parada,
            orden: parada.orden ?? idx + 2,
            ...(parada.idParada ? { idParada: String(parada.idParada).trim() } : {}),
            ...(parada.tokenCierre ? { tokenCierre: String(parada.tokenCierre).trim().toUpperCase() } : {}),
            estado: parada.estado || "PENDIENTE",
            confirmadoPorDestinatario: Boolean(parada.confirmadoPorDestinatario)
        };
    });
}

function sanitizarPayloadPoolParaNube(pedido) {
    const copia = { ...pedido };

    if (Array.isArray(copia.paradasAdicionales)) {
        copia.paradasAdicionales = normalizarParadasAdicionales(copia.paradasAdicionales);
    }

    const dataUrl = copia.finanzasExternas?.voucherMercancia?.dataUrl;
    if (typeof dataUrl === "string" && dataUrl.length > 240000) {
        copia.finanzasExternas = {
            ...copia.finanzasExternas,
            voucherMercancia: {
                ...copia.finanzasExternas.voucherMercancia,
                dataUrl: null,
                notaTamano: "Comprobante verificado por SHA-256 en dispositivo emisor"
            }
        };
    }

    return copia;
}

export async function publicarPedidoEnFirebase(pedido) {
    if (!pedido || !pedido.id) {
        console.warn("⚠️ [FIREBASE_CLIENTE]: Contrato inválido o sin ID; publicación abortada.");
        return false;
    }

    const claveSegura = sanitizarClaveFirebase(pedido.id);
    const ahoraIso = new Date().toISOString();
    const payloadPool = {
        ...sanitizarPayloadPoolParaNube(pedido),
        estado: "POOL_DISPONIBLE",
        publicadoPoolAt: ahoraIso,
        ultimaActualizacion: ahoraIso
    };

    const res = await fetchConTimeout(`${BASE_RTDB_URL}/pool_pedidos/${claveSegura}.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadPool)
    });

    if (!res.ok) {
        throw new Error(`HTTP ${res.status} al publicar en Firebase`);
    }

    console.log(`✅ [POOL_EMIT_OK]: Contrato ${pedido.id} publicado en /pool_pedidos/${claveSegura}`);
    return true;
}

export async function consultarContratoEnFirebase(idContrato) {
    if (!idContrato) return null;
    const claveSegura = sanitizarClaveFirebase(idContrato);
    const nodos = ["transito_pedidos", "pool_pedidos", "finalizados_pedidos"];

    for (const nodo of nodos) {
        try {
            const res = await fetchConTimeout(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, {
                cache: "no-store"
            });
            if (!res.ok) continue;
            const data = await res.json();
            if (data && typeof data === "object" && (data.id || data.destino || data.direccion)) {
                return { ...data, _nodoOrigen: nodo };
            }
        } catch {
            // Continuar con siguiente nodo o fallback local
        }
    }
    return null;
}

export async function notificarRecepcionEnFirebase(
    idContrato,
    fechaEntregaIso,
    actaRecepcion = null,
    idParada = null
) {
    if (!navigator.onLine || !idContrato) return false;

    const claveSegura = sanitizarClaveFirebase(idContrato);
    const ahoraIso = new Date().toISOString();
    const fechaIso = fechaEntregaIso || ahoraIso;
    const confirmacionMs = Date.parse(fechaIso) || Date.now();
    const paradaObjetivo = String(idParada || actaRecepcion?.paradaId || actaRecepcion?.idParada || "").trim();
    const idParadaComparable = normalizarIdComparable(paradaObjetivo);
    const esIntermediaRef = /-P\d+$/i.test(paradaObjetivo);

    const nodosCandidatos = ["transito_pedidos", "finalizados_pedidos"];
    for (const nodo of nodosCandidatos) {
        try {
            const checkResp = await fetchConTimeout(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, {
                cache: "no-store"
            });
            if (!checkResp.ok) continue;

            const existente = await checkResp.json();
            if (!existente || typeof existente !== "object" || !existente.id) continue;

            const tieneParadasAdicionales =
                Array.isArray(existente.paradasAdicionales) && existente.paradasAdicionales.length > 0;

            let patchPayload = {
                ultimaActualizacion: ahoraIso
            };

            if (tieneParadasAdicionales && idParadaComparable && esIntermediaRef) {
                let paradaEncontrada = false;
                const paradasActualizadas = existente.paradasAdicionales.map((p) => {
                    if (!p || typeof p !== "object") return p;
                    const esLaParada = normalizarIdComparable(p.idParada) === idParadaComparable;
                    if (!esLaParada) return p;
                    paradaEncontrada = true;
                    return {
                        ...p,
                        estado: "ENTREGADO",
                        confirmadoPorDestinatario: true,
                        fechaEntrega: fechaIso,
                        fechaConfirmacionDestinatario: fechaIso,
                        ...(actaRecepcion && typeof actaRecepcion === "object"
                            ? { actaRecepcionDestinatario: actaRecepcion }
                            : {})
                    };
                });

                if (!paradaEncontrada) {
                    console.warn(`⚠️ [FIREBASE_RECEPTOR]: Parada ${paradaObjetivo} no encontrada en ${idContrato}; se aborta escritura en raíz.`);
                    return false;
                }

                patchPayload.paradasAdicionales = paradasActualizadas;
            } else {
                patchPayload = {
                    ...patchPayload,
                    estado: "ENTREGADO",
                    estadoOperativo: "ENTREGADO",
                    confirmadoPorDestinatario: true,
                    fechaConfirmacionDestinatario: fechaIso,
                    cierre: {
                        ...(existente.cierre && typeof existente.cierre === "object"
                            ? existente.cierre
                            : {}),
                        confirmadoPorDestinatario: true,
                        fechaConfirmacionDestinatario: fechaIso
                    },
                    tiempos: {
                        ...(existente.tiempos && typeof existente.tiempos === "object"
                            ? existente.tiempos
                            : {}),
                        confirmacionDestinatarioMs: confirmacionMs
                    }
                };

                if (actaRecepcion && typeof actaRecepcion === "object") {
                    patchPayload.actaRecepcionDestinatario = actaRecepcion;
                }
            }

            const patchResp = await fetchConTimeout(`${BASE_RTDB_URL}/${nodo}/${claveSegura}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(patchPayload)
            });

            if (patchResp.ok) {
                console.log(
                    `✅ [FIREBASE_RECEPTOR]: Confirmación registrada en /${nodo}/${claveSegura}` +
                        (paradaObjetivo ? ` (parada ${paradaObjetivo})` : "")
                );
                return true;
            }
        } catch (err) {
            console.warn(`⚠️ [FIREBASE_RECEPTOR]: Fallo actualizando /${nodo}/${claveSegura}:`, err);
        }
    }

    return false;
}

// ============================================================================
// BITÁCORA LOCAL DE PEDIDOS (localStorage)
// ============================================================================
export function obtenerEnviosLocales() {
    try {
        const lista = JSON.parse(localStorage.getItem(STORAGE_KEYS.POOL_PEDIDOS) || "[]");
        return Array.isArray(lista) ? lista : [];
    } catch {
        return [];
    }
}

export async function guardarPedidoEnPool(pedido, sincronizarNube = true) {
    if (!pedido || !pedido.id) return false;

    const pedidoNormalizado = Array.isArray(pedido.paradasAdicionales)
        ? {
              ...pedido,
              paradasAdicionales: normalizarParadasAdicionales(pedido.paradasAdicionales)
          }
        : { ...pedido };

    try {
        const actuales = obtenerEnviosLocales();
        const idBuscado = normalizarIdComparable(pedidoNormalizado.id);
        const idx = actuales.findIndex((p) => normalizarIdComparable(p?.id) === idBuscado);

        if (idx !== -1) {
            const previo = actuales[idx];
            const yaEstabaEntregado =
                previo.estado === "ENTREGADO" || previo.estadoOperativo === "ENTREGADO";
            actuales[idx] = yaEstabaEntregado
                ? {
                      ...previo,
                      ...pedidoNormalizado,
                      estado: "ENTREGADO",
                      estadoOperativo: "ENTREGADO",
                      confirmadoPorDestinatario:
                          previo.confirmadoPorDestinatario ??
                          pedidoNormalizado.confirmadoPorDestinatario,
                      fechaConfirmacionDestinatario:
                          previo.fechaConfirmacionDestinatario ||
                          pedidoNormalizado.fechaConfirmacionDestinatario,
                      actaRecepcionDestinatario:
                          previo.actaRecepcionDestinatario ||
                          pedidoNormalizado.actaRecepcionDestinatario
                  }
                : { ...previo, ...pedidoNormalizado };
        } else {
            actuales.unshift(pedidoNormalizado);
        }

        localStorage.setItem(STORAGE_KEYS.POOL_PEDIDOS, JSON.stringify(actuales));
    } catch (e) {
        console.warn("⚠️ [STORAGE_CLIENTE]: Error guardando envío en localStorage:", e);
    }

    if (sincronizarNube && pedidoNormalizado.estado !== "ENTREGADO") {
        return await publicarPedidoEnFirebase(pedidoNormalizado);
    }

    return true;
}

export function limpiarEnviosLocales() {
    localStorage.removeItem(STORAGE_KEYS.POOL_PEDIDOS);
}

// ============================================================================
// LIBRETA DE CONTACTOS LOCAL (PC + ANDROID + iOS)
// ============================================================================
export function obtenerLibretaContactos() {
    try {
        const lista = JSON.parse(localStorage.getItem(KEY_LIBRETA_CONTACTOS) || "[]");
        return Array.isArray(lista) ? lista : [];
    } catch {
        return [];
    }
}

export function guardarContactoEnLibreta(contacto = {}) {
    const nombre = String(contacto.nombre || "").trim();
    const direccion = String(contacto.direccion || "").trim();
    const tel = normalizarTelefonoComparable(contacto.telefono);

    if (!nombre || !direccion) {
        return { ok: false, error: "Nombre y dirección son obligatorios." };
    }

    const actuales = obtenerLibretaContactos();
    const idExistente = contacto.id && !String(contacto.id).startsWith("rec_")
        ? String(contacto.id)
        : null;

    const matchDuplicado = !idExistente
        ? actuales.find(
              (c) =>
                  (tel && normalizarTelefonoComparable(c.telefono) === tel &&
                      String(c.direccion || "").trim().toLowerCase() === direccion.toLowerCase()) ||
                  (String(c.nombre || "").trim().toLowerCase() === nombre.toLowerCase() &&
                      String(c.direccion || "").trim().toLowerCase() === direccion.toLowerCase())
          )
        : null;

    const idFinal = idExistente || matchDuplicado?.id || `cnt_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const latNum = Number(contacto.lat);
    const lngNum = Number(contacto.lng);

    const nuevo = {
        id: idFinal,
        alias: String(contacto.alias || "").trim(),
        nombre,
        telefono: tel,
        direccion,
        nota: String(contacto.nota || "").trim(),
        lat: Number.isFinite(latNum) ? latNum : null,
        lng: Number.isFinite(lngNum) ? lngNum : null,
        actualizadoAt: new Date().toISOString()
    };

    const idx = actuales.findIndex((c) => c.id === idFinal);
    if (idx !== -1) {
        actuales[idx] = { ...actuales[idx], ...nuevo };
    } else {
        actuales.unshift(nuevo);
    }

    try {
        localStorage.setItem(KEY_LIBRETA_CONTACTOS, JSON.stringify(actuales));
        return { ok: true, contacto: nuevo };
    } catch (err) {
        console.error(`❌ [LIBRETA_CONTACTOS]: Error guardando en [${KEY_LIBRETA_CONTACTOS}]:`, err);
        return { ok: false, error: "No se pudo guardar en el almacenamiento local." };
    }
}

export function eliminarContactoDeLibreta(id) {
    if (!id) return false;
    try {
        const filtrados = obtenerLibretaContactos().filter((c) => c.id !== id);
        localStorage.setItem(KEY_LIBRETA_CONTACTOS, JSON.stringify(filtrados));
        return true;
    } catch {
        return false;
    }
}

// ============================================================================
// ATAJOS UX: ÚLTIMO ENVÍO, LUGARES Y CONTACTOS FRECUENTES (CON FRECUENCIA + GPS)
// ============================================================================
export function obtenerUltimoEnvioRemitente() {
    const envios = obtenerEnviosLocales();
    return envios.find((e) => e && e.puntoRecogida && (e.direccion || e.destino)) || null;
}

export function obtenerLugaresFrecuentes(maxItems = 4) {
    const mapa = new Map();
    const resultado = [];

    const perfil = obtenerPerfilCiudadano();
    let clavePerfil = "";
    if (perfil.direccion) {
        const dirPerfil =
            perfil.barrio && !perfil.direccion.includes("(")
                ? `${perfil.direccion} (${perfil.barrio})`
                : perfil.direccion;
        clavePerfil = dirPerfil.trim().toLowerCase();
        resultado.push({
            etiqueta: "Mi dirección",
            direccion: dirPerfil,
            nombre: perfil.nombre || "",
            telefono: normalizarTelefonoComparable(perfil.telefono),
            lat: Number.isFinite(Number(perfil.lat)) ? Number(perfil.lat) : null,
            lng: Number.isFinite(Number(perfil.lng)) ? Number(perfil.lng) : null,
            usos: 999
        });
    }

    for (const e of obtenerEnviosLocales()) {
        const dir = String(e?.puntoRecogida || "").trim();
        if (!dir) continue;
        const clave = dir.toLowerCase();
        if (clave === clavePerfil) continue;

        const latVal = Number(e?.latOrigen ?? e?.coordsOrigen?.lat);
        const lngVal = Number(e?.lngOrigen ?? e?.coordsOrigen?.lng);

        if (mapa.has(clave)) {
            const actual = mapa.get(clave);
            actual.usos += 1;
            if (actual.lat === null && Number.isFinite(latVal)) actual.lat = latVal;
            if (actual.lng === null && Number.isFinite(lngVal)) actual.lng = lngVal;
        } else {
            mapa.set(clave, {
                etiqueta: extraerEtiquetaCortaDireccion(dir),
                direccion: dir,
                nombre: e.remitente || "",
                telefono: normalizarTelefonoComparable(e.telefonoRemitente),
                lat: Number.isFinite(latVal) ? latVal : null,
                lng: Number.isFinite(lngVal) ? lngVal : null,
                usos: 1,
                ultimoUsoMs: Date.parse(e?.fechaCreacion || "") || 0
            });
        }
    }

    const ordenados = Array.from(mapa.values()).sort(
        (a, b) => b.usos - a.usos || b.ultimoUsoMs - a.ultimoUsoMs
    );

    for (const item of ordenados) {
        if (resultado.length >= maxItems) break;
        resultado.push(item);
    }

    return resultado;
}

export function obtenerDestinatariosRecientes(maxItems = 4) {
    const mapa = new Map();

    for (const e of obtenerEnviosLocales()) {
        const nombre = String(e?.destinatario || "").trim();
        const dir = String(e?.direccion || e?.destino || "").trim();
        const tel = normalizarTelefonoComparable(e?.telefono || e?.telefonoDestinatario);
        if (!nombre || !dir) continue;

        const clave = tel ? `${tel}|${dir.toLowerCase()}` : `${nombre.toLowerCase()}|${dir.toLowerCase()}`;
        const latVal = Number(e?.lat ?? e?.coordsDestino?.lat);
        const lngVal = Number(e?.lng ?? e?.coordsDestino?.lng);
        const fechaMs = Date.parse(e?.fechaCreacion || "") || 0;

        if (mapa.has(clave)) {
            const actual = mapa.get(clave);
            actual.usos += 1;
            if (fechaMs > actual.ultimoUsoMs) {
                actual.ultimoUsoMs = fechaMs;
                actual.nombre = nombre;
            }
            if (actual.lat === null && Number.isFinite(latVal)) actual.lat = latVal;
            if (actual.lng === null && Number.isFinite(lngVal)) actual.lng = lngVal;
        } else {
            const corto = nombre.split(" ")[0].slice(0, 14);
            const zona = extraerEtiquetaCortaDireccion(dir);
            mapa.set(clave, {
                etiqueta: zona ? `${corto} · ${zona}` : corto,
                nombre,
                telefono: tel,
                direccion: dir,
                lat: Number.isFinite(latVal) ? latVal : null,
                lng: Number.isFinite(lngVal) ? lngVal : null,
                usos: 1,
                ultimoUsoMs: fechaMs
            });
        }
    }

    return Array.from(mapa.values())
        .sort((a, b) => b.usos - a.usos || b.ultimoUsoMs - a.ultimoUsoMs)
        .slice(0, maxItems);
}

/**
 * Busca dirección y coordenadas previas (prioriza Libreta Local sobre el historial).
 */
export function buscarContactoFrecuentePorTelefono(telefonoRaw) {
    const tel = normalizarTelefonoComparable(telefonoRaw);
    if (!tel) return null;

    const guardado = obtenerLibretaContactos().find(
        (c) => normalizarTelefonoComparable(c.telefono) === tel
    );
    if (guardado) return guardado;

    const candidatos = obtenerDestinatariosRecientes(30);
    return candidatos.find((c) => c.telefono === tel) || null;
}

// ============================================================================
// PERFIL Y CONFIGURACIONES DEL CIUDADANO
// ============================================================================
export function obtenerPerfilCiudadano() {
    const clave = STORAGE_KEYS.PERFIL_CIUDADANO || "MACONDO_PERFIL_CIUDADANO";
    try {
        const raw = localStorage.getItem(clave);
        const perfil = raw ? JSON.parse(raw) : {};
        return perfil && typeof perfil === "object" ? perfil : {};
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_PERFIL]: Error leyendo [${clave}]:`, err);
        return {};
    }
}

export function guardarPerfilLocal(perfil) {
    const clave = STORAGE_KEYS.PERFIL_CIUDADANO || "MACONDO_PERFIL_CIUDADANO";
    try {
        localStorage.setItem(clave, JSON.stringify(perfil));
        return true;
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_PERFIL]: Error escribiendo en [${clave}]:`, err);
        return false;
    }
}

export function obtenerConfigCiudadano() {
    const clave = STORAGE_KEYS.CONFIG_CIUDADANO || "MACONDO_CONFIG_CIUDADANO";
    const defaults = { autocompletar: true, pagoDefault: "EFECTIVO_ORIGEN" };
    try {
        const parsed = JSON.parse(localStorage.getItem(clave) || "null");
        return parsed && typeof parsed === "object" ? { ...defaults, ...parsed } : defaults;
    } catch {
        return defaults;
    }
}

export function guardarConfigLocal(cfg) {
    const clave = STORAGE_KEYS.CONFIG_CIUDADANO || "MACONDO_CONFIG_CIUDADANO";
    try {
        localStorage.setItem(clave, JSON.stringify(cfg));
        return true;
    } catch (err) {
        console.error(`❌ [PERSISTENCIA_CONFIG]: Error escribiendo en [${clave}]:`, err);
        return false;
    }
}