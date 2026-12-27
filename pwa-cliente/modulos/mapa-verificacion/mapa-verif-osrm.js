/**
 * PROTOCOLO MACONDO SOLAR - CARGA LEAFLET Y TRAZADO OSRM MULTIPUNTO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/mapa-verificacion/mapa-verif-osrm.js
 */

import { calcularDistanciaHaversineKm } from "../cliente-tarifas-gps.js";
import { obtenerLon, sincronizarSelectorDistanciaDesdePines } from "./mapa-verif-estado.js";

let promesaCargaLeaflet = null;
let controladorOsrmActivo = null;

export function abortarConsultaOsrmActiva() {
    if (controladorOsrmActivo) {
        controladorOsrmActivo.abort();
        controladorOsrmActivo = null;
    }
}

function limpiarPolilineasEnMapa(mapa) {
    if (!mapa || !window.L || typeof mapa.eachLayer !== "function") return;
    const aEliminar = [];
    mapa.eachLayer((layer) => {
        if (layer instanceof window.L.Polyline && !(layer instanceof window.L.Polygon)) {
            aEliminar.push(layer);
        }
    });
    aEliminar.forEach((layer) => {
        try {
            mapa.removeLayer(layer);
        } catch {
            // Capa ya removida
        }
    });
}

function removerCapaSegura(mapa, capa) {
    if (!mapa || !capa) return;
    if (Array.isArray(capa)) {
        capa.forEach((sub) => removerCapaSegura(mapa, sub));
        return;
    }
    try {
        mapa.removeLayer(capa);
    } catch {
        // Capa ya removida
    }
}

export async function asegurarLeafletCargado() {
    if (window.L) return true;
    if (promesaCargaLeaflet) return promesaCargaLeaflet;

    if (!document.getElementById("leaflet-css-cdn")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-cdn";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
    }

    promesaCargaLeaflet = new Promise((resolve) => {
        if (window.L) return resolve(true);
        const scriptExistente = document.getElementById("leaflet-js-cdn");
        const script = scriptExistente || document.createElement("script");
        script.id = "leaflet-js-cdn";
        script.addEventListener("load", () => resolve(Boolean(window.L)), { once: true });
        script.addEventListener(
            "error",
            () => {
                promesaCargaLeaflet = null;
                resolve(false);
            },
            { once: true }
        );

        if (!scriptExistente) {
            script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
            document.head.appendChild(script);
        }
    });

    return promesaCargaLeaflet;
}

async function consultarTramoOSRM(listaCoords, signal) {
    if (!Array.isArray(listaCoords) || listaCoords.length < 2) {
        return { puntos: [], distanciaKm: 0 };
    }

    const puntosFallback = listaCoords.map((c) => [Number(c.lat), Number(obtenerLon(c))]);
    let distanciaFallbackKm = 0;
    for (let i = 0; i < listaCoords.length - 1; i++) {
        distanciaFallbackKm += calcularDistanciaHaversineKm(listaCoords[i], listaCoords[i + 1]);
    }

    try {
        const coordsQuery = listaCoords.map((c) => `${obtenerLon(c)},${c.lat}`).join(";");
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`;
        const resp = await fetch(url, { signal });
        if (resp.ok) {
            const json = await resp.json();
            const ruta0 = json.routes?.[0];
            const coordsGeo = ruta0?.geometry?.coordinates;
            const puntos =
                Array.isArray(coordsGeo) && coordsGeo.length > 1
                    ? coordsGeo.map(([lon, lat]) => [lat, lon])
                    : puntosFallback;
            const distanciaKm =
                Number.isFinite(Number(ruta0?.distance)) && ruta0.distance > 0
                    ? Number(ruta0.distance) / 1000
                    : distanciaFallbackKm;
            return { puntos, distanciaKm };
        }
    } catch (err) {
        if (err?.name === "AbortError") throw err;
    }

    return { puntos: puntosFallback, distanciaKm: distanciaFallbackKm };
}

export async function trazarRutaOsrmEnMapa({
    mapa,
    coordsIda,
    incluyeRetorno,
    esTicketVigente,
    capasPrevias
}) {
    if (!mapa || !window.L) return capasPrevias;

    abortarConsultaOsrmActiva();
    const controller = new AbortController();
    controladorOsrmActivo = controller;

    try {
        const tramoIda = await consultarTramoOSRM(coordsIda, controller.signal);
        if (controller.signal.aborted || !esTicketVigente()) {
            return { trayecto: null, retorno: null };
        }

        let tramoRetorno = { puntos: [], distanciaKm: 0 };
        if (incluyeRetorno && coordsIda.length >= 2) {
            const ultimoPunto = coordsIda[coordsIda.length - 1];
            const puntoOrigen = coordsIda[0];
            tramoRetorno = await consultarTramoOSRM(
                [ultimoPunto, puntoOrigen],
                controller.signal
            );
        }

        if (controller.signal.aborted || !esTicketVigente()) {
            return { trayecto: null, retorno: null };
        }

        const distanciaTotalKm = Number(
            (tramoIda.distanciaKm + tramoRetorno.distanciaKm).toFixed(1)
        );
        sincronizarSelectorDistanciaDesdePines(distanciaTotalKm, incluyeRetorno);

        // Limpia capas previas y cualquier polilínea huérfana antes de dibujar la nueva ruta
        removerCapaSegura(mapa, capasPrevias?.trayecto);
        removerCapaSegura(mapa, capasPrevias?.retorno);
        limpiarPolilineasEnMapa(mapa);

        let nuevaPolilineaTrayecto = null;
        let nuevaPolilineaRetorno = null;

        if (tramoIda.puntos.length >= 2) {
            if (window.SolarpunkMap && typeof window.SolarpunkMap.dibujarRutaAnimada === "function") {
                nuevaPolilineaTrayecto = window.SolarpunkMap.dibujarRutaAnimada(mapa, tramoIda.puntos);
            } else {
                nuevaPolilineaTrayecto = window.L.polyline(tramoIda.puntos, {
                    color: "#00ff88",
                    weight: 4,
                    opacity: 0.88
                }).addTo(mapa);
            }
        }

        if (incluyeRetorno && tramoRetorno.puntos.length >= 2) {
            nuevaPolilineaRetorno = window.L.polyline(tramoRetorno.puntos, {
                color: "#ffd166",
                weight: 3.5,
                dashArray: "8, 8",
                opacity: 0.88
            }).addTo(mapa);
        }

        return { trayecto: nuevaPolilineaTrayecto, retorno: nuevaPolilineaRetorno };
    } catch (err) {
        if (err?.name === "AbortError") {
            return { trayecto: null, retorno: null };
        }
        return { trayecto: null, retorno: null };
    } finally {
        if (controladorOsrmActivo === controller) {
            controladorOsrmActivo = null;
        }
    }
}