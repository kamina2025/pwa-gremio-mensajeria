/**
 * PROTOCOLO MACONDO - TEST AUTOMATIZADO DE PLANILLAS Y ACTAS
 * Ubicación sugerida: tests/test-planillas-contratos.mjs
 * Ejecución: node tests/test-planillas-contratos.mjs
 *
 * Prueba los 4 tipos de contrato:
 *   1. PEDIDO_EXPRES (incluye 2 paradas -INICIO/-FINAL, evidencias, MCN, novedades deduplicadas y chat P2P)
 *   2. SHOPPER
 *   3. RUTA_BODEGA (múltiples contratos únicos)
 *   4. DOMICILIO / ALIADO
 * Además valida persistencia local, difusión P2P, exportación WhatsApp y JSON.
 */

import assert from "node:assert/strict";

/* -------------------------------------------------------------------------- */
/* MOCKS MINIMOS DE NAVEGADOR (localStorage, window, document, URL, alert)    */
/* -------------------------------------------------------------------------- */
function crearMockLocalStorage() {
    const store = new Map();
    return {
        getItem(k) {
            return store.has(k) ? store.get(k) : null;
        },
        setItem(k, v) {
            store.set(String(k), String(v));
        },
        removeItem(k) {
            store.delete(String(k));
        },
        clear() {
            store.clear();
        },
        _dump() {
            return Object.fromEntries(store.entries());
        }
    };
}

let ultimoUrlWhatsApp = "";
let ultimaDescarga = null;
const eventosDifusionP2P = [];

globalThis.localStorage = crearMockLocalStorage();
globalThis.alert = (msg) => {
    throw new Error(`alert() inesperado durante el test: ${msg}`);
};
globalThis.window = {
    PERFIL_CONDUCTOR_ACTIVO: null,
    open(url) {
        ultimoUrlWhatsApp = url;
        return null;
    },
    MacondoP2PChatUI: {
        difundirEvidenciaATodos(contratoId, texto, meta) {
            eventosDifusionP2P.push({ contratoId, texto, meta });
        }
    }
};
globalThis.document = {
    createElement(tag) {
        return {
            tag,
            href: "",
            download: "",
            click() {
                ultimaDescarga = { href: this.href, download: this.download };
            },
            remove() {}
        };
    },
    body: {
        appendChild() {}
    }
};
globalThis.URL = {
    createObjectURL() {
        return "blob:mock-macondo";
    },
    revokeObjectURL() {}
};

/* -------------------------------------------------------------------------- */
/* IMPORTAR EL MODULO BAJO PRUEBA                                             */
/* -------------------------------------------------------------------------- */
const {
    STORAGE_ACTAS_KEY,
    TIPOS_CONTRATO,
    detectarTipoContrato,
    obtenerEtiquetaTipoContrato,
    construirActaSegunTipo,
    formatearActaTextoResumen,
    guardarActaLocal,
    obtenerActasLocales,
    difundirYGuardarActa,
    compartirPlanillaWhatsApp,
    exportarPlanillaJSON
} = await import("../pwa-mensajero/modulos/planilla/planillas-export.js");

/* -------------------------------------------------------------------------- */
/* RUNNER LIGERO                                                              */
/* -------------------------------------------------------------------------- */
let total = 0;
let aprobados = 0;
let fallidos = 0;

async function probar(nombre, fn) {
    total++;
    globalThis.localStorage.clear();
    eventosDifusionP2P.length = 0;
    ultimoUrlWhatsApp = "";
    ultimaDescarga = null;

    try {
        await fn();
        aprobados++;
        console.log(`✅ PASS | ${nombre}`);
    } catch (err) {
        fallidos++;
        console.error(`❌ FAIL | ${nombre}`);
        console.error(`   ↳ ${err.stack || err.message}`);
    }
}

/* -------------------------------------------------------------------------- */
/* SUITE 1: PEDIDO_EXPRES CON 2 PARADAS (-INICIO / -FINAL)                    */
/* -------------------------------------------------------------------------- */
await probar("PEDIDO_EXPRES: 2 paradas del mismo contrato NO se clasifican como RUTA_BODEGA", () => {
    const tipo = detectarTipoContrato({
        paradas: [
            { contratoId: "#SOL-SF7386-INICIO", direccion: "Cra 7 #77-10" },
            { contratoId: "#SOL-SF7386-FINAL", direccion: "Cra 7T Bis #77-10" }
        ]
    });
    assert.equal(tipo, TIPOS_CONTRATO.PEDIDO_EXPRES);
    assert.equal(obtenerEtiquetaTipoContrato(tipo), "ACTA PEDIDO EXPRÉS (P2P)");
});

/* -------------------------------------------------------------------------- */
/* SUITE 2: PEDIDO_EXPRES COMPLETO (MCN, EVIDENCIAS, NOVEDADES, CHAT P2P)     */
/* -------------------------------------------------------------------------- */
await probar("PEDIDO_EXPRES: resuelve MCN, foto entrega, novedades sin duplicar y chat P2P", () => {
    const contratoId = "#SOL-4KZ785";
    const tsNovedad = 1797741310000;

    // Simular identidad local del mensajero
    localStorage.setItem(
        "MACONDO_MI_CEDULA",
        JSON.stringify({ nombre: "juan carlos", codigo: "MCN-4AA0E2A2" })
    );

    // Simular respaldo local de foto de entrega
    localStorage.setItem(
        "MACONDO_FOTO_ENTREGA_#SOL-4KZ785",
        JSON.stringify({
            sha256: "SHA256:aaa111bbb222ccc333ddd444eee555fff666777888999000",
            magnetURI: "magnet:?xt=urn:btih:entrega4kz785",
            ts: tsNovedad + 60000
        })
    );

    // Simular chat P2P en 2 subcanales con un mensaje duplicado por id
    localStorage.setItem(
        "MACONDO_CHAT__SOL-4KZ785__remitente",
        JSON.stringify([
            { id: "M1", ts: 1000, rol: "CLIENTE", subClave: "remitente", texto: "Hola desde Android" },
            { id: "M2", ts: 2000, rol: "MENSAJERO", subClave: "remitente", texto: "Recogido" }
        ])
    );
    localStorage.setItem(
        "MACONDO_CHAT__SOL-4KZ785__destinatario",
        JSON.stringify([
            { id: "M2", ts: 2000, rol: "MENSAJERO", subClave: "destinatario", texto: "Recogido" },
            { id: "M3", ts: 3000, rol: "CLIENTE", subClave: "destinatario", texto: "Te espero en portería" }
        ])
    );

    const acta = construirActaSegunTipo({
        ctx: {
            contratoId,
            paradaRecogida: {
                contratoId: `${contratoId}-INICIO`,
                remitente: "Carlos",
                emisorCodigoMcn: "MCN-C75E86F9",
                fechaRecogida: tsNovedad - 120000,
                evidenciaRecogida: {
                    sha256: "94db25348aa8cc53a22471d95a6eb7e4bff065c5ebf0d3b2628cbb5c9fe48cdf",
                    magnetURI: "magnet:?xt=urn:btih:recogida4kz785",
                    ts: tsNovedad - 120000
                },
                // Novedad ya presente en el array...
                novedades: [
                    {
                        tipo: "DIRECCION_NO_COINCIDE",
                        motivo: "La dirección no coincide con el punto",
                        fecha: tsNovedad,
                        nuevoTotal: 11000,
                        nuevoHonorario: 10500,
                        distanciaKm: 6.4,
                        aprobadoPor: "DESTINATARIO",
                        firma: "APROBADO"
                    }
                ]
            },
            paradaEntrega: {
                contratoId: `${contratoId}-FINAL`,
                destinatario: "Angela",
                tokenCierreValidado: "MCD-D61ML-SIG",
                // ...y la misma novedad repetida en novedadTerritorial
                novedadTerritorial: {
                    tipo: "DIRECCION_NO_COINCIDE",
                    motivo: "La dirección no coincide con el punto (duplicada)",
                    aprobadoMs: tsNovedad + 500, // mismo segundo
                    aprobadoPor: "DESTINATARIO",
                    estado: "APROBADO",
                    liquidacionFinal: {
                        cobro_total_cliente_cop: 11000,
                        honorario_mensajero_cop: 10500,
                        distancia_km: 6.4
                    }
                }
            }
        },
        cierreInfo: {
            tokenValidado: "MCD-D61ML-SIG",
            verificadoContraServidor: true,
            handshakePgp: { receptor_codigo: "MCN-249FD14E" }
        }
    });

    assert.equal(acta.tipoContrato, TIPOS_CONTRATO.PEDIDO_EXPRES);
    assert.equal(acta.participantes.remitente.codigoMcn, "MCN-C75E86F9");
    assert.equal(acta.participantes.destinatario.codigoMcn, "MCN-249FD14E");
    assert.equal(acta.participantes.mensajero.codigoMcn, "MCN-4AA0E2A2");
    assert.equal(acta.evidencias.recogidaOrigen?.sha256.length, 64);
    assert.ok(acta.evidencias.entregaDestino?.sha256.startsWith("aaa111"));
    assert.equal(acta.novedades.length, 1, "Debe deduplicar la novedad en el mismo segundo");
    assert.equal(acta.chatBitacora.length, 3, "Debe deduplicar M2 en la bitácora P2P");
    assert.equal(acta.firmas.tokenValidado, "MCD-D61ML-SIG");

    const texto = formatearActaTextoResumen(acta);
    assert.match(texto, /ACTA PEDIDO EXPRÉS \(P2P\)/);
    assert.match(texto, /MCN-249FD14E/);
    assert.match(texto, /Foto Entrega -> SHA-256:/);
    assert.match(texto, /Bitácora Chat P2P \(3 mensajes\)/);
});

/* -------------------------------------------------------------------------- */
/* SUITE 3: SHOPPER                                                           */
/* -------------------------------------------------------------------------- */
await probar("SHOPPER: detecta shopper.habilitado y construye acta SHOPPER", () => {
    const acta = construirActaSegunTipo({
        ctx: {
            contratoId: "#SHP-9001",
            paradaRecogida: {
                contratoId: "#SHP-9001-INICIO",
                shopper: { habilitado: true },
                remitente: "Supermercado Central",
                emisorCodigoMcn: "MCN-AAA11111"
            },
            paradaEntrega: {
                contratoId: "#SHP-9001-FINAL",
                destinatario: "Lucía",
                destinatarioCodigoMcn: "MCN-BBB22222"
            }
        }
    });

    assert.equal(acta.tipoContrato, TIPOS_CONTRATO.SHOPPER);
    assert.equal(acta.tituloTipo, "ACTA SHOPPER (COMPRA Y ENTREGA)");
    assert.equal(acta.participantes.destinatario.codigoMcn, "MCN-BBB22222");
});

/* -------------------------------------------------------------------------- */
/* SUITE 4: RUTA_BODEGA (MULTIPLE CONTRATOS UNICOS)                           */
/* -------------------------------------------------------------------------- */
await probar("RUTA_BODEGA: múltiples contratos únicos generan planilla y texto WhatsApp por parada", () => {
    const planilla = {
        id: "PLN-2026-01",
        zona: "NORTE",
        scc: "SCC-101, SCC-102, SCC-103",
        nombreMensajero: "Pedro",
        paradas: [
            { contratoId: "SCC-101", destinatario: "Tienda A", direccion: "Calle 10 #1-20", estado: "ENTREGADO", lat: 3.45, lng: -76.52 },
            { contratoId: "SCC-102", destinatario: "Tienda B", direccion: "Calle 20 #2-30", estado: "ASIGNADO" },
            { contratoId: "SCC-103", destinatario: "Tienda C", direccion: "Calle 30 #3-40", estado: "PENDIENTE" }
        ]
    };

    const actaRuta = construirActaSegunTipo({ planilla });
    assert.equal(actaRuta.tipoContrato, TIPOS_CONTRATO.RUTA_BODEGA);
    assert.equal(actaRuta.tituloTipo, "PLANILLA / ACTA DE RUTA BODEGA");
    assert.equal(actaRuta.paradas.length, 3);

    compartirPlanillaWhatsApp(actaRuta);
    assert.ok(ultimoUrlWhatsApp.startsWith("https://api.whatsapp.com/send?text="));
    const decoded = decodeURIComponent(ultimoUrlWhatsApp.split("text=")[1]);
    assert.match(decoded, /Total Paradas:\* 3/);
    assert.match(decoded, /#STOP 1/);
    assert.match(decoded, /#STOP 3/);
});

/* -------------------------------------------------------------------------- */
/* SUITE 5: DOMICILIO / ALIADO                                                */
/* -------------------------------------------------------------------------- */
await probar("DOMICILIO: detecta modalidad RESTAURANTE / ALIADO / DOMICILIO", () => {
    assert.equal(detectarTipoContrato({ modalidad: "RESTAURANTE" }), TIPOS_CONTRATO.DOMICILIO);
    assert.equal(detectarTipoContrato({ subModalidad: "NEGOCIO_ALIADO" }), TIPOS_CONTRATO.DOMICILIO);

    const acta = construirActaSegunTipo({
        ctx: {
            contratoId: "#DOM-555",
            paradaRecogida: { contratoId: "#DOM-555-INICIO", tipoContrato: "DOMICILIO", remitente: "Pizzería Cali" },
            paradaEntrega: { contratoId: "#DOM-555-FINAL", destinatario: "Mateo" }
        }
    });

    assert.equal(acta.tipoContrato, TIPOS_CONTRATO.DOMICILIO);
    assert.equal(acta.tituloTipo, "ACTA DOMICILIO / ALIADO");
});

/* -------------------------------------------------------------------------- */
/* SUITE 6: PERSISTENCIA LOCAL Y DIFUSION P2P                                 */
/* -------------------------------------------------------------------------- */
await probar("PERSISTENCIA y DIFUSION: guardarActaLocal + difundirYGuardarActa", async () => {
    const acta = construirActaSegunTipo({
        ctx: {
            contratoId: "#SOL-DIF-1",
            paradaRecogida: { contratoId: "#SOL-DIF-1-INICIO" },
            paradaEntrega: { contratoId: "#SOL-DIF-1-FINAL" }
        }
    });

    guardarActaLocal(acta);
    const guardadas = obtenerActasLocales();
    assert.equal(guardadas.length, 1);
    assert.equal(guardadas[0].folio, acta.folio);
    assert.ok(localStorage.getItem(STORAGE_ACTAS_KEY));

    const res = await difundirYGuardarActa(acta);
    assert.equal(res.ok, true);
    assert.equal(eventosDifusionP2P.length, 1);
    assert.equal(eventosDifusionP2P[0].contratoId, "#SOL-DIF-1");
    assert.equal(eventosDifusionP2P[0].meta.etapa, "ACTA_ENTREGA");
});

/* -------------------------------------------------------------------------- */
/* SUITE 7: EXPORTACION JSON                                                  */
/* -------------------------------------------------------------------------- */
await probar("EXPORTACION JSON: descarga con prefijo de tipo de contrato", () => {
    const acta = construirActaSegunTipo({
        ctx: {
            contratoId: "#SOL-JSON-1",
            paradaRecogida: { contratoId: "#SOL-JSON-1-INICIO", tipoContrato: "PEDIDO_EXPRES" }
        }
    });

    exportarPlanillaJSON(acta);
    assert.ok(ultimaDescarga, "Debe disparar click() de descarga");
    assert.ok(ultimaDescarga.download.startsWith("PEDIDO_EXPRES_"));
    assert.ok(ultimaDescarga.download.endsWith(".json"));
});

/* -------------------------------------------------------------------------- */
/* RESUMEN FINAL                                                              */
/* -------------------------------------------------------------------------- */
console.log(`\n📊 RESULTADO: ${aprobados}/${total} pruebas aprobadas (${fallidos} fallidas).`);
if (fallidos > 0) process.exit(1);