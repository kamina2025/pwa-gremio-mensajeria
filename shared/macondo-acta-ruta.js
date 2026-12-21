/**
 * PROTOCOLO MACONDO - CONSOLIDADOR Y GENERADOR DE ACTA INMUTABLE DE RUTA
 * Ubicación: shared/macondo-acta-ruta.js
 * Uso compartido: pwa-mensajero y pwa-cliente (Bitácora)
 */
(function (global) {
    "use strict";

    function limpiarClave(id) {
        return String(id || "")
            .trim()
            .replace(/-(INICIO|FINAL)$/i, "")
            .replace(/[^A-Za-z0-9_-]/g, "_");
    }

    function limpiarNombre(texto, fallback = "No registrado") {
        const limpio = String(texto || "")
            .replace(/^(ENTREGA|RECOGIDA|ORIGEN|DESTINO)\s*:\s*/i, "")
            .trim();
        return limpio || fallback;
    }

    function escaparHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function recolectarChatLocal(contratoId) {
        const clave = limpiarClave(contratoId);
        const subcanales = [
            { sufijo: "remitente", etiqueta: "Remitente" },
            { sufijo: "destinatario", etiqueta: "Destinatario" }
        ];
        const mensajes = [];
        const vistos = new Set();

        for (const sub of subcanales) {
            const keys = [
                `MACONDO_CHAT_${clave}_${sub.sufijo}`,
                `MACONDO_CHAT_${clave}__${sub.sufijo}`
            ];
            for (const k of keys) {
                try {
                    const raw = localStorage.getItem(k);
                    if (!raw) continue;
                    const arr = JSON.parse(raw);
                    if (!Array.isArray(arr)) continue;
                    for (const m of arr) {
                        const mid = m.id || `${m.ts}_${m.texto}`;
                        if (vistos.has(mid)) continue;
                        vistos.add(mid);
                        mensajes.push({
                            id: mid,
                            canal: sub.etiqueta,
                            emisor: m.rol === "MENSAJERO" ? "Mensajero" : sub.etiqueta,
                            texto: m.texto || (m.evidencia?.sha256 ? "Evidencia fotográfica enviada" : ""),
                            sha256: m.evidencia?.sha256 || "",
                            magnetURI: m.evidencia?.magnetURI || "",
                            ts: m.ts || m.fecha || ""
                        });
                    }
                } catch {
                    /* ignorar entrada corrupta */
                }
            }
        }

        // Fallback legado sin subcanal
        try {
            const rawLegacy = localStorage.getItem(`MACONDO_CHAT_${clave}`);
            if (rawLegacy) {
                const arr = JSON.parse(rawLegacy);
                if (Array.isArray(arr)) {
                    for (const m of arr) {
                        const mid = m.id || `${m.ts}_${m.texto}`;
                        if (vistos.has(mid)) continue;
                        vistos.add(mid);
                        mensajes.push({
                            id: mid,
                            canal: "General",
                            emisor: m.rol === "MENSAJERO" ? "Mensajero" : "Cliente",
                            texto: m.texto || "",
                            sha256: m.evidencia?.sha256 || "",
                            magnetURI: m.evidencia?.magnetURI || "",
                            ts: m.ts || m.fecha || ""
                        });
                    }
                }
            }
        } catch {
            /* ignorar */
        }

        return mensajes.sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
    }

    function normalizarNovedades(contrato) {
        const lista = [];
        const baseNovedades = [
            ...(Array.isArray(contrato?.novedades) ? contrato.novedades : []),
            ...(Array.isArray(contrato?.novedadesTarifa) ? contrato.novedadesTarifa : []),
            ...(Array.isArray(contrato?.historialAjustes) ? contrato.historialAjustes : []),
            ...(Array.isArray(contrato?.registroOperaciones?.novedades) ? contrato.registroOperaciones.novedades : [])
        ];

        for (const n of baseNovedades) {
            lista.push({
                tipo: n.tipo || "NOVEDAD",
                detalle: n.detalle || n.motivo || n.descripcion || JSON.stringify(n),
                nuevoTotal: n.nuevoTotal ?? n.totalCop ?? null,
                nuevoHonorario: n.nuevoHonorario ?? n.honorarioCop ?? null,
                distanciaKm: n.distanciaKm ?? n.km ?? null,
                aprobadoPor: n.aprobadoPor || n.firmadoPor || n.emisorCodigoMcn || "N/D",
                firma: n.firma || n.firmaAprobacion || n.firmaPgp || "Sin firma registrada",
                fecha: n.fecha || n.ts || n.aprobadoEn || ""
            });
        }

        // Si hubo ajuste consolidado de tarifa en el objeto raíz sin estar en el array
        if (contrato?.ajusteTarifa && lista.every((x) => !String(x.tipo).includes("TARIFA"))) {
            const a = contrato.ajusteTarifa;
            lista.push({
                tipo: "AJUSTE_TARIFA_TRAYECTO",
                detalle: a.motivo || `Recálculo de ruta (${a.distanciaKm || "?"} km) — Nuevo total $${a.nuevoTotal || 0} COP (Honorario $${a.nuevoHonorario || 0} COP)`,
                nuevoTotal: a.nuevoTotal ?? null,
                nuevoHonorario: a.nuevoHonorario ?? null,
                distanciaKm: a.distanciaKm ?? null,
                aprobadoPor: a.aprobadoPorMcn || a.aprobadoPor || "N/D",
                firma: a.firmaAprobacion || "Validado en red",
                fecha: a.fecha || contrato.ultimaActualizacion || ""
            });
        }

        return lista;
    }

    function construirDatosActa(contrato = {}) {
        const miCarne = global.MacondoIdentidad?.obtenerCarneNormalizado?.() || null;

        const remitente = {
            nombre: limpiarNombre(contrato.remitente || contrato.nombreRemitente, "Remitente / Origen"),
            codigoMcn:
                contrato.emisorCodigoMcn ||
                contrato.remitenteCodigoMcn ||
                contrato.handshakePgp?.emisor_codigo ||
                contrato.firmaPgpContrato?.emisor_codigo ||
                "N/D"
        };

        const destinatario = {
            nombre: limpiarNombre(contrato.destinatario || contrato.nombreDestinatario, "Destinatario"),
            codigoMcn:
                contrato.destinatarioCodigoMcn ||
                contrato.receptorCodigoMcn ||
                contrato.handshakePgp?.receptor_codigo ||
                contrato.receptorFirma?.emisor_codigo ||
                "N/D"
        };

        const mensajero = {
            nombre: limpiarNombre(
                contrato.mensajeroNombre || contrato.custodioNombre || contrato.mensajero || miCarne?.nombre,
                "Mensajero"
            ),
            codigoMcn:
                contrato.mensajeroCodigo ||
                contrato.mensajeroCodigoMcn ||
                contrato.custodioCodigoMcn ||
                contrato.handshakePgp?.custodio_codigo ||
                miCarne?.codigo ||
                "N/D"
        };

        const evOrigen = contrato.evidenciaRecogida || contrato.evidenciaOrigen || {};
        const evDestino =
            contrato.evidenciaEntrega ||
            contrato.registroOperaciones?.cierreCriptografico ||
            {};

        const chatBitacora = Array.isArray(contrato.chatBitacora) && contrato.chatBitacora.length > 0
            ? contrato.chatBitacora
            : recolectarChatLocal(contrato.contratoId || contrato.id);

        return {
            actaId: contrato.actaId || `ACTA-${String(contrato.id || "SIN-ID").replace(/^#/, "")}`,
            contratoId: contrato.contratoId || contrato.id || "SIN-ID",
            generadoEn: new Date().toISOString(),
            participantes: { remitente, destinatario, mensajero },
            tiempos: {
                recogida: contrato.fechaRecogida || contrato.tsRecogida || null,
                entrega: contrato.fechaFinalizacion || contrato.tsEntrega || null
            },
            liquidacion: contrato.liquidacion || {
                total_cop: contrato.totalCop || 0,
                honorario_mensajero_cop: contrato.honorarioCop || 0,
                distancia_km: contrato.distanciaKm || null
            },
            firmas: {
                tokenValidado: contrato.tokenCierreValidado || contrato.tokenCierre || "N/D",
                resumenPgp: contrato.handshakePgp ? "Handshake bilateral registrado" : "Sello local",
                hashContrato: contrato.handshakePgp?.hash_contrato || "N/D"
            },
            evidencias: {
                origen: {
                    sha256: evOrigen.sha256 || evOrigen.hashSha256 || "No registrada",
                    magnetURI: evOrigen.magnetURI || ""
                },
                destino: {
                    sha256: evDestino.sha256 || evDestino.hashSha256 || contrato.testigoOpticoEntrega || "No registrada",
                    magnetURI: evDestino.magnetURI || ""
                }
            },
            novedades: normalizarNovedades(contrato),
            chatBitacora
        };
    }

    function renderizarHtmlActa(acta) {
        const filaEv = (label, ev) => `
            <div style="margin-bottom:8px;">
                <strong>${label}:</strong><br>
                <span>SHA-256: <code>${escaparHtml(ev.sha256)}</code></span><br>
                ${
                    ev.magnetURI
                        ? `<span>Magnet: <a href="${escaparHtml(ev.magnetURI)}" style="word-break:break-all;">${escaparHtml(ev.magnetURI)}</a></span>`
                        : `<span style="color:#666;">Magnet: No disponible</span>`
                }
            </div>`;

        const filasNovedades =
            acta.novedades.length > 0
                ? acta.novedades
                      .map(
                          (n) => `
                    <tr>
                        <td>${escaparHtml(n.tipo)}</td>
                        <td>${escaparHtml(n.detalle)}</td>
                        <td>${escaparHtml(n.aprobadoPor)}<br><small><code>${escaparHtml(String(n.firma).slice(0, 28))}</code></small></td>
                        <td>${n.fecha ? new Date(n.fecha).toLocaleString("es-CO") : "—"}</td>
                    </tr>`
                      )
                      .join("")
                : `<tr><td colspan="4" style="text-align:center;color:#666;">Sin novedades ni incidentes registrados.</td></tr>`;

        const filasChat =
            acta.chatBitacora.length > 0
                ? acta.chatBitacora
                      .map(
                          (m) => `
                    <tr>
                        <td>${m.ts ? new Date(m.ts).toLocaleString("es-CO") : "—"}</td>
                        <td><strong>${escaparHtml(m.emisor)}</strong> (${escaparHtml(m.canal)})</td>
                        <td>
                            ${escaparHtml(m.texto)}
                            ${m.sha256 ? `<br><small>SHA-256: <code>${escaparHtml(m.sha256.slice(0, 24))}...</code></small>` : ""}
                        </td>
                    </tr>`
                      )
                      .join("")
                : `<tr><td colspan="3" style="text-align:center;color:#666;">Sin mensajes registrados en el chat P2P.</td></tr>`;

        return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>${escaparHtml(acta.actaId)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #111; margin: 24px; font-size: 12px; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  h2 { font-size: 13px; margin: 16px 0 6px; border-bottom: 1px solid #333; padding-bottom: 2px; }
  .grid { display: flex; justify-content: space-between; gap: 16px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #bbb; padding: 6px; text-align: left; vertical-align: top; }
  th { background: #f2f2f2; }
  code { font-size: 10px; word-break: break-all; }
</style>
</head>
<body>
  <h1>PLANILLA / ACTA DE RUTA BODEGA — PROTOCOLO MACONDO</h1>
  <div><strong>${escaparHtml(acta.actaId)}</strong> · Contrato: <strong>${escaparHtml(acta.contratoId)}</strong></div>

  <h2>1. Participantes (Identidad MCN)</h2>
  <div class="grid">
    <div><strong>Remitente:</strong> ${escaparHtml(acta.participantes.remitente.nombre)} (<code>${escaparHtml(acta.participantes.remitente.codigoMcn)}</code>)</div>
    <div><strong>Destinatario:</strong> ${escaparHtml(acta.participantes.destinatario.nombre)} (<code>${escaparHtml(acta.participantes.destinatario.codigoMcn)}</code>)</div>
    <div><strong>Mensajero:</strong> ${escaparHtml(acta.participantes.mensajero.nombre)} (<code>${escaparHtml(acta.participantes.mensajero.codigoMcn)}</code>)</div>
  </div>

  <h2>2. Firmas y Validación Criptográfica</h2>
  <div>Token Validado: <code>${escaparHtml(acta.firmas.tokenValidado)}</code> · Resumen: ${escaparHtml(acta.firmas.resumenPgp)} · Hash Contrato: <code>${escaparHtml(acta.firmas.hashContrato)}</code></div>

  <h2>3. Evidencias Fotográficas (SHA-256 + Magnet P2P)</h2>
  ${filaEv("Origen (Recogida)", acta.evidencias.origen)}
  ${filaEv("Destino (Entrega)", acta.evidencias.destino)}

  <h2>4. Novedades, Ajustes de Tarifa/Trayecto y Aprobaciones</h2>
  <table>
    <thead><tr><th>Tipo</th><th>Detalle</th><th>Aprobado por / Firma</th><th>Fecha</th></tr></thead>
    <tbody>${filasNovedades}</tbody>
  </table>

  <h2>5. Bitácora de Mensajes del Chat P2P</h2>
  <table>
    <thead><tr><th>Fecha</th><th>Emisor / Canal</th><th>Mensaje / Adjunto</th></tr></thead>
    <tbody>${filasChat}</tbody>
  </table>

  <p style="margin-top:16px;font-size:10px;color:#555;">
    Acta Digital Inmutable · Generado: ${new Date(acta.generadoEn).toLocaleString("es-CO")}
  </p>
</body>
</html>`;
    }

    function abrirActaParaImprimir(contrato) {
        const acta = construirDatosActa(contrato);
        const w = global.open("", "_blank");
        if (!w) return acta;
        w.document.open();
        w.document.write(renderizarHtmlActa(acta));
        w.document.close();
        setTimeout(() => w.print(), 300);
        return acta;
    }

    global.MacondoActaRuta = {
        construirDatosActa,
        renderizarHtmlActa,
        abrirActaParaImprimir
    };
})(window);