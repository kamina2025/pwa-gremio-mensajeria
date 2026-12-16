/**
 * PROTOCOLO MACONDO SOLAR - ACORDEONES DE SOLICITUD, GEOCODING Y APRENDIZAJE TERRITORIAL
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/remitente/remitente-geo-acordeones.js
 */

import { estadoCliente } from "../cliente-config.js";
import { obtenerCoordenadasGPS } from "../cliente-tarifas-gps.js";
import { actualizarMapaVerificacionCliente } from "../cliente-mapa-verificacion.js";
import {
    montarConstructorDireccion,
    geocodificarDireccionEstructuradaCali,
    sincronizarValorEnConstructor,
    obtenerEstructuraDesdeInput
} from "../cliente-constructor-direccion.js";
import { registrarCoordenadaVerificada } from "../cliente-geocode-db.js";
import { actualizarResumenPedidoNegocio } from "../cliente-negocios.js";

const ultimasCoordsAprendidas = { ORIGEN: "", DESTINO: "" };
const timersAprendizajePin = { ORIGEN: null, DESTINO: null };
const secuenciaGeocoding = { ORIGEN: 0, DESTINO: 0, NEGOCIO: 0 };
const ultimaFirmaConsulta = { ORIGEN: "", DESTINO: "", NEGOCIO: "" };

function barrioListoParaConsultar(estructura) {
    const barrio = String(estructura?.barrio || "").trim();
    return barrio.length === 0 || barrio.length >= 3;
}

function construirFirmaConsulta(textoEstandar, estructura) {
    const textoNorm = String(textoEstandar || "").trim().toLowerCase();
    const barrioNorm = String(estructura?.barrio || "").trim().toLowerCase();
    return `${textoNorm}|${barrioNorm}`;
}

export function invalidarCacheGeocoding() {
    secuenciaGeocoding.ORIGEN++;
    secuenciaGeocoding.DESTINO++;
    ultimaFirmaConsulta.ORIGEN = "";
    ultimaFirmaConsulta.DESTINO = "";
}

export function completarPasoSolicitar(elemento) {
    const pasoActual = Number(elemento?.dataset?.pasoActual || 1);
    const pasoSiguiente = Number(elemento?.dataset?.pasoSiguiente || pasoActual + 1);
    const detailsActual = document.getElementById(`paso-solicitar-${pasoActual}`);
    if (!detailsActual) return;

    const campos = Array.from(detailsActual.querySelectorAll("input, select, textarea"));
    for (const campo of campos) {
        if (!campo.checkValidity()) {
            campo.reportValidity();
            return;
        }
    }

    const resumenEl = document.getElementById(`resumen-paso-${pasoActual}`);
    const badgeEl = document.getElementById(`badge-paso-${pasoActual}`);

    if (pasoActual === 1 && resumenEl) {
        const nom = document.getElementById("remitente-nombre")?.value.trim() || "";
        const dir = document.getElementById("comun-origen")?.value.trim() || "";
        resumenEl.textContent = `${nom} · ${dir}`;
    } else if (pasoActual === 2 && resumenEl) {
        const nom = document.getElementById("destinatario-nombre")?.value.trim() || "";
        const dir = document.getElementById("comun-destino")?.value.trim() || "";
        resumenEl.textContent = `${nom} · ${dir}`;
    } else if (pasoActual === 3 && resumenEl) {
        resumenEl.textContent = "Coordenadas A → B verificadas en mapa";
    }

    if (badgeEl) {
        badgeEl.textContent = "✓ Guardado";
        badgeEl.classList.remove("pendiente");
        badgeEl.classList.add("completado");
    }

    detailsActual.open = false;
    const detailsSiguiente = document.getElementById(`paso-solicitar-${pasoSiguiente}`);
    if (detailsSiguiente) {
        detailsSiguiente.open = true;
        const badgeSig = document.getElementById(`badge-paso-${pasoSiguiente}`);
        if (badgeSig && !badgeSig.classList.contains("completado")) {
            badgeSig.textContent = "En curso";
            badgeSig.classList.add("pendiente");
        }

        if (pasoSiguiente === 3) {
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
                window.mapaVerificacionCliente?.invalidateSize?.();
            });
        }

        detailsSiguiente.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
}

export function reiniciarAcordeonesSolicitar() {
    const textosDefault = {
        1: "Completa los datos de origen",
        2: "Pendiente de registro",
        3: "OpenStreetMap · Cali",
        4: "Carga, pagos externos y publicación"
    };
    const badgesDefault = { 1: "En curso", 2: "Paso 2", 3: "Mapa", 4: "Final" };

    [1, 2, 3, 4].forEach((n) => {
        const det = document.getElementById(`paso-solicitar-${n}`);
        const res = document.getElementById(`resumen-paso-${n}`);
        const bdg = document.getElementById(`badge-paso-${n}`);
        if (det) det.open = n === 1;
        if (res) res.textContent = textosDefault[n];
        if (bdg) {
            bdg.textContent = badgesDefault[n];
            bdg.className = `acordeon-estado-badge${n === 1 ? " pendiente" : ""}`;
        }
    });
}

export function guardarAprendizajePinMapa(tipoPunto, lat, lng, inmediato = false) {
    const inputId = tipoPunto === "ORIGEN" ? "comun-origen" : "comun-destino";
    const inputEl = document.getElementById(inputId);
    const direccion = inputEl?.value?.trim();
    if (!direccion || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const latFixed = Number(lat.toFixed(6));
    const lngFixed = Number(lng.toFixed(6));
    const firmaActual = `${direccion.toLowerCase()}|${latFixed},${lngFixed}`;

    if (ultimasCoordsAprendidas[tipoPunto] === firmaActual) return;

    const persistir = () => {
        ultimasCoordsAprendidas[tipoPunto] = firmaActual;
        const estructura = obtenerEstructuraDesdeInput(inputEl) || {};
        registrarCoordenadaVerificada({
            direccion,
            estructura,
            lat: latFixed,
            lng: lngFixed,
            fuente: inmediato ? "PEDIDO_CONFIRMADO" : "PIN_CLIENTE"
        });
    };

    if (timersAprendizajePin[tipoPunto]) {
        clearTimeout(timersAprendizajePin[tipoPunto]);
        timersAprendizajePin[tipoPunto] = null;
    }

    if (inmediato) {
        persistir();
    } else {
        timersAprendizajePin[tipoPunto] = setTimeout(persistir, 600);
    }
}

export function inicializarConstructoresDireccionCliente(onCoordenadasActualizadas = null) {
    const notificarRecalculo = () => {
        if (typeof onCoordenadasActualizadas === "function") {
            onCoordenadasActualizadas();
        }
    };

    montarConstructorDireccion({
        contenedorId: "builder-comun-origen",
        inputDestinoId: "comun-origen",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.ORIGEN && estadoCliente.coordsOrigen) return;
            ultimaFirmaConsulta.ORIGEN = firma;

            const ticket = ++secuenciaGeocoding.ORIGEN;
            const logEl = document.getElementById("geo-log-origen");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.ORIGEN) return;

            if (coords) {
                estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Origen fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                notificarRecalculo();
            } else {
                ultimaFirmaConsulta.ORIGEN = "";
                if (logEl) {
                    logEl.textContent = "⚠️ Cruce no hallado; ajusta el pin A manualmente en el mapa.";
                    logEl.style.color = "var(--danger-coral)";
                }
            }
        }
    });

    montarConstructorDireccion({
        contenedorId: "builder-comun-destino",
        inputDestinoId: "comun-destino",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.DESTINO && estadoCliente.coordsDestino) return;
            ultimaFirmaConsulta.DESTINO = firma;

            const ticket = ++secuenciaGeocoding.DESTINO;
            const logEl = document.getElementById("geo-log-destino");
            if (logEl) {
                logEl.textContent = "🧭 Ubicando dirección en Cali...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.DESTINO) return;

            if (coords) {
                estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Destino fijado (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
                await actualizarMapaVerificacionCliente();
                notificarRecalculo();
            } else {
                ultimaFirmaConsulta.DESTINO = "";
                if (logEl) {
                    logEl.textContent = "⚠️ Cruce no hallado; ajusta el pin B manualmente en el mapa.";
                    logEl.style.color = "var(--danger-coral)";
                }
            }
        }
    });

    montarConstructorDireccion({
        contenedorId: "builder-neg-cliente-direccion",
        inputDestinoId: "neg-cliente-direccion",
        onDireccionActualizada: async (textoEstandar, estructura) => {
            if (!barrioListoParaConsultar(estructura)) return;

            const firma = construirFirmaConsulta(textoEstandar, estructura);
            if (firma === ultimaFirmaConsulta.NEGOCIO && estadoCliente.coordsNegocioCliente) return;
            ultimaFirmaConsulta.NEGOCIO = firma;

            const ticket = ++secuenciaGeocoding.NEGOCIO;
            const logEl = document.getElementById("geo-log-negocio");
            if (logEl) {
                logEl.textContent = "🧭 Calculando distancia real al comercio...";
                logEl.style.color = "var(--solar-amber)";
            }

            const coords = await geocodificarDireccionEstructuradaCali(estructura, textoEstandar);
            if (ticket !== secuenciaGeocoding.NEGOCIO) return;

            if (coords) {
                estadoCliente.coordsNegocioCliente = { lat: coords.lat, lon: coords.lon };
                if (logEl) {
                    logEl.textContent = `🌿 Entrega ubicada (${coords.fuente}): ${coords.queryUsada}`;
                    logEl.style.color = "var(--chlorophyll)";
                }
            } else {
                ultimaFirmaConsulta.NEGOCIO = "";
            }
            await actualizarResumenPedidoNegocio();
        }
    });

    document.getElementById("paso-solicitar-3")?.addEventListener("toggle", (e) => {
        if (e.target.open) {
            requestAnimationFrame(() => {
                window.dispatchEvent(new Event("resize"));
                window.mapaVerificacionCliente?.invalidateSize?.();
            });
        }
    });
}

export async function capturarGeolocalizacion(campo, onCoordenadasActualizadas = null) {
    const logElemento = document.getElementById(`geo-log-${campo}`);
    const inputElemento = document.getElementById(`comun-${campo}`);
    if (!logElemento || !inputElemento) return;

    logElemento.textContent = "🛰️ Sincronizando coordenadas satelitales...";
    logElemento.style.color = "var(--solar-amber)";

    try {
        const coords = await obtenerCoordenadasGPS();
        if (campo === "origen") {
            secuenciaGeocoding.ORIGEN++;
            ultimaFirmaConsulta.ORIGEN = "";
            estadoCliente.coordsOrigen = { lat: coords.lat, lon: coords.lon };
        }
        if (campo === "destino") {
            secuenciaGeocoding.DESTINO++;
            ultimaFirmaConsulta.DESTINO = "";
            estadoCliente.coordsDestino = { lat: coords.lat, lon: coords.lon };
        }

        inputElemento.value = `${coords.lat}, ${coords.lon}`;
        sincronizarValorEnConstructor(`comun-${campo}`, inputElemento.value);

        logElemento.textContent = `🌿 Ubicación fijada (+/- ${coords.precision} m)`;
        logElemento.style.color = "var(--chlorophyll)";
        await actualizarMapaVerificacionCliente();
        if (typeof onCoordenadasActualizadas === "function") {
            onCoordenadasActualizadas();
        }
    } catch {
        logElemento.textContent = "⚠️ No se obtuvo señal GPS. Escribe la dirección manualmente.";
        logElemento.style.color = "var(--danger-coral)";
    }
}