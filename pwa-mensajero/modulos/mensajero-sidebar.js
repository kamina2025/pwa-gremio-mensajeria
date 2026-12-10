/**
 * PROTOCOLO MACONDO - GESTOR ADAPTATIVO DE SIDEBAR Y MENÚS POR MODALIDAD
 * Ubicación: pwa-mensajero/modulos/mensajero-sidebar.js
 * Arquitectura: ES6 Module + Vanilla DOM Manipulation + Modalidad Reactiva
 */

console.log("🟢 [SIDEBAR_MODULO]: Cargando gestor adaptativo de sidebar y subménús.");

// Estructura de Navegación por Modalidad Operativa
const CONFIG_NAVEGACION_MODALIDADES = {
    mensajero: [
        { id: "pestana-ruta-activa", icono: "fa-route", titulo: "Ruta Activa" },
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
        { id: "pestana-monedero-saldo", icono: "fa-wallet", titulo: "Monedero" },
        { id: "pestana-notificaciones-planillas", icono: "fa-file-contract", titulo: "Planillas" },
        { id: "pestana-perfil-conductor", icono: "fa-id-card", titulo: "Perfil" }
    ],

    restaurante: [
        { 
            id: "menu-rest-pedidos", 
            icono: "fa-utensils", 
            titulo: "Pedidos", 
            submenus: [
                { id: "pestana-rest-entrantes", titulo: "Entrantes" },
                { id: "pestana-rest-transito", titulo: "En Tránsito" },
                { id: "pestana-rest-finalizados", titulo: "Finalizados" }
            ] 
        },
        { 
            id: "menu-rest-reportes", 
            icono: "fa-chart-line", 
            titulo: "Reportes", 
            submenus: [
                { id: "pestana-rep-pedidos", titulo: "Reporte Pedidos" },
                { id: "pestana-rep-clientes", titulo: "Reporte Clientes" },
                { id: "pestana-rep-gremio", titulo: "Reporte Gremio" }
            ] 
        },
        { id: "pestana-rest-resenas", icono: "fa-star", titulo: "Reseñas" }
    ],

    cliente: [
        { id: "pestana-cliente-pedido", icono: "fa-cart-shopping", titulo: "Pedido" },
        { id: "pestana-monedero-saldo", icono: "fa-wallet", titulo: "Saldo" }
    ],

    bodega: [
        { id: "pestana-bodega-ingesta", icono: "fa-boxes-packing", titulo: "Ingesta" },
        { id: "pestana-bodega-monitoreo", icono: "fa-desktop", titulo: "Monitoreo" },
        { id: "pestana-bodega-billetera", icono: "fa-vault", titulo: "Billetera" }
    ]
};

/**
 * Cierra todos los subménús desplegados actualmente en el sidebar.
 */
export function cerrarTodosLosSubmenus() {
    console.log("🧹 [SIDEBAR]: Cerrando todos los subménús desplegados.");
    const submenusAbiertos = document.querySelectorAll(".menu-item-has-submenu.open, .contenedor-submenus");
    submenusAbiertos.forEach((item) => {
        item.classList.remove("open");
        if (item.classList.contains("contenedor-submenus")) {
            item.style.display = "none";
        }
    });

    const flechas = document.querySelectorAll(".flecha-submenu");
    flechas.forEach((flecha) => {
        flecha.style.transform = "rotate(0deg)";
    });
}

/**
 * Renderiza o refresca en caliente el Sidebar según la modalidad activa
 */
export function renderizarMenuPorModalidad() {
    const modoActivo = localStorage.getItem("modalidad_activa") || "mensajero";
    console.log(`🎨 [SIDEBAR]: Re-renderizando menú adaptativo para -> [${modoActivo.toUpperCase()}]`);

    const navContainer = document.getElementById("sidebar-nav-dinamico");
    const badgeModalidad = document.getElementById("badge-modalidad-activa");

    if (badgeModalidad) {
        badgeModalidad.textContent = `[${modoActivo.toUpperCase()}]`;
    }

    if (!navContainer) {
        console.warn("⚠️ [SIDEBAR]: El contenedor '#sidebar-nav-dinamico' aún no está inyectado en el DOM.");
        return;
    }

    const items = CONFIG_NAVEGACION_MODALIDADES[modoActivo] || CONFIG_NAVEGACION_MODALIDADES.mensajero;
    let htmlGenerado = "";

    items.forEach((item) => {
        if (item.submenus) {
            htmlGenerado += `
                <div class="menu-item-has-submenu grupo-submenu">
                    <button class="nav-btn btn-submenu-toggle" type="button" style="display:flex; align-items:center; justify-content:space-between; width:100%;">
                        <span><i class="fa-solid ${item.icono}"></i> ${item.titulo}</span>
                        <i class="fa-solid fa-chevron-down flecha-submenu" style="transition: transform 0.2s ease;"></i>
                    </button>
                    <div class="contenedor-submenus" style="display:none; padding-left: 15px; flex-direction:column; gap:3px;">
                        ${item.submenus.map(sub => `
                            <button class="nav-btn subnav-btn" type="button" data-target="${sub.id}" onclick="window.navegarA('${sub.id}')">
                                <span>- ${sub.titulo}</span>
                            </button>
                        `).join('')}
                    </div>
                </div>
            `;
        } else {
            htmlGenerado += `
                <button class="nav-btn" type="button" data-target="${item.id}" onclick="window.navegarA('${item.id}')">
                    <i class="fa-solid ${item.icono}"></i>
                    <span>${item.titulo}</span>
                </button>
            `;
        }
    });

    navContainer.innerHTML = htmlGenerado;
    console.log(`✅ [SIDEBAR]: Menú inyectado exitosamente para modalidad [${modoActivo.toUpperCase()}].`);
}
/**
 * Inicializa los eventos de colapso y alternancia del sidebar principal
 */
export function inicializarControlSidebar() {
    console.log("⚙️ [SIDEBAR]: Inicializando controles globales de la barra lateral.");
    
    // Renderizado reactivo inicial
    renderizarMenuPorModalidad();

    const dashboard = document.querySelector(".dashboard-container");
    const toggleMenuBtn = document.getElementById("toggle-menu-btn");

    if (toggleMenuBtn && dashboard) {
        toggleMenuBtn.onclick = (e) => {
            e.stopPropagation();
            const estaColapsando = !dashboard.classList.contains("collapsed");
            dashboard.classList.toggle("collapsed");

            if (estaColapsando) {
                cerrarTodosLosSubmenus();
            }

            console.log(`🔘 [SIDEBAR]: Estado 'collapsed' alternado a: ${estaColapsando}`);
            
            // Disparar evento para re-dimensionar mapa si está activo
            window.dispatchEvent(new CustomEvent("sidebarStateChange", { detail: { collapsed: estaColapsando } }));
        };
    }
}

/**
 * Alterna la visibilidad de submenús tipo acordeón
 */
export function manejarClicSubmenu(btnSubmenu, event = null) {
    if (event) {
        event.stopPropagation();
    }

    const parentItem = btnSubmenu.closest(".menu-item-has-submenu") || btnSubmenu.parentElement;
    const contenedorSub = btnSubmenu.nextElementSibling;

    if (parentItem && contenedorSub && contenedorSub.classList.contains("contenedor-submenus")) {
        const estaAbierto = parentItem.classList.contains("open") || contenedorSub.style.display === "flex";

        // Cerrar otros subménús abiertos
        cerrarTodosLosSubmenus();

        if (!estaAbierto) {
            parentItem.classList.add("open");
            contenedorSub.style.display = "flex";
            const flecha = btnSubmenu.querySelector(".flecha-submenu");
            if (flecha) flecha.style.transform = "rotate(180deg)";
            console.log("📂 [SIDEBAR]: Submenú desplegado.");
        }
    }
}

/**
 * Gestiona el evento de clic en los botones de navegación del Sidebar
 */
export function manejarNavegacionSidebar(btnNav, callbackCambioPestana = null) {
    const targetId = btnNav.getAttribute("data-target");
    if (!targetId) return;

    console.log(`📍 [SIDEBAR_NAV]: Seleccionada vista objetivo -> ${targetId}`);

    // Colapsar el sidebar y cerrar subménús en pantallas pequeñas (<768px) al navegar
    const dashboardContainer = document.querySelector(".dashboard-container");
    if (dashboardContainer && window.innerWidth < 768) {
        dashboardContainer.classList.add("collapsed");
        cerrarTodosLosSubmenus();
    }

    // Actualizar clase activa en botones del sidebar
    document.querySelectorAll(".sidebar .nav-btn").forEach((b) => b.classList.remove("active"));
    btnNav.classList.add("active");

    const targetElement = document.getElementById(targetId);
    
    if (targetElement && targetElement.classList.contains("modal-overlay")) {
        targetElement.classList.add("activo");
    } else {
        if (typeof callbackCambioPestana === "function") {
            callbackCambioPestana(targetId);
        } else if (typeof window.alternarVistaPestaña === "function") {
            window.alternarVistaPestaña(targetId, true);
        }
    }
}

// Exposición global
window.cerrarTodosLosSubmenus = cerrarTodosLosSubmenus;
window.renderizarMenuPorModalidad = renderizarMenuPorModalidad;
window.inicializarControlSidebar = inicializarControlSidebar;
window.manejarClicSubmenu = manejarClicSubmenu;
window.manejarNavegacionSidebar = manejarNavegacionSidebar;