/**
 * PROTOCOLO MACONDO SOLAR - CONFIGURACIÓN Y ESTADO DEL TERMINAL CIUDADANO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-config.js
 */

export const FIREBASE_DB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";

export const STORAGE_KEYS = {
    POOL_PEDIDOS: "macondo_pool_pedidos",
    PERFIL_CIUDADANO: "macondo_cliente_perfil",
    CONFIG_CIUDADANO: "macondo_cliente_config",
    NEGOCIOS_ALIADOS: "macondo_negocios_aliados"
};

// Parámetros financieros transparentes (Honorario Mensajero + $500 Red | $0 Comisión Comercio)
export const TARIFAS_CONFIG = {
    SERVICIO_RED_COP: 500,
    APORTE_DESARROLLADOR_COP: 250,
    APORTE_ARCA_COMUN_COP: 250,
    VALOR_KM_RODAMIENTO_COP: 1100,
    VALOR_MINUTO_OPERATIVO_COP: 150,
    HONORARIO_MINIMO_MENSAJERO_COP: 6000
};

// Directorio inicial de Negocios / Restaurantes Asociados (Ordenados por Reputación PGP)
export const NEGOCIOS_ALIADOS_BASE = [
    {
        id: "NEG-001",
        nombre: "Restaurante El Fogón del Barrio",
        categoria: "RESTAURANTE",
        categoriaLabel: "🍽️ Restaurante Casero",
        direccion: "Calle 9 # 12-40, Barrio Obrero, Cali",
        telefono: "3164401122",
        reputacionPgp: 99,
        entregasVerificadas: 142,
        fingerprintPgp: "PGP:9A4F...E21B",
        emblemas: ["🏅 Sello PGP 99%", "⚡ Cocina Ágil", "🌿 Empaque Ecológico"],
        catalogo: [
            { id: "P1", nombre: "Almuerzo Ejecutivo del Día", precio: 14000 },
            { id: "P2", nombre: "Sancocho de Gallina (Porción)", precio: 18000 },
            { id: "P3", nombre: "Arroz Atollado Valluno", precio: 17000 },
            { id: "P4", nombre: "Jugo Natural en Agua (16 oz)", precio: 4000 }
        ]
    },
    {
        id: "NEG-002",
        nombre: "Panadería y Café La Espiga Solar",
        categoria: "PANADERIA_CAFE",
        categoriaLabel: "🥖 Panadería Artesanal",
        direccion: "Cra 15 # 26-18, Comuna 8, Cali",
        telefono: "3185529088",
        reputacionPgp: 97,
        entregasVerificadas: 98,
        fingerprintPgp: "PGP:4C81...7D09",
        emblemas: ["🏅 Sello PGP 97%", "🔥 Horneado Fresco"],
        catalogo: [
            { id: "B1", nombre: "Combo Pandebonos x6 + Café", precio: 12000 },
            { id: "B2", nombre: "Pan Masa Madre Integral", precio: 9500 },
            { id: "B3", nombre: "Empanadas Vallunas x5 + Ají", precio: 10000 }
        ]
    },
    {
        id: "NEG-003",
        nombre: "Despensa Comunitaria La Huerta",
        categoria: "TIENDA_MERCADO",
        categoriaLabel: "🛒 Tienda y Fruver Local",
        direccion: "Calle 28 # 11B-05, Benjamín Herrera, Cali",
        telefono: "3127783344",
        reputacionPgp: 95,
        entregasVerificadas: 76,
        fingerprintPgp: "PGP:7E12...B54A",
        emblemas: ["🏅 Sello PGP 95%", "🥬 Productor Local"],
        catalogo: [
            { id: "M1", nombre: "Canasta Verduras y Frutas (4 kg)", precio: 22000 },
            { id: "M2", nombre: "Cubeta Huevos Campesinos x30", precio: 19500 },
            { id: "M3", nombre: "Kit Básico Granos y Panela", precio: 25000 }
        ]
    }
];

export const TITULOS_VISTAS = {
    "vista-solicitar": "Solicitar Mensajero",
    "vista-negocios": "Negocios y Restaurantes Aliados",
    "vista-recibir": "Recibir y Rastrear Envío",
    "vista-envios": "Bitácora de Envíos",
    "vista-perfil": "Mi Perfil Ciudadano",
    "vista-config": "Configuraciones"
};

export const estadoCliente = {
    coordsOrigen: null,
    coordsDestino: null,
    coordsNegocioCliente: null,
    ultimaCotizacion: null,
    contratoEnRecepcionId: null,
    categoriaNegocioActiva: "TODOS",
    negocioSeleccionado: null,
    carritoNegocio: {}
};