/**
 * PROTOCOLO MACONDO - SUITE DE PRUEBAS: RADAR DE 3 NIVELES, CONTRATOS Y NOTIFICADOR FORZOSO
 * Ubicación: pwa-mensajero/tests/test-radar-notificador-forzoso.js
 *
 * Uso desde consola de DevTools en pwa-mensajero:
 *   import('./tests/test-radar-notificador-forzoso.js').then(m => m.ejecutarTestRadarNotificador())
 *
 * Previsualizar cualquiera de los 4 tipos de contrato en el modal forzoso:
 *   window.probarModalContrato("EXPRES" | "SHOPPER" | "RUTA_EXPRES" | "BODEGA")
 */

import {
    clasificarNivelRadar,
    clasificarTipoContrato,
    evaluarPedidoEnRadar,
    filtrarPedidosVisiblesEnRadar,
    mostrarNotificadorForzosoPedido
} from "../modulos/rutas/radar-pedidos.js";

const POSICION_BASE_MENSAJERO = {
    lat: 3.4462,
    lng: -76.5176 // Comuna 8, Cali (Punto de referencia)
};

function construirLotePedidosPrueba() {
    const sufijo = Date.now().toString(36).slice(-4).toUpperCase();

    return [
        // 0. FUERA DE ZONA (~10.4 km al sur - Debe ocultarse)
        {
            id: `#SOL-TEST-OUT-${sufijo}`,
            tipoContrato: "EXPRES",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Bodega Sur Pance",
            puntoRecogida: "Calle 18 # 122 - 40 (Pance)",
            destinatario: "Carlos Rivas",
            direccion: "Carrera 100 # 16 - 20 (Ciudad Jardín)",
            coordsRecogida: { lat: 3.355, lng: -76.541 },
            coordsEntrega: { lat: 3.372, lng: -76.539 },
            liquidacion: { honorario_mensajero_cop: 3000, cobro_total_cliente_cop: 3500 }
        },
        // 1. NIVEL 3 - ROJO / RUTA_EXPRES (3 paradas -> +$500 desde la 3ra)
        {
            id: `#RUT-TEST-N3-${sufijo}`,
            tipoContrato: "RUTA_EXPRES",
            paradas: 3,
            origenTipo: "NEGOCIO_ALIADO",
            remitente: "Farmacia La Flora",
            puntoRecogida: "Avenida 6N # 44 - 12 (La Flora)",
            destinatario: "Elena Gómez y 2 más",
            direccion: "Calle 70N # 2N - 15 (Salomia)",
            coordsRecogida: { lat: 3.4801, lng: -76.492 },
            coordsEntrega: { lat: 3.468, lng: -76.489 },
            liquidacion: { honorario_mensajero_cop: 4500, cobro_total_cliente_cop: 5000 }
        },
        // 2. NIVEL 1 - VERDE / EXPRES Cliente (piso $3.000 + $500 red)
        {
            id: `#SOL-TEST-N1-${sufijo}`,
            tipoContrato: "EXPRES",
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Angela Morales",
            puntoRecogida: "Calle 26 # 14 - 20 (Comuna 8)",
            destinatario: "Luis Fernando",
            direccion: "Carrera 8 # 34 - 15 (Troncal)",
            coordsRecogida: { lat: 3.4495, lng: -76.5152 },
            coordsEntrega: { lat: 3.454, lng: -76.5112 },
            liquidacion: { honorario_mensajero_cop: 3000, cobro_total_cliente_cop: 3500 }
        },
        // 3. NIVEL 2 - ÁMBAR / SHOPPER (12 artículos -> +$2.000 base + $1.000 bono mercado)
        {
            id: `#SOL-TEST-N2-${sufijo}`,
            tipoContrato: "SHOPPER",
            subModalidad: "SHOPPER_TAREAS",
            shopper: {
                habilitado: true,
                tareas: Array.from({ length: 12 }, (_, i) => ({ orden: i + 1, descripcion: `Artículo ${i + 1}` }))
            },
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Asadero El Prado",
            puntoRecogida: "Carrera 23 # 28 - 10 (El Prado)",
            destinatario: "Marta Lucía",
            direccion: "Calle 15 # 18 - 45 (San Nicolás)",
            coordsRecogida: { lat: 3.4603, lng: -76.5045 },
            coordsEntrega: { lat: 3.4512, lng: -76.526 },
            liquidacion: { honorario_mensajero_cop: 6000, cobro_total_cliente_cop: 6500 }
        },
        // 4. BODEGA (Debe excluirse del radar por defecto)
        {
            id: `#BOD-TEST-${sufijo}`,
            tipoContrato: "BODEGA",
            origenTipo: "BODEGA_ACOPIO",
            paradas: 15,
            remitente: "Centro Acopio Norte",
            puntoRecogida: "Calle 52 # 1N - 20",
            destinatario: "Ruta Norte",
            direccion: "Múltiples puntos",
            coordsRecogida: { lat: 3.448, lng: -76.516 },
            coordsEntrega: { lat: 3.452, lng: -76.514 },
            liquidacion: { honorario_mensajero_cop: 7500, cobro_total_cliente_cop: 7500 }
        }
    ];
}

export async function ejecutarTestRadarNotificador(opciones = {}) {
    const { mantenerModalAbierto = false } = opciones;
    const gpsOriginal = window.posicionActualMensajero ? { ...window.posicionActualMensajero } : null;

    let aprobadas = 0;
    let fallidas = 0;

    const assert = (condicion, nombrePrueba, detalle = "") => {
        if (condicion) {
            aprobadas++;
            console.log(`✅ [PASS] ${nombrePrueba}${detalle ? ` -> ${detalle}` : ""}`);
        } else {
            fallidas++;
            console.error(`❌ [FAIL] ${nombrePrueba}${detalle ? ` -> ${detalle}` : ""}`);
        }
    };

    console.group(
        "🧪 [SUITE_RADAR_MACONDO]: Verificando 3 niveles, clasificación de 4 contratos y notificador forzoso..."
    );

    try {
        // 1. Pruebas unitarias de fronteras del radar
        assert(clasificarNivelRadar(0.0)?.nivel === 1, "Frontera 0.0 km -> Nivel 1 (Verde)");
        assert(clasificarNivelRadar(1.0)?.nivel === 1, "Frontera 1.0 km -> Nivel 1 (Verde)");
        assert(clasificarNivelRadar(1.01)?.nivel === 2, "Frontera 1.01 km -> Nivel 2 (Ámbar)");
        assert(clasificarNivelRadar(3.0)?.nivel === 2, "Frontera 3.0 km -> Nivel 2 (Ámbar)");
        assert(clasificarNivelRadar(3.01)?.nivel === 3, "Frontera 3.01 km -> Nivel 3 (Rojo)");
        assert(clasificarNivelRadar(6.0)?.nivel === 3, "Frontera 6.0 km -> Nivel 3 (Rojo)");
        assert(clasificarNivelRadar(6.01) === null, "Frontera 6.01 km -> Fuera de radar (null)");

        // 2. Inyectar posición simulada del mensajero
        window.posicionActualMensajero = { ...POSICION_BASE_MENSAJERO };
        const lote = construirLotePedidosPrueba();

        // 3. Verificar clasificación explícita de los 4 contratos
        assert(clasificarTipoContrato(lote[2]).codigo === "EXPRES", "Clasifica EXPRES correctamente");
        assert(clasificarTipoContrato(lote[3]).codigo === "SHOPPER", "Clasifica SHOPPER correctamente");
        assert(clasificarTipoContrato(lote[1]).codigo === "RUTA_EXPRES", "Clasifica RUTA_EXPRES correctamente");
        assert(clasificarTipoContrato(lote[4]).codigo === "BODEGA", "Clasifica BODEGA correctamente");

        // 4. Evaluar exclusión de pedido > 6 km y de contrato BODEGA
        const evalFuera = evaluarPedidoEnRadar(lote[0], POSICION_BASE_MENSAJERO);
        assert(
            evalFuera.visible === false && evalFuera.motivo === "FUERA_DE_RANGO_6KM",
            "Pedido > 6 km excluido correctamente",
            `Distancia: ${evalFuera.distanciaMensajeroKm} km`
        );

        const evalBodega = evaluarPedidoEnRadar(lote[4], POSICION_BASE_MENSAJERO);
        assert(
            evalBodega.visible === false && evalBodega.motivo === "TIPO_BODEGA_PAUSADO",
            "Contrato BODEGA excluido del radar por defecto"
        );

        // 5. Filtrado completo (deben pasar EXPRES, SHOPPER y RUTA_EXPRES)
        const visibles = await filtrarPedidosVisiblesEnRadar(lote, POSICION_BASE_MENSAJERO);
        assert(
            visibles.length === 3,
            "3 de 5 contratos visibles en radar (EXPRES, SHOPPER, RUTA_EXPRES)",
            `Visibles: ${visibles.length}`
        );

        assert(
            visibles[0]?.nivelRadar?.nivel === 1 &&
                visibles[1]?.nivelRadar?.nivel === 2 &&
                visibles[2]?.nivelRadar?.nivel === 3,
            "Ordenamiento ascendente por cercanía (N1 Verde -> N2 Ámbar -> N3 Rojo)",
            visibles.map((v) => `${v.nivelRadar.codigo}:${v.tipoContratoInfo.codigo}:${v.distanciaMensajeroKm}km`).join(" | ")
        );

        // 6. Verificar despliegue, insignia de contrato y campos obligatorios del Notificador Forzoso
        const modal = document.getElementById("modal-notificador-forzoso-pedido");
        const textoModal = modal?.innerText || "";

        assert(
            Boolean(modal) && modal.style.display === "flex",
            "Notificador Forzoso desplegado en primer plano (display: flex)"
        );

        const contieneDatosBasicos =
            textoModal.includes("NIVEL 1") &&
            textoModal.includes("CONTRATO:") &&
            textoModal.includes("EXPRÉS") &&
            textoModal.includes("3.000") &&
            textoModal.includes("Calle 26 # 14 - 20") &&
            textoModal.includes("Carrera 8 # 34 - 15");

        assert(
            contieneDatosBasicos,
            "Notificador Forzoso muestra tipo de contrato, honorario y direcciones"
        );

        // 7. Verificar botón POSPONER si no se pidió dejar abierto
        if (!mantenerModalAbierto && modal) {
            const btnPosponer = document.getElementById("btn-nf-ignorar");
            btnPosponer?.click();
            assert(modal.style.display === "none", "Botón POSPONER cierra el Notificador Forzoso");
        } else if (mantenerModalAbierto) {
            console.log("👁️ [MODO_VISUAL]: Modal del Notificador Forzoso dejado abierto para inspección manual.");
        }
    } finally {
        if (gpsOriginal) {
            window.posicionActualMensajero = gpsOriginal;
        } else {
            delete window.posicionActualMensajero;
        }
    }

    console.log(`\n📊 RESULTADO FINAL: ${aprobadas} aprobada(s) | ${fallidas} fallida(s)`);
    console.groupEnd();

    return { aprobadas, fallidas };
}

export function probarNotificadorNivel(nivel = 1) {
    const lote = construirLotePedidosPrueba();
    const mapaIndice = { 1: 2, 2: 3, 3: 1 };
    const pedido = lote[mapaIndice[nivel] ?? 2];
    const evaluado = evaluarPedidoEnRadar(pedido, POSICION_BASE_MENSAJERO);
    mostrarNotificadorForzosoPedido(evaluado);
    return evaluado;
}

export function probarModalContrato(tipo = "EXPRES") {
    const lote = construirLotePedidosPrueba();
    const mapa = {
        EXPRES: lote[2],
        SHOPPER: lote[3],
        RUTA_EXPRES: lote[1],
        BODEGA: { ...lote[4], permitirBodegaEnRadar: true }
    };
    const pedido = mapa[String(tipo).toUpperCase()] || lote[2];
    const evaluado = evaluarPedidoEnRadar(pedido, POSICION_BASE_MENSAJERO);
    mostrarNotificadorForzosoPedido(evaluado);
    return evaluado;
}

if (typeof window !== "undefined") {
    window.ejecutarTestRadarNotificador = ejecutarTestRadarNotificador;
    window.probarNotificadorNivel = probarNotificadorNivel;
    window.probarModalContrato = probarModalContrato;
}