/**
 * PROTOCOLO MACONDO - CONTROLADOR DE UI, ZONIFICACIÓN Y ACTAS UNIFICADAS
 * Ubicación: pwa-mensajero/modulos/planilla/planillas-ui.js
 */

import { IndexedStore } from '../db/indexed-store.js';
import { exportarYRespaldarPlanillaPDF } from './planillas-pdf-sync.js';
import {
  TIPOS_CONTRATO,
  detectarTipoContrato,
  obtenerEtiquetaTipoContrato,
  construirActaSegunTipo,
  formatearActaTextoResumen,
  difundirYGuardarActa,
  obtenerActasLocales,
  compartirPlanillaWhatsApp,
  exportarPlanillaJSON,
  escaparHTML
} from './planillas-export.js';
import { PALETA_ZONAS, obtenerZonaPorCoordenadas } from '../mapa/zonificacion/mensajero-zonificacion.js';
import { estandarizarZonaCanonica, obtenerZonaParadaCanonica } from '../mapa/zonificacion/estandar-zonas.js';
import { obtenerParadasGuardadas } from '../mensajero-persistencia.js';

const dbStore = new IndexedStore();

export { construirActaSegunTipo, difundirYGuardarActa, formatearActaTextoResumen };

export function estandarizarClaveZona(raw) {
  if (!raw) return "GENERAL";
  return estandarizarZonaCanonica(raw);
}

export function extraerClaveZonaParada(item) {
  if (!item) return "GENERAL";
  let keyResult = obtenerZonaParadaCanonica(item);

  if ((!keyResult || keyResult === "GENERAL") && item.lat && item.lng) {
    const zonaGeo = obtenerZonaPorCoordenadas(item.lat, item.lng);
    if (zonaGeo?.properties?.key) keyResult = estandarizarZonaCanonica(zonaGeo.properties.key);
  }
  return keyResult || "GENERAL";
}

async function obtenerParadasRutaSegura() {
  try {
    if (typeof obtenerParadasGuardadas === "function") {
      const paradasPersistidas = await obtenerParadasGuardadas();
      if (Array.isArray(paradasPersistidas) && paradasPersistidas.length > 0) return paradasPersistidas;
    }
    if (dbStore) {
      if (typeof dbStore.obtenerParadasGuardadas === "function") {
        const res = await dbStore.obtenerParadasGuardadas('paradas_rutas');
        if (Array.isArray(res) && res.length > 0) return res;
      } else if (typeof dbStore.obtenerParadas === "function") {
        const res = await dbStore.obtenerParadas('paradas_rutas');
        if (Array.isArray(res) && res.length > 0) return res;
      }
    }
  } catch (e) {
    console.warn("⚠️ [PLANILLAS]: Error consultando IndexedDB. Evaluando fallback en RAM...", e);
  }
  return window.__CACHE_PARADAS_MACONDO__ || window.paradasMemoriaLocal || window.paradasRutaActiva || window.pedidosGlobales || [];
}

/**
 * Visor modal unificado del Acta (Copiar, Descargar JSON, Exportar PDF y Compartir WhatsApp).
 */
export function mostrarModalActaEntrega(acta) {
  if (!acta) return;
  document.getElementById("modal-acta-entrega-macondo")?.remove();

  const resumenTexto = formatearActaTextoResumen(acta);
  const modal = document.createElement("div");
  modal.id = "modal-acta-entrega-macondo";
  modal.style.cssText =
    "position:fixed;inset:0;z-index:100120;background:rgba(4,6,12,0.92);" +
    "display:flex;align-items:center;justify-content:center;padding:14px;";

  modal.innerHTML = `
    <div style="width:min(96vw,540px);max-height:92vh;overflow:auto;background:#0d1117;border:1.5px solid #00ff66;border-radius:12px;padding:16px;color:#e6edf3;font-family:monospace;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="color:#00ff66;font-size:0.92rem;">📄 ${escaparHTML(acta.tituloTipo || obtenerEtiquetaTipoContrato(acta.tipoContrato))}</strong>
        <button type="button" id="btn-cerrar-acta-modal" style="background:none;border:1px solid #ff3366;color:#ff3366;border-radius:6px;padding:4px 10px;cursor:pointer;">✕</button>
      </div>
      <pre style="white-space:pre-wrap;word-break:break-word;background:#05080d;border:1px solid #30363d;border-radius:8px;padding:12px;font-size:0.74rem;line-height:1.45;color:#d6f5e3;margin:0 0 12px 0;">${escaparHTML(resumenTexto)}</pre>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button type="button" id="btn-acta-pdf" style="background:#00e5ff;border:none;color:#05070f;border-radius:8px;padding:10px;font-weight:bold;cursor:pointer;">📄 Descargar PDF</button>
        <button type="button" id="btn-acta-wa" style="background:#25D366;border:none;color:#000;border-radius:8px;padding:10px;font-weight:bold;cursor:pointer;">📲 WhatsApp</button>
        <button type="button" id="btn-acta-copiar" style="background:transparent;border:1px solid #00e5ff;color:#00e5ff;border-radius:8px;padding:10px;font-weight:bold;cursor:pointer;">📋 Copiar</button>
        <button type="button" id="btn-acta-json" style="background:transparent;border:1px solid #00ff66;color:#00ff66;border-radius:8px;padding:10px;font-weight:bold;cursor:pointer;">⬇️ JSON</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  modal.querySelector("#btn-cerrar-acta-modal").onclick = () => modal.remove();
  modal.querySelector("#btn-acta-pdf").onclick = () => exportarYRespaldarPlanillaPDF(acta.folio || acta.id, acta);
  modal.querySelector("#btn-acta-wa").onclick = () => compartirPlanillaWhatsApp(acta);
  modal.querySelector("#btn-acta-json").onclick = () => exportarPlanillaJSON(acta);
  modal.querySelector("#btn-acta-copiar").onclick = async () => {
    try {
      await navigator.clipboard.writeText(resumenTexto);
      alert("Acta copiada al portapapeles.");
    } catch {
      alert("No se pudo copiar automáticamente.");
    }
  };
}

export function cambiarPestanaPlanillas(tabId) {
  const contenedorPlanillas = document.getElementById('pestana-notificaciones-planillas') || document.body;

  contenedorPlanillas.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });
  contenedorPlanillas.querySelectorAll('.tab-content').forEach(content => {
    content.classList.toggle('active', content.id === tabId);
  });

  if (tabId === 'tab-generar-planilla') renderizarModuloPlanillas();
  else if (tabId === 'tab-planillas-reportadas') cargarPlanillasReportadasUI();
}

export async function renderizarModuloPlanillas(zonaFiltro = null) {
  const contenedor = document.getElementById("contenedor-planillado-zonas");
  if (!contenedor) return;

  const zonaSeleccionadaRaw = zonaFiltro ||
    localStorage.getItem("zona_planillar_activa") ||
    localStorage.getItem("zona_activa_operacion") ||
    localStorage.getItem("zona_activa_planillado");
  const claveDestacada = estandarizarClaveZona(zonaSeleccionadaRaw);

  const paradas = await obtenerParadasRutaSegura();
  if (!paradas || paradas.length === 0) {
    contenedor.innerHTML = `<div class="panel-maquina text-center" style="padding:20px;color:#888;">⚠️ No hay envíos o contratos activos disponibles en la base de datos local.</div>`;
    return;
  }

  const gruposZona = {};
  paradas.forEach((item) => {
    const cKey = extraerClaveZonaParada(item);
    if (!gruposZona[cKey]) gruposZona[cKey] = [];
    gruposZona[cKey].push(item);
  });

  contenedor.innerHTML = "";

  Object.entries(gruposZona).forEach(([cKey, itemsGrupo]) => {
    const metaZona = PALETA_ZONAS[cKey] || PALETA_ZONAS["GENERAL"];
    const esZonaDestacada = claveDestacada && claveDestacada !== "GENERAL" && cKey === claveDestacada;
    const tipoDominante = detectarTipoContrato({ paradas: itemsGrupo, ...itemsGrupo[0] });

    const details = document.createElement("details");
    details.className = "cyber-accordion";
    details.style.cssText = `background:#0d1117; border:1px solid ${metaZona.color}; margin-bottom:12px; border-radius:4px; overflow:hidden;`;
    details.open = esZonaDestacada || !claveDestacada || claveDestacada === "GENERAL";

    const summary = document.createElement("summary");
    summary.className = "cyber-summary";
    summary.style.cssText = `padding:10px 14px; background:#161b22; color:${metaZona.color}; font-weight:bold; cursor:pointer; display:flex; justify-content:space-between; align-items:center;`;
    summary.innerHTML = `
      <span>▼ ${escaparHTML(metaZona.label)} (${itemsGrupo.length} Envíos)</span>
      <span class="badge-zone" style="background:${metaZona.color}22; border:1px solid ${metaZona.color}; color:${metaZona.color}; font-size:0.7rem; padding:2px 8px; border-radius:3px;">${escaparHTML(tipoDominante)}</span>
    `;

    const actionBar = document.createElement("div");
    actionBar.style.cssText = "padding:8px 12px; background:#080b10; border-bottom:1px solid #21262d; display:flex; justify-content:space-between; align-items:center;";
    actionBar.innerHTML = `
      <span style="font-size:0.8rem; color:#aaa;">Total Cuotas: <strong style="color:var(--neon-amber, #ffaa00);">$${calcularTotalCuotas(itemsGrupo)}</strong></span>
      <button class="cyber-btn-sm" style="background:${metaZona.color}; color:#000; font-weight:bold; border:none; padding:6px 14px; cursor:pointer; border-radius:3px; min-height:36px;" onclick="window.confirmarYGenerarPlanillaZona('${escaparHTML(cKey)}')">
        📄 GENERAR ACTA / PLANILLA PDF
      </button>
    `;

    const listContainer = document.createElement("div");
    listContainer.style.cssText = "padding:8px; display:flex; flex-direction:column; gap:6px; background:#05070f;";

    itemsGrupo.forEach((p, idx) => {
      const card = document.createElement("div");
      card.style.cssText = "background:#0c080f; border:1px solid #291f33; padding:8px; font-size:0.8rem; border-radius:3px; display:flex; justify-content:space-between; align-items:center;";
      card.innerHTML = `
        <div>
          <div><strong style="color:${metaZona.color};">[#${idx + 1}] ${escaparHTML(p.ssc || p.contratoId || p.id || 'N/A')}</strong> - ${escaparHTML(p.destinatario || p.cliente || 'Cliente')}</div>
          <div style="color:#aaa; font-size:0.75rem;">📍 ${escaparHTML(p.direccion || p.dir || 'Sin dirección')} | Tel: ${escaparHTML(p.telefono || p.tel || 'N/A')}</div>
        </div>
        <div style="color:var(--neon-amber, #ffaa00); font-weight:bold; font-size:0.8rem;">${escaparHTML(p.cuotaModeradora || p.cuota || '$0')}</div>
      `;
      listContainer.appendChild(card);
    });

    details.appendChild(summary);
    details.appendChild(actionBar);
    details.appendChild(listContainer);
    contenedor.appendChild(details);
  });
}

function calcularTotalCuotas(items) {
  return items.reduce((acc, curr) => {
    const montoRaw = curr.cuotaModeradora || curr.cuota || '0';
    return acc + (parseInt(String(montoRaw).replace(/[^0-9]/g, ''), 10) || 0);
  }, 0);
}

export function abrirModalOpcionesImpresion(idPlanilla, planillaDirecta = null) {
  document.getElementById("modal-opciones-pdf")?.remove();

  const modalHTML = `
    <div id="modal-opciones-pdf" style="position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(5,7,15,0.85);backdrop-filter:blur(5px);z-index:99999;display:flex;align-items:center;justify-content:center;font-family:'Fira Code',monospace;">
      <div style="background:#0d1117;border:2px solid #00e5ff;box-shadow:0 0 20px rgba(0,229,255,0.3);border-radius:8px;width:90%;max-width:420px;padding:20px;color:#e6edf3;">
        <h3 style="color:#00e5ff;margin-top:0;font-size:1rem;border-bottom:1px solid #30363d;padding-bottom:8px;">⚙️ CONFIGURACIÓN DE IMPRESIÓN PDF</h3>
        <form id="form-opciones-pdf" style="display:flex;flex-direction:column;gap:12px;margin-top:15px;">
          <div>
            <label style="font-size:0.8rem;color:#ffb300;display:block;margin-bottom:4px;">📐 MÁRGENES DE PÁGINA (A4):</label>
            <select id="pdf-opcion-margen" style="width:100%;background:#161b22;border:1px solid #30363d;color:#fff;padding:8px;border-radius:4px;font-size:0.85rem;">
              <option value="10" selected>Normal (10 mm)</option>
              <option value="5">Estrecho (5 mm)</option>
              <option value="15">Amplio (15 mm)</option>
            </select>
          </div>
          <div>
            <label style="font-size:0.8rem;color:#ffb300;display:block;margin-bottom:4px;">↕️ DENSIDAD / ESPACIADO DE TABLA:</label>
            <select id="pdf-opcion-padding" style="width:100%;background:#161b22;border:1px solid #30363d;color:#fff;padding:8px;border-radius:4px;font-size:0.85rem;">
              <option value="6" selected>Estándar (6px)</option>
              <option value="4">Compacto (4px)</option>
              <option value="8">Amplio (8px)</option>
            </select>
          </div>
          <div>
            <label style="font-size:0.8rem;color:#ffb300;display:block;margin-bottom:4px;">📄 MODALIDAD DE PAGINACIÓN:</label>
            <select id="pdf-opcion-paginacion" style="width:100%;background:#161b22;border:1px solid #30363d;color:#fff;padding:8px;border-radius:4px;font-size:0.85rem;">
              <option value="auto" selected>Multipágina Auto (Multi-hoja A4)</option>
              <option value="forzar">Ajustar a 1 Sola Hoja (Compactar)</option>
            </select>
          </div>
          <div style="display:flex;gap:10px;margin-top:15px;">
            <button type="button" id="btn-cancelar-pdf-opciones" style="flex:1;background:#21262d;border:1px solid #30363d;color:#c9d1d9;padding:10px;border-radius:4px;font-weight:bold;cursor:pointer;">CANCELAR</button>
            <button type="submit" style="flex:1;background:#00e5ff;border:none;color:#05070f;padding:10px;border-radius:4px;font-weight:bold;cursor:pointer;">DESCARGAR PDF</button>
          </div>
        </form>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", modalHTML);
  const modalElem = document.getElementById("modal-opciones-pdf");
  document.getElementById("btn-cancelar-pdf-opciones").onclick = () => modalElem.remove();
  document.getElementById("form-opciones-pdf").onsubmit = (e) => {
    e.preventDefault();
    const margenMm = parseInt(document.getElementById("pdf-opcion-margen").value, 10);
    const paddingCeldaPx = parseInt(document.getElementById("pdf-opcion-padding").value, 10);
    const forzarUnaPagina = document.getElementById("pdf-opcion-paginacion").value === "forzar";
    modalElem.remove();
    exportarYRespaldarPlanillaPDF(idPlanilla, planillaDirecta, { margenMm, paddingCeldaPx, forzarUnaPagina });
  };
}

window.confirmarYGenerarPlanillaZona = async function (zonaInput) {
  const claveObjetivo = estandarizarClaveZona(zonaInput);
  const metaZona = PALETA_ZONAS[claveObjetivo] || PALETA_ZONAS["GENERAL"];

  const paradas = await obtenerParadasRutaSegura();
  const paradasZona = paradas.filter(p => extraerClaveZonaParada(p) === claveObjetivo);
  if (paradasZona.length === 0) {
    alert("⚠️ No hay envíos asignados a esta zona.");
    return;
  }

  const idPlanilla = String(Date.now());
  const sccCadena = paradasZona.map(p => String(p.ssc || p.contratoId || p.id).trim()).join(', ');
  const tipoContrato = paradasZona.length > 1 ? TIPOS_CONTRATO.RUTA_BODEGA : detectarTipoContrato(paradasZona[0]);

  const nuevaPlanilla = construirActaSegunTipo({
    planilla: {
      id: idPlanilla,
      scc: sccCadena,
      tipoContrato,
      fecha: new Date().toLocaleDateString('es-CO'),
      creadoEn: new Date().toISOString(),
      estadoScc: 'En Tramite',
      zona: metaZona.label,
      zonaKey: claveObjetivo,
      paradas: paradasZona,
      nombreMensajero: localStorage.getItem("nombreMensajero") || 'Asignado',
      placaMensajero: localStorage.getItem("placaMensajero") || 'IPX30F',
      updated_at: new Date().toISOString()
    }
  });

  try {
    if (dbStore && typeof dbStore.actualizarParada === "function") {
      await dbStore.actualizarParada(nuevaPlanilla, 'planillas');
    } else if (dbStore && typeof dbStore.guardarItem === "function") {
      await dbStore.guardarItem('planillas', nuevaPlanilla);
    }
    abrirModalOpcionesImpresion(idPlanilla, nuevaPlanilla);
  } catch (err) {
    console.error("❌ Error guardando y generando planilla/acta:", err);
    alert("❌ Error procesando el documento de la zona.");
  }
};

export async function cargarPlanillasReportadasUI() {
  const tbody = document.getElementById('tabla-planillas-reportadas-body');
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="4" class="text-center" style="color:#00e5ff;padding:15px;">🔍 Escaneando planillas y actas locales...</td></tr>';

  try {
    let planillas = [];
    if (dbStore) {
      if (typeof dbStore.obtenerParadas === "function") planillas = await dbStore.obtenerParadas('planillas');
      else if (typeof dbStore.obtenerColeccion === "function") planillas = await dbStore.obtenerColeccion('planillas');
      else if (typeof dbStore.obtenerParadasGuardadas === "function") planillas = await dbStore.obtenerParadasGuardadas('planillas');
    }

    const actasLocales = obtenerActasLocales();
    const registros = [...actasLocales, ...(Array.isArray(planillas) ? planillas : [])];
    const unicos = [];
    const vistos = new Set();
    for (const r of registros) {
      const k = String(r.folio || r.id || r.contratoId || "");
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      unicos.push(r);
    }

    if (unicos.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center" style="color:#8b949e;padding:15px;">No hay actas ni planillas guardadas.</td></tr>';
      return;
    }

    window.__CACHE_ACTAS_Y_PLANILLAS__ = unicos;

    tbody.innerHTML = unicos.map((p, idx) => {
      const idMostrar = p.folio || p.scc || p.contratoId || p.id || 'N/A';
      const tipo = p.tipoContrato || detectarTipoContrato(p);
      const estado = String(p.estadoFinal || p.estadoScc || 'GENERADO').toUpperCase();
      const esOk = estado === 'ENTREGADO' || estado === 'FINALIZADO';
      const color = esOk ? '#39ff14' : '#ffaa00';

      return `
        <tr id="planilla-card-${escaparHTML(p.id || idx)}" style="border-bottom:1px solid #21262d;">
          <td style="padding:10px;">
            <strong style="color:#00e5ff;">${escaparHTML(idMostrar)}</strong>
            <div style="font-size:0.7rem;color:#8b949e;">${escaparHTML(tipo)}</div>
          </td>
          <td style="padding:10px;color:#c9d1d9;">${escaparHTML(p.fecha || new Date(p.generadaEn || Date.now()).toLocaleDateString('es-CO'))}</td>
          <td style="padding:10px;">
            <span class="badge" style="padding:4px 8px;border-radius:4px;font-weight:bold;font-size:0.72rem;background:${color}22;color:${color};border:1px solid ${color};">${escaparHTML(estado)}</span>
          </td>
          <td style="padding:10px;display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" style="background:#00e5ff;color:#05070f;border:none;padding:5px 10px;font-weight:bold;border-radius:4px;cursor:pointer;" onclick="window.verActaRegistroUI(${idx})">👁️</button>
            <button type="button" style="background:#21262d;color:#00e5ff;border:1px solid #00e5ff;padding:5px 10px;font-weight:bold;border-radius:4px;cursor:pointer;" onclick="window.exportarPlanillaEvent('${escaparHTML(p.folio || p.id)}')">PDF</button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error("❌ [PLANILLAS]: Error cargando registros locales:", err);
    tbody.innerHTML = '<tr><td colspan="4" class="text-center" style="color:#ff3366;padding:15px;">Error al cargar actas/planillas locales.</td></tr>';
  }
}

if (typeof window !== "undefined") {
  window.cambiarPestanaPlanillas = cambiarPestanaPlanillas;
  window.cargarPlanillasReportadasUI = cargarPlanillasReportadasUI;
  window.renderizarModuloPlanillas = renderizarModuloPlanillas;
  window.abrirModalOpcionesImpresion = abrirModalOpcionesImpresion;
  window.mostrarModalActaEntrega = mostrarModalActaEntrega;
  window.verActaRegistroUI = (idx) => {
    const item = window.__CACHE_ACTAS_Y_PLANILLAS__?.[idx];
    if (item) mostrarModalActaEntrega(item);
  };
  window.exportarPlanillaEvent = function (id) {
    const encontrado = (window.__CACHE_ACTAS_Y_PLANILLAS__ || []).find(r => String(r.folio || r.id) === String(id));
    abrirModalOpcionesImpresion(id, encontrado || null);
  };
}