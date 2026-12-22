/**
 * ECOSISTEMA MACONDO P2P - ORQUESTADOR DE IDENTIDAD PORTÁTIL, FIRMAS PGP Y WEB OF TRUST
 * Ubicación: shared/macondo-identidad-wot.js
 */

(function () {
    let modulosPromise = null;
    let ultimaSincronizacionArbolTs = 0;

    function cargarModulosIdentidad() {
        if (!modulosPromise) {
            console.log("🔐 [WOT_IDENTIDAD]: Cargando submódulos criptográficos WoT...");
            modulosPromise = Promise.all([
                import("./identidad-wot/wot-crypto-core.js"),
                import("./identidad-wot/wot-identidad-respaldo.js"),
                import("./identidad-wot/wot-arbol-humanidad.js"),
                import("./identidad-wot/wot-minga-mita.js"),
                import("./identidad-wot/wot-qr-protocolo.js")
            ])
                .then(([cryptoCore, identidadResp, arbolHum, mingaMita, qrProto]) => {
                    console.log("✅ [WOT_IDENTIDAD]: Submódulos cargados correctamente.");
                    return {
                        ...cryptoCore,
                        ...identidadResp,
                        ...arbolHum,
                        ...mingaMita,
                        ...qrProto
                    };
                })
                .catch((err) => {
                    modulosPromise = null;
                    console.error("❌ [WOT_IDENTIDAD]: Error cargando submódulos:", err);
                    throw err;
                });
        }
        return modulosPromise;
    }

    function emitirEventoCarneActualizado(carne, origen = "SISTEMA") {
        if (typeof window === "undefined") return;
        window.dispatchEvent(
            new CustomEvent("macondo:carne-actualizado", {
                detail: { carne, origen }
            })
        );
    }

    function obtenerCarneNormalizado() {
        try {
            const raw = localStorage.getItem("MACONDO_MI_CEDULA");
            if (!raw) return null;
            const c = JSON.parse(raw);
            if (!c || typeof c !== "object") return null;

            const codigoUnificado = c.codigo || c.id_firma_nodal;
            const selloUnificado = c.sello_publico || c.llave_publica_spki || c.llave_publica_completa || "";
            if (!codigoUnificado) return null;

            c.codigo = codigoUnificado;
            c.id_firma_nodal = codigoUnificado;
            c.direccion = typeof c.direccion === "string" ? c.direccion : "";

            if (selloUnificado) {
                c.sello_publico = selloUnificado;
                c.llave_publica_spki = selloUnificado;
            }
            if (!c.reputacion) {
                c.reputacion = { confianza_comunitaria: 60, cumplimiento_operativo: 100, ciclos_semestrales_limpios: 0 };
            }
            if (!c.humanidad) {
                c.humanidad = {
                    nivel_humanidad: 70,
                    encuentros_cara_a_cara: 0,
                    proposito: "Construir confianza y apoyo mutuo en mi barrio",
                    ultimo_pulso_vivo: new Date().toISOString()
                };
            }

            const ahora = Date.now();
            if (ahora - ultimaSincronizacionArbolTs > 15000) {
                ultimaSincronizacionArbolTs = ahora;
                cargarModulosIdentidad()
                    .then((m) => m.sincronizarHumanidadConArbol?.())
                    .catch(() => {});
            }
            return c;
        } catch (err) {
            console.error("❌ [WOT_IDENTIDAD]: Error normalizando MACONDO_MI_CEDULA:", err);
            return null;
        }
    }

    async function calcularDigestSeguro(textoPlano) {
        const str = String(textoPlano || "");
        if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
            const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
            return Array.from(new Uint8Array(buf))
                .map((b) => b.toString(16).padStart(2, "0"))
                .join("");
        }
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return `fnv_${(h >>> 0).toString(16).padStart(8, "0")}`;
    }

    async function firmarHitoServicioPGP({
        contratoId,
        fase,
        gps,
        hashFoto = null,
        llamadasRegistradas = 0,
        contraparteCodigo = null,
        tokenValidado = null
    }) {
        const carne = obtenerCarneNormalizado();
        const timestamp = new Date().toISOString();
        const cuerpoActa = {
            protocolo: "MACONDO-PGP-LOGISTICA-V1",
            contratoId: String(contratoId || "SIN_CONTRATO"),
            fase: String(fase || "HITO").toUpperCase(),
            mensajeroCodigo: carne?.codigo || "NODO-LOCAL-ANON",
            mensajeroNombre: carne?.nombre || "Runner Local",
            selloPublico: carne?.sello_publico || null,
            contraparteCodigo: contraparteCodigo || null,
            tokenValidado: tokenValidado || null,
            gps: gps || null,
            hashFoto: hashFoto || null,
            llamadasRegistradas: Number(llamadasRegistradas) || 0,
            timestamp
        };

        const huellaActa = await calcularDigestSeguro(JSON.stringify(cuerpoActa));
        let firmaCripto = null;

        try {
            const m = await cargarModulosIdentidad();
            if (typeof m.firmarDeclaracionLocal === "function" && carne) {
                firmaCripto = await m.firmarDeclaracionLocal(cuerpoActa, m.leerCarneBase?.() || carne);
            }
        } catch (err) {
            console.warn("⚠️ [WOT_PGP_HITO]: Usando firma de integridad SHA-256 de respaldo:", err);
        }

        return {
            ...cuerpoActa,
            huellaActa,
            firmaPGP: firmaCripto?.firma_criptografica || `SHA256-SEAL:${huellaActa}`,
            algoritmo: firmaCripto?.firma_criptografica ? (carne?.algoritmo || "ECDSA-P256") : "SHA-256-FALLBACK"
        };
    }

    async function ejecutarCierreCriptograficoEntrega({
        contratoId,
        tokenEsperado,
        tokenIngresado,
        gpsEntrega,
        hashFotoEntrega,
        llamadasRegistradas = 0,
        clienteCodigo = null,
        clienteNombre = "Ciudadano Macondo"
    }) {
        const esperado = String(tokenEsperado || "").trim().toUpperCase();
        const ingresado = String(tokenIngresado || "").trim().toUpperCase();

        if (esperado && ingresado !== esperado) {
            return {
                ok: false,
                error: "TOKEN_PGP_INVALIDO",
                mensaje: `El sello ingresado (${ingresado || "VACÍO"}) no coincide con la llave criptográfica del cliente.`
            };
        }

        const actaEntrega = await firmarHitoServicioPGP({
            contratoId,
            fase: "ENTREGA_FINAL_COFIRMADA",
            gps: gpsEntrega,
            hashFoto: hashFotoEntrega,
            llamadasRegistradas,
            contraparteCodigo: clienteCodigo,
            tokenValidado: ingresado || "CIERRE_DIRECTO"
        });

        let humanidadActualizada = false;
        let mingaAcreditada = false;

        try {
            const m = await cargarModulosIdentidad();
            const carne = obtenerCarneNormalizado();
            const codigoContraparte =
                String(clienteCodigo || "").trim().toUpperCase() ||
                `CLI-${String(contratoId || "").replace(/[^A-Z0-9]/gi, "")}`;

            if (carne && typeof m.registrarEncuentroHumano === "function") {
                await m.registrarEncuentroHumano({
                    codigoCompanero: codigoContraparte,
                    nombreCompanero: clienteNombre,
                    contexto: `Entrega verificada ${contratoId} · Huella ${actaEntrega.huellaActa.slice(0, 12)}`
                });
                humanidadActualizada = true;
            }

            if (carne && typeof m.registrarMingaVoluntaria === "function") {
                await m.registrarMingaVoluntaria({
                    tituloTarea: `Servicio Comunitario ${contratoId}`,
                    descripcion: `Custodio Logístico Verificado · Evidencia ${actaEntrega.huellaActa}`,
                    pasosChecklist: [
                        "Recogida y custodia verificada con evidencia",
                        `Entrega co-firmada con ${clienteNombre} (${codigoContraparte})`
                    ],
                    puntosConfianza: 5
                });

                // Cerrar Mita únicamente si existe una Mita restaurativa activa pendiente
                if (typeof m.completarMitaRestaurativa === "function") {
                    const ledger = JSON.parse(localStorage.getItem("MACONDO_MINGA_MITA_LEDGER") || "[]");
                    const idxMitaPendiente = Array.isArray(ledger)
                        ? ledger.findIndex(
                              (item) =>
                                  item?.payload?.tipo === "MITA_RESTAURATIVA" &&
                                  item?.payload?.estado !== "REPARADO_SIN_MANCHA"
                          )
                        : -1;
                    if (idxMitaPendiente >= 0) {
                        await m.completarMitaRestaurativa(idxMitaPendiente);
                    }
                }
                mingaAcreditada = true;
            }
        } catch (err) {
            console.warn("⚠️ [WOT_CIERRE]: No se pudo actualizar árbol de humanidad/minga:", err);
        }

        return {
            ok: true,
            actaEntrega,
            humanidadActualizada,
            mingaAcreditada
        };
    }

    window.MacondoIdentidad = {
        obtenerCarneNormalizado,
        calcularDigestSeguro,
        firmarHitoServicioPGP,
        ejecutarCierreCriptograficoEntrega,
        crearCarneDigitalMacondo: async (params) => {
            const carne = await (await cargarModulosIdentidad()).crearCarneDigitalMacondo(params);
            if (params?.direccion && carne) {
                carne.direccion = String(params.direccion).trim();
                localStorage.setItem("MACONDO_MI_CEDULA", JSON.stringify(carne));
            }
            const normalizado = obtenerCarneNormalizado() || carne;
            emitirEventoCarneActualizado(normalizado, "CREACION");
            return normalizado;
        },
        exportarCopiaSeguridad: async (pin) => {
            return (await cargarModulosIdentidad()).exportarCopiaSeguridad(pin);
        },
        importarCopiaSeguridad: async (json, pin) => {
            const m = await cargarModulosIdentidad();
            const res = await m.importarCopiaSeguridad(json, pin, () => m.sincronizarHumanidadConArbol());
            const normalizado = obtenerCarneNormalizado() || res;
            emitirEventoCarneActualizado(normalizado, "IMPORTACION");
            return normalizado;
        },
        firmarDeclaracionLocal: async (datos) => {
            const m = await cargarModulosIdentidad();
            const carne = m.leerCarneBase?.() || obtenerCarneNormalizado();
            if (!carne) {
                throw new Error("Identidad local no disponible para firmar (MACONDO_MI_CEDULA ausente).");
            }
            return m.firmarDeclaracionLocal(datos, carne);
        },
        generarPayloadQRMacondo: async (tipoActo, meta, ttl) =>
            (await cargarModulosIdentidad()).generarPayloadQRMacondo(tipoActo, meta, ttl),
        procesarYVerificarQRMacondo: async (cadenaQR) =>
            (await cargarModulosIdentidad()).procesarYVerificarQRMacondo(cadenaQR),
        emitirAvalConfianza: async (params) => (await cargarModulosIdentidad()).emitirAvalConfianza(params),
        registrarEncuentroHumano: async (params) => (await cargarModulosIdentidad()).registrarEncuentroHumano(params),
        actualizarPropositoHumano: async (prop) => {
            const m = await cargarModulosIdentidad();
            return m.actualizarPropositoHumano(prop);
        },
        registrarMingaVoluntaria: async (params) => (await cargarModulosIdentidad()).registrarMingaVoluntaria(params),
        acordarMitaRestaurativa: async (params) => (await cargarModulosIdentidad()).acordarMitaRestaurativa(params),
        alternarPasoChecklistMingaMita: async (idxH, idxP) => {
            const m = await cargarModulosIdentidad();
            return m.alternarPasoChecklistMingaMita(idxH, idxP);
        },
        completarMitaRestaurativa: async (idxH) => {
            const m = await cargarModulosIdentidad();
            return m.completarMitaRestaurativa(idxH);
        },
        sincronizarHumanidadConArbol: async () => (await cargarModulosIdentidad()).sincronizarHumanidadConArbol()
    };

    cargarModulosIdentidad().catch(() => {});
})();