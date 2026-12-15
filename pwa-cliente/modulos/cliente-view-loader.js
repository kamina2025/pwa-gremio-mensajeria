/**
 * PROTOCOLO MACONDO SOLAR - HIDRATADOR MODULAR DE VISTAS HTML
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-view-loader.js
 */

import { escaparHTML } from "./cliente-dom-utils.js";

export async function cargarVistasModulares() {
    const secciones = Array.from(document.querySelectorAll("section.app-view[data-template]"));
    if (secciones.length === 0) return;

    await Promise.all(
        secciones.map(async (seccion) => {
            const rutaTemplate = seccion.getAttribute("data-template");
            if (!rutaTemplate || seccion.dataset.hidratada === "1") return;

            try {
                const resp = await fetch(rutaTemplate);
                if (!resp.ok) throw new Error(`HTTP ${resp.status} en ${rutaTemplate}`);
                seccion.innerHTML = await resp.text();
                seccion.dataset.hidratada = "1";
            } catch (err) {
                console.error(`❌ [VIEW_LOADER]: No se pudo cargar ${rutaTemplate}:`, err);
                seccion.innerHTML = `
                    <article class="card-solar">
                        <p class="texto-suave">⚠️ Error cargando el módulo <code>${escaparHTML(rutaTemplate)}</code>. Verifica tu conexión o recarga.</p>
                    </article>`;
            }
        })
    );

    document.dispatchEvent(
        new CustomEvent("macondo:vistas-cargadas", { detail: { total: secciones.length } })
    );
    console.log(`🧩 [VIEW_LOADER]: ${secciones.length} vistas modulares hidratadas en el DOM.`);
}