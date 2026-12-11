/**
 * PROTOCOLO MACONDO - SUITE DE PRUEBAS DE INTEGRACIÓN Y UNIDAD (MODULOS/RUTAS)
 * Ubicación: pwa-mensajero/codigo-pruebas/test-rutas.js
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

export async function ejecutarSuiteTestsRutas() {
    console.group("🧪 [TEST_SUITE_RUTAS]: Validando refactorizaciones en modulos/rutas/*");

    const backupIndexedDB = structuredClone((await obtenerParadasGuardadas()) || []);
    const backupLocalStorageRuta = localStorage.getItem("ruta_zonificada");
    const backupLocalStorageZona = localStorage.getItem("zona_activa_operacion");
    const fetchOriginal = window.fetch;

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
        // TEST 1: Sanitización de IDs y coordenadas null
        await correrTest("1. Normalizador: Filtrado de 'N/A', IDs únicos y coords null", async () => {
            assertEqual(obtenerIdUnicoParada({ ssc: "N/A", id: "#PNT-101" }), "101", "Debe descartar ssc='N/A' y limpiar #PNT-");
            assertEqual(obtenerIdUnicoParada({ ssc: "SIN_SSC", scc: "SCC-77" }), "SCC-77", "Debe usar scc válido si ssc es centinela");
            assertEqual(obtenerIdUnicoParada("NULL"), "", "Token 'NULL' debe resolverse vacío");

            const normalizadas = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            const idsUnicos = new Set(normalizadas.map((p) => p.id));
            assertEqual(idsUnicos.size, 6, "Las 6 paradas deben conservar IDs distintos sin colisión");

            const sinGps = normalizadas.find((p) => p.destinatario === "Sofía Castro");
            assertEqual(sinGps.lat, null, "Latitud faltante debe preservar null y no 0");
            assertEqual(sinGps.lng, null, "Longitud faltante debe preservar null y no 0");
        });

        // TEST 2: Secuenciación global y consecutivos por zona
        await correrTest("2. Normalizador: Secuencia global única y consecutivos por zona", async () => {
            const normalizadas = recalcularSecuenciasGlobales(
                normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona())
            );
            const setSecuencias = new Set(normalizadas.map((p) => p.secuencia));
            assertEqual(setSecuencias.size, 6, "Las secuencias globales (1..6) no deben repetirse entre zonas");

            const norte = normalizadas.filter((p) => p.zona === "NORTE-1");
            const sur = normalizadas.filter((p) => p.zona === "SUR-1");

            assertEqual(norte.map((p) => p.consecutivoZona).join(","), "1,2,3,4", "Consecutivo NORTE-1 debe ser 1..4");
            assertEqual(sur.map((p) => p.consecutivoZona).join(","), "1,2", "Consecutivo SUR-1 debe ser 1..2");
        });

        // TEST 3: Reconstrucción de waypoint_index en OSRM /trip/v1/
        await correrTest("3. Optimización Nivel 1 (OSRM): Reconstrucción de waypoint_index", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);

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

            assertEqual(
                norteOptimizada.map((p) => p.id).join("->"),
                "101->SCC-9003->102->SCC-9004",
                "OSRM debe reordenar según waypoint_index"
            );
        });

        // TEST 4: Fallback Nivel 2 (Haversine) + selectores Inicio/Fin
        await correrTest("4. Optimización Nivel 2 (Haversine): Fallback offline e Inicio/Fin", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);
            await renderizarParadasZonificadasUI(dataset);

            window.fetch = async (url) => {
                if (String(url).includes("router.project-osrm.org")) {
                    throw new Error("Simulated OSRM Offline");
                }
                return fetchOriginal(url);
            };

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

        // TEST 5: Inversión de secuencia y aislamiento estricto por zona
        await correrTest("5. Aislamiento e Inversión: Orden estricto de zona aislada", async () => {
            await invertirSecuenciaRutaZona("NORTE-1");
            const aislada = await calcularRutaAisladaPorZona("NORTE-1", true);

            assertEqual(aislada.length, 4, "Aislamiento de NORTE-1 debe retornar 4 paradas");
            assertEqual(aislada[0].id, "101", "Tras invertir, la última parada debe pasar a primera");
            assertEqual(aislada[3].id, "SCC-9004", "Tras invertir, la primera parada debe pasar a última");
        });

        // TEST 6: Reordenamiento manual con firma completa (paradaId, direccion, zonaNombre)
        await correrTest("6. Handlers Reordenamiento: Reindexación de consecutivoZona", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);

            assert(typeof window.reordenarParadaManual === "function", "window.reordenarParadaManual debe estar expuesta");

            // Bajar parada "101" una posición dentro de "NORTE-1"
            await window.reordenarParadaManual("101", 1, "NORTE-1");
            const actualizadas = await obtenerParadasGuardadas();
            const norte = actualizadas
                .filter((p) => p.zona === "NORTE-1")
                .sort((a, b) => a.consecutivoZona - b.consecutivoZona);

            assertEqual(norte[0].id, "102", "La parada 102 debe subir a posición 1");
            assertEqual(norte[1].id, "101", "La parada 101 debe bajar a posición 2");
            assertEqual(norte.map((p) => p.consecutivoZona).join(","), "1,2,3,4", "consecutivoZona debe quedar reindexado 1..4");
        });
        // TEST 7: Modal de gestión manual abierto (#modal-gestion-parada[open])
        await correrTest("7. Handlers Modal Manual: Precarga, limpieza y guardado en IndexedDB", async () => {
            const dataset = normalizarYOrdenarColeccionParadas(crearDatasetPruebaMultiZona());
            await guardarRutaZonificada(dataset);

            window.fetch = async (url) => {
                if (String(url).includes("nominatim.openstreetmap.org")) {
                    return {
                        ok: true,
                        json: async () => [{ lat: "3.4105", lon: "-76.5401", display_name: "Cali, Colombia" }]
                    };
                }
                return fetchOriginal(url);
            };

            const dialogMock = document.createElement("dialog");
            dialogMock.id = "modal-gestion-parada";
            dialogMock.innerHTML = `
                <form id="form-gestion-parada">
                    <input id="input-parada-id" value="" />
                    <input id="input-parada-cliente" value="" />
                    <input id="input-parada-direccion" value="" />
                    <input id="input-parada-telefono" value="" />
                    <input id="input-parada-ssc" value="" />
                    <input id="input-parada-cuota" value="" />
                    <input id="input-parada-zona" value="" />
                    <textarea id="input-parada-observaciones"></textarea>
                </form>
            `;
            document.body.appendChild(dialogMock);

            try {
                // 1. Abrir en modo edición (flujo real del botón ✏ en acordeón)
                if (typeof window.editarParadaManual === "function") {
                    await window.editarParadaManual("101", "NORTE-1");
                } else {
                    const parada101 = dataset.find((p) => p.id === "101");
                    await window.mostrarModalGestionParadaUI(parada101);
                }

                assert(dialogMock.hasAttribute("open"), "El modal debe quedar con atributo [open] al abrirse");
                assertEqual(
                    document.getElementById("input-parada-cliente").value,
                    "Carlos Pérez",
                    "Debe precargar datos en modo edición"
                );

                // 2. Limpiar formulario para cambiar a creación nueva
                if (typeof window.limpiarFormularioParadaUI === "function") {
                    window.limpiarFormularioParadaUI();
                } else {
                    document.getElementById("form-gestion-parada").reset();
                    document.getElementById("input-parada-id").value = "";
                }
                assertEqual(
                    document.getElementById("input-parada-id").value,
                    "",
                    "limpiarFormularioParadaUI debe vaciar #input-parada-id"
                );

                // 3. Llenar nueva parada y guardar
                document.getElementById("input-parada-cliente").value = "Cliente Refactor Rutas";
                document.getElementById("input-parada-direccion").value = "Calle 9 # 42 - 15";
                document.getElementById("input-parada-telefono").value = "3150009999";
                document.getElementById("input-parada-ssc").value = "SCC-MODAL-02";
                document.getElementById("input-parada-cuota").value = "$5500";
                document.getElementById("input-parada-observaciones").value = "Entregar en portería";

                await window.guardarYcerrarParadaManualUI();
                const guardadas = await obtenerParadasGuardadas();
                const creada = guardadas.find((p) => p.ssc === "SCC-MODAL-02");

                assert(Boolean(creada), "La parada creada debe persistir en IndexedDB");
                assertEqual(creada.destinatario, "Cliente Refactor Rutas", "El destinatario debe coincidir");
                assertEqual(creada.observaciones, "Entregar en portería", "Las observaciones deben persistirse");
                assertEqual(creada.lat, 3.4105, "Debe geocodificar automáticamente la latitud");
            } finally {
                if (dialogMock.open && typeof dialogMock.close === "function") dialogMock.close();
                dialogMock.remove();
            }
        });
        
        // TEST 8: Orquestador de Flujo (Transiciones de estado y avance automático)
        await correrTest("8. Orquestador de Flujo: Transición de estados y avance automático", async () => {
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
            assertEqual(obtenerIndicePedidoActivo(), 1, "Índice activo debe avanzar a 1");

            const idxCalculado = await buscarIndiceActivo(obtenerListaPedidosGlobal());
            assertEqual(idxCalculado, 1, "buscarIndiceActivo debe omitir pedidos FINALIZADO");
        });

    } finally {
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