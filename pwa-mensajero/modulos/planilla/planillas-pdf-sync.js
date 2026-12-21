/**
 * PROTOCOLO MACONDO - GENERADOR Y SINCRONIZADOR DE ACTAS Y PLANILLAS EN PDF
 * Ubicación: pwa-mensajero/modulos/planilla/planillas-pdf-sync.js
 * Soporta plantillas diferenciadas: RUTA_BODEGA | PEDIDO_EXPRES | SHOPPER | DOMICILIO
 */

import { IndexedStore } from "../db/indexed-store.js";
import { obtenerRutaZonificada, obtenerParadasGuardadas } from "../mensajero-persistencia.js";
import {
  TIPOS_CONTRATO,
  detectarTipoContrato,
  obtenerEtiquetaTipoContrato,
  obtenerActasLocales,
  escaparHTML,
  formatearFechaHora
} from "./planillas-export.js";

const dbStore = new IndexedStore();

async function obtenerColeccionSegura(nombreAlmacen) {
  try {
    if (nombreAlmacen === "paradas_rutas" && typeof obtenerParadasGuardadas === "function") {
      const res = await obtenerParadasGuardadas();
      if (Array.isArray(res) && res.length > 0) return res;
    }

    if (dbStore) {
      if (typeof dbStore.obtenerParadasGuardadas === "function") {
        const res = await dbStore.obtenerParadasGuardadas(nombreAlmacen);
        if (Array.isArray(res) && res.length > 0) return res;
      } else if (typeof dbStore.obtenerColeccion === "function") {
        const res = await dbStore.obtenerColeccion(nombreAlmacen);
        if (Array.isArray(res) && res.length > 0) return res;
      } else if (typeof dbStore.obtenerParadas === "function") {
        const res = await dbStore.obtenerParadas(nombreAlmacen);
        if (Array.isArray(res) && res.length > 0) return res;
      }
    }
  } catch (e) {
    console.warn(`⚠️ [PDF_SYNC]: Error leyendo almacén '${nombreAlmacen}' en IndexedDB:`, e);
  }

  if (nombreAlmacen === "planillas") {
    return window.__CACHE_PLANILLAS_MACONDO__ || window.planillasMemoriaLocal || [];
  }
  return (
    window.__CACHE_PARADAS_MACONDO__ ||
    window.paradasMemoriaLocal ||
    window.paradasRutaActiva ||
    window.pedidosGlobales ||
    []
  );
}

async function asegurarDependenciasPDF() {
  const cargarScriptUnico = (url, id) =>
    new Promise((resolve, reject) => {
      const existente = document.getElementById(id);
      if (existente) {
        if (existente.dataset.cargado === "1") return resolve();
        existente.addEventListener("load", resolve, { once: true });
        existente.addEventListener("error", () => reject(new Error(`Error cargando ${url}`)), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.id = id;
      script.src = url;
      script.onload = () => {
        script.dataset.cargado = "1";
        resolve();
      };
      script.onerror = () => reject(new Error(`No se pudo cargar la librería desde ${url}`));
      document.head.appendChild(script);
    });

  try {
    if (typeof window.html2canvas === "undefined") {
      await cargarScriptUnico(
        "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
        "cdn-html2canvas-macondo"
      );
    }
    if (typeof window.jspdf === "undefined" && typeof window.jsPDF === "undefined") {
      await cargarScriptUnico(
        "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
        "cdn-jspdf-macondo"
      );
    }
  } catch (err) {
    console.warn("⚠️ [PDF_SYNC]: Fallo en descarga de CDN de PDF. Se recurrirá a impresión nativa.", err);
  }
}

async function precargarRecursosLienzo(contenedor) {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const imagenes = Array.from(contenedor.querySelectorAll("img"));
  await Promise.all(
    imagenes.map((img) => {
      if (img.complete && img.naturalHeight !== 0) return Promise.resolve();
      return new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
        if (typeof img.decode === "function") img.decode().then(resolve).catch(resolve);
      });
    })
  );
}

function construirHtmlChecklistShopper(checklistShopper) {
  if (!checklistShopper || !Array.isArray(checklistShopper.tareas) || checklistShopper.tareas.length === 0) {
    return "";
  }

  const filas = checklistShopper.tareas
    .map((t) => {
      const estado = String(t.estadoItem || "PENDIENTE").toUpperCase();
      const colorEstado =
        estado === "COMPLETADO" ? "#2e7d32" : estado === "NOVEDAD" ? "#c62828" : "#f57c00";
      const detalleNov =
        estado === "NOVEDAD"
          ? [t.motivoNovedad || "SIN_STOCK", t.notaNovedad || ""].filter(Boolean).join(": ")
          : "—";

      return `
        <tr class="fila-parada-pdf">
          <td style="padding:5px;border:1px solid #ddd;text-align:center;">#${escaparHTML(t.orden)}</td>
          <td style="padding:5px;border:1px solid #ddd;">${escaparHTML(t.descripcion)}</td>
          <td style="padding:5px;border:1px solid #ddd;text-align:center;font-weight:bold;color:${colorEstado};">${escaparHTML(estado)}</td>
          <td style="padding:5px;border:1px solid #ddd;font-size:0.72rem;color:#444;">${escaparHTML(detalleNov)}</td>
        </tr>
      `;
    })
    .join("");

  return `
    <section style="margin-bottom:12px;">
      <div style="font-size:0.78rem;font-weight:bold;margin-bottom:4px;">
        🛒 Checklist Shopper (${escaparHTML(checklistShopper.completados)}/${escaparHTML(checklistShopper.total)} completos${checklistShopper.conNovedad > 0 ? ` · ${escaparHTML(checklistShopper.conNovedad)} novedad` : ""}${checklistShopper.pendientes > 0 ? ` · ${escaparHTML(checklistShopper.pendientes)} pendiente` : ""})
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:0.76rem;">
        <thead>
          <tr style="background:#e9ecef;">
            <th style="padding:5px;border:1px solid #dee2e6;width:8%;text-align:center;">#</th>
            <th style="padding:5px;border:1px solid #dee2e6;width:42%;text-align:left;">Artículo / Tarea</th>
            <th style="padding:5px;border:1px solid #dee2e6;width:18%;text-align:center;">Estado</th>
            <th style="padding:5px;border:1px solid #dee2e6;width:32%;text-align:left;">Observación / Novedad</th>
          </tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
    </section>
  `;
}

function construirHtmlActaIndividual(acta) {
  const titulo = escaparHTML(acta.tituloTipo || obtenerEtiquetaTipoContrato(acta.tipoContrato));
  const rec = acta.evidencias?.recogidaOrigen || null;
  const ent = acta.evidencias?.entregaDestino || null;
  const novs = Array.isArray(acta.novedades) ? acta.novedades : [];
  const chat = Array.isArray(acta.chatBitacora) ? acta.chatBitacora : [];
  const dur = acta.lineaTiempo?.duracionTotalMin != null ? `${acta.lineaTiempo.duracionTotalMin} min` : "N/D";
  const bloqueShopper = construirHtmlChecklistShopper(acta.checklistShopper);

  const bloqueNovedades =
    novs.length > 0
      ? novs
          .map((n, i) => {
            const detallesExtra = [
              n.nuevoTotal != null ? `Total: $${n.nuevoTotal.toLocaleString("es-CO")} COP` : "",
              n.nuevoHonorario != null ? `Honorario: $${n.nuevoHonorario.toLocaleString("es-CO")} COP` : "",
              n.distanciaKm ? `Distancia: ${n.distanciaKm} km` : "",
              n.aprobadoPor ? `Aprobó: ${n.aprobadoPor}` : "",
              n.firma ? `Estado/Firma: ${n.firma}` : ""
            ]
              .filter(Boolean)
              .join(" · ");

            return `
        <tr class="fila-parada-pdf">
          <td style="padding:6px;border:1px solid #ddd;vertical-align:top;">#${i + 1} · ${escaparHTML(n.tipo)}</td>
          <td style="padding:6px;border:1px solid #ddd;vertical-align:top;">
            <div>${escaparHTML(n.motivo)}</div>
            ${detallesExtra ? `<div style="font-size:0.7rem;color:#444;margin-top:2px;">${escaparHTML(detallesExtra)}</div>` : ""}
          </td>
          <td style="padding:6px;border:1px solid #ddd;vertical-align:top;">${escaparHTML(formatearFechaHora(n.fecha))}</td>
        </tr>
      `;
          })
          .join("")
      : `<tr><td colspan="3" style="padding:8px;border:1px solid #ddd;color:#555;text-align:center;">Sin novedades ni incidentes registrados.</td></tr>`;

  const bloqueChat =
    chat.length > 0
      ? chat
          .map(
            (m) => `
        <tr class="fila-parada-pdf">
          <td style="padding:5px;border:1px solid #ddd;white-space:nowrap;">${escaparHTML(formatearFechaHora(m.ts))}</td>
          <td style="padding:5px;border:1px solid #ddd;">${escaparHTML(m.rol || "CLIENTE")}${m.subClave ? ` · ${escaparHTML(m.subClave)}` : ""}</td>
          <td style="padding:5px;border:1px solid #ddd;word-break:break-word;">
            ${escaparHTML(m.texto || "")}
            ${m.evidenciaSha256 ? `<div style="font-size:0.68rem;color:#666;">SHA-256: ${escaparHTML(String(m.evidenciaSha256).slice(0, 18))}...</div>` : ""}
          </td>
        </tr>
      `
          )
          .join("")
      : `<tr><td colspan="3" style="padding:8px;border:1px solid #ddd;color:#555;text-align:center;">Sin mensajes registrados en el chat P2P local.</td></tr>`;

  return `
    <div style="background:#ffffff;color:#000000;">
      <header style="border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;">
        <div>
          <h2 style="margin:0;font-size:1.15rem;font-weight:bold;">${titulo}</h2>
          <p style="margin:2px 0 0 0;font-size:0.78rem;color:#555;">PROTOCOLO MACONDO · REGISTRO TRAZABLE DE EXTREMO A EXTREMO</p>
        </div>
        <div style="text-align:right;">
          <div style="font-size:0.86rem;font-weight:bold;">${escaparHTML(acta.folio || acta.id || "N/A")}</div>
          <div style="font-size:0.72rem;color:#666;">Contrato: ${escaparHTML(acta.contratoId || acta.id || "N/A")}</div>
        </div>
      </header>

      <section style="background:#f8f9fa;padding:10px;border:1px solid #dee2e6;border-radius:4px;margin-bottom:12px;font-size:0.8rem;line-height:1.5;">
        <div><strong>Remitente:</strong> ${escaparHTML(acta.participantes?.remitente?.nombre || "N/D")} (${escaparHTML(acta.participantes?.remitente?.codigoMcn || "N/D")})</div>
        <div><strong>Destinatario:</strong> ${escaparHTML(acta.participantes?.destinatario?.nombre || "N/D")} (${escaparHTML(acta.participantes?.destinatario?.codigoMcn || "N/D")})</div>
        <div><strong>Mensajero:</strong> ${escaparHTML(acta.participantes?.mensajero?.nombre || "N/D")} (${escaparHTML(acta.participantes?.mensajero?.codigoMcn || "N/D")})</div>
      </section>

      <section style="display:flex;justify-content:space-between;gap:8px;margin-bottom:12px;font-size:0.78rem;">
        <div style="flex:1;padding:8px;border:1px solid #ddd;border-radius:4px;"><strong>Recogida:</strong><br>${escaparHTML(formatearFechaHora(acta.lineaTiempo?.recogidaOrigen))}</div>
        <div style="flex:1;padding:8px;border:1px solid #ddd;border-radius:4px;"><strong>Entrega:</strong><br>${escaparHTML(formatearFechaHora(acta.lineaTiempo?.entregaDestino))}</div>
        <div style="flex:1;padding:8px;border:1px solid #ddd;border-radius:4px;"><strong>Duración:</strong><br>${escaparHTML(dur)}</div>
      </section>

      <section style="padding:8px 10px;border:1px solid #ddd;border-radius:4px;margin-bottom:12px;font-size:0.78rem;line-height:1.45;">
        <div style="font-weight:bold;margin-bottom:4px;">🔐 Firmas y Validación Criptográfica</div>
        <div><strong>Token Validado:</strong> ${escaparHTML(acta.firmas?.tokenValidado || "N/D")}</div>
        <div><strong>Resumen PGP / WoT:</strong> ${escaparHTML(acta.firmas?.resumenPgp || "N/D")}</div>
      </section>

      <section style="padding:8px 10px;border:1px solid #ddd;border-radius:4px;margin-bottom:12px;font-size:0.74rem;line-height:1.45;word-break:break-all;">
        <div style="font-weight:bold;margin-bottom:4px;font-size:0.78rem;">📸 Evidencias Fotográficas (SHA-256 + Magnet P2P)</div>
        <div style="margin-bottom:6px;"><strong>Origen (Recogida):</strong> SHA-256: ${escaparHTML(rec?.sha256 || "No registrada")}<br>${rec?.magnetURI ? `Magnet: ${escaparHTML(rec.magnetURI)}` : ""}</div>
        <div><strong>Destino (Entrega):</strong> SHA-256: ${escaparHTML(ent?.sha256 || "No registrada")}<br>${ent?.magnetURI ? `Magnet: ${escaparHTML(ent.magnetURI)}` : ""}</div>
      </section>

      ${bloqueShopper}

      <table style="width:100%;border-collapse:collapse;font-size:0.78rem;margin-bottom:12px;">
        <thead>
          <tr style="background:#e9ecef;">
            <th style="padding:6px;border:1px solid #dee2e6;text-align:left;width:24%;">Tipo</th>
            <th style="padding:6px;border:1px solid #dee2e6;text-align:left;width:52%;">Detalle de Novedad / Ajuste</th>
            <th style="padding:6px;border:1px solid #dee2e6;text-align:left;width:24%;">Fecha</th>
          </tr>
        </thead>
        <tbody>${bloqueNovedades}</tbody>
      </table>

      <table style="width:100%;border-collapse:collapse;font-size:0.74rem;margin-bottom:12px;">
        <thead>
          <tr style="background:#e9ecef;">
            <th style="padding:5px;border:1px solid #dee2e6;text-align:left;width:26%;">Fecha / Hora</th>
            <th style="padding:5px;border:1px solid #dee2e6;text-align:left;width:22%;">Canal / Rol</th>
            <th style="padding:5px;border:1px solid #dee2e6;text-align:left;width:52%;">Mensaje P2P</th>
          </tr>
        </thead>
        <tbody>${bloqueChat}</tbody>
      </table>

      <footer style="margin-top:14px;border-top:1px dashed #ccc;padding-top:8px;font-size:0.7rem;color:#666;display:flex;justify-content:space-between;">
        <span>Acta Digital Inmutable · PWA Mensajero</span>
        <span>Generado: ${escaparHTML(formatearFechaHora(acta.generadaEn))}</span>
      </footer>
    </div>
  `;
}

function construirHtmlPlanillaRuta(planilla, paradasActualizadasRuta, paradasBase, config) {
  const listaSccs = planilla.scc
    ? planilla.scc
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : paradasBase.map((p, i) => String(p.ssc || p.id || `STOP-${i + 1}`));

  const filasTablaHtml = listaSccs
    .map((codigoScc, index) => {
      const matchRuta = paradasActualizadasRuta.find((p) => String(p.ssc || p.id).trim() === String(codigoScc).trim());
      const matchPlanilla =
        paradasBase.find((p) => String(p.ssc || p.id).trim() === String(codigoScc).trim()) || paradasBase[index] || {};
      const detalle = matchRuta ? { ...matchPlanilla, ...matchRuta } : matchPlanilla;

      const destinatario =
        detalle.destinatario && !String(detalle.destinatario).includes("Cliente ")
          ? detalle.destinatario
          : detalle.nombre || "Cliente General";
      const direccion = detalle.direccion || detalle.dir || "Dirección no especificada";
      const telefono = detalle.telefono || detalle.tel || "N/A";
      const estadoScc = String(detalle.estado || planilla.estadoScc || "PENDIENTE").toUpperCase();
      const fechaHoraFormateada = formatearFechaHora(
        detalle.updated_at || detalle.registroOperaciones?.fechaHora || planilla.creadoEn
      );

      const lat = detalle.lat || detalle.latitud;
      const lng = detalle.lng || detalle.longitud;
      const tieneGps = lat && lng;

      let colorEstado = "#f57c00";
      if (estadoScc === "ENTREGADO" || estadoScc === "FINALIZADO") colorEstado = "#2e7d32";
      if (estadoScc === "NO ENTREGADO" || estadoScc === "DEVUELTO") colorEstado = "#c62828";

      return `
      <tr class="fila-parada-pdf" style="border-bottom: 1px solid #e0e0e0;">
        <td style="padding: ${config.paddingCeldaPx}px; border: 1px solid #ddd; vertical-align: top;">
          <strong>${escaparHTML(codigoScc)}</strong>
          <div style="font-size: 0.72em; color: #666; margin-top: 2px;">Stop #${index + 1}</div>
        </td>
        <td style="padding: ${config.paddingCeldaPx}px; border: 1px solid #ddd; vertical-align: top;">
          <div style="font-weight: bold; color: #111;">${escaparHTML(destinatario)}</div>
          <div style="font-size: 0.83em; color: #333; margin-top: 2px;">📍 ${escaparHTML(direccion)}</div>
          <div style="font-size: 0.78em; color: #555; margin-top: 2px;">📞 Tel: ${escaparHTML(telefono)}</div>
          ${tieneGps ? `<div style="font-size: 0.72em; color: #777; margin-top: 2px;">🌐 GPS: ${parseFloat(lat).toFixed(5)},${parseFloat(lng).toFixed(5)}</div>` : ""}
        </td>
        <td style="padding: ${config.paddingCeldaPx}px; border: 1px solid #ddd; text-align: center; vertical-align: top;">
          <span style="font-weight: bold; color: ${colorEstado}; display: block; text-transform: uppercase;">${escaparHTML(estadoScc)}</span>
          <div style="font-size: 0.75em; color: #555; margin-top: 2px;">🕒 ${escaparHTML(fechaHoraFormateada)}</div>
          ${detalle.causal ? `<div style="font-size: 0.72em; color: #c62828; margin-top: 2px;">Notas: ${escaparHTML(detalle.causal)}</div>` : ""}
        </td>
      </tr>
    `;
    })
    .join("");

  return `
    <div style="background: #ffffff; color: #000000;">
      <header style="border-bottom: 2px solid #000000; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <h2 style="margin: 0; font-size: 1.15rem; font-weight: bold;">${escaparHTML(obtenerEtiquetaTipoContrato(TIPOS_CONTRATO.RUTA_BODEGA))}</h2>
          <p style="margin: 2px 0 0 0; font-size: 0.78rem; color: #555;">REPORTE DE TRAZABILIDAD Y OPERACIONES EN CAMPO (LOCAL-FIRST)</p>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 0.88rem; font-weight: bold;">#PLN-${escaparHTML(planilla.id || Date.now())}</div>
          <div style="font-size: 0.75rem; color: #666;">Exportado: ${new Date().toLocaleDateString("es-CO")}</div>
        </div>
      </header>

      <section style="display: flex; justify-content: space-between; background: #f8f9fa; padding: 8px 12px; border: 1px solid #e0e0e0; border-radius: 4px; margin-bottom: 12px; font-size: 0.82rem;">
        <div><span>MENSAJERO:</span> <strong>${escaparHTML(planilla.nombreMensajero || localStorage.getItem("nombreMensajero") || "Asignado")}</strong></div>
        <div><span>FECHA:</span> <strong>${escaparHTML(planilla.fecha || new Date().toLocaleDateString("es-CO"))}</strong></div>
        <div><span>TOTAL PARADAS:</span> <strong>${listaSccs.length}</strong></div>
      </section>

      <table style="width: 100%; border-collapse: collapse; font-size: 0.82rem; background: #ffffff;">
        <thead>
          <tr style="background: #e9ecef; color: #212529;">
            <th style="width: 22%; padding: 6px; border: 1px solid #dee2e6; text-align: left;">SCC / STOP</th>
            <th style="width: 48%; padding: 6px; border: 1px solid #dee2e6; text-align: left;">DATOS DE ENTREGA & UBICACIÓN</th>
            <th style="width: 30%; padding: 6px; border: 1px solid #dee2e6; text-align: center;">ESTADO & TRAZABILIDAD</th>
          </tr>
        </thead>
        <tbody>${filasTablaHtml}</tbody>
      </table>

      <footer style="margin-top: 16px; border-top: 1px dashed #ccc; padding-top: 8px; font-size: 0.7rem; color: #777; display: flex; justify-content: space-between;">
        <span>Certificado Digital Inmutable PWA Mensajero</span>
        <span>Sincronización Local-First OK</span>
      </footer>
    </div>
  `;
}

export async function exportarYRespaldarPlanillaPDF(idPlanilla, planillaDirecta = null, opcionesImpresion = {}) {
  const config = {
    margenMm: opcionesImpresion.margenMm !== undefined ? opcionesImpresion.margenMm : 10,
    paddingCeldaPx: opcionesImpresion.paddingCeldaPx || 6,
    forzarUnaPagina: opcionesImpresion.forzarUnaPagina || false
  };

  try {
    let registro = planillaDirecta;
    if (!registro) {
      const planillasGuardadas = await obtenerColeccionSegura("planillas");
      registro = planillasGuardadas.find((p) => String(p.id).trim() === String(idPlanilla).trim());
    }
    if (!registro) {
      const actasLocales = obtenerActasLocales();
      registro = actasLocales.find((a) => String(a.folio || a.id || a.contratoId).trim() === String(idPlanilla).trim());
    }

    if (!registro) {
      alert("⚠️ [ERROR]: No se encontraron los datos de la planilla o acta seleccionada.");
      return;
    }

    const tipoContrato = registro.tipoContrato || detectarTipoContrato(registro);
    const paradasActualizadasRuta =
      tipoContrato === TIPOS_CONTRATO.RUTA_BODEGA ? await obtenerColeccionSegura("paradas_rutas") : [];
    let paradasBase = Array.isArray(registro.paradas) ? registro.paradas : [];
    if (
      paradasBase.length === 0 &&
      tipoContrato === TIPOS_CONTRATO.RUTA_BODEGA &&
      typeof obtenerRutaZonificada === "function"
    ) {
      const rutaFallback = await obtenerRutaZonificada();
      paradasBase = Array.isArray(rutaFallback) ? rutaFallback : [];
    }

    let printArea = document.getElementById("pdf-export-container");
    if (!printArea) {
      printArea = document.createElement("div");
      printArea.id = "pdf-export-container";
      document.body.appendChild(printArea);
    }

    printArea.style.cssText = `
      position: absolute; top: -9999px; left: -9999px; width: 794px;
      background-color: #ffffff !important; color: #000000 !important;
      color-scheme: light; visibility: visible; display: block;
      box-sizing: border-box; padding: ${config.margenMm}mm;
      font-family: Arial, Helvetica, sans-serif;
    `;

    printArea.innerHTML =
      tipoContrato === TIPOS_CONTRATO.RUTA_BODEGA && paradasBase.length > 1
        ? construirHtmlPlanillaRuta(registro, paradasActualizadasRuta, paradasBase, config)
        : construirHtmlActaIndividual(registro);

    await precargarRecursosLienzo(printArea);
    await asegurarDependenciasPDF();

    const tieneHtml2Canvas = typeof window.html2canvas !== "undefined";
    const jsPDFClass = window.jspdf && window.jspdf.jsPDF ? window.jspdf.jsPDF : window.jsPDF;

    if (!tieneHtml2Canvas || !jsPDFClass) {
      generarPdfFallbackVentana(printArea.innerHTML, registro.folio || registro.id);
      return;
    }

    await new Promise((r) => setTimeout(r, 150));

    const canvas = await window.html2canvas(printArea, {
      scale: 2,
      useCORS: true,
      backgroundColor: "#ffffff",
      ignoreElements: (el) => el.tagName === "VIDEO"
    });
    const pdf = new jsPDFClass("p", "mm", "a4");
    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();
    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    const pageHeightCanvas = (canvasWidth * pdfHeight) / pdfWidth;

    if (config.forzarUnaPagina || canvasHeight <= pageHeightCanvas) {
      const imgData = canvas.toDataURL("image/jpeg", 0.95);
      pdf.addImage(imgData, "JPEG", 0, 0, pdfWidth, (canvasHeight * pdfWidth) / canvasWidth);
    } else {
      const filasDOM = Array.from(printArea.querySelectorAll(".fila-parada-pdf"));
      const areaRect = printArea.getBoundingClientRect();
      let currentCanvasY = 0;
      let pageNumber = 0;

      while (currentCanvasY < canvasHeight) {
        let nextCutCanvasY = currentCanvasY + pageHeightCanvas;
        if (nextCutCanvasY >= canvasHeight) {
          nextCutCanvasY = canvasHeight;
        } else {
          for (const fila of filasDOM) {
            const filaRect = fila.getBoundingClientRect();
            const filaTopCanvas = ((filaRect.top - areaRect.top) / areaRect.height) * canvasHeight;
            const filaBottomCanvas = ((filaRect.bottom - areaRect.top) / areaRect.height) * canvasHeight;
            if (filaTopCanvas < nextCutCanvasY && filaBottomCanvas > nextCutCanvasY) {
              if (filaTopCanvas > currentCanvasY) nextCutCanvasY = filaTopCanvas;
              break;
            }
          }
        }
        const sliceHeightCanvas = nextCutCanvasY - currentCanvasY;
        if (sliceHeightCanvas <= 0) break;

        const pageCanvas = document.createElement("canvas");
        pageCanvas.width = canvasWidth;
        pageCanvas.height = sliceHeightCanvas;
        const ctx = pageCanvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvasWidth, sliceHeightCanvas);
        ctx.drawImage(canvas, 0, currentCanvasY, canvasWidth, sliceHeightCanvas, 0, 0, canvasWidth, sliceHeightCanvas);

        if (pageNumber > 0) pdf.addPage();
        pdf.addImage(
          pageCanvas.toDataURL("image/jpeg", 0.95),
          "JPEG",
          0,
          0,
          pdfWidth,
          (sliceHeightCanvas * pdfWidth) / canvasWidth
        );
        currentCanvasY = nextCutCanvasY;
        pageNumber++;
      }
    }

    const pdfBlob = pdf.output("blob");
    const idArchivo = registro.folio || registro.id || Date.now();
    if (dbStore && typeof dbStore.guardarPdfBlob === "function") {
      await dbStore.guardarPdfBlob(idArchivo, pdfBlob);
    }

    const blobUrl = URL.createObjectURL(pdfBlob);
    const enlace = document.createElement("a");
    enlace.href = blobUrl;
    enlace.download = `${tipoContrato}_${idArchivo}.pdf`;
    document.body.appendChild(enlace);
    enlace.click();

    setTimeout(() => {
      document.body.removeChild(enlace);
      URL.revokeObjectURL(blobUrl);
      printArea.innerHTML = "";
    }, 1000);
  } catch (error) {
    console.error("❌ [PLANILLA_PDF]: Error procesando exportación PDF:", error);
    alert(`❌ Error al generar el PDF: ${error.message || error}`);
  }
}

export const exportarYRespaldarActaPDF = exportarYRespaldarPlanillaPDF;

function generarPdfFallbackVentana(htmlContent, idPlanilla) {
  const windowPrint = window.open("", "_blank");
  if (!windowPrint) {
    alert("⚠️ Habilite las ventanas emergentes para imprimir el documento.");
    return;
  }
  windowPrint.document.write(`
    <!DOCTYPE html>
    <html>
    <head><title>Acta #${escaparHTML(idPlanilla)}</title><style>body{font-family:Arial,sans-serif;padding:20px;}@media print{body{padding:0;}}</style></head>
    <body>${htmlContent}<script>window.onload=function(){window.print();window.close();};</script></body>
    </html>
  `);
  windowPrint.document.close();
}

if (typeof window !== "undefined") {
  window.exportarYRespaldarPlanillaPDF = exportarYRespaldarPlanillaPDF;
  window.exportarYRespaldarActaPDF = exportarYRespaldarActaPDF;
}