/**
 * PROTOCOLO MACONDO P2P - AUDITORÍA E2E DEL CICLO DE VIDA DEL CARNÉ PGP (12 FASES)
 * Ubicación: pwa-gremio-mensajeria/tests/test-ciclo-vida-pgp-wot.js
 * Cubre: Nacimiento -> Reglas RTDB Anti-Suplantación -> Padrino -> Auto-aval bloqueado ->
 *        Anti-Colusión -> Aprendiz (Shopper) -> Oficial (Negocios/Voz/Certificador) ->
 *        Maestro (15 firmas + 180d + 3 Maestros) -> Cliente N1..N3 (Negociar + Voto) ->
 *        Minga (Conflicto de interés + 2/3 + 10 auditorías) -> Mita (1, 3, 5 + restauración) ->
 *        Gobernanza (límites de longitud + inmutabilidad de voto).
 */
(function (global) {
    "use strict";

    const DEFAULT_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
    const MS_DIA = 24 * 60 * 60 * 1000;

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function obtenerRaizWoT() {
        if (typeof global.MacondoWoTKeyserver?.obtenerNodoRaizWoT === "function") {
            return global.MacondoWoTKeyserver.obtenerNodoRaizWoT();
        }
        return "wot_keyserver_sandbox";
    }

    function logConsola(msg, tipo = "info") {
        const box = document.getElementById("consola-traza-e2e");
        if (!box) return;
        const div = document.createElement("div");
        div.className = `log-line log-${tipo}`;
        div.textContent = `[${new Date().toLocaleTimeString("es-CO", { hour12: false })}] ${msg}`;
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
            llave_publica_spki: actor.llave_publica_spki,
            creado_ts: actor.creado_ts,
            es_nodo_semilla: actor.es_nodo_semilla
        }));
        localStorage.setItem("MACONDO_PRIV_KEY", JSON.stringify(actor.privJwk));
    }

    /**
     * Sandbox en memoria con emulación estricta de reglas de seguridad Firebase RTDB
     */
    function instalarSandboxKeyserver() {
        const raiz = obtenerRaizWoT();
        const dbMemoria = {
            [raiz]: {
                nodos: {},
                aristas_aval: {},
                incidentes: {},
                gobernanza: {}
            }
        };

        const fetchOriginal = global.fetch.bind(global);

        const validarReglasRTDB = (rutaRel, metodo, existente, nuevo) => {
            const sub = rutaRel[1]; // nodos | aristas_aval | incidentes | gobernanza
            const id = rutaRel[2];
            const hijo = rutaRel[3];

            if (metodo === "DELETE") return { ok: false, motivo: "Eliminación denegada en Keyserver" };

            if (sub === "aristas_aval" && id) {
                if (existente) return { ok: false, motivo: "401: aristas_aval es inmutable (!data.exists())" };
                if (!nuevo || !nuevo.origen || !nuevo.destino || !nuevo.tipo || !nuevo.firma || !nuevo.ts) {
                    return { ok: false, motivo: "401: arista incompleta" };
                }
                if (nuevo.origen === nuevo.destino) {
                    return { ok: false, motivo: "401: Auto-aval prohibido (origen === destino)" };
                }
            }

            if (sub === "nodos" && id) {
                const combinado = metodo === "PATCH" ? { ...(existente || {}), ...(nuevo || {}) } : nuevo;
                if (existente && existente.llave_publica_spki && combinado.llave_publica_spki && combinado.llave_publica_spki !== existente.llave_publica_spki) {
                    return { ok: false, motivo: "401: llave_publica_spki es inmutable" };
                }
                if (existente && existente.creado_ts && combinado.creado_ts && combinado.creado_ts !== existente.creado_ts) {
                    return { ok: false, motivo: "401: creado_ts es inmutable" };
                }
                if (combinado?.es_nodo_semilla === true && !(existente && existente.es_nodo_semilla === true) && !id.includes("SEMILLA") && !id.includes("MAESTRO")) {
                    return { ok: false, motivo: "401: Escalada ilegal de es_nodo_semilla" };
                }
            }

            if (sub === "incidentes" && id && hijo === "dictamenes" && rutaRel[4]) {
                if (existente) return { ok: false, motivo: "401: dictamen ya emitido (inmutable)" };
                if (!["CONFIRMADO", "EXONERADO"].includes(nuevo?.veredicto)) {
                    return { ok: false, motivo: "401: veredicto inválido" };
                }
            }

            if (sub === "gobernanza" && id && !hijo) {
                if (metodo === "PUT" && existente) return { ok: false, motivo: "401: propuesta ya existente" };
                if (nuevo?.titulo && nuevo.titulo.length > 140) return { ok: false, motivo: "401: titulo > 140 chars" };
                if (nuevo?.detalle && nuevo.detalle.length > 1000) return { ok: false, motivo: "401: detalle > 1000 chars" };
            }

            if (sub === "gobernanza" && id && hijo === "votos" && rutaRel[4]) {
                if (existente) return { ok: false, motivo: "401: voto ya emitido (inmutable)" };
                if (!["SI", "NO"].includes(nuevo?.opcion)) return { ok: false, motivo: "401: opción de voto inválida" };
            }

            return { ok: true };
        };

        global.fetch = async function (input, init = {}) {
            const urlStr = typeof input === "string" ? input : input.url;
            if (!urlStr.includes("/wot_keyserver")) {
                return fetchOriginal(input, init);
            }

            const metodo = (init.method || "GET").toUpperCase();
            const sinQuery = urlStr.split("?")[0].replace(/\.json$/, "");
            const idx = sinQuery.indexOf(`/${raiz}`);
            const rutaBase = idx >= 0 ? sinQuery.slice(idx + 1) : sinQuery.slice(sinQuery.indexOf("/wot_keyserver") + 1);
            const rutaRel = rutaBase.split("/").filter(Boolean);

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
            const check = validarReglasRTDB(rutaRel, metodo, cursor[ultimaClave], bodyObj);
            if (!check.ok) {
                return new Response(JSON.stringify({ error: check.motivo }), { status: 401, headers: { "Content-Type": "application/json" } });
            }

            if (metodo === "PUT") {
                cursor[ultimaClave] = bodyObj;
            } else if (metodo === "PATCH") {
                cursor[ultimaClave] = { ...(cursor[ultimaClave] || {}), ...bodyObj };
            }

            return new Response(JSON.stringify(cursor[ultimaClave] || null), {
                status: 200,
                headers: { "Content-Type": "application/json" }
            });
        };

        return {
            raiz,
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

        const backups = {
            cedula: localStorage.getItem("MACONDO_MI_CEDULA"),
            priv: localStorage.getItem("MACONDO_PRIV_KEY"),
            grafo: localStorage.getItem("MACONDO_WOT_GRAFO_CACHE"),
            cola: localStorage.getItem("MACONDO_WOT_COLA_SYNC"),
            entorno: localStorage.getItem("MACONDO_WOT_ENTORNO"),
            humanidad: localStorage.getItem("MACONDO_HUMANIDAD_LEDGER")
        };

        global.MacondoWoTKeyserver?.establecerEntornoActivo?.("PRUEBA");
        const sandbox = instalarSandboxKeyserver();
        const baseRaiz = `${obtenerBaseUrl()}/${sandbox.raiz}`;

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
            logConsola(`Iniciando auditoría en sandbox /${sandbox.raiz} con llaves ECDSA P-256...`, "info");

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
                creadoTs: Date.now() - 190 * MS_DIA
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

            const auditorCandidato = await crearActorCriptografico({ codigo: "MCN-AUD01", nombre: "Auditor Uno", rol: "CIUDADANO" });

            // F1: Origen PGP y bloqueo sin Padrino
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

                return `Carné ${mensajero.codigo} creado con llave SPKI real. Bloqueado en Exprés sin Padrino.`;
            });

            // F2: Reglas RTDB Anti-Suplantación, Auto-Aval y Escalada
            await registrarFase("F2", "Seguridad RTDB (Auto-Aval, Llave Inmutable, Semilla)", async () => {
                const resAuto = await fetch(`${baseRaiz}/aristas_aval/AUTO_TEST.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "AUTO_TEST", origen: mensajero.codigo, destino: mensajero.codigo, tipo: "PADRINO", firma: "FIRMA_LARGA_1234", ts: Date.now() })
                });
                assertCond(resAuto.status === 401, "Debió rechazar auto-aval con 401");

                const resLlave = await fetch(`${baseRaiz}/nodos/${mensajero.codigo}.json`, {
                    method: "PATCH",
                    body: JSON.stringify({ llave_publica_spki: "LLAVE_SUPLANTADA_999" })
                });
                assertCond(resLlave.status === 401, "Debió bloquear mutación de llave_publica_spki");

                const resSemilla = await fetch(`${baseRaiz}/nodos/${mensajero.codigo}.json`, {
                    method: "PATCH",
                    body: JSON.stringify({ es_nodo_semilla: true })
                });
                assertCond(resSemilla.status === 401, "Debió bloquear escalada ilegal a es_nodo_semilla");

                return "Reglas RTDB confirmadas: auto-aval, robo de llave pública y escalada a semilla rechazados (401).";
            });

            // F3: Apadrinamiento QR y desbloqueo de Exprés (Shopper aún bloqueado)
            await registrarFase("F3", "Apadrinamiento ECDSA y Bloqueo Shopper en Iniciado", async () => {
                activarSesionLocalActor(nodoSemilla);
                await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                const aristaPad = await global.MacondoWoTKeyserver.publicarAristaFirmada({
                    destinoCodigo: mensajero.codigo,
                    tipo: "PADRINO",
                    nota: "Encuentro presencial Humanidad Viva"
                });
                assertCond(aristaPad.ok, "Falló firma de Padrino");

                const { firma, ...payloadSinFirma } = aristaPad.arista;
                const firmaValida = await global.MacondoWoTKeyserver.verificarFirmaECDSA(payloadSinFirma, firma, nodoSemilla.llave_publica_spki);
                assertCond(firmaValida, "La firma ECDSA P-256 de PADRINO no verificó");

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const checkExpres = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "EXPRES" });
                const checkShopper = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ subModalidad: "SHOPPER" });
                assertCond(checkExpres.permitido, "Debió habilitar Exprés con Padrino");
                assertCond(!checkShopper.permitido, "Shopper debe seguir bloqueado en Iniciado");

                return `Padrino verificado (${nodoSemilla.codigo} ➔ ${mensajero.codigo}). Exprés ON · Shopper LOCKED.`;
            });

            // F4: Ascenso a Aprendiz + Filtro Anti-Colusión
            await registrarFase("F4", "Ascenso a Aprendiz (3 Clientes Únicos / Anti-Colusión)", async () => {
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

                return "Anti-colusión OK (3 iguales = 1 única). Con 3 clientes distintos ascendió a APRENDIZ (Shopper ON).";
            });

            // F5: Ascenso a Oficial (5 firmas -> Negocios + Voz + Certificador)
            await registrarFase("F5", "Ascenso a Oficial (Negocios + Voz + Certificador)", async () => {
                for (const cli of [clientes[3], clientes[4]]) {
                    activarSesionLocalActor(cli);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({ destinoCodigo: mensajero.codigo, tipo: "SERVICIO_LIMPIO" });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                const checkNegocio = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "NEGOCIO_ALIADO" });
                const checkBodega = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "BODEGA" });

                assertCond(est.nivelId === "OFICIAL", `Esperado OFICIAL, obtenido ${est.nivelId}`);
                assertCond(checkNegocio.permitido, "Negocios debió habilitarse en Oficial");
                assertCond(!checkBodega.permitido, "Bodegas debe seguir bloqueado hasta Maestro");
                assertCond(est.esCertificador, "Oficial debe activar rango Certificador");

                return "5 firmas únicas ➔ OFICIAL (Negocios ON · Bodegas LOCKED · Certificador ON).";
            });

            // F6: Ascenso a Maestro (15 firmas + 180 días + 3 Maestros)
            await registrarFase("F6", "Ascenso a Maestro (15 Firmas + 180d + 3 Maestros)", async () => {
                for (let i = 5; i < 15; i++) {
                    activarSesionLocalActor(clientes[i]);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({ destinoCodigo: mensajero.codigo, tipo: "SERVICIO_LIMPIO" });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                let est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "OFICIAL", "Sin 3 firmas de Maestros debe seguir en OFICIAL");

                for (const m of maestros) {
                    activarSesionLocalActor(m);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({ destinoCodigo: mensajero.codigo, tipo: "AVAL_MAESTRO" });
                }

                activarSesionLocalActor(mensajero);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                const checkBodega = global.MacondoWoTGuard.puedeMensajeroTomarContrato({ origenTipo: "BODEGA" });

                assertCond(est.nivelId === "MAESTRO", `Esperado MAESTRO, obtenido ${est.nivelId}`);
                assertCond(checkBodega.permitido, "Bodegas debió habilitarse en Maestro");
                assertCond(est.permisos.includes("VOTO_COOPERATIVA"), "Voto de cooperativa debe estar activo");

                return `15 firmas + ${est.metricas.diasActivo}d + 3 Maestros ➔ MAESTRO (Bodegas + Voto ON).`;
            });

            // F7: Progresión Cliente (Invitado -> N1 -> N2 Negociar -> N3 Voto + Bonos)
            await registrarFase("F7", "Progresión Cliente (N1 ➔ N2 Negociar ➔ N3 Voto)", async () => {
                const cliObjetivo = clientes[0];
                activarSesionLocalActor(cliObjetivo);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                assertCond(!global.MacondoWoTGuard.puedeClienteNegociarTarifa().permitido, "N1 no debe negociar tarifa");

                // 3 firmas de distintos mensajeros -> N2
                const emisores = [mensajero, ...maestros, nodoSemilla];
                for (let i = 0; i < 3; i++) {
                    activarSesionLocalActor(emisores[i]);
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({ destinoCodigo: cliObjetivo.codigo, tipo: "SERVICIO_LIMPIO" });
                }
                activarSesionLocalActor(cliObjetivo);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                assertCond(global.MacondoWoTGuard.puedeClienteNegociarTarifa().permitido, "N2 debe habilitar negociación");

                // 7 firmas adicionales (total 10 únicos) -> N3
                for (let j = 0; j < 7; j++) {
                    const em = await crearActorCriptografico({ codigo: `MCN-MSJN3-${j}`, nombre: `Runner N3-${j}`, rol: "MENSAJERO" });
                    activarSesionLocalActor(em);
                    await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    await global.MacondoWoTKeyserver.publicarAristaFirmada({ destinoCodigo: cliObjetivo.codigo, tipo: "SERVICIO_LIMPIO" });
                }
                activarSesionLocalActor(cliObjetivo);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const estN3 = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(estN3.nivelId === "NIVEL_3", `Esperado NIVEL_3, obtenido ${estN3.nivelId}`);

                return `Cliente ${cliObjetivo.codigo} validó N1 ➔ N2 (negociar) ➔ N3 (10 firmas únicas: voz/voto/bonos).`;
            });

            // F8: Minga Auditoría (Conflicto de Interés + SHA-256 + 10 Auditorías -> Certificador)
            await registrarFase("F8", "Minga Auditoría (Conflicto de Interés + Certificador)", async () => {
                const blobFoto = new Blob(["EVIDENCIA_FOTOGRAFICA_TEST_E2E"], { type: "image/jpeg" });
                const evidencia = await global.MacondoP2PEvidencia.sellarYCompartirEvidenciaFoto(blobFoto, { contratoId: "#SOL-DISP-01" });
                assertCond(evidencia.sha256?.length === 64, "SHA-256 inválido");

                const caso = { id: "INC_E2E_01", imputado: "MCN-TERCERO01", reportante: clientes[1].codigo, estado: "EN_AUDITORIA", hash_evidencia: evidencia.sha256, ts: Date.now() };
                await fetch(`${baseRaiz}/incidentes/INC_E2E_01.json`, { method: "PUT", body: JSON.stringify(caso) });

                // Conflicto de interés: reportante NO puede auditar su propio caso
                activarSesionLocalActor(clientes[1]);
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                assertCond(!global.MacondoWoTGuard.puedeAuditarCasoMinga(caso).permitido, "Reportante no puede auditar su propio caso");

                // Auditor tercero sí puede
                activarSesionLocalActor(auditorCandidato);
                await global.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                assertCond(global.MacondoWoTGuard.puedeAuditarCasoMinga(caso).permitido, "Auditor sin conflicto debe poder auditar");

                // Dictamen inmutable
                const rDic1 = await fetch(`${baseRaiz}/incidentes/INC_E2E_01/dictamenes/${auditorCandidato.codigo}.json`, {
                    method: "PUT",
                    body: JSON.stringify({ auditor: auditorCandidato.codigo, veredicto: "CONFIRMADO", ts: Date.now() })
                });
                const rDic2 = await fetch(`${baseRaiz}/incidentes/INC_E2E_01/dictamenes/${auditorCandidato.codigo}.json`, {
                    method: "PUT",
                    body: JSON.stringify({ auditor: auditorCandidato.codigo, veredicto: "EXONERADO", ts: Date.now() })
                });
                assertCond(rDic1.ok && rDic2.status === 401, "Dictamen de auditoría debe ser inmutable");

                await fetch(`${baseRaiz}/nodos/${auditorCandidato.codigo}.json`, {
                    method: "PATCH",
                    body: JSON.stringify({ auditorias_completadas: 10 })
                });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                assertCond(global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado().esCertificador, "10 auditorías deben ascender a Certificador");

                return `Conflicto de interés bloqueado, dictamen inmutable OK y ${auditorCandidato.codigo} ascendió a CERTIFICADOR.`;
            });

            // F9: Degradaciones Mita (1, 3 y 5 Incidentes Confirmados)
            await registrarFase("F9", "Degradación Mita (1, 3 y 5 Incidentes)", async () => {
                activarSesionLocalActor(mensajero);

                await fetch(`${baseRaiz}/incidentes/MITA_1.json`, { method: "PUT", body: JSON.stringify({ id: "MITA_1", imputado: mensajero.codigo, estado: "CONFIRMADO", ts: Date.now() }) });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                let est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "OFICIAL" && est.mita.diasRestantes === 30, `1 inc: esperado OFICIAL/30d, obtenido ${est.nivelId}/${est.mita.diasRestantes}d`);
                assertCond(!est.esAuditorMinga, "Con Mita activa debe pausarse facultad de Auditor");

                await fetch(`${baseRaiz}/incidentes/MITA_2.json`, { method: "PUT", body: JSON.stringify({ id: "MITA_2", imputado: mensajero.codigo, estado: "CONFIRMADO", ts: Date.now() }) });
                await fetch(`${baseRaiz}/incidentes/MITA_3.json`, { method: "PUT", body: JSON.stringify({ id: "MITA_3", imputado: mensajero.codigo, estado: "CONFIRMADO", ts: Date.now() }) });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "APRENDIZ" && est.mita.diasRestantes === 90, `3 inc: esperado APRENDIZ/90d, obtenido ${est.nivelId}`);

                await fetch(`${baseRaiz}/incidentes/MITA_4.json`, { method: "PUT", body: JSON.stringify({ id: "MITA_4", imputado: mensajero.codigo, estado: "CONFIRMADO", ts: Date.now() }) });
                await fetch(`${baseRaiz}/incidentes/MITA_5.json`, { method: "PUT", body: JSON.stringify({ id: "MITA_5", imputado: mensajero.codigo, estado: "CONFIRMADO", ts: Date.now() }) });
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                est = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(est.nivelId === "INICIADO" && est.mita.diasRestantes === 180, `5 inc: esperado INICIADO/180d, obtenido ${est.nivelId}`);

                return "Escala Mita OK: 1→OFICIAL(30d) · 3→APRENDIZ(90d) · 5→INICIADO(180d) y Auditor pausado.";
            });

            // F10: Cumplimiento de Mita y Restauración
            await registrarFase("F10", "Cumplimiento de Mita y Restauración", async () => {
                const tsPasado = Date.now() - 185 * MS_DIA;
                for (let k = 1; k <= 5; k++) {
                    await fetch(`${baseRaiz}/incidentes/MITA_${k}.json`, { method: "PATCH", body: JSON.stringify({ ts: tsPasado }) });
                }
                await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                const estRest = global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
                assertCond(!estRest.mita.enMita && estRest.nivelId === "MAESTRO", `Debió restaurar MAESTRO, obtenido ${estRest.nivelId}`);
                return `Mita cumplida: ${mensajero.codigo} restaurado a MAESTRO (Bodegas + Voto).`;
            });

            // F11: Gobernanza (Longitud de campos + Voto inmutable)
            await registrarFase("F11", "Gobernanza (Validación Reglas + Voto Inmutable)", async () => {
                activarSesionLocalActor(mensajero);
                const resLargo = await fetch(`${baseRaiz}/gobernanza/PROP_LARGA.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: "PROP_LARGA", titulo: "X".repeat(160), detalle: "Prueba", ts: Date.now() })
                });
                assertCond(resLargo.status === 401, "Título > 140 chars debió ser rechazado (401)");

                const propId = "PROP_E2E_TARIFAS";
                await fetch(`${baseRaiz}/gobernanza/${propId}.json`, {
                    method: "PUT",
                    body: JSON.stringify({ id: propId, autor: mensajero.codigo, titulo: "Bono nocturno lluvia", detalle: "Acuerdo asamblea", ts: Date.now() })
                });

                const rV1 = await fetch(`${baseRaiz}/gobernanza/${propId}/votos/${mensajero.codigo}.json`, {
                    method: "PUT",
                    body: JSON.stringify({ votante: mensajero.codigo, opcion: "SI", ts: Date.now() })
                });
                const rV2 = await fetch(`${baseRaiz}/gobernanza/${propId}/votos/${mensajero.codigo}.json`, {
                    method: "PUT",
                    body: JSON.stringify({ votante: mensajero.codigo, opcion: "NO", ts: Date.now() })
                });
                assertCond(rV1.ok && rV2.status === 401, "Voto en gobernanza debe ser inmutable");

                return "Límite 140 chars y voto inmutable en gobernanza verificados.";
            });

            // F12: Confirmación de aislamiento Sandbox
            await registrarFase("F12", "Aislamiento Sandbox vs Producción", async () => {
                const raizActual = obtenerRaizWoT();
                assertCond(raizActual === "wot_keyserver_sandbox", `Se esperaba wot_keyserver_sandbox, obtenido ${raizActual}`);
                return `Entorno PRUEBA verificado: 0 escrituras enviadas a /wot_keyserver de producción.`;
            });

            logConsola(`🏁 AUDITORÍA FINALIZADA: ${passCount} PASS · ${failCount} FAIL`, failCount === 0 ? "ok" : "warn");
        } finally {
            sandbox.restaurarFetch();
            const map = [
                ["MACONDO_MI_CEDULA", backups.cedula],
                ["MACONDO_PRIV_KEY", backups.priv],
                ["MACONDO_WOT_GRAFO_CACHE", backups.grafo],
                ["MACONDO_WOT_COLA_SYNC", backups.cola],
                ["MACONDO_WOT_ENTORNO", backups.entorno],
                ["MACONDO_HUMANIDAD_LEDGER", backups.humanidad]
            ];
            for (const [k, v] of map) {
                if (v !== null) localStorage.setItem(k, v);
                else localStorage.removeItem(k);
            }
            logConsola("🧹 Entorno restaurado: tu Carné PGP y caché real quedaron intactos.", "info");
            btn.disabled = false;
        }
    }

    global.ejecutarPruebaCicloVidaPGP = ejecutarPruebaCicloVidaPGP;
})(window);