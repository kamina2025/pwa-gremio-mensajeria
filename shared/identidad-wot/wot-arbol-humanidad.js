/**
 * ECOSISTEMA MACONDO P2P - ÁRBOL DE CONFIANZA (WoT) Y HUMANIDAD VIVA
 * Ubicación: shared/identidad-wot/wot-arbol-humanidad.js
 */

import { STORAGE_KEYS_MACONDO, firmarDeclaracionLocal } from "./wot-crypto-core.js";
import { leerCarneBase } from "./wot-identidad-respaldo.js";

/**
 * Proyecta encuentros humanos previos hacia el Árbol de Confianza (Órbita 1)
 */
export function sincronizarHumanidadConArbol() {
    try {
        const encuentros = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.HUMANIDAD) || "[]");
        const grafo = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.WOT_GRAFO) || "[]");
        const carne = leerCarneBase();
        if (!carne || !Array.isArray(encuentros) || !encuentros.length) return grafo;

        let huboCambios = false;

        for (const enc of encuentros) {
            const cod = String(enc?.payload?.con_codigo || "").trim().toUpperCase();
            const nom = String(enc?.payload?.con_nombre || "").trim();
            if (!cod || cod === "ENCUENTRO_BARRIAL" || cod === carne.codigo) continue;

            const yaExiste = grafo.some(
                (n) => String(n?.payload?.para_codigo || "").toUpperCase() === cod
            );

            if (!yaExiste) {
                const rolDetectado = String(enc?.payload?.rol_red || "VECINO").toUpperCase();
                grafo.unshift({
                    emisor_codigo: carne.codigo,
                    emisor_nombre: carne.nombre,
                    sello_publico: carne.sello_publico || "",
                    payload: {
                        tipo: "AVAL_CONFIANZA_WOT",
                        para_codigo: cod,
                        para_nombre: nom || "Compañero Macondo",
                        rol_red: rolDetectado,
                        rol_destino: rolDetectado,
                        nivel: "RESPALDO_PLENO",
                        peso_otorgado: 7.2,
                        verificado_qr: true,
                        nota: enc.payload?.contexto || "Humanidad verificada cara a cara"
                    },
                    firma_criptografica: enc.firma_criptografica || "SYNC_HUMANIDAD_WOT",
                    fecha: enc.fecha || new Date().toISOString()
                });
                huboCambios = true;
            }
        }

        if (huboCambios) {
            localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(grafo));
        }
        return grafo;
    } catch {
        return [];
    }
}

export async function emitirAvalConfianza({
    codigoDestino,
    nombreDestino,
    nivelConocimiento = "TRABAJO_COMPROBADO",
    rolRed,
    rolDestino = "VECINO",
    verificadoQr = false,
    comentario = "",
    tipoAristaKeyserver = null
}) {
    const carneEmisor = leerCarneBase();
    if (!carneEmisor) throw new Error("Debes tener tu Carné Digital activo para respaldar a alguien.");

    const codLimpio = String(codigoDestino || "").trim().toUpperCase();
    if (!codLimpio) throw new Error("El código MCN del compañero es obligatorio.");
    if (carneEmisor.codigo === codLimpio) throw new Error("No puedes avalarte a ti mismo.");

    const grafo = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.WOT_GRAFO) || "[]");
    const idxExistente = grafo.findIndex((a) => String(a.payload?.para_codigo || "").toUpperCase() === codLimpio);
    const previo = idxExistente >= 0 ? grafo[idxExistente].payload : null;

    const rolFinal = String(rolRed || rolDestino || previo?.rol_red || "VECINO").toUpperCase();
    const multiplicadorNivel =
        nivelConocimiento === "RESPALDO_PLENO" ? 1.2 :
        nivelConocimiento === "TRABAJO_COMPROBADO" ? 1.0 : 0.7;

    const pesoEmisor = Number((((carneEmisor.reputacion.confianza_comunitaria / 100) * 10) * multiplicadorNivel).toFixed(1));
    const esQrVerificado = Boolean(verificadoQr || previo?.verificado_qr);

    const declaracion = {
        tipo: "AVAL_CONFIANZA_WOT",
        para_codigo: codLimpio,
        para_nombre: String(nombreDestino || previo?.para_nombre || "Compañero Macondo").trim(),
        rol_red: rolFinal,
        rol_destino: rolFinal,
        nivel: nivelConocimiento,
        peso_otorgado: pesoEmisor,
        verificado_qr: esQrVerificado,
        nota: String(comentario || "").trim()
    };

    const avalFirmado = await firmarDeclaracionLocal(declaracion, carneEmisor);

    if (idxExistente >= 0) {
        grafo[idxExistente] = avalFirmado;
    } else {
        grafo.unshift(avalFirmado);
    }

    localStorage.setItem(STORAGE_KEYS_MACONDO.WOT_GRAFO, JSON.stringify(grafo));

    // Sincronización con el Keyserver WoT en Firebase RTDB
    let syncKeyserver = { ok: false, motivo: "KEYSERVER_NO_CARGADO" };
    if (typeof window !== "undefined" && window.MacondoWoTKeyserver?.publicarAristaFirmada) {
        const estadoEmisor = window.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado?.() || null;
        const esEmisorMaestro = estadoEmisor?.nivelId === "MAESTRO";

        const tipoArista =
            tipoAristaKeyserver ||
            (esQrVerificado && nivelConocimiento === "RESPALDO_PLENO"
                ? "PADRINO"
                : esEmisorMaestro
                    ? "AVAL_MAESTRO"
                    : "AVAL_ARBOL");

        try {
            syncKeyserver = await window.MacondoWoTKeyserver.publicarAristaFirmada({
                destinoCodigo: codLimpio,
                tipo: tipoArista,
                referenciaId: esQrVerificado ? "QR_MCNQR1" : "AVAL_MANUAL",
                nota: declaracion.nota || `Aval ${nivelConocimiento} (${rolFinal})`
            });
        } catch (err) {
            syncKeyserver = { ok: false, offline: true, error: err?.message || "ERROR_RED" };
            console.warn("[WOT_ARBOL] No se pudo publicar la arista en Firebase:", err?.message || err);
        }
    } else {
        console.warn("[WOT_ARBOL] window.MacondoWoTKeyserver no está disponible en esta pantalla.");
    }

    return {
        ...avalFirmado,
        sync_keyserver: syncKeyserver
    };
}

export async function registrarEncuentroHumano({
    codigoCompanero,
    conCodigo,
    nombreCompanero,
    conNombre,
    rolRed = "VECINO",
    contexto = "Saludo y verificación en persona",
    omitirAutoSyncArbol = false
}) {
    const carne = leerCarneBase();
    if (!carne) throw new Error("Activa tu Carné Digital primero.");

    const codFinal = String(codigoCompanero || conCodigo || "ENCUENTRO_BARRIAL").trim().toUpperCase();
    const nomFinal = String(nombreCompanero || conNombre || "Vecino Macondo").trim();
    const rolFinal = String(rolRed || "VECINO").trim().toUpperCase();

    if (codFinal && carne.codigo === codFinal) {
        throw new Error("El encuentro humano debe ser con otra persona de la red.");
    }

    const encuentroFirmado = await firmarDeclaracionLocal(
        {
            tipo: "ATESTIGUAMIENTO_HUMANO_VIVO",
            con_codigo: codFinal,
            con_nombre: nomFinal,
            rol_red: rolFinal,
            contexto: String(contexto || "").trim()
        },
        carne
    );

    const historialHumano = JSON.parse(localStorage.getItem(STORAGE_KEYS_MACONDO.HUMANIDAD) || "[]");
    historialHumano.unshift(encuentroFirmado);
    localStorage.setItem(STORAGE_KEYS_MACONDO.HUMANIDAD, JSON.stringify(historialHumano));

    carne.humanidad.encuentros_cara_a_cara = Number(carne.humanidad.encuentros_cara_a_cara || 0) + 1;
    carne.humanidad.nivel_humanidad = Math.min(100, (carne.humanidad.nivel_humanidad || 70) + 5);
    carne.humanidad.ultimo_pulso_vivo = new Date().toISOString();
    carne.reputacion.confianza_comunitaria = Math.min(100, (carne.reputacion.confianza_comunitaria || 60) + 2);

    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));

    if (!omitirAutoSyncArbol) {
        sincronizarHumanidadConArbol();
    }
    return encuentroFirmado;
}

export function actualizarPropositoHumano(nuevoProposito) {
    const carne = leerCarneBase();
    if (!carne) return false;
    carne.humanidad.proposito = String(nuevoProposito || "").trim();
    carne.humanidad.ultimo_pulso_vivo = new Date().toISOString();
    localStorage.setItem(STORAGE_KEYS_MACONDO.IDENTIDAD, JSON.stringify(carne));
    if (typeof window !== "undefined") {
        window.dispatchEvent(
            new CustomEvent("macondo:carne-actualizado", {
                detail: { carne, origen: "PROPOSITO" }
            })
        );
    }
    return true;
}