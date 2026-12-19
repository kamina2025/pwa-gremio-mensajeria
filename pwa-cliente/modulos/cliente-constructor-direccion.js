/**
 * PROTOCOLO MACONDO SOLAR - CONSTRUCTOR ESTÁNDAR DE DIRECCIONES (CALI / COLOMBIA)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-constructor-direccion.js
 * Estrategia $0 USD: Memoria Territorial Firebase/Local -> Caché -> Overpass (Circuit Breaker) -> Photon -> Nominatim
 */

import { encolarPeticionNominatim } from "./cliente-tarifas-gps.js";
import { consultarBaseTerritorialCali } from "./cliente-geocode-db.js";

const VIAS_COLOMBIA = [
    { value: "Calle", label: "Calle (Cll)" },
    { value: "Carrera", label: "Carrera (Cra)" },
    { value: "Avenida", label: "Avenida (Av)" },
    { value: "Avenida Calle", label: "Av. Calle (AC)" },
    { value: "Avenida Carrera", label: "Av. Carrera (AK)" },
    { value: "Transversal", label: "Transversal (Tv)" },
    { value: "Diagonal", label: "Diagonal (Dg)" },
    { value: "Autopista", label: "Autopista (Aut)" },
    { value: "Circular", label: "Circular (Cir)" }
];

const BARRIOS_REFERENCIAS_CALI = [
    "Alfonso López", "Galería Alfonso López", "San Antonio", "Granada", "El Peñón",
    "Ciudad Jardín", "Pance", "El Ingenio", "Valle del Lili", "Capri", "Limonar",
    "Junín", "Santa Elena", "Alameda", "San Fernando", "Miraflores", "Tequendama",
    "Versalles", "San Vicente", "Flora Industrial", "La Flora", "La Campiña", "Vipasa",
    "Prados del Norte", "Salomia", "Popular", "Manzanares", "Villa Colombia", "La Base",
    "Chapinero", "Nueva Floresta", "Siete de Agosto", "Andrés Sanín", "Aguablanca",
    "Meléndez", "Unicentro", "Chipichape", "Cosmocentro", "Jardín Plaza", "Terminal de Transporte"
];

// Área metropolitana de Cali (South, West, North, East)
const CALI_BBOX_OVERPASS = "3.3200,-76.6200,3.5300,-76.4500";
const CALI_VIEWBOX_NOMINATIM = "-76.6200,3.5300,-76.4500,3.3200";
const CALI_CENTER = { lat: 3.4516, lon: -76.5320 };

const CACHE_GEO_KEY = "macondo_cli_geo_cache_v3";
const MAX_CACHE_ITEMS = 250;
const OVERPASS_COOLDOWN_MS = 120000; // 2 minutos de pausa si Overpass devuelve 429/502

let overpassBloqueadoHasta = 0;
let ultimoRequestOverpassMs = 0;
let colaOverpass = Promise.resolve();
const promesasEnVuelo = new Map();

function normalizarTipoVia(viaRaw) {
    const buscada = String(viaRaw || "").trim().toLowerCase().replace(/\s+/g, " ");
    const encontrada = VIAS_COLOMBIA.find((v) => v.value.toLowerCase() === buscada);
    return encontrada ? encontrada.value : String(viaRaw || "").trim();
}

function leerCacheGeo() {
    try {
        return JSON.parse(localStorage.getItem(CACHE_GEO_KEY)) || {};
    } catch {
        return {};
    }
}

function guardarCacheGeo(clave, valor) {
    try {
        const cache = leerCacheGeo();
        const keys = Object.keys(cache);
        if (keys.length >= MAX_CACHE_ITEMS) {
            delete cache[keys[0]];
        }
        cache[clave] = valor;
        localStorage.setItem(CACHE_GEO_KEY, JSON.stringify(cache));
    } catch {
        // Ignorar si almacenamiento está lleno
    }
}

export function montarConstructorDireccion({
    contenedorId,
    inputDestinoId,
    onDireccionActualizada
}) {
    const contenedor = document.getElementById(contenedorId);
    const inputOriginal = document.getElementById(inputDestinoId);
    if (!contenedor || !inputOriginal) return;

    const uid = inputDestinoId;
    let modoLibre = false;

    contenedor.innerHTML = `
        <div class="macondo-dir-builder" id="builder-${uid}" style="display:flex; flex-direction:column; gap:8px;">
            <div id="grid-estructurado-${uid}" style="display:grid; grid-template-columns: 1.3fr 1fr auto 0.9fr auto 0.9fr; gap:6px; align-items:center;">
                <select id="via-${uid}" aria-label="Tipo de vía" style="padding:10px 6px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.9rem;">
                    ${VIAS_COLOMBIA.map(v => `<option value="${v.value}">${v.label}</option>`).join("")}
                </select>
                <input type="text" id="num1-${uid}" placeholder="Ej: 7T Bis" aria-label="Número vía principal"
                    style="padding:10px 8px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.9rem; width:100%;" />
                <span style="font-weight:700; color:#94a3b8; text-align:center;">#</span>
                <input type="text" id="num2-${uid}" placeholder="Ej: 77" aria-label="Número vía cruce"
                    style="padding:10px 8px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.9rem; width:100%;" />
                <span style="font-weight:700; color:#94a3b8; text-align:center;">-</span>
                <input type="text" id="placa-${uid}" placeholder="Ej: 137" aria-label="Placa"
                    style="padding:10px 8px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.9rem; width:100%;" />
            </div>

            <div id="fila-barrio-${uid}" style="display:flex; align-items:center; gap:6px;">
                <input type="text" id="barrio-${uid}" list="lista-barrios-${uid}"
                    placeholder="Barrio o referencia cercana (Ej: Alfonso López, Galería, Unicentro...)"
                    aria-label="Barrio o punto de referencia"
                    style="padding:9px 10px; border-radius:8px; border:1px solid rgba(56,189,248,0.35); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.86rem; width:100%;" />
                <datalist id="lista-barrios-${uid}">
                    ${BARRIOS_REFERENCIAS_CALI.map(b => `<option value="${b}"></option>`).join("")}
                </datalist>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <small id="preview-${uid}" style="color:#38bdf8; font-family:monospace; font-size:0.8rem;">
                    Dirección estándar: pendiente...
                </small>
                <button type="button" id="toggle-modo-${uid}"
                    style="background:none; border:none; color:#fbbf24; font-size:0.78rem; text-decoration:underline; cursor:pointer; padding:0;">
                    ¿Solo lugar conocido? Escribir libre
                </button>
            </div>
        </div>
    `;

    inputOriginal.style.display = "none";

    const selVia = document.getElementById(`via-${uid}`);
    const inpNum1 = document.getElementById(`num1-${uid}`);
    const inpNum2 = document.getElementById(`num2-${uid}`);
    const inpPlaca = document.getElementById(`placa-${uid}`);
    const inpBarrio = document.getElementById(`barrio-${uid}`);
    const lblPreview = document.getElementById(`preview-${uid}`);
    const btnToggle = document.getElementById(`toggle-modo-${uid}`);
    const gridEstructurado = document.getElementById(`grid-estructurado-${uid}`);
    const filaBarrio = document.getElementById(`fila-barrio-${uid}`);

    let timerDebounce = null;
    let ultimaFirmaEmitida = "";

    const leerEstructura = () => ({
        viaTipo: selVia.value.trim(),
        viaNum: limpiarTokenVial(inpNum1.value),
        cruceNum: limpiarTokenVial(inpNum2.value),
        placa: limpiarTokenVial(inpPlaca.value),
        barrio: limpiarReferencia(inpBarrio.value)
    });

    const emitirCambio = () => {
        const estructurada = leerEstructura();
        const textoFormateado = formatearDireccionEstandar(estructurada);

        inputOriginal.value = textoFormateado;
        inputOriginal.dataset.viaTipo = estructurada.viaTipo;
        inputOriginal.dataset.viaNum = estructurada.viaNum;
        inputOriginal.dataset.cruceNum = estructurada.cruceNum;
        inputOriginal.dataset.placa = estructurada.placa;
        inputOriginal.dataset.barrio = estructurada.barrio;

        lblPreview.textContent = textoFormateado
            ? `📍 Estándar: ${textoFormateado}`
            : "Completa vía/cruce o barrio para ubicar en el mapa";

        clearTimeout(timerDebounce);
        timerDebounce = setTimeout(() => {
            const barrioValido = estructurada.barrio.length === 0 || estructurada.barrio.length >= 3;
            if (!barrioValido) return;

            const tieneVial = Boolean(estructurada.viaNum && (estructurada.cruceNum || estructurada.barrio.length >= 3));
            const tieneSoloBarrio = Boolean(!estructurada.viaNum && estructurada.barrio.length >= 4);
            const firmaActual = JSON.stringify({
                ...estructurada,
                barrio: estructurada.barrio.toLowerCase()
            });

            if (
                typeof onDireccionActualizada === "function" &&
                (tieneVial || tieneSoloBarrio) &&
                firmaActual !== ultimaFirmaEmitida
            ) {
                ultimaFirmaEmitida = firmaActual;
                onDireccionActualizada(textoFormateado, estructurada);
            }
        }, 750);
    };

    [selVia, inpNum1, inpNum2, inpPlaca, inpBarrio].forEach(el => {
        el.addEventListener("input", emitirCambio);
        el.addEventListener("change", emitirCambio);
    });

    btnToggle.addEventListener("click", () => {
        modoLibre = !modoLibre;
        if (modoLibre) {
            gridEstructurado.style.display = "none";
            filaBarrio.style.display = "none";
            lblPreview.style.display = "none";
            inputOriginal.style.display = "block";
            inputOriginal.focus();
            btnToggle.textContent = "Usar constructor de nomenclatura (Cra/Cll + Barrio)";
            delete inputOriginal.dataset.viaTipo;
            delete inputOriginal.dataset.viaNum;
            delete inputOriginal.dataset.cruceNum;
            delete inputOriginal.dataset.placa;
            delete inputOriginal.dataset.barrio;
        } else {
            gridEstructurado.style.display = "grid";
            filaBarrio.style.display = "flex";
            lblPreview.style.display = "block";
            inputOriginal.style.display = "none";
            btnToggle.textContent = "¿Solo lugar conocido? Escribir libre";
            ultimaFirmaEmitida = "";
            emitirCambio();
        }
    });
}

function limpiarTokenVial(valor) {
    return String(valor || "")
        .replace(/[#\-_,]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function limpiarReferencia(valor) {
    return String(valor || "")
        .replace(/[()]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function formatearDireccionEstandar({ viaTipo, viaNum, cruceNum, placa, barrio }) {
    let base = "";
    if (viaNum) {
        base = `${viaTipo} ${viaNum}`;
        if (cruceNum) base += ` # ${cruceNum}`;
        if (placa) base += ` - ${placa}`;
    }
    if (barrio) {
        return base ? `${base} (${barrio})` : barrio;
    }
    return base;
}

export function sincronizarValorEnConstructor(inputDestinoId, textoDireccion) {
    const inputOriginal = document.getElementById(inputDestinoId);
    if (!inputOriginal) return;

    const texto = String(textoDireccion || "").trim();
    inputOriginal.value = texto;

    const selVia = document.getElementById(`via-${inputDestinoId}`);
    const inpNum1 = document.getElementById(`num1-${inputDestinoId}`);
    const inpNum2 = document.getElementById(`num2-${inputDestinoId}`);
    const inpPlaca = document.getElementById(`placa-${inputDestinoId}`);
    const inpBarrio = document.getElementById(`barrio-${inputDestinoId}`);
    const lblPreview = document.getElementById(`preview-${inputDestinoId}`);

    if (!selVia || !inpNum1) return;

    if (!texto) {
        inpNum1.value = "";
        if (inpNum2) inpNum2.value = "";
        if (inpPlaca) inpPlaca.value = "";
        if (inpBarrio) inpBarrio.value = "";
        if (lblPreview) lblPreview.textContent = "Dirección estándar: pendiente...";
        delete inputOriginal.dataset.viaTipo;
        delete inputOriginal.dataset.viaNum;
        delete inputOriginal.dataset.cruceNum;
        delete inputOriginal.dataset.placa;
        delete inputOriginal.dataset.barrio;
        return;
    }

    const matchBarrio = texto.match(/\(([^)]+)\)\s*$/);
    const barrioExtraido = matchBarrio ? limpiarReferencia(matchBarrio[1]) : "";
    const sinBarrio = matchBarrio ? texto.replace(/\(([^)]+)\)\s*$/, "").trim() : texto;

    const matchVial = sinBarrio.match(
        /^(Carrera|Calle|Avenida Calle|Avenida Carrera|Avenida|Transversal|Diagonal|Autopista|Circular)\s+([0-9]+[a-zA-Z0-9\s]*?)(?:\s*#\s*([0-9]+[a-zA-Z0-9\s]*?))?(?:\s*-\s*([0-9]+))?$/i
    );

    if (matchVial) {
        const viaTipo = normalizarTipoVia(matchVial[1]);
        const viaNum = limpiarTokenVial(matchVial[2]);
        const cruceNum = limpiarTokenVial(matchVial[3] || "");
        const placa = limpiarTokenVial(matchVial[4] || "");

        selVia.value = viaTipo;
        inpNum1.value = viaNum;
        if (inpNum2) inpNum2.value = cruceNum;
        if (inpPlaca) inpPlaca.value = placa;
        if (inpBarrio) inpBarrio.value = barrioExtraido;
        if (lblPreview) lblPreview.textContent = `📍 Estándar: ${texto}`;

        inputOriginal.dataset.viaTipo = viaTipo;
        inputOriginal.dataset.viaNum = viaNum;
        inputOriginal.dataset.cruceNum = cruceNum;
        inputOriginal.dataset.placa = placa;
        inputOriginal.dataset.barrio = barrioExtraido;
    } else if (lblPreview) {
        lblPreview.textContent = `📍 Ubicación fijada: ${texto}`;
    }
}

export function obtenerEstructuraDesdeInput(inputEl) {
    if (!inputEl) return null;
    if (inputEl.dataset?.viaTipo && (inputEl.dataset?.viaNum || inputEl.dataset?.barrio)) {
        return {
            viaTipo: normalizarTipoVia(inputEl.dataset.viaTipo),
            viaNum: inputEl.dataset.viaNum || "",
            cruceNum: inputEl.dataset.cruceNum || "",
            placa: inputEl.dataset.placa || "",
            barrio: inputEl.dataset.barrio || ""
        };
    }

    const texto = String(inputEl.value || "").trim();
    const matchBarrio = texto.match(/\(([^)]+)\)\s*$/);
    const barrio = matchBarrio ? limpiarReferencia(matchBarrio[1]) : "";
    const sinBarrio = matchBarrio ? texto.replace(/\(([^)]+)\)\s*$/, "").trim() : texto;

    const match = sinBarrio.match(
        /^(Carrera|Calle|Avenida Calle|Avenida Carrera|Avenida|Transversal|Diagonal|Autopista|Circular)\s+([0-9]+[a-zA-Z0-9\s]*?)\s*#\s*([0-9]+[a-zA-Z0-9\s]*?)(?:\s*-\s*([0-9]+))?$/i
    );
    if (!match) return barrio ? { viaTipo: "", viaNum: "", cruceNum: "", placa: "", barrio } : null;

    return {
        viaTipo: normalizarTipoVia(match[1]),
        viaNum: limpiarTokenVial(match[2]),
        cruceNum: limpiarTokenVial(match[3]),
        placa: limpiarTokenVial(match[4] || ""),
        barrio
    };
}

function inferirViaPerpendicular(viaTipo) {
    const t = (viaTipo || "").toLowerCase();
    if (t.includes("carrera") || t.includes("transversal")) return "Calle";
    if (t.includes("calle") || t.includes("diagonal") || t.includes("autopista")) return "Carrera";
    return "Calle";
}

function construirRegexUnificadaOSM(viaTipo, numStr) {
    const baseTipo = viaTipo.replace(/^Avenida\s+/i, "(Avenida\\s+)?");
    const numBase = numStr.replace(/\b(bis|norte|sur|oeste|este)\b/gi, "").replace(/[a-z]+/gi, "").trim();
    const numExacto = numStr
        .replace(/\s+/g, "\\s*")
        .replace(/([0-9])([a-zA-Z])/g, "$1\\s*$2");

    const patronNumero = numBase && numBase !== numStr
        ? `(${numExacto}|${numBase})`
        : numExacto;

    return `^${baseTipo}\\s+${patronNumero}(\\s+(Norte|Sur|Oeste|Este))?$`;
}

function distanciaAproximadaMetros(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * 111320;
    const dLon = (lon2 - lon1) * 111320 * Math.cos((lat1 * Math.PI) / 180);
    return Math.hypot(dLat, dLon);
}

async function obtenerAnclaBarrioCali(barrio) {
    const clave = String(barrio || "").trim().toLowerCase();
    if (!clave || clave.length < 3) return null;

    const cacheKey = `ancla_${clave}`;
    const cache = leerCacheGeo();
    if (cache[cacheKey]) return cache[cacheKey];

    const querySector = clave.includes("cali") ? barrio : `${barrio}, Cali, Colombia`;

    let ancla = await buscarEnPhotonCali(querySector, false, null);
    if (!ancla) {
        ancla = await buscarEnNominatimEstricto(querySector, false, null);
    }

    if (ancla) {
        guardarCacheGeo(cacheKey, ancla);
    }
    return ancla;
}

function encolarPeticionOverpass(tareaFn) {
    const ejecucion = colaOverpass.then(async () => {
        if (Date.now() < overpassBloqueadoHasta) return null;
        const espera = Math.max(0, 1500 - (Date.now() - ultimoRequestOverpassMs));
        if (espera > 0) await new Promise(r => setTimeout(r, espera));
        ultimoRequestOverpassMs = Date.now();
        return tareaFn();
    });
    colaOverpass = ejecucion.catch(() => {});
    return ejecucion;
}

/**
 * Consulta Overpass API (1 única petición por cruce, con caché y Circuit Breaker ante 429/502).
 */
async function buscarInterseccionOverpassCali(viaTipo1, viaNum1, viaTipo2, viaNum2, anclaBarrio = null) {
    if (Date.now() < overpassBloqueadoHasta) return null;

    const cacheKey = `ovp_${viaTipo1}_${viaNum1}_${viaTipo2}_${viaNum2}`.toLowerCase();
    const cache = leerCacheGeo();
    if (cache[cacheKey]) return cache[cacheKey];

    const regex1 = construirRegexUnificadaOSM(viaTipo1, viaNum1);
    const regex2 = construirRegexUnificadaOSM(viaTipo2, viaNum2);

    const queryQL = `
        [out:json][timeout:5];
        way["highway"]["name"~"${regex1}",i](${CALI_BBOX_OVERPASS})->.w1;
        way["highway"]["name"~"${regex2}",i](${CALI_BBOX_OVERPASS})->.w2;
        (node(w.w1)(w.w2);node(w.w1)(around.w2:40););
        out body 6;
    `;

    return encolarPeticionOverpass(async () => {
        if (Date.now() < overpassBloqueadoHasta) return null;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5200);

        try {
            const resp = await fetch("https://overpass-api.de/api/interpreter", {
                method: "POST",
                signal: controller.signal,
                headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
                body: `data=${encodeURIComponent(queryQL)}`
            });

            if (resp.status === 429 || resp.status >= 500) {
                overpassBloqueadoHasta = Date.now() + OVERPASS_COOLDOWN_MS;
                console.warn(`⚠️ [OVERPASS_CIRCUIT_BREAKER]: HTTP ${resp.status}. Usando Photon/Nominatim por 2 min.`);
                return null;
            }
            if (!resp.ok) return null;

            const data = await resp.json();
            const nodos = (data?.elements || []).filter(el => typeof el.lat === "number" && typeof el.lon === "number");
            if (nodos.length === 0) return null;

            let elegido = nodos[0];
            if (anclaBarrio && nodos.length > 1) {
                elegido = nodos.reduce((mejor, actual) => {
                    const distMejor = distanciaAproximadaMetros(anclaBarrio.lat, anclaBarrio.lon, mejor.lat, mejor.lon);
                    const distActual = distanciaAproximadaMetros(anclaBarrio.lat, anclaBarrio.lon, actual.lat, actual.lon);
                    return distActual < distMejor ? actual : mejor;
                }, nodos[0]);
            }

            const resultado = {
                lat: Number(elegido.lat.toFixed(6)),
                lon: Number(elegido.lon.toFixed(6))
            };
            guardarCacheGeo(cacheKey, resultado);
            return resultado;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    });
}

/**
 * Geocodificador en cascada de alta precisión y baja latencia para Cali:
 * 1) Memoria Territorial Aprendida (LocalDB -> Firebase RTDB /mapa_territorial)
 * 2) Caché de sesión local + deduplicación de consultas en vuelo
 * 3) Overpass API (intersección topológica protegida por Circuit Breaker)
 * 4) Photon + Nominatim con ancla de barrio
 * 5) Respaldo directo al ancla del Barrio / Referencia
 */
export async function geocodificarDireccionEstructuradaCali(estructura, textoFallback = "") {
    const hitTerritorial = await consultarBaseTerritorialCali(estructura, textoFallback);
    if (hitTerritorial && typeof hitTerritorial.lat === "number" && typeof hitTerritorial.lon === "number") {
        return hitTerritorial;
    }

    const claveGlobal = JSON.stringify({ estructura, textoFallback }).toLowerCase();
    const cache = leerCacheGeo();
    if (cache[claveGlobal]) {
        return cache[claveGlobal];
    }

    if (promesasEnVuelo.has(claveGlobal)) {
        return promesasEnVuelo.get(claveGlobal);
    }

    const tarea = (async () => {
        const barrio = limpiarReferencia(estructura?.barrio || "");
        const anclaBarrio = barrio ? await obtenerAnclaBarrioCali(barrio) : null;

        const viaSoloTexto = estructura?.viaNum
            ? `${estructura.viaTipo} ${estructura.viaNum}${estructura.cruceNum ? ` ${estructura.cruceNum}` : ""}${estructura.placa ? ` ${estructura.placa}` : ""}`
            : String(textoFallback || "").replace(/\([^)]*\)/g, " ").replace(/#/g, " ").replace(/\s+/g, " ").trim();

        const tienePlacaExacta = Boolean(estructura?.placa);

        if (estructura && estructura.viaTipo && estructura.viaNum && estructura.cruceNum) {
            const viaCruce = inferirViaPerpendicular(estructura.viaTipo);
            const hitCruce = await buscarInterseccionOverpassCali(
                estructura.viaTipo,
                estructura.viaNum,
                viaCruce,
                estructura.cruceNum,
                anclaBarrio
            );
            if (hitCruce) {
                const res = {
                    ...hitCruce,
                    queryUsada: `${estructura.viaTipo} ${estructura.viaNum} con ${viaCruce} ${estructura.cruceNum}${barrio ? ` (${barrio})` : ""}`,
                    fuente: "OSM_CRUCE_EXACTO"
                };
                guardarCacheGeo(claveGlobal, res);
                return res;
            }
        }

        if (viaSoloTexto) {
            const candidatosQuery = [];
            if (barrio) {
                candidatosQuery.push(`${viaSoloTexto}, ${barrio}, Cali, Colombia`);
            }
            candidatosQuery.push(
                viaSoloTexto.toLowerCase().includes("cali") ? viaSoloTexto : `${viaSoloTexto}, Cali, Colombia`
            );

            for (const q of candidatosQuery) {
                const hitPhoton = await buscarEnPhotonCali(q, tienePlacaExacta, anclaBarrio);
                if (hitPhoton) {
                    const res = { ...hitPhoton, queryUsada: q, fuente: "PHOTON_OSM" };
                    guardarCacheGeo(claveGlobal, res);
                    return res;
                }

                const hitNominatim = await buscarEnNominatimEstricto(q, tienePlacaExacta, anclaBarrio);
                if (hitNominatim) {
                    const res = { ...hitNominatim, queryUsada: q, fuente: "NOMINATIM" };
                    guardarCacheGeo(claveGlobal, res);
                    return res;
                }
            }
        }

        if (anclaBarrio) {
            const res = {
                lat: anclaBarrio.lat,
                lon: anclaBarrio.lon,
                queryUsada: `Sector ${barrio}, Cali`,
                fuente: "REFERENCIA_BARRIO"
            };
            guardarCacheGeo(claveGlobal, res);
            return res;
        }

        return null;
    })();

    promesasEnVuelo.set(claveGlobal, tarea);
    try {
        return await tarea;
    } finally {
        promesasEnVuelo.delete(claveGlobal);
    }
}

async function buscarEnNominatimEstricto(query, exigirNumeroPuerta = false, anclaBarrio = null) {
    return encolarPeticionNominatim(async () => {
        const viewbox = anclaBarrio
            ? `${(anclaBarrio.lon - 0.025).toFixed(4)},${(anclaBarrio.lat + 0.025).toFixed(4)},${(anclaBarrio.lon + 0.025).toFixed(4)},${(anclaBarrio.lat - 0.025).toFixed(4)}`
            : CALI_VIEWBOX_NOMINATIM;

        const params = new URLSearchParams({
            format: "jsonv2",
            addressdetails: "1",
            countrycodes: "co",
            "accept-language": "es",
            viewbox,
            bounded: "1",
            q: query,
            limit: "5"
        });

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);

        try {
            const resp = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
                signal: controller.signal,
                headers: { Accept: "application/json" }
            });
            if (!resp.ok) return null;
            const data = await resp.json();
            if (!Array.isArray(data) || data.length === 0) return null;

            const tiposGenericos = new Set([
                "city", "town", "village", "municipality", "administrative"
            ]);

            const valido = data.find(d => {
                const clase = String(d.class || "").toLowerCase();
                const tipo = String(d.type || "").toLowerCase();
                if (tiposGenericos.has(tipo) || clase === "boundary") return false;

                if (exigirNumeroPuerta) {
                    if (tipo === "suburb" || tipo === "neighbourhood") return false;
                    if (clase === "highway" && !d.address?.house_number) return false;
                }
                return true;
            });

            if (!valido) return null;

            return {
                lat: Number(parseFloat(valido.lat).toFixed(6)),
                lon: Number(parseFloat(valido.lon).toFixed(6))
            };
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    });
}

async function buscarEnPhotonCali(query, exigirNumeroPuerta = false, anclaBarrio = null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const centroBusqueda = anclaBarrio || CALI_CENTER;

    try {
        const params = new URLSearchParams({
            q: query,
            lat: String(centroBusqueda.lat),
            lon: String(centroBusqueda.lon),
            limit: "6",
            lang: "default"
        });
        const resp = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
            signal: controller.signal
        });
        if (!resp.ok) return null;
        const json = await resp.json();
        const features = json?.features || [];

        const enCali = features.find(f => {
            const [lon, lat] = f?.geometry?.coordinates || [];
            const dentroCali = lat >= 3.32 && lat <= 3.53 && lon >= -76.62 && lon <= -76.45;
            if (!dentroCali) return false;

            const props = f?.properties || {};
            if (exigirNumeroPuerta) {
                if (props.osm_key === "highway" && !props.housenumber) return false;
                if (props.osm_value === "suburb" || props.osm_value === "neighbourhood") return false;
            }
            return true;
        });

        if (!enCali) return null;
        const [lon, lat] = enCali.geometry.coordinates;
        return {
            lat: Number(parseFloat(lat).toFixed(6)),
            lon: Number(parseFloat(lon).toFixed(6))
        };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}