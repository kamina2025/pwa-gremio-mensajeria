/**
 * ECOSISTEMA MACONDO P2P - CATÁLOGOS DE DOMINIO, ROLES DE RED Y SANITIZACIÓN
 * Ubicación: shared/carne-ui/carne-config-sanitizador.js
 */

export const ETIQUETAS_ROL = {
    CIUDADANO: { titulo: "Vecino / Cliente", icono: "🌻", placeholder: "Ej: Camila Restrepo" },
    MENSAJERO: { titulo: "Mensajero Aliado", icono: "🏍️", placeholder: "Ej: Juan Pérez" },
    NEGOCIO: { titulo: "Comercio Local", icono: "🏪", placeholder: "Ej: Panadería El Sol" },
    BODEGA: { titulo: "Punto de Acopio", icono: "📦", placeholder: "Ej: Bodega Central Cali" }
};

export const ROLES_RED_CONFIANZA = {
    VECINO: { titulo: "Vecino / Cliente de confianza", icono: "🌻", corto: "Vecino" },
    MENSAJERO: { titulo: "Mensajero Aliado (Runner)", icono: "🏍️", corto: "Mensajero" },
    COMERCIO: { titulo: "Comercio / Restaurante Aliado", icono: "🏪", corto: "Comercio" },
    NEGOCIO: { titulo: "Comercio / Negocio Aliado", icono: "🏪", corto: "Comercio" },
    BODEGA: { titulo: "Punto de Acopio / Bodega", icono: "📦", corto: "Acopio" },
    TESTIGO: { titulo: "Testigo / Coordinador Minga", icono: "🤝", corto: "Testigo" }
};

export const PLANTILLAS_MINGA = {
    MAPEO_BARRIO: {
        titulo: "Verificar direcciones y puntos clave en el barrio",
        pasos: [
            "Recorrer o validar 5 direcciones del sector",
            "Confirmar referencias visuales para facilitar entregas",
            "Validar cierre por QR con un compañero de la red"
        ]
    },
    APOYO_ACOPIO: {
        titulo: "Apoyar organización en punto de acopio o comercio aliado",
        pasos: [
            "Coordinar horario con el comercio o bodega",
            "Apoyar clasificación o entrega solidaria",
            "Confirmar cierre por QR con testigo de la red"
        ]
    },
    MENTORIA_NUEVO: {
        titulo: "Acompañar y orientar a un nuevo miembro Macondo",
        pasos: [
            "Explicar uso del Carné Digital y Copia de Seguridad",
            "Acompañar su primer envío o entrega en la red",
            "Conectar por QR en el Árbol de Confianza"
        ]
    }
};

export const PLANTILLAS_MITA = {
    RETRASO_ENTREGA: {
        titulo: "Retraso o inconveniente en una entrega",
        compromiso: "Cubrir un envío solidario o turno de apoyo sin costo",
        pasos: [
            "Avisar de inmediato al cliente y al comercio sin ocultar el fallo",
            "Acordar fecha y hora para la acción de reparación",
            "Cumplir el envío o apoyo solidario acordado",
            "Confirmar cierre limpio por QR para restaurar reputación"
        ]
    },
    ERROR_OPERATIVO: {
        titulo: "Error en dirección, paquete o coordinación",
        compromiso: "Corregir el traslado y verificar puntos del mapa del sector",
        pasos: [
            "Reconocer el error y contactar a las partes",
            "Completar la entrega o devolución correcta",
            "Realizar tarea comunitaria de compensación",
            "Cerrar Mita por QR sin mancha en el historial"
        ]
    }
};

export function escapeHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function leerJSONStorage(clave, fallback) {
    try {
        const raw = localStorage.getItem(clave);
        return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
        console.warn(`⚠️ [CARNE_SANITIZADOR]: Error leyendo JSON en [${clave}]:`, err);
        return fallback;
    }
}

/**
 * Extrae el código limpio MCN-XXXXXXXX incluso si el registro guardó un token MCNQR1 completo
 */
export function normalizarCodigoNodo(codigoRaw) {
    const val = String(codigoRaw || "").trim();
    if (!val) return "MCN-NODO";
    if (val.startsWith("MCNQR1.")) {
        try {
            const b64Url = val.split(".")[1] || "";
            const b64 = b64Url.replace(/-/g, "+").replace(/_/g, "/");
            const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
            const bin = atob(padded);
            const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
            const json = JSON.parse(new TextDecoder().decode(bytes));
            if (json?.iss) return String(json.iss).toUpperCase();
        } catch (err) {
            console.warn("⚠️ [CARNE_SANITIZADOR]: Token MCNQR1 malformado:", err);
            return "MCN-VERIFICADO";
        }
    }
    return val.toUpperCase();
}