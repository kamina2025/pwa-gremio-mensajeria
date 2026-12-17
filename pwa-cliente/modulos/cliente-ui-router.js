/**
 * PROTOCOLO MACONDO SOLAR - DELEGACIÓN DECLARATIVA DE EVENTOS UI
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-ui-router.js
 */

import { montarConstructorDireccion, sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { obtenerPerfilCiudadano } from "./cliente-persistencia.js";

let delegacionUIInicializada = false;

export function inicializarDelegacionEventosUI(handlers = {}) {
    const ejecutarHandler = (nombreHandler, ...args) => {
        const fn =
            handlers?.[nombreHandler] ||
            window.__MACONDO_CLIENTE__?.[nombreHandler] ||
            window[nombreHandler];

        if (typeof fn === "function") {
            return fn(...args);
        }

        console.warn(`⚠️ [UI_ROUTER]: Handler no encontrado o no es función -> "${nombreHandler}"`);
        return undefined;
    };

    // 1. Montar constructor estructurado también en el Perfil Ciudadano (idempotente)
    const contenedorBuilderPerfil = document.getElementById("builder-perfil-direccion");
    if (contenedorBuilderPerfil && contenedorBuilderPerfil.children.length === 0) {
        montarConstructorDireccion({
            contenedorId: "builder-perfil-direccion",
            inputDestinoId: "perfil-direccion",
            onDireccionActualizada: (_texto, estructura) => {
                const inpBarrio = document.getElementById("perfil-barrio");
                if (inpBarrio && estructura?.barrio && !inpBarrio.value.trim()) {
                    inpBarrio.value = estructura.barrio;
                }
            }
        });
        const perfil = obtenerPerfilCiudadano();
        if (perfil?.direccion) {
            sincronizarValorEnConstructor("perfil-direccion", perfil.direccion);
        }
    }

    if (delegacionUIInicializada) return;
    delegacionUIInicializada = true;

    // 2. Delegación centralizada de clics (navegación, filtros, roles y acciones)
    document.addEventListener("click", (e) => {
        const btnVista = e.target.closest("[data-vista]");
        if (btnVista) {
            if (btnVista.tagName === "A") e.preventDefault();
            const vista = btnVista.getAttribute("data-vista");
            ejecutarHandler("navegarVista", vista);
            document.querySelectorAll("[data-vista]").forEach((el) => {
                if (el.getAttribute("data-vista") === vista) {
                    el.setAttribute("aria-current", "page");
                } else {
                    el.removeAttribute("aria-current");
                }
            });
            return;
        }

        const btnCat = e.target.closest("#filtros-categorias-negocios [data-cat]");
        if (btnCat) {
            ejecutarHandler("seleccionarCategoriaNegocio", btnCat.getAttribute("data-cat"));
            return;
        }

        const btnAccion = e.target.closest("[data-action]");
        if (!btnAccion) return;

        // Ignorar acciones internas gestionadas por widgets autónomos (ej. Carné Digital WoT)
        if (btnAccion.closest("#macondo-perfil-universal, [data-wot-widget], [data-router-ignore]")) {
            return;
        }

        const accion = btnAccion.getAttribute("data-action");
        const mapaAcciones = {
            "cambiar-rol": () => ejecutarHandler("cambiarRol", btnAccion.getAttribute("data-rol")),
            "abrir-sidebar": () => ejecutarHandler("toggleSidebar", true),
            "cerrar-sidebar": () => ejecutarHandler("toggleSidebar", false),
            "seleccionar-submodalidad": () =>
                ejecutarHandler(
                    "seleccionarSubModalidadEnvio",
                    btnAccion.getAttribute("data-submodalidad") ||
                        btnAccion.getAttribute("data-modo") ||
                        btnAccion.getAttribute("data-valor") ||
                        btnAccion.value
                ),
            "agregar-tarea-shopper": () => ejecutarHandler("agregarTareaShopper"),
            "eliminar-tarea-shopper": () =>
                ejecutarHandler("eliminarTareaShopper", Number(btnAccion.getAttribute("data-index"))),
            "autocompletar-perfil": () => ejecutarHandler("autocompletarDesdePerfil"),
            "completar-paso-solicitar": () => ejecutarHandler("completarPasoSolicitar", btnAccion),
            "gps-campo": () => ejecutarHandler("capturarGeolocalizacion", btnAccion.getAttribute("data-campo")),
            "calcular-tarifa": () => ejecutarHandler("calcularTarifaSoberanaReal"),
            "reiniciar-formulario": () => ejecutarHandler("reiniciarFormularioCliente"),
            "cerrar-pedido-negocio": () => ejecutarHandler("cerrarPedidoNegocio"),
            "gps-negocio": () => ejecutarHandler("capturarGpsNegocio"),
            "confirmar-recepcion": () => ejecutarHandler("confirmarRecepcionDestinatario"),
            "copiar-token": () => ejecutarHandler("copiarTokenDestinatario", btnAccion),
            "exportar-datos": () => ejecutarHandler("exportarDatosLocales"),
            "limpiar-historial": () => ejecutarHandler("limpiarHistorialEnvios")
        };

        if (mapaAcciones[accion]) {
            mapaAcciones[accion]();
        } else {
            console.warn(`⚠️ [UI_ROUTER]: Acción data-action no mapeada -> "${accion}"`);
        }
    });

    // 3. Delegación de eventos change e input
    document.addEventListener("change", (e) => {
        const elCambio = e.target.closest("[data-change]");
        if (!elCambio) return;
        const cambio = elCambio.getAttribute("data-change");

        if (cambio === "recalcular-tarifa") ejecutarHandler("recalcularSiActivo");
        if (cambio === "toggle-adelanto-shopper") ejecutarHandler("toggleAdelantoShopper", elCambio.checked);
        if (cambio === "cambiar-metodo-pago-mensajero")
            ejecutarHandler("cambiarMetodoPagoMensajero", elCambio.value);
        if (cambio === "cambiar-estado-pago-mercancia")
            ejecutarHandler("cambiarEstadoPagoMercancia", elCambio.value);
        if (cambio === "cargar-voucher-mercancia") ejecutarHandler("procesarVoucherPagoExterno", elCambio);
        if (cambio === "actualizar-resumen-negocio") ejecutarHandler("actualizarResumenPedidoNegocio");
        if (cambio === "guardar-config") ejecutarHandler("guardarConfiguraciones");
    });

    document.addEventListener("input", (e) => {
        if (e.target.closest("[data-input='filtrar-negocios']")) {
            ejecutarHandler("filtrarNegociosAliados");
        }
    });

    // 4. Delegación global de envío de formularios (resiliente a re-renderizado de vistas)
    document.addEventListener("submit", (e) => {
        const form = e.target.closest("form");
        if (!form) return;

        const mapaFormularios = {
            "form-solicitar-envio": () => ejecutarHandler("lanzarPedidoComun"),
            "form-pedido-negocio": () => ejecutarHandler("confirmarPedidoNegocioAliado"),
            "form-buscar-contrato": () => ejecutarHandler("buscarContratoEntrante"),
            "form-perfil-ciudadano": () => ejecutarHandler("guardarPerfilCiudadano", e)
        };

        if (mapaFormularios[form.id]) {
            e.preventDefault();
            mapaFormularios[form.id]();
        }
    });
}