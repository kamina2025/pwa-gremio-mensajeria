/**
 * PROTOCOLO MACONDO - GESTOR ADAPTATIVO DE SIDEBAR Y MENÚS POR MODALIDAD
 * Ubicación: pwa-mensajero/modulos/mensajero-sidebar.js
 * Arquitectura: ES6 Module + Vanilla DOM Manipulation + Modalidad Reactiva
 */

console.log("🟢 [SIDEBAR_MODULO]: Cargando gestor adaptativo de sidebar y submenús.");

// Estructura de Navegación mapeada 1:1 con los contenedores reales de index2.html
// Nota: El botón 'Cambiar Modo' reside en el pie fijo de componentes/sidebar.html
const CONFIG_NAVEGACION_MODALIDADES = {
    mensajero: [
        {
            id: "menu-rutas-mensajero",
            icono: "fa-route",
            titulo: "Rutas y Mapa",
            submenus: [
                { id: "pestana-ruta-activa", titulo: "Ruta Activa" },
                { id: "pestana-ruta-crear", titulo: "Crear / Importar" },
                { id: "mapa-fullscreen-container", titulo: "Mapa Táctico" }
            ]
        },
        {
            id: "menu-pedidos-mensajero",
            icono: "fa-box",
            titulo: "Pedidos",
            submenus: [
                { id: "pestana-pedido-actual", titulo: "Pedido Actual" },
                { id: "pestana-en-pool", titulo: "En Pool" },
                { id: "pestana-finalizados", titulo: "Finalizados" }
            ]
        },
        {
            id: "menu-monedero-mensajero",
            icono: "fa-wallet",
            titulo: "Monedero",
            submenus: [
                { id: "pestana-monedero-saldo", titulo: "Saldo y Billetera" },
                { id: "pestana-monedero-historial", titulo: "Historial Contable" }
            ]
        },
        {
            id: "menu-documentos-mensajero",
            icono: "fa-file-contract",
            titulo: "Documentos",
            submenus: [
                { id: "pestana-notificaciones-planillas", titulo: "Planillas" },
                { id: "pestana-notificaciones-reportes", titulo: "Reportes" }
            ]
        },
        { id: "pestana-perfil-conductor", icono: "fa-id-card", titulo: "Perfil" }
    ],

    restaurante: [
        {
            id: "menu-rest-pedidos",
            icono: "fa-utensils",
            titulo: "Despachos",
            submenus: [
                { id: "pestana-en-pool", titulo: "En Pool / Entrantes" },
                { id: "pestana-pedido-actual", titulo: "En Tránsito" },
                { id: "pestana-finalizados", titulo: "Finalizados" }
            ]
        },
        { id: "pestana-ruta-crear", icono: "fa-plus-circle", titulo: "Nueva Orden" },
        { id: "pestana-notificaciones-reportes", icono: "fa-chart-line", titulo: "Reportes" },
        { id: "pestana-monedero-saldo", icono: "fa-wallet", titulo: "Billetera" }
    ],

    bodega: [
        { id: "pestana-ruta-crear", icono: "fa-boxes-packing", titulo: "Ingesta Masiva" },
        { id: "pestana-ruta-activa", icono: "fa-route", titulo: "Rutas Zonificadas" },
        { id: "mapa-fullscreen-container", icono: "fa-map-location-dot", titulo: "Monitoreo Mapa" },
        { id: "pestana-notificaciones-planillas", icono: "fa-file-contract", titulo: "Planillas" },
        { id: "pestana-monedero-saldo", icono: "fa-vault", titulo: "Billetera" }
    ]
};

function escaparAtributo(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

/**
 * Cierra todos los submenús desplegados actualmente en el sidebar.
 */
export function cerrarTodosLosSubmenus() {
    const submenusAbiertos = document.querySelectorAll(".menu-item-has-submenu.open, .contenedor-submenus");
    submenusAbiertos.forEach((item) => {
        item.classList.remove("open");
        if (item.classList.contains("contenedor-submenus")) {
            item.style.display = "none";
        }
        const toggleBtn = item.querySelector?.(".btn-submenu-toggle");
        if (toggleBtn) {
            toggleBtn.setAttribute("aria-expanded", "false");
        }
    });

    document.querySelectorAll(".flecha-submenu").forEach((flecha) => {
        flecha.style.transform = "rotate(0deg)";
    });
}

/**
 * Sincroniza el botón activo y despliega su submenú padre según la vista actual.
 */
export function sincronizarEstadoActivoSidebar(vistaId = null) {
    const vistaActiva = vistaId || localStorage.getItem("vista_activa") || "pestana-ruta-activa";
    const botones = document.querySelectorAll(".sidebar .nav-btn");
    if (botones.length === 0) return;

    botones.forEach((b) => b.classList.remove("active"));

    const btnActivo = document.querySelector(`.sidebar .nav-btn[data-target="${CSS.escape(vistaActiva)}"]`);
    if (!btnActivo) return;

    btnActivo.classList.add("active");

    const grupoPadre = btnActivo.closest(".menu-item-has-submenu");
    if (grupoPadre) {
        grupoPadre.classList.add("open");
        const contenedorSub = grupoPadre.querySelector(".contenedor-submenus");
        const btnToggle = grupoPadre.querySelector(".btn-submenu-toggle");
        const flecha = grupoPadre.querySelector(".flecha-submenu");

        if (contenedorSub) contenedorSub.style.display = "flex";
        if (btnToggle) btnToggle.setAttribute("aria-expanded", "true");
        if (flecha) flecha.style.transform = "rotate(180deg)";
    }
}

/**
 * Renderiza o refresca en caliente el Sidebar según la modalidad activa.
 */
export function renderizarMenuPorModalidad() {
    const modoActivo = (localStorage.getItem("modalidad_activa") || "mensajero").toLowerCase().trim();
    const navContainer = document.getElementById("sidebar-nav-dinamico");
    const badgeModalidad = document.getElementById("badge-modalidad-activa");

    if (badgeModalidad) {
        badgeModalidad.textContent = `[${modoActivo.toUpperCase()}]`;
    }

    if (!navContainer) {
        return false;
    }

    const items = CONFIG_NAVEGACION_MODALIDADES[modoActivo] || CONFIG_NAVEGACION_MODALIDADES.mensajero;

    const htmlGenerado = items
        .map((item) => {
            if (Array.isArray(item.submenus) && item.submenus.length > 0) {
                const submenusHTML = item.submenus
                    .map(
                        (sub) => `
                        <button class="nav-btn subnav-btn" type="button" data-target="${escaparAtributo(sub.id)}">
                            <span>- ${escaparAtributo(sub.titulo)}</span>
                        </button>
                    `
                    )
                    .join("");

                return `
                    <div class="menu-item-has-submenu grupo-submenu">
                        <button
                            class="nav-btn btn-submenu-toggle"
                            type="button"
                            aria-expanded="false"
                            style="display:flex; align-items:center; justify-content:space-between; width:100%;">
                            <span><i class="fa-solid ${escaparAtributo(item.icono)}" aria-hidden="true"></i> ${escaparAtributo(item.titulo)}</span>
                            <i class="fa-solid fa-chevron-down flecha-submenu" aria-hidden="true" style="transition: transform 0.2s ease;"></i>
                        </button>
                        <div class="contenedor-submenus" style="display:none; padding-left: 15px; flex-direction:column; gap:3px;">
                            ${submenusHTML}
                        </div>
                    </div>
                `;
            }

            return `
                <button class="nav-btn" type="button" data-target="${escaparAtributo(item.id)}">
                    <i class="fa-solid ${escaparAtributo(item.icono)}" aria-hidden="true"></i>
                    <span>${escaparAtributo(item.titulo)}</span>
                </button>
            `;
        })
        .join("");

    navContainer.innerHTML = htmlGenerado;
    sincronizarEstadoActivoSidebar();
    console.log(`✅ [SIDEBAR]: Menú inyectado exitosamente para modalidad [${modoActivo.toUpperCase()}].`);
    return true;
}

/**
 * Cierra la ventana de la PWA (compatible con modo standalone y navegadores con restricción).
 */
export function cerrarVentanaPWA() {
    console.log("⏻ [PWA_EXIT]: Ejecutando protocolo de cierre de ventana...");
    cerrarTodosLosSubmenus();

    const dashboard = document.querySelector(".dashboard-container");
    if (dashboard) {
        dashboard.classList.add("collapsed");
    }

    // 1. Cierre nativo (funciona directamente en PWA instalada / standalone)
    try {
        window.close();
    } catch (_) {}

    // 2. Intento por contexto self
    try {
        window.open("", "_self")?.close();
    } catch (_) {}

    // 3. Fallback si el navegador bloquea el cierre de pestaña normal
    setTimeout(() => {
        if (!window.closed) {
            if (document.getElementById("overlay-pwa-cerrada")) return;

            const overlay = document.createElement("div");
            overlay.id = "overlay-pwa-cerrada";
            overlay.style.cssText = `
                position: fixed; inset: 0; z-index: 999999;
                background: #08050a; color: #00ff66;
                display: flex; flex-direction: column; align-items: center; justify-content: center;
                font-family: 'Fira Code', monospace; text-align: center; padding: 24px;
            `;
            overlay.innerHTML = `
                <div style="border: 1px solid #291f33; background: #12091b; padding: 24px; border-radius: 8px; max-width: 360px;">
                    <div style="font-size: 1.8rem; color: #ff3366; margin-bottom: 10px;">⏻</div>
                    <h3 style="color: #00e5ff; margin-bottom: 8px; font-size: 1rem;">TERMINAL DESCONECTADA</h3>
                    <p style="color: #9e8ab0; font-size: 0.8rem; margin-bottom: 16px;">
                        El navegador bloqueó el cierre automático de la pestaña. Ya puedes cerrarla manualmente o salir hacia una pestaña en blanco.
                    </p>
                    <div style="display: flex; flex-direction: column; gap: 8px;">
                        <button type="button" id="btn-salir-blank-pwa" style="
                            background: #ff3366; border: 1px solid #ff3366; color: #ffffff;
                            padding: 10px 16px; font-family: inherit; font-weight: bold; cursor: pointer; width: 100%;
                        ">
                            SALIR A PESTAÑA EN BLANCO
                        </button>
                        <button type="button" id="btn-reabrir-terminal-pwa" style="
                            background: transparent; border: 1px solid #00ff66; color: #00ff66;
                            padding: 10px 16px; font-family: inherit; font-weight: bold; cursor: pointer; width: 100%;
                        ">
                            RECONECTAR TERMINAL
                        </button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);

            document.getElementById("btn-salir-blank-pwa")?.addEventListener("click", () => {
                window.location.replace("about:blank");
            });

            document.getElementById("btn-reabrir-terminal-pwa")?.addEventListener("click", () => {
                overlay.remove();
            });
        }
    }, 200);
}

/**
 * Inicializa los eventos de colapso y alternancia del sidebar principal.
 */
export function inicializarControlSidebar() {
    renderizarMenuPorModalidad();

    const dashboard = document.querySelector(".dashboard-container");
    const toggleMenuBtn = document.getElementById("toggle-menu-btn");

    if (toggleMenuBtn && dashboard) {
        toggleMenuBtn.onclick = (e) => {
            e.stopPropagation();
            const estaColapsando = !dashboard.classList.contains("collapsed");
            dashboard.classList.toggle("collapsed", estaColapsando);
            toggleMenuBtn.setAttribute("aria-expanded", String(!estaColapsando));

            if (estaColapsando) {
                cerrarTodosLosSubmenus();
            }

            window.dispatchEvent(new CustomEvent("sidebarStateChange", { detail: { collapsed: estaColapsando } }));
        };
    }

    const btnCerrarPwa = document.getElementById("btn-cerrar-pwa");
    if (btnCerrarPwa) {
        btnCerrarPwa.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            cerrarVentanaPWA();
        };
    }
}

/**
 * Alterna la visibilidad de submenús tipo acordeón.
 */
export function manejarClicSubmenu(btnSubmenu, event = null) {
    if (event) {
        event.stopPropagation();
    }

    const parentItem = btnSubmenu.closest(".menu-item-has-submenu") || btnSubmenu.parentElement;
    const contenedorSub = btnSubmenu.nextElementSibling;

    if (parentItem && contenedorSub && contenedorSub.classList.contains("contenedor-submenus")) {
        const estaAbierto = parentItem.classList.contains("open") || contenedorSub.style.display === "flex";

        cerrarTodosLosSubmenus();

        if (!estaAbierto) {
            parentItem.classList.add("open");
            contenedorSub.style.display = "flex";
            btnSubmenu.setAttribute("aria-expanded", "true");
            const flecha = btnSubmenu.querySelector(".flecha-submenu");
            if (flecha) flecha.style.transform = "rotate(180deg)";
        }
    }
}

/**
 * Gestiona el evento de clic en los botones de navegación del Sidebar.
 */
export function manejarNavegacionSidebar(btnNav, callbackCambioPestana = null) {
    if (!btnNav) return;

    const targetId = btnNav.getAttribute("data-target");
    const textoBoton = (btnNav.textContent || "").trim().toLowerCase();

    // Interceptar cierre de PWA antes de cualquier cambio de vista
    if (
        btnNav.id === "btn-cerrar-pwa" ||
        btnNav.classList.contains("btn-cerrar-pwa") ||
        targetId === "cerrar-pwa" ||
        textoBoton === "cerrar"
    ) {
        cerrarVentanaPWA();
        return;
    }

    if (!targetId) return;

    const dashboardContainer = document.querySelector(".dashboard-container");
    const toggleMenuBtn = document.getElementById("toggle-menu-btn");

    if (dashboardContainer && window.innerWidth < 768) {
        dashboardContainer.classList.add("collapsed");
        if (toggleMenuBtn) toggleMenuBtn.setAttribute("aria-expanded", "false");
        cerrarTodosLosSubmenus();
    }

    document.querySelectorAll(".sidebar .nav-btn").forEach((b) => b.classList.remove("active"));
    btnNav.classList.add("active");

    const targetElement = document.getElementById(targetId);

    if (targetElement && targetElement.classList.contains("modal-overlay")) {
        targetElement.classList.add("activo");
    } else if (typeof callbackCambioPestana === "function") {
        callbackCambioPestana(targetId);
    } else if (typeof window.alternarVistaPestaña === "function") {
        window.alternarVistaPestaña(targetId, true);
    }
}

// Exposición global y listeners de ciclo de vida
if (typeof window !== "undefined") {
    window.cerrarTodosLosSubmenus = cerrarTodosLosSubmenus;
    window.renderizarMenuPorModalidad = renderizarMenuPorModalidad;
    window.sincronizarEstadoActivoSidebar = sincronizarEstadoActivoSidebar;
    window.inicializarControlSidebar = inicializarControlSidebar;
    window.manejarClicSubmenu = manejarClicSubmenu;
    window.manejarNavegacionSidebar = manejarNavegacionSidebar;
    window.cerrarVentanaPWA = cerrarVentanaPWA;

    document.addEventListener("modulosCargados", inicializarControlSidebar);
    document.addEventListener("modalidadCambiada", renderizarMenuPorModalidad);
}