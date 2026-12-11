/**
 * PROTOCOLO MACONDO SOLAR - MEMORIA TERRITORIAL APRENDIDA (FIREBASE RTDB + LOCAL-FIRST)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-geocode-db.js
 */

import { FIREBASE_DB_URL } from "./cliente-config.js";

const BASE_RTDB_URL = String(
    FIREBASE_DB_URL || "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com"
)
    .trim()
    .replace(/\/+$/, "");

const LOCAL_DB_KEY = "macondo_territorial_db_v2";
const MAX_LOCAL_ENTRIES = 600;
const FIREBASE_TIMEOUT_MS = 4500;
const consultasEnVuelo = new Map();

function leerIndiceLocal() {
    try {
        const raw = JSON.parse(localStorage.getItem(LOCAL_DB_KEY) || "{}");
        return raw && typeof raw === "object" ? raw : {};
    } catch {
        return {};
    }
}

function guardarEnIndiceLocal(clave, registro) {
    if (!clave) return;
    try {
        const db = leerIndiceLocal();
        db[clave] = registro;

        const claves = Object.keys(db);
        if (claves.length > MAX_LOCAL_ENTRIES) {
            const recortado = {};
            claves.slice(claves.length - MAX_LOCAL_ENTRIES).forEach((k) => {
                recortado[k] = db[k];
            });
            localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(recortado));
            return;
        }

        localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
    } catch (err) {
        console.warn("⚠️ [GEO_DB_LOCAL]: No se pudo guardar en localStorage:", err);
    }
}

function sanitizarClaveFirebase(clave) {
    return encodeURIComponent(
        String(clave || "")
            .trim()
            .replace(/[.#$\[\]\/]+/g, "_")
            .replace(/\s+/g, "_")
    );
}

function esCoordenadaEnCali(lat, lng) {
    return (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= 3.20 &&
        lat <= 3.65 &&
        lng >= -76.65 &&
        lng <= -76.25
    );
}

function limpiarTextoBase(texto) {
    return String(texto || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[#\-_,.]/g, " ")
        .replace(/(\d)([a-z])/g, "$1 $2")
        .replace(/([a-z])(\d)/g, "$1 $2")
        .replace(/\b(cali|colombia|valle del cauca)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function normalizarBarrioClave(barrioRaw) {
    return limpiarTextoBase(barrioRaw)
        .replace(/^barrio\s+/i, "")
        .trim();
}

export function normalizarClaveDireccion(texto) {
    const sinParentesis = String(texto || "").replace(/\([^)]*\)/g, " ");
    return limpiarTextoBase(sinParentesis);
}

function extraerTroncoViaConLetra(viaNumRaw) {
    return limpiarTextoBase(viaNumRaw)
        .replace(/\b(bis|ter|cuar|norte|sur|este|oeste)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function extraerBarrio(estructura, textoDireccion) {
    const desdeEstructura = normalizarBarrioClave(estructura?.barrio);
    if (desdeEstructura) return desdeEstructura;

    const matchParentesis = String(textoDireccion || "").match(/\(([^)]+)\)/);
    if (matchParentesis?.[1]) {
        return normalizarBarrioClave(matchParentesis[1]);
    }
    return "";
}

function construirClavesDireccion(estructura, textoDireccion) {
    const baseVia = normalizarClaveDireccion(textoDireccion);
    const barrio = extraerBarrio(estructura, textoDireccion);

    if (!baseVia) {
        return { claveConBarrio: "", claveSinBarrio: "", barrio: "" };
    }

    return {
        claveConBarrio: barrio ? `${baseVia}__${barrio}` : "",
        claveSinBarrio: baseVia,
        barrio
    };
}

function construirClavesCuadra(estructura, textoDireccion) {
    let viaTipo = estructura?.viaTipo || "";
    let viaNum = estructura?.viaNum || "";
    let cruceNum = estructura?.cruceNum || "";

    if (!viaTipo || !viaNum || !cruceNum) {
        const baseLimpia = normalizarClaveDireccion(textoDireccion);
        const match = baseLimpia.match(
            /^(calle|carrera|avenida calle|avenida carrera|avenida|transversal|diagonal|circular|autopista|pasaje)\s+([0-9]+(?:\s+[a-z]+)*)\s+([0-9]+(?:\s+[a-z]+)*)/i
        );
        if (match) {
            viaTipo = viaTipo || match[1];
            viaNum = viaNum || match[2];
            cruceNum = cruceNum || match[3];
        }
    }

    if (!viaTipo || !viaNum || !cruceNum) {
        return {
            cuadraConBarrio: "",
            cuadraSinBarrio: "",
            hermanaConBarrio: "",
            hermanaSinBarrio: "",
            varianteBisConBarrio: "",
            varianteBisSinBarrio: ""
        };
    }

    const baseCuadra = normalizarClaveDireccion(`${viaTipo} ${viaNum} ${cruceNum}`);
    const troncoVia = extraerTroncoViaConLetra(viaNum);
    const baseHermana = troncoVia
        ? `hermana__${normalizarClaveDireccion(`${viaTipo} ${troncoVia} ${cruceNum}`)}`
        : "";
    const baseBis = troncoVia
        ? normalizarClaveDireccion(`${viaTipo} ${troncoVia} bis ${cruceNum}`)
        : "";
    const barrio = extraerBarrio(estructura, textoDireccion);

    return {
        cuadraConBarrio: barrio ? `${baseCuadra}__${barrio}` : "",
        cuadraSinBarrio: baseCuadra,
        hermanaConBarrio: barrio && baseHermana ? `${baseHermana}__${barrio}` : "",
        hermanaSinBarrio: baseHermana,
        varianteBisConBarrio: barrio && baseBis && baseBis !== baseCuadra ? `${baseBis}__${barrio}` : "",
        varianteBisSinBarrio: baseBis && baseBis !== baseCuadra ? baseBis : ""
    };
}

async function fetchFirebaseJsonConTimeout(url, opciones = {}, timeoutMs = FIREBASE_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const resp = await fetch(url, {
            ...opciones,
            cache: "no-store",
            signal: controller.signal
        });
        if (!resp.ok) {
            console.warn(`⚠️ [GEO_DB_HTTP]: Respuesta HTTP ${resp.status} en ${url}`);
            return null;
        }
        return await resp.json();
    } catch (err) {
        console.warn(`⚠️ [GEO_DB_NET]: Fallo consultando Firebase (${err?.name || "Error"}):`, url);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Busca coordenadas verificadas primero en caché local (0 ms) y luego en Firebase RTDB:
 * 1) Exacta con barrio (ej. avenida_6_44__la_flora) -> Exacta base sin barrio (avenida_6_44)
 * 2) Cuadra exacta (ej. carrera_7_t_77)
 * 3) Vía hermana con misma letra dentro de /cuadras (ej. hermana__carrera_7_t_77 o carrera_7_t_bis_77)
 */
export async function consultarBaseTerritorialCali(estructura, textoDireccion) {
    const { claveConBarrio, claveSinBarrio } = construirClavesDireccion(estructura, textoDireccion);
    const {
        cuadraConBarrio,
        cuadraSinBarrio,
        hermanaConBarrio,
        hermanaSinBarrio,
        varianteBisConBarrio,
        varianteBisSinBarrio
    } = construirClavesCuadra(estructura, textoDireccion);

    const candidatasExactas = [...new Set([claveConBarrio, claveSinBarrio].filter(Boolean))];
    const candidatasCuadra = [...new Set([cuadraConBarrio, cuadraSinBarrio].filter(Boolean))];
    const candidatasHermanas = [
        ...new Set([hermanaConBarrio, hermanaSinBarrio, varianteBisConBarrio, varianteBisSinBarrio].filter(Boolean))
    ];

    if (
        candidatasExactas.length === 0 &&
        candidatasCuadra.length === 0 &&
        candidatasHermanas.length === 0
    ) {
        return null;
    }

    // 1. Consulta instantánea en índice local (0 ms): exactas -> cuadra -> hermana/bis
    const dbLocal = leerIndiceLocal();
    for (const claveCand of candidatasExactas) {
        const regLocal = dbLocal[claveCand];
        if (regLocal && esCoordenadaEnCali(Number(regLocal.lat), Number(regLocal.lng))) {
            console.log(`⚡ [GEO_DB_LOCAL]: Coordenada hallada al instante para "${claveCand}"`);
            return {
                lat: Number(regLocal.lat),
                lon: Number(regLocal.lng),
                queryUsada: `${regLocal.direccion_std} [DB Local]`,
                fuente: "DB_TERRITORIAL_LOCAL"
            };
        }
    }

    for (const claveLocalQuad of [...candidatasCuadra, ...candidatasHermanas]) {
        const regQuadLocal = dbLocal[`quad_${claveLocalQuad}`];
        if (regQuadLocal && esCoordenadaEnCali(Number(regQuadLocal.lat), Number(regQuadLocal.lng))) {
            console.log(`⚡ [GEO_DB_LOCAL_CUADRA]: Coordenada de cuadra/hermana hallada para "${claveLocalQuad}"`);
            return {
                lat: Number(regQuadLocal.lat),
                lon: Number(regQuadLocal.lng),
                queryUsada: `${regQuadLocal.direccion_std || textoDireccion} [Cuadra Local]`,
                fuente: "DB_TERRITORIAL_CUADRA_LOCAL"
            };
        }
    }

    const llaveDedup = `${candidatasExactas.join("|")}::${candidatasCuadra.join("|")}::${candidatasHermanas.join("|")}`;
    if (consultasEnVuelo.has(llaveDedup)) {
        return consultasEnVuelo.get(llaveDedup);
    }

    const promesaBusqueda = (async () => {
        // 2. Consulta exacta en Firebase Realtime Database (con barrio -> sin barrio)
        console.log("🔎 [GEO_DB_FIREBASE]: Buscando claves exactas ->", candidatasExactas);
        for (const claveCand of candidatasExactas) {
            const claveFb = sanitizarClaveFirebase(claveCand);
            const regExacto = await fetchFirebaseJsonConTimeout(
                `${BASE_RTDB_URL}/mapa_territorial/direcciones/${claveFb}.json`
            );

            if (regExacto && esCoordenadaEnCali(Number(regExacto.lat), Number(regExacto.lng))) {
                guardarEnIndiceLocal(claveCand, regExacto);
                console.log(`☁️ [GEO_DB_FIREBASE]: Coincidencia EXACTA recuperada para "${claveCand}"`);
                return {
                    lat: Number(regExacto.lat),
                    lon: Number(regExacto.lng),
                    queryUsada: `${regExacto.direccion_std || textoDireccion} [Verificada]`,
                    fuente: "DB_TERRITORIAL_EXACTA"
                };
            }
        }

        // 3. Interpolación por misma cuadra exacta en Firebase RTDB
        for (const cuadraCand of candidatasCuadra) {
            const cuadraFb = sanitizarClaveFirebase(cuadraCand);
            const regCuadra = await fetchFirebaseJsonConTimeout(
                `${BASE_RTDB_URL}/mapa_territorial/cuadras/${cuadraFb}.json`
            );

            if (regCuadra && esCoordenadaEnCali(Number(regCuadra.lat), Number(regCuadra.lng))) {
                guardarEnIndiceLocal(`quad_${cuadraCand}`, regCuadra);
                console.log(`🧭 [GEO_DB_FIREBASE]: Coincidencia de CUADRA recuperada para "${cuadraCand}"`);
                const etiquetaVia = estructura?.viaTipo
                    ? `${estructura.viaTipo} ${estructura.viaNum} # ${estructura.cruceNum}`
                    : textoDireccion;
                return {
                    lat: Number(regCuadra.lat),
                    lon: Number(regCuadra.lng),
                    queryUsada: `Cuadra ${etiquetaVia} [Aprox. DB]`,
                    fuente: "DB_TERRITORIAL_CUADRA"
                };
            }
        }

        // 4. Relación por Vía Hermana con misma letra dentro de /mapa_territorial/cuadras
        for (const hermanaCand of candidatasHermanas) {
            const hermanaFb = sanitizarClaveFirebase(hermanaCand);
            const regHermana = await fetchFirebaseJsonConTimeout(
                `${BASE_RTDB_URL}/mapa_territorial/cuadras/${hermanaFb}.json`
            );

            if (regHermana && esCoordenadaEnCali(Number(regHermana.lat), Number(regHermana.lng))) {
                guardarEnIndiceLocal(`quad_${hermanaCand}`, regHermana);
                console.log(`🔗 [GEO_DB_FIREBASE]: Coincidencia por VÍA HERMANA recuperada para "${hermanaCand}"`);
                const etiquetaVia = estructura?.viaTipo
                    ? `${estructura.viaTipo} ${estructura.viaNum} # ${estructura.cruceNum}`
                    : textoDireccion;
                return {
                    lat: Number(regHermana.lat),
                    lon: Number(regHermana.lng),
                    queryUsada: `Vía hermana ${etiquetaVia} [Aprox. DB]`,
                    fuente: "DB_TERRITORIAL_VIA_HERMANA"
                };
            }
        }

        return null;
    })();

    consultasEnVuelo.set(llaveDedup, promesaBusqueda);
    try {
        return await promesaBusqueda;
    } finally {
        consultasEnVuelo.delete(llaveDedup);
    }
}

/**
 * Registra o corrige una coordenada verificada en localStorage y Firebase RTDB:
 * - Guarda en /mapa_territorial/direcciones (con barrio y sin barrio)
 * - Guarda en /mapa_territorial/cuadras (cuadra exacta + clave hermana__<tronco> con misma letra)
 */
export async function registrarCoordenadaVerificada({
    direccion,
    estructura = {},
    lat,
    lng,
    fuente = "PIN_CLIENTE"
}) {
    const { claveConBarrio, claveSinBarrio, barrio } = construirClavesDireccion(estructura, direccion);
    const numLat = Number(lat);
    const numLng = Number(lng);

    if ((!claveConBarrio && !claveSinBarrio) || !esCoordenadaEnCali(numLat, numLng)) {
        console.warn("⚠️ [GEO_DB]: Coordenada descartada por estar fuera de rango Cali o clave vacía.");
        return false;
    }

    const ahoraIso = new Date().toISOString();
    const barrioFinal = barrio || normalizarBarrioClave(estructura.barrio) || "";

    const registroCompleto = {
        direccion_std: String(direccion).trim(),
        via_tipo: estructura.viaTipo || "",
        via_num: estructura.viaNum || "",
        cruce_num: estructura.cruceNum || "",
        placa: estructura.placa || "",
        barrio: barrioFinal,
        lat: Number(numLat.toFixed(6)),
        lng: Number(numLng.toFixed(6)),
        fuente,
        actualizado_en: ahoraIso
    };

    const {
        cuadraConBarrio,
        cuadraSinBarrio,
        hermanaConBarrio,
        hermanaSinBarrio
    } = construirClavesCuadra(estructura, direccion);

    // 1. Guardar inmediatamente en localStorage (0 ms para próximas consultas)
    if (claveConBarrio) {
        guardarEnIndiceLocal(claveConBarrio, registroCompleto);
    }
    if (claveSinBarrio) {
        guardarEnIndiceLocal(claveSinBarrio, {
            ...registroCompleto,
            direccion_std: String(direccion).replace(/\s*\([^)]*\)/g, "").trim()
        });
    }
    if (cuadraSinBarrio) {
        guardarEnIndiceLocal(`quad_${cuadraSinBarrio}`, registroCompleto);
    }
    if (hermanaSinBarrio) {
        guardarEnIndiceLocal(`quad_${hermanaSinBarrio}`, registroCompleto);
    }

    // 2. Sincronizar en Firebase Realtime Database (solo sobre /direcciones y /cuadras autorizados)
    const peticiones = [];
    const clavesSincronizadas = [];

    if (claveConBarrio) {
        const fbConBarrio = sanitizarClaveFirebase(claveConBarrio);
        clavesSincronizadas.push(fbConBarrio);
        peticiones.push(
            fetch(`${BASE_RTDB_URL}/mapa_territorial/direcciones/${fbConBarrio}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(registroCompleto)
            })
        );
    }

    if (claveSinBarrio) {
        const fbSinBarrio = sanitizarClaveFirebase(claveSinBarrio);
        clavesSincronizadas.push(fbSinBarrio);
        peticiones.push(
            fetch(`${BASE_RTDB_URL}/mapa_territorial/direcciones/${fbSinBarrio}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...registroCompleto,
                    direccion_std: String(direccion).replace(/\s*\([^)]*\)/g, "").trim(),
                    barrio_referencia: barrioFinal
                })
            })
        );
    }

    const payloadCuadra = {
        via_tipo: registroCompleto.via_tipo,
        via_num: registroCompleto.via_num,
        cruce_num: registroCompleto.cruce_num,
        barrio: barrioFinal,
        lat: registroCompleto.lat,
        lng: registroCompleto.lng,
        actualizado_en: ahoraIso
    };

    const clavesCuadraUnicas = [
        ...new Set([cuadraConBarrio, cuadraSinBarrio, hermanaConBarrio, hermanaSinBarrio].filter(Boolean))
    ];

    for (const claveQuad of clavesCuadraUnicas) {
        const fbQuad = sanitizarClaveFirebase(claveQuad);
        peticiones.push(
            fetch(`${BASE_RTDB_URL}/mapa_territorial/cuadras/${fbQuad}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payloadCuadra)
            })
        );
    }

    try {
        const resultados = await Promise.all(peticiones);
        const ok = resultados.every((r) => r.ok);
        if (ok) {
            console.log(
                `✅ [GEO_DB_FIREBASE]: Coordenada sincronizada en /mapa_territorial (${clavesSincronizadas.join(" + ")})`
            );
        } else {
            console.warn(
                "⚠️ [GEO_DB_HTTP]: Alguna escritura en /mapa_territorial devolvió error:",
                resultados.map((r) => r.status)
            );
        }
        return ok;
    } catch (err) {
        console.warn("⚠️ [GEO_DB_OFFLINE]: Guardado solo en caché local; se sincronizará al haber red:", err);
        return false;
    }
}