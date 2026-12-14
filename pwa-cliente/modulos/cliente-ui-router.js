/**
 * PROTOCOLO MACONDO SOLAR - DELEGACIÓN DECLARATIVA DE EVENTOS UI
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-ui-router.js
 */

import { montarConstructorDireccion, sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { obtenerPerfilCiudadano } from "./cliente-persistencia.js";

export function inicializarDelegacionEventosUI(handlers = {}) {
    console.log("🎛️ [UI_ROUTER]: Inicializando delegación de eventos UI...", {
        handlersRecibidos: Object.keys(handlers)
    });

    const ejecutarHandler = (nombreHandler, ...args) => {
        const fn =
            handlers?.[nombreHandler] ||
            window.__MACONDO_CLIENTE__?.[nombreHandler] ||
            window[nombreHandler];

        if (typeof fn === "function") {
            console.log(`▶️ [UI_ROUTER]: Ejecutando handler -> ${nombreHandler}`);
            return fn(...args);
        }

        console.warn(`⚠️ [UI_ROUTER]: Handler no encontrado o no es función -> "${nombreHandler}"`);
        return undefined;
    };

    // 1. Montar constructor estructurado también en el Perfil Ciudadano
    const contenedorBuilderPerfil = document.getElementById("builder-perfil-direccion");
    if (contenedorBuilderPerfil) {
        console.log("🧭 [UI_ROUTER]: Montando constructor de dirección en #builder-perfil-direccion");
        montarConstructorDireccion({
            contenedorId: "builder-perfil-direccion",
            inputDestinoId: "perfil-direccion",
            onDireccionActualizada: (texto, estructura) => {
                console.log("📍 [UI_ROUTER]: Dirección de perfil actualizada ->", { texto, estructura });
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
    } else {
        console.warn("⚠️ [UI_ROUTER]: No se encontró #builder-perfil-direccion al inicializar.");
    }

    // 2. Delegación centralizada de clics (navegación, filtros, roles y acciones)
    document.addEventListener("click", (e) => {
        const btnVista = e.target.closest("[data-vista]");
        if (btnVista) {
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

        const accion = btnAccion.getAttribute("data-action");
        const mapaAcciones = {
            "cambiar-rol": () => ejecutarHandler("cambiarRol", btnAccion.getAttribute("data-rol")),
            "abrir-sidebar": () => ejecutarHandler("toggleSidebar", true),
            "cerrar-sidebar": () => ejecutarHandler("toggleSidebar", false),
            "autocompletar-perfil": () => ejecutarHandler("autocompletarDesdePerfil"),
            "gps-campo": () => ejecutarHandler("capturarGeolocalizacion", btnAccion.getAttribute("data-campo")),
            "calcular-tarifa": () => ejecutarHandler("calcularTarifaSoberanaReal"),
            "reiniciar-formulario": () => ejecutarHandler("reiniciarFormularioCliente"),
            "cerrar-pedido-negocio": () => ejecutarHandler("cerrarPedidoNegocio"),
            "gps-negocio": () => ejecutarHandler("capturarGpsNegocio"),
            "confirmar-recepcion": () => ejecutarHandler("confirmarRecepcionDestinatario"),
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
        const cambio = e.target.getAttribute("data-change");
        if (!cambio) return;
        if (cambio === "recalcular-tarifa") ejecutarHandler("recalcularSiActivo");
        if (cambio === "actualizar-resumen-negocio") ejecutarHandler("actualizarResumenPedidoNegocio");
        if (cambio === "guardar-config") ejecutarHandler("guardarConfiguraciones");
    });

    document.addEventListener("input", (e) => {
        if (e.target.getAttribute("data-input") === "filtrar-negocios") {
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
            console.log(`📨 [UI_ROUTER]: Submit interceptado en #${form.id}`);
            mapaFormularios[form.id]();
        }
    });
}