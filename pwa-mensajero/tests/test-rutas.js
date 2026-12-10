/**
 * PROTOCOLO MACONDO - SUITE DE PRUEBAS DE INTEGRACIÓN Y UNIDAD (MODULOS/RUTAS)
 * Ubicación: pwa-mensajero/tests/test-rutas.js
 * Ejecución: Navegador (test-rutas.html o DevTools Console)
 */

import {
    obtenerIdUnicoParada,
    normalizarYOrdenarColeccionParadas,
    recalcularSecuenciasGlobales,
    buscarIndiceActivo
} from "../modulos/rutas/rutas-normalizador.js";
import {
    optimizarRutaPorProximidadZona,
    invertirSecuenciaRutaZona
} from "../modulos/rutas/rutas-optimizacion.js";
import { calcularRutaAisladaPorZona } from "../modulos/rutas/rutas-aislamiento.js";
import {
    inicializarRutaPayload,
    ejecutarPasoAceptarPedido,
    ejecutarPasoNotificarLlegada,
    ejecutarPasoFinalizarPedido,
    obtenerListaPedidosGlobal,
    obtenerIndicePedidoActivo
} from "../modulos/rutas/rutas-orquestador-flujo.js";
import { renderizarParadasZonificadasUI } from "../modulos/rutas/rutas-ui-acordeon.js";
import "../modulos/rutas/rutas-handlers.js";
import {
    obtenerParadasGuardadas,
    guardarRutaZonificada
} from "../modulos/mensajero-persistencia.js";

// =========================================================================
// MOTOR DE ASERCIONES LIGERO (SIN DEPENDENCIAS)
// =========================================================================
function assert(condicion, mensaje) {
    if (!condicion) {
        throw new Error(`Fallo de aserción: ${mensaje}`);
    }
}

function assertEqual(actual, esperado, mensaje) {
    if (actual !== esperado) {
        throw new Error(`${mensaje} | Esperado: ${JSON.stringify(esperado)}, Recibido: ${JSON.stringify(actual)}`);
    }
}

// =========================================================================
// FIXTURES DE PRUEBA (CALI, COLOMBIA)
// =========================================================================
function crearDatasetPruebaMultiZona() {
    return [
        {
            id: "#PNT-101",
            ssc: "N/A",
            destinatario: "Carlos Pérez",
            direccion: "Calle 70N # 2N - 15",
            zona: "NORTE-1",
            lat: 3.4850,
            lng: -76.5120,
            estado: "ASIGNADO"
        },
        {
            id: "PNT-102",
            ssc: "SIN_SSC",
            destinatario: "María Gómez",
            direccion: "Avenida 6N # 35 - 20",
            zona: "NORTE-1",
            lat: 3.4710,
            lng: -76.5280,
            estado: "ASIGNADO"
        },
        {
            id: "PNT-103",
            ssc: "SCC-9003",
            destinatario: "Jorge Ramírez",
            direccion: "Calle 44N # 4N - 10",
            zona: "NORTE-1",
            lat: 3.4790,
            lng: -76.5190,
            estado: "ASIGNADO"
        },
        {
            id: "PNT-104",
            ssc: "SCC-9004",
            destinatario: "Ana Torres",
            direccion: "Carrera 1 # 62 - 40",
            zona: "NORTE-1",
            lat: 3.4820,
            lng: -76.5050,
            estado: "ASIGNADO"
        },
        {
            id: "PNT-201",
            ssc: "SCC-8001",
            destinatario: "Luis Díaz",
            direccion: "Calle 5 # 66 - 12",
            zona: "SUR-1",
            lat: 3.3980,
            lng: -76.5450,
            estado: "ASIGNADO"
        },
        {
            id: "PNT-202",
            ssc: "N/A",
            destinatario: "Sofía Castro",
            direccion: "Sin GPS aún",
            zona: "SUR-1",
            lat: null,
            lng: null,
            estado: "ASIGNADO"
        }
    ];
}

// =========================================================================
// SUITE PRINCIPAL
// =========================================================================
export async function ejecutarSuiteTestsRutas() {
    console.group("🧪 [TEST_SUITE_RUTAS]: Iniciando validación integral de modulos/rutas/*");

    // 1. Respaldo de estado previo para no alterar datos reales de producción
    const backupIndexedDB = structuredClone((await obtenerParadasGuardadas()) || []);
    const backupLocalStorageRuta = localStorage.getItem("ruta_zonificada");
    const backupLocalStorageZona = localStorage.getItem("zona_activa_operacion");
    const fetchOriginal = window.fetch;

    // Crear contenedor DOM temporal si se ejecuta fuera de index2.html
    let contenedorTemp = document.getElementById("lista-paradas-zonificadas");
    let creoContenedorTemp = false;
    if (!contenedorTemp) {
        contenedorTemp = document.createElement("div");
        contenedorTemp.id = "lista-paradas-zonificadas";
        contenedorTemp.style.display = "none";
        document.body.appendChild(contenedorTemp);
        creoContenedorTemp = true;
    }

    const resultados = [];

    async function correrTest(nombre, fnTest) {
        try {
            await fnTest();
            resultados.push({ test: nombre, estado: "✅ PASS", detalle: "OK" });
            console.log(`✅ [PASS] ${nombre}`);
        } catch (err) {
            resultados.push({ test: nombre, estado: "❌ FAIL", detalle: err.message });
            console.error(`❌ [FAIL] ${nombre}:`, err);
        }
    }

    try {
        // -----------------------------------------------------------------
        // TEST 1: Normalización de IDs y prevención de colisiones "N/A"
        // -----------------------------------------------------------------
        await correrTest("1. Normalizador: Filtrado de tokens 'N/A' y IDs únicos biyectivos", async () => {
            assertEqual(obtenerIdUnicoParada({ ssc: "N/A", id: "#PNT-101" }), "101", "Debe ignorar ssc='N/A' y limpiar #PNT-");
            assertEqual(obtenerIdUnicoParada({ ssc: "SIN_SSC", scc: "SCC-77" }), "SCC-77", "Debe usar scc válido si ssc es centinela");
            assertEqual(obtenerIdUnicoParada("NULL"), "", "Token 'NULL' debe resolverse vacío");

            const normalizadas = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            const idsUnicos = new Set(normalizadas.map((p) => p.id));
            assertEqual(idsUnicos.size, 6, "Todas las 6 paradas deben conservar IDs distintos sin sobrescribirse");

            const sinGps = normalizadas.find((p) => p.destinatario === "Sofía Castro");
            assertEqual(sinGps.lat, null, "Latitud faltante debe preservar null y no 0");
            assertEqual(sinGps.lng, null, "Longitud faltante debe preservar null y no 0");
        });

        // -----------------------------------------------------------------
        // TEST 2: Secuenciación global sin colisiones entre zonas
        // -----------------------------------------------------------------
        await correrTest("2. Normalizador: Secuencia global única y consecutivos por zona", async () => {
            const normalizadas = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            const secuenciasGlobales = normalizadas.map((p) => p.secuencia);
            const setSecuencias = new Set(secuenciasGlobales);

            assertEqual(setSecuencias.size, 6, "Las secuencias globales (1..6) no deben colisionar entre zonas");

            const norte = normalizadas.filter((p) => p.zona === "NORTE-1");
            const sur = normalizadas.filter((p) => p.zona === "SUR-1");

            assertEqual(norte.map((p) => p.consecutivoZona).join(","), "1,2,3,4", "Consecutivo interno NORTE-1 debe ser 1..4");
            assertEqual(sur.map((p) => p.consecutivoZona).join(","), "1,2", "Consecutivo interno SUR-1 debe reiniciar en 1..2");
        });

        // -----------------------------------------------------------------
        // TEST 3: Mapeo inverso OSRM /trip/v1/ en Nivel 1
        // -----------------------------------------------------------------
        await correrTest("3. Optimización Nivel 1 (OSRM): Reconstrucción exacta de waypoint_index", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);

            // Mock de OSRM: entrada [0:101, 1:102, 2:SCC-9003, 3:SCC-9004]
            // OSRM indica que el orden óptimo es: 0->pos 0, 1->pos 2, 2->pos 1, 3->pos 3
            // Resultado esperado en NORTE-1: [101, SCC-9003, 102, SCC-9004]
            window.fetch = async (url) => {
                if (String(url).includes("router.project-osrm.org/trip")) {
                    return {
                        ok: true,
                        json: async () => ({
                            code: "Ok",
                            waypoints: [
                                { waypoint_index: 0 },
                                { waypoint_index: 2 },
                                { waypoint_index: 1 },
                                { waypoint_index: 3 }
                            ]
                        })
                    };
                }
                return fetchOriginal(url);
            };

            const resultadoGlobal = await optimizarRutaPorProximidadZona("NORTE-1");
            const norteOptimizada = resultadoGlobal
                .filter((p) => p.zona === "NORTE-1")
                .sort((a, b) => a.consecutivoZona - b.consecutivoZona);

            const ordenIds = norteOptimizada.map((p) => p.id);
            assertEqual(
                ordenIds.join("->"),
                "101->SCC-9003->102->SCC-9004",
                "OSRM debe reordenar según waypoint_index y no devolver el orden original"
            );
        });

        // -----------------------------------------------------------------
        // TEST 4: Fallback Nivel 2 (Haversine) + Inicio/Fin fijados en DOM
        // -----------------------------------------------------------------
        await correrTest("4. Optimización Nivel 2 (Haversine): Fallback offline y respeto de Inicio/Fin", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);
            await renderizarParadasZonificadasUI(dataset);

            // Simular caída de OSRM para forzar Nivel 2 Haversine
            window.fetch = async (url) => {
                if (String(url).includes("router.project-osrm.org")) {
                    throw new Error("Simulated OSRM Offline");
                }
                return fetchOriginal(url);
            };

            // Fijar Inicio = SCC-9004 y Fin = 101 en los selectores renderizados
            const selIni = document.getElementById("select-inicio-NORTE-1");
            const selFin = document.getElementById("select-fin-NORTE-1");
            assert(selIni && selFin, "Deben existir los selectores de inicio y fin en el acordeón");

            selIni.value = "SCC-9004";
            selFin.value = "101";

            const resultado = await optimizarRutaPorProximidadZona("NORTE-1");
            const norte = resultado
                .filter((p) => p.zona === "NORTE-1")
                .sort((a, b) => a.consecutivoZona - b.consecutivoZona);

            assertEqual(norte[0].id, "SCC-9004", "La parada fijada como inicio debe quedar primera");
            assertEqual(norte[norte.length - 1].id, "101", "La parada fijada como fin debe quedar última");
        });

        // -----------------------------------------------------------------
        // TEST 5: Inversión de secuencia y aislamiento por zona
        // -----------------------------------------------------------------
        await correrTest("5. Aislamiento e Inversión: Orden estricto de zona aislada", async () => {
            await invertirSecuenciaRutaZona("NORTE-1");
            const aislada = await calcularRutaAisladaPorZona("NORTE-1", true);

            assertEqual(aislada.length, 4, "Aislamiento de NORTE-1 debe retornar exactamente 4 paradas");
            assertEqual(aislada[0].id, "101", "Tras invertir, la última parada debe pasar a primera");
            assertEqual(aislada[3].id, "SCC-9004", "Tras invertir, la primera parada debe pasar a última");
        });

        // -----------------------------------------------------------------
        // TEST 6: Modal de gestión manual (Creación + Persistencia)
        // -----------------------------------------------------------------
        await correrTest("6. Handlers Modal Manual: Creación y persistencia en IndexedDB", async () => {
            // Mockear Nominatim para evitar petición externa real
            window.fetch = async (url) => {
                if (String(url).includes("nominatim.openstreetmap.org")) {
                    return {
                        ok: true,
                        json: async () => [{ lat: "3.4105", lon: "-76.5401", display_name: "Cali, Colombia" }]
                    };
                }
                return fetchOriginal(url);
            };

            const modalMock = document.createElement("div");
            modalMock.id = "modal-gestion-parada";
            modalMock.innerHTML = `
                <input id="modal-parada-id" value="" />
                <input id="modal-parada-destinatario" value="Cliente Prueba Modal" />
                <input id="modal-parada-direccion" value="Calle 9 # 42 - 15" />
                <input id="modal-parada-telefono" value="3150009999" />
                <input id="modal-parada-ssc" value="SCC-MODAL-01" />
                <input id="modal-parada-cuota" value="$4500" />
            `;
            document.body.appendChild(modalMock);

            try {
                await window.guardarYcerrarParadaManualUI();
                const guardadas = await obtenerParadasGuardadas();
                const creada = guardadas.find((p) => p.ssc === "SCC-MODAL-01");

                assert(Boolean(creada), "La parada creada desde el modal debe existir en IndexedDB");
                assertEqual(creada.destinatario, "Cliente Prueba Modal", "El destinatario guardado debe coincidir");
                assertEqual(creada.lat, 3.4105, "Debe haber geocodificado automáticamente la latitud");
            } finally {
                modalMock.remove();
            }
        });

        // -----------------------------------------------------------------
        // TEST 7: Orquestador de Flujo (Estados y avance automático)
        // -----------------------------------------------------------------
        await correrTest("7. Orquestador de Flujo: Transición de estados y avance de índice activo", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);
            await inicializarRutaPayload();

            assertEqual(obtenerIndicePedidoActivo(), 0, "Índice activo inicial debe ser 0");
            const primerId = obtenerListaPedidosGlobal()[0].id;

            await ejecutarPasoAceptarPedido(primerId);
            assertEqual(obtenerListaPedidosGlobal()[0].estado, "EN_CAMINO", "Estado debe cambiar a EN_CAMINO");

            await ejecutarPasoNotificarLlegada(primerId);
            assertEqual(obtenerListaPedidosGlobal()[0].estado, "LLEGADO", "Estado debe cambiar a LLEGADO");

            await ejecutarPasoFinalizarPedido(primerId);
            assertEqual(obtenerListaPedidosGlobal()[0].estado, "FINALIZADO", "Estado debe cambiar a FINALIZADO");
            assertEqual(obtenerIndicePedidoActivo(), 1, "El índice activo debe avanzar automáticamente a 1");

            const idxCalculado = await buscarIndiceActivo(obtenerListaPedidosGlobal());
            assertEqual(idxCalculado, 1, "buscarIndiceActivo debe omitir pedidos FINALIZADO");
        });

    } finally {
        // Restaurar entorno original intacto
        window.fetch = fetchOriginal;
        await guardarRutaZonificada(backupIndexedDB);

        if (backupLocalStorageRuta !== null) localStorage.setItem("ruta_zonificada", backupLocalStorageRuta);
        else localStorage.removeItem("ruta_zonificada");

        if (backupLocalStorageZona !== null) localStorage.setItem("zona_activa_operacion", backupLocalStorageZona);
        else localStorage.removeItem("zona_activa_operacion");

        if (creoContenedorTemp && contenedorTemp) {
            contenedorTemp.remove();
        } else if (typeof renderizarParadasZonificadasUI === "function") {
            await renderizarParadasZonificadasUI(backupIndexedDB);
        }
    }

    const total = resultados.length;
    const aprobados = resultados.filter((r) => r.estado.includes("PASS")).length;
    console.table(resultados);
    console.log(`🏁 [TEST_SUITE_RUTAS]: ${aprobados}/${total} pruebas superadas.`);
    console.groupEnd();

    return { total, aprobados, fallidos: total - aprobados, resultados };
}

if (typeof window !== "undefined") {
    window.ejecutarSuiteTestsRutas = ejecutarSuiteTestsRutas;
}