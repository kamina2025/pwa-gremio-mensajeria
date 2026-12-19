/**
 * PROTOCOLO MACONDO P2P - COMPUERTAS OPERATIVAS DE PRIVILEGIOS Y RESTRICCIONES WOT
 * Ubicación: shared/wot-keyserver/wot-permisos-guard.js
 * Filtra pedidos por rango del mensajero y habilita negociación/voto en clientes.
 */
(function (global) {
    "use strict";

    function obtenerEstadoEvaluadoActual() {
        if (global.MacondoWoTKeyserver?.obtenerEstadoPropioEvaluado) {
            return global.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado();
        }
        return null;
    }

    /**
     * Clasifica la modalidad operativa de un contrato del Pool (EXPRES, SHOPPER, NEGOCIO, BODEGA)
     */
    function detectarModalidadContrato(contrato = {}) {
        const origenTipo = String(contrato.origenTipo || contrato.tipoOrigen || "").toUpperCase();
        const subMod = String(contrato.subModalidad || contrato.modalidad || "").toUpperCase();

        if (origenTipo.includes("BODEGA") || subMod.includes("BODEGA") || subMod.includes("LOTE")) {
            return { codigo: "BODEGA", permisoRequerido: "PEDIDOS_BODEGAS", rangoMinimo: "Mensajero Maestro" };
        }
        if (origenTipo.includes("NEGOCIO") || origenTipo.includes("ALIADO") || subMod.includes("COMERCIO")) {
            return { codigo: "NEGOCIO", permisoRequerido: "PEDIDOS_NEGOCIOS", rangoMinimo: "Mensajero Oficial" };
        }
        if (subMod.includes("SHOPPER") || (Array.isArray(contrato.shopper?.tareas) && contrato.shopper.tareas.length > 0)) {
            return { codigo: "SHOPPER", permisoRequerido: "MODO_SHOPPER", rangoMinimo: "Mensajero Aprendiz" };
        }
        return { codigo: "EXPRES", permisoRequerido: "MODO_EXPRES", rangoMinimo: "Mensajero Iniciado (con Padrino)" };
    }

    /**
     * Evalúa si el mensajero actual puede tomar un contrato específico del Pool según su nivel y estado Mita
     */
    function puedeMensajeroTomarContrato(contrato) {
        const estado = obtenerEstadoEvaluadoActual();
        if (!estado) {
            return { permitido: false, motivo: "Activa tu Carné Digital PGP antes de tomar pedidos." };
        }

        if (estado.rol !== "MENSAJERO") {
            return { permitido: false, motivo: "Tu Carné PGP no está registrado con rol MENSAJERO." };
        }

        if (estado.nivelId === "INICIADO" && !estado.tienePadrino) {
            return {
                permitido: false,
                motivo: "Como Mensajero Iniciado necesitas al menos 1 firma de Padrino o Certificador en tu árbol."
            };
        }

        const mod = detectarModalidadContrato(contrato);
        const habilitado = global.MacondoWoTReglas?.tienePermisoOperativo(estado, mod.permisoRequerido);

        if (!habilitado) {
            const extraMita = estado.mita?.enMita
                ? ` (Degradado temporalmente por Mita: ${estado.mita.diasRestantes} días restantes)`
                : "";
            return {
                permitido: false,
                modalidad: mod.codigo,
                motivo: `Requiere rango ${mod.rangoMinimo} para operar pedidos ${mod.codigo}${extraMita}.`
            };
        }

        return { permitido: true, modalidad: mod.codigo, rangoActual: estado.etiqueta };
    }

    /**
     * Verifica si el Cliente actual puede negociar tarifa directamente con el mensajero (Cliente Nivel 2+)
     */
    function puedeClienteNegociarTarifa() {
        const estado = obtenerEstadoEvaluadoActual();
        if (!estado) {
            return { permitido: false, motivo: "Crea tu Carné PGP (Nivel 1) y completa 3 envíos sin novedad para negociar tarifas." };
        }
        const ok = global.MacondoWoTReglas?.tienePermisoOperativo(estado, "NEGOCIAR_PRECIO");
        return ok
            ? { permitido: true, rangoActual: estado.etiqueta }
            : {
                permitido: false,
                motivo: `Disponible desde Cliente Nivel 2 (3 firmas de mensajeros sin novedad). Progreso: ${estado.siguienteNivel?.faltante || ""}`
            };
    }

    /**
     * Verifica si el usuario actual puede emitir dictámenes como Auditor de Minga
     */
    function puedeAuditarCasoMinga(incidente = {}) {
        const estado = obtenerEstadoEvaluadoActual();
        let carne = null;
        try {
            carne = JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
        } catch {
            carne = null;
        }
        const miCodigo = carne?.codigo || carne?.id_firma_nodal;

        if (!estado || !miCodigo) {
            return { permitido: false, motivo: "Necesitas un Carné PGP activo para participar como Auditor de Minga." };
        }
        if (estado.mita?.enMita) {
            return { permitido: false, motivo: "Tu facultad de Auditor está pausada mientras cumples una Mita activa." };
        }
        const partes = [incidente.imputado, incidente.reportante, incidente.remitente, incidente.destinatario].filter(Boolean);
        if (partes.includes(miCodigo)) {
            return { permitido: false, motivo: "Conflicto de interés: no puedes auditar un caso donde eres parte involucrada." };
        }
        return { permitido: true, esCertificador: estado.esCertificador };
    }

    global.MacondoWoTGuard = {
        detectarModalidadContrato,
        puedeMensajeroTomarContrato,
        puedeClienteNegociarTarifa,
        puedeAuditarCasoMinga
    };
})(window);