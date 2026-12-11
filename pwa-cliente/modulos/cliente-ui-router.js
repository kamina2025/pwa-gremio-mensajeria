/**
 * PROTOCOLO MACONDO SOLAR - DELEGACIÓN DECLARATIVA DE EVENTOS UI
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-ui-router.js
 */

import { montarConstructorDireccion, sincronizarValorEnConstructor } from "./cliente-constructor-direccion.js";
import { obtenerPerfilCiudadano } from "./cliente-persistencia.js";

export function inicializarDelegacionEventosUI() {
    // 1. Montar constructor estructurado también en el Perfil Ciudadano
    if (document.getElementById("builder-perfil-direccion")) {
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

    // 2. Delegación centralizada de clics (navegación, filtros y acciones)
    document.addEventListener("click", (e) => {
        const btnVista = e.target.closest("[data-vista]");
        if (btnVista) {
            const vista = btnVista.getAttribute("data-vista");
            window.navegarVista?.(vista);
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
            window.seleccionarCategoriaNegocio?.(btnCat.getAttribute("data-cat"));
            return;
        }

        const btnAccion = e.target.closest("[data-action]");
        if (!btnAccion) return;

        const accion = btnAccion.getAttribute("data-action");
        const mapaAcciones = {
            "abrir-sidebar": () => window.toggleSidebar?.(true),
            "cerrar-sidebar": () => window.toggleSidebar?.(false),
            "autocompletar-perfil": () => window.autocompletarDesdePerfil?.(),
            "gps-campo": () => window.capturarGeolocalizacion?.(btnAccion.getAttribute("data-campo")),
            "calcular-tarifa": () => window.calcularTarifaSoberanaReal?.(),
            "reiniciar-formulario": () => window.reiniciarFormularioCliente?.(),
            "cerrar-pedido-negocio": () => window.cerrarPedidoNegocio?.(),
            "gps-negocio": () => window.capturarGpsNegocio?.(),
            "confirmar-recepcion": () => window.confirmarRecepcionDestinatario?.(),
            "exportar-datos": () => window.exportarDatosLocales?.(),
            "limpiar-historial": () => window.limpiarHistorialEnvios?.()
        };

        mapaAcciones[accion]?.();
    });

    // 3. Delegación de eventos change e input
    document.addEventListener("change", (e) => {
        const cambio = e.target.getAttribute("data-change");
        if (cambio === "recalcular-tarifa") window.recalcularSiActivo?.();
        if (cambio === "actualizar-resumen-negocio") window.actualizarResumenPedidoNegocio?.();
        if (cambio === "guardar-config") window.guardarConfiguraciones?.();
    });

    document.addEventListener("input", (e) => {
        if (e.target.getAttribute("data-input") === "filtrar-negocios") {
            window.filtrarNegociosAliados?.();
        }
    });

    // 4. Envío limpio de formularios (soporte tecla Enter)
    document.getElementById("form-solicitar-envio")?.addEventListener("submit", (e) => {
        e.preventDefault();
        window.lanzarPedidoComun?.();
    });

    document.getElementById("form-pedido-negocio")?.addEventListener("submit", (e) => {
        e.preventDefault();
        window.confirmarPedidoNegocioAliado?.();
    });

    document.getElementById("form-buscar-contrato")?.addEventListener("submit", (e) => {
        e.preventDefault();
        window.buscarContratoEntrante?.();
    });

    document.getElementById("form-perfil-ciudadano")?.addEventListener("submit", (e) => {
        e.preventDefault();
        window.guardarPerfilCiudadano?.(e);
    });
}