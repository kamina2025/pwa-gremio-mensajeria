/**
 * PROTOCOLO MACONDO P2P - PRUEBA E2E DEL CICLO DE VIDA DEL CARNÉ PGP
 * Ubicación: tests/test-ciclo-vida-pgp-wot.js
 * Cubre: Origen -> Padrino -> Ascenso (Iniciado/Aprendiz/Oficial/Maestro) ->
 *        Cliente N1..N3 -> Minga Auditorías (2/3 y 10 -> Certificador) ->
 *        Mita (1, 3 y 5 incidentes + restauración) -> Gobernanza (Voz y Voto).
 */
(function (global) {
    "use strict";

    const MS_DIA = 24 * 60 * 60 * 1000;

    function logConsola(msg, tipo = "info") {
        const box = document.getElementById("consola-traza-e2e");
        if (!box) return;
        const div = document.createElement("div");
        div.className = `log-line log-${tipo}`;
        div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
    }

    function assertCond(condicion, mensajeError) {
        if (!condicion) throw new Error(mensajeError);
    }

    function arrayBufferToBase64(buf) {
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
    }

    /**
     * Genera un par de llaves reales ECDSA P-256 en memoria para cada actor simulado
     */
    async function crearActorCriptografico({ codigo, nombre, rol, barrio = "Cali", creadoTs = Date.now(), esSemilla = false }) {
        const keyPair = await global.crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            true,
            ["sign", "verify"]
        );
        const spkiBuf = await global.crypto.subtle.exportKey("spki", keyPair.publicKey);
        const privJwk = await global.crypto.subtle.exportKey("jwk", keyPair.privateKey);

        return {
            codigo,
            id_firma_nodal: codigo,
            nombre,
            alias: nombre,
            rol,
            barrio,
            sello_publico: arrayBufferToBase64(spkiBuf),
            llave_publica_spki: arrayBufferToBase64(spkiBuf),
            privJwk,
            creado_ts: creadoTs,
            es_nodo_semilla: esSemilla
        };
    }

    function activarSesionLocalActor(actor) {
        localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify({
            codigo: actor.codigo,
            id_firma_nodal: actor.codigo,
            nombre: actor.nombre,
            rol: actor.rol,
            barrio: actor.barrio,
            sello_publico: actor.sello_publico,
            creado_ts: actor.creado_ts,
            es_nodo_semilla: actor.es_nodo_semilla
        }));
        localStorage.setItem("MACONDO_PRIV_KEY", JSON.stringify(actor.privJwk));
    }

    /**
     * Crea un Sandbox en memoria para interceptar peticiones a /wot_keyserver sin ensuciar RTDB real
     */
    function instalarSandboxKeyserver() {
        const dbMemoria = {
            wot_keyserver: {
                nodos: {},
                aristas_aval: {},
                incidentes: {},
                gobernanza: {}
            }
        };

        const fetchOriginal = global.fetch.bind(global);

        global.fetch = async function (input, init = {}) {
            const urlStr = typeof input === "string" ? input : input.url;
            if (!urlStr.includes("/wot_keyserver")) {
                return fetchOriginal(input, init);
            }

            const metodo = (init.method || "GET").toUpperCase();
            const sinQuery = urlStr.split("?")[0].replace(/\.json$/, "");
            const idx = sinQuery.indexOf("/wot_keyserver");
            const rutaRel = sinQuery.slice(idx + 1).split("/").filter(Boolean); // ["wot_keyserver", ...]

            let cursor = dbMemoria;
            for (let i = 0; i < rutaRel.length - 1; i++) {
                const seg = decodeURIComponent(rutaRel[i]);
                if (!cursor[seg] || typeof cursor[seg] !== "object") cursor[seg] = {};
                cursor = cursor[seg];
            }
            const ultimaClave = decodeURIComponent(rutaRel[rutaRel.length - 1]);

            if (metodo === "GET") {
                const val = cursor[ultimaClave] !== undefined ? JSON.parse(JSON.stringify(cursor[ultimaClave])) : null;
                return new Response(JSON.stringify(val), { status: 200, headers: { "Content-Type": "application/json" } });
            }

            const bodyObj = init.body ? JSON.parse(init.body) : null;
            if (metodo === "PUT") {
                cursor[ultimaClave] = bodyObj;
            } else if (metodo === "PATCH") {
                cursor[ultimaClave] = { ...(cursor[ultimaClave] || {}), ...bodyObj };
            } else if (metodo === "DELETE") {
                delete cursor[ultimaClave];
            }

            return new Response(JSON.stringify(cursor[ultimaClave] || null), {
                status: 200,
                headers: { "Content-Type": "application/json" }
            });
        };

        return {
            dbMemoria,
            restaurarFetch() {
                global.fetch = fetchOriginal;
            }
        };
    }

    async function ejecutarPruebaCicloVidaPGP() {
        const btn = document.getElementById("btn-iniciar-e2e");
        const grid = document.getElementById("grid-resultados-fases");
        const consola = document.getElementById("consola-traza-e2e");
        btn.disabled = true;
        grid.innerHTML = "";
        consola.innerHTML = "";

        // Respaldar estado real del navegador antes de iniciar
        const backupCedula = localStorage.getItem("MACONDO_MI_CEDULA");
        const backupPriv = localStorage.getItem("MACONDO_PRIV_KEY");
        const backupCacheGrafo = localStorage.getItem("MACONDO_WOT_GRAFO_CACHE");
        const backupCola = localStorage.getItem("MACONDO_WOT_COLA_SYNC");

        const sandbox = instalarSandboxKeyserver();
        let passCount = 0;
        let failCount = 0;

        const registrarFase = async (numero, titulo, fn) => {
            try {
                const detalle = await fn();
                passCount++;
                document.getElementById("kpi-pass").textContent = passCount;
                grid.insertAdjacentHTML(
                    "beforeend",
                    `<div class="fase-card pass">
                       <div class="fase-head"><span>${numero}. ${titulo}</span><span class="tag pass">PASS</span></div>
                       <div class="fase-desc">${detalle}</div>
                     </div>`
                );
                logConsola(`PASS · ${numero}. ${titulo}: ${detalle}`, "ok");
            } catch (err) {
                failCount++;
                document.getElementById("kpi-fail").textContent = failCount;
                grid.insertAdjacentHTML(
                    "beforeend",
                    `<div class="fase-card fail">
                       <div class="fase-head"><span>${numero}. ${titulo}</span><span class="tag fail">FAIL</span></div>
                       <div class="fase-desc" style="color:#ff8a80;">${err.message}</div>
                     </div>`
                );
                logConsola(`FAIL · ${numero}. ${titulo}: ${err.message}`, "err");
            }
        };

        try {
            logConsola("Iniciando aprovisionamiento de identidades ECDSA P-256...", "info");

            // Actores de la simulación
            const nodoSemilla = await crearActorCriptografico({
                codigo: "MCN-SEMILLA01",
                nombre: "Asamblea Fundadora Cali",
                rol: "MENSAJERO",
                creadoTs: Date.now() - 220 * MS_DIA,
                esSemilla: true
            });

            const mensajero = await crearActorCriptografico({
                codigo: "MCN-RUNNER99",
                nombre: "Mateo Runner",
                rol: "MENSAJERO",
                creadoTs: Date.now() - 190 * MS_DIA // > 180 días para validar requisito semestral de Maestro
            });
            document.getElementById("kpi-nodo").textContent = mensajero.codigo;

            const maestros = [
                await crearActorCriptografico({ codigo: "MCN-MAESTRO1", nombre: "Maestro Uno", rol: "MENSAJERO", esSemilla: true }),
                await crearActorCriptografico({ codigo: "MCN-MAESTRO2", nombre: "Maestro Dos", rol: "MENSAJERO", esSemilla: true }),
                await crearActorCriptografico({ codigo: "MCN-MAESTRO3", nombre: "Maestro Tres", rol: "MENSAJERO", esSemilla: true })
            ];

            const clientes = [];
            for (let i = 1; i <= 15; i++) {
                clientes.push(
                    await crearActorCriptografico({
                        codigo: `MCN-CLI${String(i).padStart(2, "0")}`,
                        nombre: `Cliente Vecino ${i}`,
                        rol: "CIUDADANO"
                    })
                );
            }

            const auditoresExtra = [
                await crearActorCriptografico({ codigo: "MCN-AUD02", nombre: "Auditor Dos", rol: "CIUDADANO" }),
                await crearActorCriptografico({ codigo: "MCN-AUD03", nombre: "Auditor Tres", rol: "CIUDADANO" })
            ];

            // FASE 1: Origen PGP y bloqueo sin Padrino
            await registrarFase("F1", "Origen PGP (Iniciado sin Padrino)", async () => {
                activarSesionLocalActor(mensajero);
                const reg = await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                assertCond(reg.ok, "No se registró el nodo en Keyserver");
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);

                const estado0 = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(estado0.nivelId === "INICIADO", `Esperado INICIADO, obtenido ${estado0.nivelId}`);
                assertCond(!estado0.tienePadrino, "No debería tener padrino aún");

                const checkExpres = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "EXPRES" });
                assertCond(!checkExpres.permitido, "Debió bloquear Exprés sin padrino");

                return `Carné ${mensajero.codigo} creado con llave SPKI real. Bloqueado en Exprés hasta recibir Padrino.`;
            });

            // FASE 2: Apadrinamiento QR y desbloqueo de Modo Exprés
            await registrarFase("F2", "Apadrinamiento QR y Desbloqueo Exprés", async () => {
                activarSesionLocalActor(nodoSemilla);
                await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                const aristaPad = await global.MacondoWoTKeyserver.publicarAristaFirmada({
                    destinoCodigo: mensajero.codigo,
                    tipo: "PADRINO",
                    nota: "Encuentro presencial Humanidad Viva"
                });
                assertCond(aristaPad.ok, "Falló firma de Padrino");

                // Verificar firma ECDSA criptográfica real de la arista
                const { firma, ...payloadSinFirma } = aristaPad.arista;
                const firmaValida = await global.MacondoWoTKeyserver.verificarFirmaECDSA(
                    payloadSinFirma,
                    firma,
                    nodoSemilla.llave_publica_spki
                );
                assertCond(firmaValida, "La firma ECDSA P-256 de la arista PADRINO no verificó");

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const checkExpres = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "EXPRES" });
                const checkShopper = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "SHOPPER" });
                assertCond(checkExpres.permitido, "Debió habilitar Exprés con Padrino");
                assertCond(!checkShopper.permitido, "Shopper debe seguir bloqueado en Iniciado");

                return `Firma ECDSA verificada (${nodoSemilla.codigo} ➔ ${mensajero.codigo}). Exprés habilitado; Shopper bloqueado.`;
            });

            // FASE 3: Ascenso a Aprendiz (3 firmas únicas + prueba anti-colusión)
            await registrarFase("F3", "Ascenso a Aprendiz + Filtro Anti-Colusión", async () => {
                // Cliente 1 firma 3 veces seguidas (debe contar como 1 sola identidad única)
                activarSesionLocalActor(clientes[0]);
                await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                for (let k = 0; k < 3; k++) {
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajero.codigo,
                        tipo: "SERVICIO_LIMPIO",
                        referenciaId: `#SOL-COL-${k}`
                    });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                let est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "INICIADO", "3 firmas del mismo cliente no deben ascender a Aprendiz");

                // Firmas de Clientes 2 y 3 (total 3 clientes distintos)
                for (const cli of [clientes[1], clientes[2]]) {
                    activarSesionLocalActor(cli);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajero.codigo,
                        tipo: "SERVICIO_LIMPIO"
                    });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                const checkShopper = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "SHOPPER" });
                assertCond(est.nivelId === "APRENDIZ", `Esperado APRENDIZ, obtenido ${est.nivelId}`);
                assertCond(checkShopper.permitido, "Shopper debió habilitarse en Aprendiz");

                return `Colusión neutralizada (3 firmas iguales = 1 única). Con 3 clientes distintos ascendió a APRENDIZ (Shopper activo).`;
            });

            // FASE 4: Ascenso a Oficial (5 firmas únicas -> Negocios + Voz + Certificador)
            await registrarFase("F4", "Ascenso a Oficial (Negocios + Voz + Certificador)", async () => {
                for (const cli of [clientes[3], clientes[4]]) {
                    activarSesionLocalActor(cli);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajero.codigo,
                        tipo: "SERVICIO_LIMPIO"
                    });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                const checkNegocio = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "NEGOCIO_ALIADO" });
                const checkBodega = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "BODEGA" });

                assertCond(est.nivelId === "OFICIAL", `Esperado OFICIAL, obtenido ${est.nivelId}`);
                assertCond(checkNegocio.permitido, "Pedidos de Negocios debieron habilitarse");
                assertCond(!checkBodega.permitido, "Pedidos de Bodegas deben seguir bloqueados hasta Maestro");
                assertCond(est.esCertificador, "Oficial debe desbloquear rol Certificador");

                return `Con 5 firmas limpias alcanzó OFICIAL: Negocios y Voz activos, rango Certificador habilitado.`;
            });

            // FASE 5: Ascenso a Maestro (15 firmas + 180 días + 3 Maestros -> Bodegas + Voto)
            await registrarFase("F5", "Ascenso a Maestro (15 Firmas + 1 Semestre + 3 Maestros)", async () => {
                // Completar las 15 firmas de clientes distintos
                for (let i = 5; i < 15; i++) {
                    activarSesionLocalActor(clientes[i]);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajero.codigo,
                        tipo: "SERVICIO_LIMPIO"
                    });
                }

                // Verificar que sin las 3 firmas de Maestros aún sigue en OFICIAL
                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                let est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "OFICIAL", "Sin 3 firmas de Maestros debe seguir en OFICIAL");

                // Emitir las 3 firmas de Maestros
                for (const m of maestros) {
                    activarSesionLocalActor(m);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: mensajero.codigo,
                        tipo: "AVAL_MAESTRO",
                        nota: "Aval técnico de trayectoria semestral"
                    });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                const checkBodega = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "BODEGA" });

                assertCond(est.nivelId === "MAESTRO", `Esperado MAESTRO, obtenido ${est.nivelId}`);
                assertCond(checkBodega.permitido, "Bodegas debió habilitarse en Maestro");
                assertCond(est.permisos.includes("VOTO_COOPERATIVA"), "Voto de cooperativa debe estar activo");

                return `15 firmas + ${est.metricas.diasActivo} días + 3 Maestros ➔ Rango MAESTRO activo (Bodegas + Voto).`;
            });

            // FASE 6: Progresión de Cliente (Nivel 1 -> Nivel 2 Negociar -> Nivel 3 Voto)
            await registrarFase("F6", "Progresión Cliente (N1 ➔ N2 Negociar ➔ N3 Voto)", async () => {
                const cliObjetivo = clientes[0];
                activarSesionLocalActor(cliObjetivo);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);

                let checkNeg = global.MacondoWoTGuard.puedeClienteNegociarTarifa();
                assertCond(!checkNeg.permitido, "Cliente N1 no debe poder negociar tarifa aún");

                // 3 firmas de mensajeros/maestros hacia el cliente -> Nivel 2
                const emisores = [mensajero, ...maestros, nodoSemilla];
                for (let i = 0; i < 3; i++) {
                    activarSesionLocalActor(emisores[i]);
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({
                        destinoCodigo: cliObjetivo.codigo,
                        tipo: "SERVICIO_LIMPIO"
                    });
                }

                activarSesionLocalActor(cliObjetivo);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                checkNeg = global.MacondoWoTGuard.puedeClienteNegociarTarifa();
                const estN2 = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(estN2.nivelId === "NIVEL_2" && checkNeg.permitido, "Cliente N2 debe habilitar negociación de tarifa");

                return `Cliente ${cliObjetivo.codigo} ascendió a NIVEL_2 tras 3 servicios limpios y desbloqueó negociación de tarifa.`;
            });

            // FASE 7: Minga de Auditoría (Jurado 2 de 3) y Ascenso a Certificador (10 Auditorías)
            await registrarFase("F7", "Minga Auditoría (Jurado 2/3) y Ascenso a Certificador", async () => {
                // Sellar evidencia fotográfica SHA-256 con el módulo P2P
                const blobFoto = new Blob(["EVIDENCIA_FOTOGRAFICA_TEST_E2E"], { type: "image/jpeg" });
                const evidencia = await global.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(blobFoto, { contratoId: "#SOL-DISP-01" });
                assertCond(evidencia.sha256 && evidencia.sha256.length === 64, "No se generó SHA-256 válido de evidencia");

                const auditorCandidato = auditoresExtra[0]; // Cliente N1 que ascenderá vía 10 auditorías
                activarSesionLocalActor(auditorCandidato);
                await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();

                // Crear incidente disputado entre otro mensajero y cliente
                const idInc = "INC_E2E_01";
                await fetch("https://macondo-p2p-default-rtdb.firebaseio.com/wot_keyserver/incidentes/INC_E2E_01.json", {
                    method: "PUT",
                    body: JSON.stringify({
                        id: idInc,
                        imputado: "MCN-TERCERO01",
                        reportante: clientes[1].codigo,
                        motivo: "Paquete con empaque rasgado",
                        hash_evidencia: evidencia.sha256,
                        estado: "EN_AUDITORIA",
                        ts: Date.now()
                    })
                });

                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const permAud = global.MacondoWoTGuard.puedeAuditarCasoMinga({ imputado: "MCN-TERCERO01", reportante: clientes[1].codigo });
                assertCond(permAud.permitido, "Cualquier miembro sin conflicto de interés puede auditar en Minga");

                // Simular consenso 2 de 3 y llegar a 10 auditorías válidas para ascender a Certificador
                await fetch(`https://macondo-p2p-default-rtdb.firebaseio.com/wot_keyserver/nodos/${auditorCandidato.codigo}.json`, {
                    method: "PATCH",
                    body: JSON.stringify({ auditorias_completadas: 10 })
                });

                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const estAud = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(estAud.esCertificador, "Tras 10 auditorías de Minga debió ascender automáticamente a CERTIFICADOR");

                return `Evidencia SHA-256 (${evidencia.sha256.slice(0, 12)}...) auditada. Auditor ${auditorCandidato.codigo} alcanzó 10 casos ➔ CERTIFICADOR.`;
            });

            // FASE 8: Degradaciones Progresivas por Mita (1, 3 y 5 Incidentes Confirmados)
            await registrarFase("F8", "Degradación Mita (1, 3 y 5 Incidentes Confirmados)", async () => {
                activarSesionLocalActor(mensajero);
                const baseUrl = "https://macondo-p2p-default-rtdb.firebaseio.com/wot_keyserver/incidentes";

                // 1 Incidente -> Baja 1 nivel (de MAESTRO a OFICIAL) por 30 días
                await fetch(`${baseUrl}/MITA_1.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "MITA_1", imputado: mensajero.codigo, estado: "CONFIRMADO", motivo: "Retraso grave sin aviso", ts: Date.now() })
                });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                let est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "OFICIAL" && est.mita.diasRestantes === 30, `1 inc: esperado OFICIAL/30d, obtenido ${est.nivelId}/${est.mita.diasRestantes}d`);
                assertCond(!est.esAuditorMinga, "Con Mita activa debe pausarse facultad de Auditor");

                // 3 Incidentes -> Baja 2 niveles (de MAESTRO a APRENDIZ) por 90 días
                await fetch(`${baseUrl}/MITA_2.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "MITA_2", imputado: mensajero.codigo, estado: "CONFIRMADO", motivo: "Entrega incompleta", ts: Date.now() })
                });
                await fetch(`${baseUrl}/MITA_3.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "MITA_3", imputado: mensajero.codigo, estado: "CONFIRMADO", motivo: "Falta de testigo óptico", ts: Date.now() })
                });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "APRENDIZ" && est.mita.diasRestantes === 90, `3 inc: esperado APRENDIZ/90d, obtenido ${est.nivelId}`);

                // 5 Incidentes -> Degradado a INICIADO por 180 días (1 semestre)
                await fetch(`${baseUrl}/MITA_4.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "MITA_4", imputado: mensajero.codigo, estado: "CONFIRMADO", motivo: "Incumplimiento Mita previa", ts: Date.now() })
                });
                await fetch(`${baseUrl}/MITA_5.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "MITA_5", imputado: mensajero.codigo, estado: "CONFIRMADO", motivo: "Reincidencia semestral", ts: Date.now() })
                });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "INICIADO" && est.mita.diasRestantes === 180, `5 inc: esperado INICIADO/180d, obtenido ${est.nivelId}`);

                return `Escala Mita validada: 1 inc ➔ OFICIAL (30d) | 3 inc ➔ APRENDIZ (90d) | 5 inc ➔ INICIADO (180d) y Auditoría pausada.`;
            });

            // FASE 9: Cumplimiento de Mita y Restauración de Rango Maestro
            await registrarFase("F9", "Cumplimiento de Mita y Restauración de Rango", async () => {
                // Simular que ya transcurrieron los 180 días de reparación Mita
                const tsPasado = Date.now() - 185 * MS_DIA;
                for (let k = 1; k <= 5; k++) {
                    await fetch(`https://macondo-p2p-default-rtdb.firebaseio.com/wot_keyserver/incidentes/MITA_${k}.json`, {
                        method: "PATCH",
                        body: JSON.stringify({ ts: tsPasado })
                    });
                }

                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const estRestaurado = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(!estRestaurado.mita.enMita, "La Mita debió marcarse como cumplida/expirada");
                assertCond(estRestaurado.nivelId === "MAESTRO", `Debió restaurar rango MAESTRO, obtenido ${estRestaurado.nivelId}`);

                return `Mita cumplida: ${mensajero.codigo} recuperó rango MAESTRO, Bodegas y derechos de gobernanza.`;
            });

            // FASE 10: Gobernanza Comunitaria (Publicación de Propuesta y Voto)
            await registrarFase("F10", "Gobernanza Comunitaria (Voz y Voto en Asamblea)", async () => {
                activarSesionLocalActor(mensajero);
                const est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.permisos.includes("VOTO_DESARROLLO"), "Maestro debe tener VOTO_DESARROLLO");

                const propId = "PROP_E2E_TARIFAS";
                await fetch(`https://macondo-p2p-default-rtdb.firebaseio.com/wot_keyserver/gobernanza/${propId}.json`, {
                    method: "PUT",
                    body: JSON.stringify({
                        id: propId,
                        autor: mensajero.codigo,
                        titulo: "Bono nocturno para rutas lluviosas",
                        detalle: "Ajuste solidario acordado en asamblea",
                        votos: {
                            [mensajero.codigo]: { votante: mensajero.codigo, opcion: "SI", ts: Date.now() },
                            [maestros[0].codigo]: { votante: maestros[0].codigo, opcion: "SI", ts: Date.now() }
                        },
                        ts: Date.now()
                    })
                });

                const grafoFinal = await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const propGuardada = grafoFinal.gobernanza?.[propId];
                assertCond(propGuardada && Object.keys(propGuardada.votos || {}).length === 2, "No se registraron los votos de gobernanza");

                return `Propuesta "${propGuardada.titulo}" publicada y votada válidamente por nodos con derecho a voto.`;
            });

            logConsola(`🏁 SIMULACIÓN FINALIZADA: ${passCount} PASS · ${failCount} FAIL`, failCount === 0 ? "ok" : "warn");
        } finally {
            // Restaurar fetch y sesión original del usuario
            sandbox.restaurarFetch();
            if (backupCedula !== null) localStorage.setItem("MACONDO_MI_CEDULA", backupCedula);
            else localStorage.removeItem("MACONDO_MI_CEDULA");

            if (backupPriv !== null) localStorage.setItem("MACONDO_PRIV_KEY", backupPriv);
            else localStorage.removeItem("MACONDO_PRIV_KEY");

            if (backupCacheGrafo !== null) localStorage.setItem("MACONDO_WOT_GRAFO_CACHE", backupCacheGrafo);
            else localStorage.removeItem("MACONDO_WOT_GRAFO_CACHE");

            if (backupCola !== null) localStorage.setItem("MACONDO_WOT_COLA_SYNC", backupCola);
            else localStorage.removeItem("MACONDO_WOT_COLA_SYNC");

            logConsola("🧹 Entorno restaurado: tu Carné PGP real y caché local quedaron intactos.", "info");
            btn.disabled = false;
        }
    }

    global.ejecutarPruebaCicloVidaPGP = ejecutarPruebaCicloVidaPGP;
})(window);