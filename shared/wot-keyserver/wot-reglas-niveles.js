/**
 * PROTOCOLO MACONDO P2P - MOTOR DE REGLAS WOT, NIVELES, MITAS Y GOBERNANZA
 * Ubicación: shared/wot-keyserver/wot-reglas-niveles.js
 * Dependencias: Zero-Dependency (Compatible con Browser y PWAs)
 */
(function (global) {
    "use strict";

    const MS_DIA = 24 * 60 * 60 * 1000;
    const DIAS_SEMESTRE = 180;

    const NIVELES_CLIENTE = [
        { id: "INVITADO", orden: 0, etiqueta: "Invitado (Sin Carné)", permisos: ["DESTINATARIO"] },
        { id: "NIVEL_1", orden: 1, etiqueta: "Cliente Nivel 1", permisos: ["DESTINATARIO", "REMITENTE"] },
        { id: "NIVEL_2", orden: 2, etiqueta: "Cliente Nivel 2", permisos: ["DESTINATARIO", "REMITENTE", "NEGOCIAR_PRECIO", "VOZ_DESARROLLO"] },
        { id: "NIVEL_3", orden: 3, etiqueta: "Cliente Nivel 3", permisos: ["DESTINATARIO", "REMITENTE", "NEGOCIAR_PRECIO", "VOZ_DESARROLLO", "VOTO_DESARROLLO", "BONOS_DESCUENTOS"] }
    ];

    const NIVELES_MENSAJERO = [
        { id: "INICIADO", orden: 0, etiqueta: "Mensajero Iniciado", permisos: ["MODO_EXPRES"] },
        { id: "APRENDIZ", orden: 1, etiqueta: "Mensajero Aprendiz", permisos: ["MODO_EXPRES", "MODO_SHOPPER"] },
        { id: "OFICIAL", orden: 2, etiqueta: "Mensajero Oficial", permisos: ["MODO_EXPRES", "MODO_SHOPPER", "PEDIDOS_NEGOCIOS", "VOZ_DESARROLLO", "VOZ_COOPERATIVA", "CERTIFICADOR"] },
        { id: "MAESTRO", orden: 3, etiqueta: "Mensajero Maestro", permisos: ["MODO_EXPRES", "MODO_SHOPPER", "PEDIDOS_NEGOCIOS", "PEDIDOS_BODEGAS", "VOZ_DESARROLLO", "VOTO_DESARROLLO", "VOZ_COOPERATIVA", "VOTO_COOPERATIVA", "CERTIFICADOR", "AVALAR_MAESTRO"] }
    ];

    function normalizarTexto(val) {
        return String(val || "").trim().toUpperCase();
    }

    /**
     * Evalúa si una sanción Mita por incidentes confirmados sigue vigente
     */
    function calcularEstadoMita(incidentesConfirmados = [], ahoraMs = Date.now()) {
        const lista = Array.isArray(incidentesConfirmados) ? incidentesConfirmados : [];
        const activos = lista.filter((inc) => inc && normalizarTexto(inc.estado) === "CONFIRMADO");
        const total = activos.length;

        if (total === 0) {
            return {
                enMita: false,
                totalIncidentes: 0,
                nivelesDegradados: 0,
                forzarIniciado: false,
                diasRestantes: 0,
                motivo: null
            };
        }

        const ordenados = [...activos].sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
        const ultimoTs = Number(ordenados[0].ts) || ahoraMs;

        let diasSancion = 0;
        let nivelesDegradados = 0;
        let forzarIniciado = false;

        if (total >= 5) {
            diasSancion = 180;
            forzarIniciado = true;
        } else if (total >= 3) {
            diasSancion = 90;
            nivelesDegradados = 2;
        } else if (total >= 1) {
            diasSancion = 30;
            nivelesDegradados = 1;
        }

        const finSancionMs = ultimoTs + diasSancion * MS_DIA;
        const diasRestantes = Math.max(0, Math.ceil((finSancionMs - ahoraMs) / MS_DIA));
        const vigente = diasRestantes > 0;

        return {
            enMita: vigente,
            totalIncidentes: total,
            nivelesDegradados: vigente ? nivelesDegradados : 0,
            forzarIniciado: vigente ? forzarIniciado : false,
            diasRestantes,
            motivo: ordenados[0].motivo || "Incidente operativo en reparación Mita"
        };
    }

    /**
     * Cuenta emisores únicos verificados (descartando auto-firmas) hacia el nodo destino
     */
    function contarFirmasUnicas(aristasEntrantes, filtroFn, codigoDestino = "") {
        const lista = Array.isArray(aristasEntrantes) ? aristasEntrantes : [];
        const destNorm = normalizarTexto(codigoDestino);
        const emisoresUnicos = new Set();

        for (const a of lista) {
            if (!a) continue;
            const origenNorm = normalizarTexto(a.origen);
            if (!origenNorm || (destNorm && origenNorm === destNorm)) continue;
            if (filtroFn(a)) {
                emisoresUnicos.add(origenNorm);
            }
        }
        return emisoresUnicos.size;
    }

    /**
     * Calcula el estado completo de un nodo dentro del Árbol de Confianza
     */
    function evaluarEstadoNodo(nodo, aristasEntrantes = [], incidentesConfirmados = [], ahoraMs = Date.now()) {
        const codigoNodo = normalizarTexto(nodo?.codigo || nodo?.id_firma_nodal);

        if (!nodo || !codigoNodo) {
            return {
                rol: "CIUDADANO",
                nivelId: "INVITADO",
                etiqueta: "Invitado (Sin Carné)",
                orden: 0,
                permisos: ["DESTINATARIO"],
                esAuditorMinga: false,
                esCertificador: false,
                mita: { enMita: false, totalIncidentes: 0, nivelesDegradados: 0, forzarIniciado: false, diasRestantes: 0, motivo: null },
                metricas: { firmasValidas: 0, diasActivo: 0, firmasMaestros: 0, auditoriasCompletadas: 0 },
                siguienteNivel: { objetivo: "Crear Carné PGP", progresoPct: 0, faltante: "Activa tu Carné Digital" }
            };
        }

        const aristas = Array.isArray(aristasEntrantes) ? aristasEntrantes : [];
        const rol = normalizarTexto(nodo.rol || nodo.tipo || "CIUDADANO");
        const esNodoSemilla = nodo.es_nodo_semilla === true;
        const creadoMs = Number(nodo.creado_ts) || Date.parse(nodo.fecha_creacion || "") || ahoraMs;
        const diasActivo = Math.max(0, Math.floor((ahoraMs - creadoMs) / MS_DIA));
        const auditoriasCompletadas = Number(nodo.auditorias_completadas || 0);
        const mita = calcularEstadoMita(incidentesConfirmados, ahoraMs);

        // 1. Evaluación para CLIENTES / CIUDADANOS
        if (rol === "CIUDADANO" || rol === "CLIENTE") {
            const firmasMensajeros = contarFirmasUnicas(
                aristas,
                (a) => {
                    const tipo = normalizarTexto(a.tipo);
                    const rolOrigen = normalizarTexto(a.rol_origen);
                    return tipo === "SERVICIO_LIMPIO" && (rolOrigen === "MENSAJERO" || rolOrigen === "NEGOCIO");
                },
                codigoNodo
            );

            let idxNivel = 1;
            if (esNodoSemilla && !mita.enMita) idxNivel = 3;
            else if (firmasMensajeros >= 10) idxNivel = 3;
            else if (firmasMensajeros >= 3) idxNivel = 2;

            const def = NIVELES_CLIENTE[idxNivel];
            const esCertificador = !mita.enMita && (idxNivel === 3 || auditoriasCompletadas >= 10 || esNodoSemilla);
            const esAuditorMinga = !mita.enMita;
            const etiqueta = esNodoSemilla && !mita.enMita
                ? "Cliente Nivel 3 (Semilla Fundador)"
                : def.etiqueta;

            let siguienteNivel = { objetivo: "Nivel Máximo Alcanzado", progresoPct: 100, faltante: "Voz y voto activos" };
            if (idxNivel === 1) {
                siguienteNivel = {
                    objetivo: "Cliente Nivel 2 (Negociar tarifas + Voz)",
                    progresoPct: Math.min(100, Math.round((firmasMensajeros / 3) * 100)),
                    faltante: `${Math.max(0, 3 - firmasMensajeros)} firma(s) de mensajeros sin novedad`
                };
            } else if (idxNivel === 2) {
                siguienteNivel = {
                    objetivo: "Cliente Nivel 3 (Voz y Voto + Bonos)",
                    progresoPct: Math.min(100, Math.round((firmasMensajeros / 10) * 100)),
                    faltante: `${Math.max(0, 10 - firmasMensajeros)} firma(s) de mensajeros sin novedad`
                };
            }

            const permisos = esCertificador && !def.permisos.includes("CERTIFICADOR")
                ? [...def.permisos, "CERTIFICADOR"]
                : [...def.permisos];

            return {
                rol: "CIUDADANO",
                nivelId: def.id,
                etiqueta,
                orden: def.orden,
                esNodoSemilla,
                permisos,
                esAuditorMinga,
                esCertificador,
                mita,
                metricas: { firmasValidas: firmasMensajeros, diasActivo, firmasMaestros: 0, auditoriasCompletadas },
                siguienteNivel
            };
        }

        // 2. Evaluación para MENSAJEROS
        if (rol === "MENSAJERO") {
            const invitadoPor = normalizarTexto(nodo.invitado_por);
            const tienePadrino = Boolean(
                esNodoSemilla ||
                (invitadoPor && invitadoPor !== "NODO_SEMILLA" && invitadoPor !== "AUTOREGISTRO") ||
                aristas.some((a) => {
                    if (!a) return false;
                    const tipo = normalizarTexto(a.tipo);
                    return tipo === "PADRINO" || tipo === "CERTIFICACION";
                })
            );

            const firmasClientes = contarFirmasUnicas(
                aristas,
                (a) => {
                    const tipo = normalizarTexto(a.tipo);
                    const rolOrigen = normalizarTexto(a.rol_origen);
                    return (
                        tipo === "SERVICIO_LIMPIO" &&
                        (rolOrigen === "CIUDADANO" || rolOrigen === "CLIENTE" || rolOrigen === "NEGOCIO" || rolOrigen === "BODEGA")
                    );
                },
                codigoNodo
            );

            const firmasMaestros = contarFirmasUnicas(
                aristas,
                (a) => {
                    const tipo = normalizarTexto(a.tipo);
                    const nivelOrigen = normalizarTexto(a.nivel_origen);
                    return (
                        nivelOrigen === "MAESTRO" &&
                        (tipo === "AVAL_MAESTRO" || tipo === "AVAL_ARBOL" || tipo === "AVAL_CONFIANZA_WOT")
                    );
                },
                codigoNodo
            );

            let idxBase = 0;
            if (esNodoSemilla) {
                idxBase = 3;
            } else if (firmasClientes >= 15 && diasActivo >= DIAS_SEMESTRE && firmasMaestros >= 3) {
                idxBase = 3;
            } else if (firmasClientes >= 5) {
                idxBase = 2;
            } else if (firmasClientes >= 3) {
                idxBase = 1;
            }

            let idxEfectivo = idxBase;
            if (mita.enMita) {
                idxEfectivo = mita.forzarIniciado ? 0 : Math.max(0, idxBase - mita.nivelesDegradados);
            }

            const def = NIVELES_MENSAJERO[idxEfectivo];
            const esCertificador = !mita.enMita && (idxEfectivo >= 2 || auditoriasCompletadas >= 10 || esNodoSemilla);
            const esAuditorMinga = !mita.enMita;
            const etiqueta = esNodoSemilla && !mita.enMita
                ? "Mensajero Maestro (Semilla Fundador)"
                : def.etiqueta;

            let siguienteNivel = { objetivo: "Rango Maestro Activo", progresoPct: 100, faltante: "Bodegas + Voto Cooperativa" };
            if (!tienePadrino && idxEfectivo === 0) {
                siguienteNivel = {
                    objetivo: "Activar Padrino de Red",
                    progresoPct: 50,
                    faltante: "Escanea QR de un Padrino o Certificador"
                };
            } else if (idxEfectivo === 0) {
                siguienteNivel = {
                    objetivo: "Mensajero Aprendiz (Modo Shopper)",
                    progresoPct: Math.min(100, Math.round((firmasClientes / 3) * 100)),
                    faltante: `${Math.max(0, 3 - firmasClientes)} firma(s) de clientes sin novedad`
                };
            } else if (idxEfectivo === 1) {
                siguienteNivel = {
                    objetivo: "Mensajero Oficial (Pedidos Negocios + Voz)",
                    progresoPct: Math.min(100, Math.round((firmasClientes / 5) * 100)),
                    faltante: `${Math.max(0, 5 - firmasClientes)} firma(s) de clientes sin novedad`
                };
            } else if (idxEfectivo === 2) {
                const reqFirmas = Math.min(1, firmasClientes / 15);
                const reqDias = Math.min(1, diasActivo / DIAS_SEMESTRE);
                const reqMaestros = Math.min(1, firmasMaestros / 3);
                const pct = Math.round(((reqFirmas + reqDias + reqMaestros) / 3) * 100);
                siguienteNivel = {
                    objetivo: "Mensajero Maestro (Bodegas + Voto)",
                    progresoPct: pct,
                    faltante: `${firmasClientes}/15 firmas · ${diasActivo}/${DIAS_SEMESTRE} días · ${firmasMaestros}/3 Maestros`
                };
            }

            const permisos = esCertificador && !def.permisos.includes("CERTIFICADOR")
                ? [...def.permisos, "CERTIFICADOR"]
                : [...def.permisos];

            return {
                rol: "MENSAJERO",
                nivelId: def.id,
                etiqueta,
                orden: def.orden,
                tienePadrino,
                esNodoSemilla,
                permisos,
                esAuditorMinga,
                esCertificador,
                mita,
                metricas: { firmasValidas: firmasClientes, diasActivo, firmasMaestros, auditoriasCompletadas },
                siguienteNivel
            };
        }

        // 3. Evaluación para NEGOCIOS y BODEGAS
        const certificado = Boolean(
            esNodoSemilla ||
            aristas.some((a) => a && normalizarTexto(a.tipo) === "CERTIFICACION")
        );

        return {
            rol,
            nivelId: certificado ? "NODO_CERTIFICADO" : "NODO_PENDIENTE_CERTIFICACION",
            etiqueta: certificado ? `${rol} Certificado` : `${rol} (Pendiente Certificador)`,
            orden: certificado ? 2 : 1,
            esNodoSemilla,
            permisos: certificado ? ["PUBLICAR_PEDIDOS", "VOZ_COOPERATIVA", "VOTO_COOPERATIVA"] : ["PUBLICAR_PEDIDOS_LIMITADO"],
            esAuditorMinga: !mita.enMita,
            esCertificador: false,
            mita,
            metricas: { firmasValidas: aristas.length, diasActivo, firmasMaestros: 0, auditoriasCompletadas },
            siguienteNivel: certificado
                ? { objetivo: "Nodo Operativo Verificado", progresoPct: 100, faltante: "Certificado en el árbol" }
                : { objetivo: "Certificación Presencial", progresoPct: aristas.length > 0 ? 50 : 10, faltante: "Solicita visita QR de un Certificador" }
        };
    }

    /**
     * Verifica si un miembro tiene habilitada una acción operativa específica
     */
    function tienePermisoOperativo(estadoEvaluado, permisoRequerido) {
        if (!estadoEvaluado || !Array.isArray(estadoEvaluado.permisos)) return false;
        const req = normalizarTexto(permisoRequerido);
        return estadoEvaluado.permisos.some((p) => normalizarTexto(p) === req);
    }

    global.MacondoWoTReglas = {
        NIVELES_CLIENTE,
        NIVELES_MENSAJERO,
        calcularEstadoMita,
        evaluarEstadoNodo,
        tienePermisoOperativo
    };
})(window);