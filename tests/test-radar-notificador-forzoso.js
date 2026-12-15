/**
 * PROTOCOLO MACONDO - SUITE DE PRUEBAS: RADAR DE 3 NIVELES Y NOTIFICADOR FORZOSO
 * Ubicación: pwa-mensajero/tests/test-radar-notificador-forzoso.js
 *
 * Uso desde consola de DevTools en pwa-mensajero:
 *   import('./tests/test-radar-notificador-forzoso.js').then(m => m.ejecutarTestRadarNotificador())
 *
 * Para dejar el modal forzoso visible en pantalla al terminar:
 *   window.ejecutarTestRadarNotificador({ mantenerModalAbierto: true })
 */

import {
    clasificarNivelRadar,
    evaluarPedidoEnRadar,
    filtrarPedidosVisiblesEnRadar,
    mostrarNotificadorForzosoPedido
} from "../pwa-mensajero/modulos/rutas/radar-pedidos.js";
const POSICION_BASE_MENSAJERO = {
    lat: 3.4462,
    lng: -76.5176 // Comuna 8, Cali (Punto de referencia)
};

function construirLotePedidosPrueba() {
    const sufijo = Date.now().toString(36).slice(-4).toUpperCase();

    return [
        // 1. FUERA DE ZONA (~10.4 km al sur de Cali - Debe ocultarse)
        {
            id: `#SOL-TEST-OUT-${sufijo}`,
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Bodega Sur Pance",
            puntoRecogida: "Calle 18 # 122 - 40 (Pance)",
            destinatario: "Carlos Rivas",
            direccion: "Carrera 100 # 16 - 20 (Ciudad Jardín)",
            coordsRecogida: { lat: 3.355, lng: -76.541 },
            coordsEntrega: { lat: 3.372, lng: -76.539 },
            liquidacion: { honorario_mensajero_cop: 14500, cobro_total_cliente_cop: 15000 }
        },
        // 2. NIVEL 3 - ROJO (3 a 6 km -> ~4.65 km, ~30 min)
        {
            id: `#SOL-TEST-N3-${sufijo}`,
            origenTipo: "NEGOCIO_ALIADO",
            remitente: "Farmacia La Flora",
            puntoRecogida: "Avenida 6N # 44 - 12 (La Flora)",
            destinatario: "Elena Gómez",
            direccion: "Calle 70N # 2N - 15 (Salomia)",
            coordsRecogida: { lat: 3.4801, lng: -76.492 },
            coordsEntrega: { lat: 3.468, lng: -76.489 },
            liquidacion: { honorario_mensajero_cop: 9500, cobro_total_cliente_cop: 10000 }
        },
        // 3. NIVEL 1 - VERDE (0 a 1 km -> ~0.45 km, ~10 min)
        {
            id: `#SOL-TEST-N1-${sufijo}`,
            origenTipo: "CLIENTE_PARTICULAR",
            remitente: "Angela Morales",
            puntoRecogida: "Calle 26 # 14 - 20 (Comuna 8)",
            destinatario: "Luis Fernando",
            direccion: "Carrera 8 # 34 - 15 (Troncal)",
            coordsRecogida: { lat: 3.4495, lng: -76.5152 },
            coordsEntrega: { lat: 3.454, lng: -76.5112 },
            liquidacion: { honorario_mensajero_cop: 6500, cobro_total_cliente_cop: 7000 }
        },
        // 4. NIVEL 2 - ÁMBAR (1 a 3 km -> ~2.10 km, ~15 min)
        {
            id: `#SOL-TEST-N2-${sufijo}`,
            origenTipo: "NEGOCIO_ALIADO",
            remitente: "Asadero El Prado",
            puntoRecogida: "Carrera 23 # 28 - 10 (El Prado)",
            destinatario: "Marta Lucía",
            direccion: "Calle 15 # 18 - 45 (San Nicolás)",
            coordsRecogida: { lat: 3.4603, lng: -76.5045 },
            coordsEntrega: { lat: 3.4512, lng: -76.526 },
            liquidacion: { honorario_mensajero_cop: 8000, cobro_total_cliente_cop: 8500 }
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
        "🧪 [SUITE_RADAR_MACONDO]: Iniciando verificación de 3 niveles, exclusión >6km y notificador forzoso..."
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

        // 3. Evaluar individualmente el pedido fuera de zona
        const evalFuera = evaluarPedidoEnRadar(lote[0], POSICION_BASE_MENSAJERO);
        assert(
            evalFuera.visible === false && evalFuera.motivo === "FUERA_DE_RANGO_6KM",
            "Pedido > 6 km excluido correctamente",
            `Distancia: ${evalFuera.distanciaMensajeroKm} km`
        );

        // 4. Ejecutar filtrado completo del pool (dispara resumen UI, anillos y Notificador Forzoso)
        const visibles = await filtrarPedidosVisiblesEnRadar(lote, POSICION_BASE_MENSAJERO);

        assert(
            visibles.length === 3,
            "Solo 3 de 4 pedidos visibles dentro del radio de 6 km",
            `Visibles: ${visibles.length}`
        );

        assert(
            visibles[0]?.nivelRadar?.nivel === 1 &&
                visibles[1]?.nivelRadar?.nivel === 2 &&
                visibles[2]?.nivelRadar?.nivel === 3,
            "Ordenamiento ascendente por cercanía (N1 Verde -> N2 Ámbar -> N3 Rojo)",
            visibles.map((v) => `${v.nivelRadar.codigo}:${v.distanciaMensajeroKm}km`).join(" | ")
        );

        // 5. Verificar DOM del resumen del radar si la vista del pool está montada
        const resumenEl = document.getElementById("radar-pedidos-resumen");
        if (resumenEl) {
            const pills = resumenEl.querySelectorAll(".radar-pill");
            assert(pills.length === 3, "UI #radar-pedidos-resumen renderiza las 3 píldoras de nivel");
        } else {
            console.info("ℹ️ [INFO]: #radar-pedidos-resumen no está montado aún en el DOM actual.");
        }

        // 6. Verificar despliegue y campos obligatorios del Notificador Forzoso
        const modal = document.getElementById("modal-notificador-forzoso-pedido");
        const textoModal = modal?.innerText || "";

        assert(
            Boolean(modal) && modal.style.display === "flex",
            "Notificador Forzoso desplegado en primer plano (display: flex)"
        );

        const contieneDatosBasicos =
            textoModal.includes("NIVEL 1") &&
            textoModal.includes("6.500") &&
            textoModal.includes("Calle 26 # 14 - 20") &&
            textoModal.includes("Carrera 8 # 34 - 15") &&
            textoModal.includes("km") &&
            textoModal.includes("min");

        assert(
            contieneDatosBasicos,
            "Notificador Forzoso muestra precio, direcciones, distancia al mensajero, km recorrido y tiempo ruta"
        );

        // 7. Verificar botón POSPONER (cierre limpio) si no se pidió dejarlo abierto
        if (!mantenerModalAbierto && modal) {
            const btnPosponer = document.getElementById("btn-nf-ignorar");
            btnPosponer?.click();
            assert(modal.style.display === "none", "Botón POSPONER cierra el Notificador Forzoso");
        } else if (mantenerModalAbierto) {
            console.log("👁️ [MODO_VISUAL]: Modal del Notificador Forzoso dejado abierto para inspección manual.");
        }
    } finally {
        // Restaurar GPS original del mensajero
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

/**
 * Helper rápido para previsualizar el Notificador Forzoso en cualquiera de los 3 niveles (1, 2 o 3).
 */
export function probarNotificadorNivel(nivel = 1) {
    const lote = construirLotePedidosPrueba();
    const mapaIndice = { 1: 2, 2: 3, 3: 1 }; // 2 -> N1 Verde, 3 -> N2 Ámbar, 1 -> N3 Rojo
    const pedido = lote[mapaIndice[nivel] ?? 2];
    const evaluado = evaluarPedidoEnRadar(pedido, POSICION_BASE_MENSAJERO);
    mostrarNotificadorForzosoPedido(evaluado);
    return evaluado;
}

if (typeof window !== "undefined") {
    window.ejecutarTestRadarNotificador = ejecutarTestRadarNotificador;
    window.probarNotificadorNivel = probarNotificadorNivel;
}
