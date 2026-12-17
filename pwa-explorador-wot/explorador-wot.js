/**
 * PROTOCOLO MACONDO P2P - CONTROLADOR DE PWA EXPLORADOR WOT
 * Ubicación: pwa-explorador-wot/explorador-wot.js
 */
(function (global) {
    "use strict";

    const DEFAULT_RTDB_URL = "https://gremio-mensajeria-6afd2-default-rtdb.firebaseio.com";
    let grafoActual = { nodos: {}, aristas_aval: {}, incidentes: {}, gobernanza: {} };
    let nodoFocoUrl = "";
    let sincronizando = false;
    let yggdrasilZoom = 1;

    function logWot(nivel, etiqueta, data) {
        const prefix = `[EXPLORADOR_WOT][${etiqueta}]`;
        if (nivel === "error") {
            console.error(prefix, data ?? "");
        } else if (nivel === "warn") {
            console.warn(prefix, data ?? "");
        } else {
            console.log(prefix, data ?? "");
        }
    }

    function obtenerBaseUrl() {
        return (global.MACONDO_FIREBASE_RTDB_URL || DEFAULT_RTDB_URL).replace(/\/+$/, "");
    }

    function obtenerRaizKeyserver() {
        if (typeof global.MacondoWoTKeyserver?.obtenerNodoRaizWoT === "function") {
            return global.MacondoWoTKeyserver.obtenerNodoRaizWoT();
        }
        return "wot_keyserver";
    }

    function obtenerMiCarne() {
        try {
            return JSON.parse(localStorage.getItem("MACONDO_MI_CEDULA") || "null");
        } catch {
            return null;
        }
    }

    function escaparHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function cambiarVistaWoT(idVista, btn) {
        document.querySelectorAll(".vista-panel").forEach((p) => p.classList.remove("active"));
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.getElementById(idVista)?.classList.add("active");
        btn?.classList.add("active");
    }

    async function cambiarEntornoWoT(nuevoEntorno) {
        if (typeof global.MacondoWoTKeyserver?.establecerEntornoActivo === "function") {
            global.MacondoWoTKeyserver.establecerEntornoActivo(nuevoEntorno);
        }
        await refrescarGrafoKeyserver();
    }

    async function refrescarGrafoKeyserver() {
        if (!global.MacondoWoTKeyserver) {
            logWot("error", "SYNC", "global.MacondoWoTKeyserver no está cargado.");
            return;
        }
        if (sincronizando) {
            logWot("warn", "SYNC", "Sincronización ya en curso, omitiendo duplicada.");
            return;
        }
        sincronizando = true;
        const btnSync = document.getElementById("btn-sync-wot");
        if (btnSync) btnSync.disabled = true;

        try {
            logWot("log", "SYNC_START", {
                baseUrl: obtenerBaseUrl(),
                raiz: obtenerRaizKeyserver(),
                entorno: global.MacondoWoTKeyserver.obtenerEntornoActivo?.() || "DESCONOCIDO"
            });

            await global.MacondoWoTKeyserver.registrarNodoEnKeyserver().catch((err) => {
                logWot("warn", "REGISTRO_NODO", err?.message || err);
                return null;
            });

            grafoActual = await global.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);

            logWot("log", "SYNC_OK", {
                nodos: Object.keys(grafoActual.nodos || {}).length,
                aristas: Object.keys(grafoActual.aristas_aval || {}).length,
                incidentes: Object.keys(grafoActual.incidentes || {}).length,
                gobernanza: Object.keys(grafoActual.gobernanza || {}).length
            });

            actualizarCabeceraYMetricas();
            renderizarExploradorArbol();
            renderizarCasosAuditoria();
            renderizarGobernanza();
        } catch (err) {
            logWot("error", "SYNC_FAIL", err);
        } finally {
            sincronizando = false;
            if (btnSync) btnSync.disabled = false;
        }
    }

    function actualizarCabeceraYMetricas() {
        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();
        const miEstado = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(miCodigo, grafoActual);

        const hdr = document.getElementById("hdr-mi-identidad");
        if (hdr) {
            hdr.textContent = miCodigo
                ? `${carne.nombre || carne.alias || "Miembro"} (${miCodigo}) · ${miEstado?.etiqueta || "Activo"}`
                : "Modo Consulta Pública (Sin Carné PGP activo)";
        }

        const nodosList = Object.values(grafoActual.nodos || {});
        const aristasList = Object.values(grafoActual.aristas_aval || {});
        let totalCertificadores = 0;
        let totalMita = 0;

        for (const n of nodosList) {
            if (!n?.codigo) continue;
            const ev = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(n.codigo, grafoActual);
            if (ev?.esCertificador) totalCertificadores++;
            if (ev?.mita?.enMita) totalMita++;
        }

        const elNodos = document.getElementById("stat-total-nodos");
        const elAristas = document.getElementById("stat-total-aristas");
        const elCert = document.getElementById("stat-certificadores");
        const elMita = document.getElementById("stat-en-mita");

        if (elNodos) elNodos.textContent = nodosList.length;
        if (elAristas) elAristas.textContent = aristasList.length;
        if (elCert) elCert.textContent = totalCertificadores;
        if (elMita) elMita.textContent = totalMita;

        const badgeAud = document.getElementById("badge-mis-auditorias");
        if (badgeAud && miEstado) {
            const nAud = miEstado.metricas?.auditoriasCompletadas || 0;
            badgeAud.textContent = miEstado.esCertificador
                ? `🏅 Rango Certificador Activo (${nAud} auditorías)`
                : `Mis auditorías: ${nAud} / 10 para Certificador`;
        }

        const rutaOrigenInput = document.getElementById("ruta-origen");
        if (rutaOrigenInput && !rutaOrigenInput.value && miCodigo) {
            rutaOrigenInput.value = miCodigo;
        }
    }

    /**
     * Construye el mapa de padres -> ahijados a partir de aristas PADRINO, CERTIFICACION, AVAL_ARBOL o invitado_por
     */
    function construirMapaGenealogico() {
        const nodos = grafoActual.nodos || {};
        const aristas = Object.values(grafoActual.aristas_aval || {});
        const hijosPorPadre = {};
        const tipoEnlacePorPar = {};
        const tienePadre = new Set();

        const registrarEnlace = (padre, hijo, tipo = "AVAL") => {
            if (!padre || !hijo || padre === hijo || !nodos[hijo]) return;
            if (!hijosPorPadre[padre]) hijosPorPadre[padre] = new Set();
            hijosPorPadre[padre].add(hijo);
            tienePadre.add(hijo);
            const key = `${padre}__${hijo}`;
            if (!tipoEnlacePorPar[key] || tipo === "PADRINO" || tipo === "CERTIFICACION") {
                tipoEnlacePorPar[key] = tipo;
            }
        };

        for (const a of aristas) {
            if (a && a.origen && a.destino) {
                registrarEnlace(a.origen, a.destino, a.tipo || "AVAL");
            }
        }

        for (const n of Object.values(nodos)) {
            if (n?.invitado_por && n.invitado_por !== "NODO_SEMILLA" && nodos[n.invitado_por]) {
                registrarEnlace(n.invitado_por, n.codigo, "PADRINO");
            }
        }

        const raices = Object.keys(nodos).filter((cod) => !tienePadre.has(cod) || nodos[cod].es_nodo_semilla);
        return { raices, hijosPorPadre, tipoEnlacePorPar };
    }

    function obtenerColorNodoYggdrasil(nodo, ev) {
        if (ev?.mita?.enMita) return "#ef4444"; // Mita (Rojo)
        if (nodo?.es_nodo_semilla || ev?.esCertificador) return "#f59e0b"; // Semilla / Certificador (Dorado)
        const rol = String(nodo?.rol || "").toUpperCase();
        if (rol === "MENSAJERO") return "#00e5ff"; // Mensajero (Cian)
        if (rol === "NEGOCIO" || rol === "BODEGA") return "#a855f7"; // Negocio / Bodega (Morado)
        return "#22c55e"; // Cliente / Ciudadano (Verde)
    }

    function formatearEtiquetaEnlace(tipo) {
        const t = String(tipo || "AVAL").toUpperCase();
        if (t === "PADRINO") return "✍️ PADRINO";
        if (t === "CERTIFICACION") return "🏅 CERTIF.";
        if (t === "SERVICIO_LIMPIO") return "✓ SERVICIO";
        if (t === "AVAL_ARBOL") return "🌿 AVAL";
        return `✓ ${t.slice(0, 9)}`;
    }

    function renderizarTarjetaNodo(nodo, ev) {
        const destacado = nodoFocoUrl && nodo.codigo === nodoFocoUrl ? "destacado" : "";
        const badgeCert = ev?.esCertificador ? `<span class="badge badge-cert">🏅 CERTIFICADOR</span>` : "";
        const badgeMita = ev?.mita?.enMita ? `<span class="badge badge-mita">⚠️ MITA (${ev.mita.diasRestantes}d)</span>` : "";

        return `
          <div class="nodo-item ${destacado}" id="card-nodo-${escaparHtml(nodo.codigo)}">
            <div class="nodo-header">
              <div>
                <strong>${escaparHtml(nodo.alias || nodo.nombre || "Nodo")}</strong>
                <span style="font-family:monospace; color:var(--cyan); font-size:0.8rem;">(${escaparHtml(nodo.codigo)})</span>
              </div>
              <div style="display:flex; gap:5px; flex-wrap:wrap;">
                <span class="badge badge-ok">${escaparHtml(ev?.etiqueta || nodo.rol)}</span>
                ${badgeCert}
                ${badgeMita}
              </div>
            </div>
            <div style="font-size:0.78rem; color:var(--muted); margin-top:4px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
              <span>📍 ${escaparHtml(nodo.barrio || "Cali")} · ✅ ${ev?.metricas?.firmasValidas || 0} firmas · ⚖️ ${ev?.metricas?.auditoriasCompletadas || 0} auditorías</span>
              <button class="btn" style="padding:3px 8px; font-size:0.72rem;" onclick="prepararRutaHacia('${escaparHtml(nodo.codigo)}')">🧭 Ver Ruta</button>
            </div>
          </div>
        `;
    }

    function renderizarSubRamaHtml(codigo, hijosPorPadre, visitados, textoFiltro, rolFiltro) {
        if (visitados.has(codigo)) return "";
        visitados.add(codigo);

        const nodo = grafoActual.nodos[codigo];
        if (!nodo) return "";
        const ev = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(codigo, grafoActual);
        const hijos = Array.from(hijosPorPadre[codigo] || []);

        let hijosHtml = "";
        for (const h of hijos) {
            hijosHtml += renderizarSubRamaHtml(h, hijosPorPadre, visitados, textoFiltro, rolFiltro);
        }

        const coincide = cumpleFiltrosNodo(nodo, ev, textoFiltro, rolFiltro);
        if (!coincide && !hijosHtml) return "";

        return `
          <div class="rama-nodo">
            ${renderizarTarjetaNodo(nodo, ev)}
            ${hijosHtml}
          </div>
        `;
    }

    function cumpleFiltrosNodo(nodo, ev, texto, rolFiltro) {
        if (texto) {
            const blob = `${nodo.codigo} ${nodo.alias || ""} ${nodo.barrio || ""}`.toLowerCase();
            if (!blob.includes(texto)) return false;
        }
        if (rolFiltro === "TODOS") return true;
        if (rolFiltro === "CERTIFICADOR") return Boolean(ev?.esCertificador);
        if (rolFiltro === "MITA") return Boolean(ev?.mita?.enMita);
        return String(nodo.rol || "").toUpperCase() === rolFiltro;
    }

    function zoomYggdrasil(accion) {
        if (accion === "in") yggdrasilZoom = Math.min(2.2, Number((yggdrasilZoom + 0.2).toFixed(2)));
        else if (accion === "out") yggdrasilZoom = Math.max(0.5, Number((yggdrasilZoom - 0.2).toFixed(2)));
        else yggdrasilZoom = 1;

        const svg = document.getElementById("svg-yggdrasil-grafo");
        if (svg) {
            svg.style.transform = `scale(${yggdrasilZoom})`;
            svg.style.transformOrigin = "center center";
        }
    }

    /**
     * Renderiza el Grafo Visual Árbol Yggdrasil (SVG) con ramas luminosas y etiquetas de firma
     */
    function renderizarArbolYggdrasil(cont, textoFiltro, rolFiltro) {
        const nodosMap = grafoActual.nodos || {};
        const { raices, hijosPorPadre, tipoEnlacePorPar } = construirMapaGenealogico();

        // Asignar nivel (0 = raíz en la base, niveles superiores suben hacia la copa)
        const nivelPorNodo = {};
        const ordenPorNivel = {};
        const visitados = new Set();
        const enlaces = [];

        const raicesIniciales = raices.length ? raices : Object.keys(nodosMap).slice(0, 1);
        const cola = raicesIniciales.map((r) => ({ codigo: r, nivel: 0 }));

        while (cola.length > 0) {
            const { codigo, nivel } = cola.shift();
            if (visitados.has(codigo) || !nodosMap[codigo]) continue;
            visitados.add(codigo);
            nivelPorNodo[codigo] = nivel;
            if (!ordenPorNivel[nivel]) ordenPorNivel[nivel] = [];
            ordenPorNivel[nivel].push(codigo);

            const hijos = Array.from(hijosPorPadre[codigo] || []);
            for (const h of hijos) {
                if (nodosMap[h]) {
                    enlaces.push({
                        origen: codigo,
                        destino: h,
                        tipo: tipoEnlacePorPar[`${codigo}__${h}`] || "AVAL"
                    });
                    if (!visitados.has(h)) {
                        cola.push({ codigo: h, nivel: nivel + 1 });
                    }
                }
            }
        }

        // Incluir nodos desconectados si los hay
        for (const cod of Object.keys(nodosMap)) {
            if (!visitados.has(cod)) {
                visitados.add(cod);
                nivelPorNodo[cod] = 0;
                if (!ordenPorNivel[0]) ordenPorNivel[0] = [];
                ordenPorNivel[0].push(cod);
            }
        }

        const niveles = Object.keys(ordenPorNivel).map(Number).sort((a, b) => a - b);
        const maxNivel = niveles.length ? Math.max(...niveles) : 0;
        const maxPorFila = Math.max(1, ...niveles.map((nv) => ordenPorNivel[nv].length));

        const width = Math.max(560, maxPorFila * 170 + 120);
        const stepY = 148;
        const height = Math.max(360, (maxNivel + 1) * stepY + 110);
        const baseY = height - 80;

        // Calcular coordenadas (x, y) de cada nodo
        const pos = {};
        for (const nv of niveles) {
            const fila = ordenPorNivel[nv];
            const gapX = width / (fila.length + 1);
            const y = baseY - nv * stepY;
            fila.forEach((cod, idx) => {
                pos[cod] = { x: Math.round(gapX * (idx + 1)), y };
            });
        }

        // Definiciones de gradientes y filtros de brillo
        let defsGradientes = "";
        let ramasSvg = "";

        enlaces.forEach((e, i) => {
            const p1 = pos[e.origen];
            const p2 = pos[e.destino];
            if (!p1 || !p2) return;

            const n1 = nodosMap[e.origen];
            const n2 = nodosMap[e.destino];
            const ev1 = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(e.origen, grafoActual);
            const ev2 = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(e.destino, grafoActual);

            const c1 = obtenerColorNodoYggdrasil(n1, ev1);
            const c2 = obtenerColorNodoYggdrasil(n2, ev2);
            const gradId = `grad-rama-${i}`;

            defsGradientes += `
              <linearGradient id="${gradId}" x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="${c1}" />
                <stop offset="100%" stop-color="${c2}" />
              </linearGradient>
            `;

            // Curva Bézier suave desde el borde superior del padre al inferior del hijo
            const yStart = p1.y - 24;
            const yEnd = p2.y + 24;
            const midY = (yStart + yEnd) / 2;
            const d = `M ${p1.x} ${yStart} C ${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${yEnd}`;

            const midX = (p1.x + p2.x) / 2;
            const etiqueta = formatearEtiquetaEnlace(e.tipo);
            const pillWidth = Math.max(78, etiqueta.length * 6.8 + 16);

            ramasSvg += `
              <g class="ygg-rama">
                <!-- Capa 1: Glow difuso -->
                <path d="${d}" fill="none" stroke="url(#${gradId})" stroke-width="8" stroke-opacity="0.28" stroke-linecap="round" />
                <!-- Capa 2: Rama principal nítida -->
                <path d="${d}" fill="none" stroke="url(#${gradId})" stroke-width="2.8" stroke-opacity="0.95" stroke-linecap="round" />
                <!-- Capa 3: Flujo energético punteado animado -->
                <path d="${d}" fill="none" stroke="#ffffff" stroke-width="1.3" stroke-opacity="0.7" stroke-dasharray="4 10" stroke-linecap="round">
                  <animate attributeName="stroke-dashoffset" from="28" to="0" dur="1.8s" repeatCount="indefinite" />
                </path>
                <!-- Punta de flecha hacia el nodo firmado -->
                <polygon points="${p2.x},${yEnd - 1} ${p2.x - 5},${yEnd + 8} ${p2.x + 5},${yEnd + 8}" fill="${c2}" />
                <!-- Píldora con tipo de firma/aval -->
                <g transform="translate(${midX}, ${midY})">
                  <rect x="${-pillWidth / 2}" y="-11" width="${pillWidth}" height="22" rx="11"
                        fill="#0b0914" fill-opacity="0.92" stroke="url(#${gradId})" stroke-width="1.4" />
                  <text x="0" y="3.5" text-anchor="middle" fill="#f8fafc" font-size="9.5" font-weight="700"
                        font-family="ui-monospace, SFMono-Regular, monospace">${escaparHtml(etiqueta)}</text>
                </g>
              </g>
            `;
        });

        // Raíces decorativas bajo los nodos base
        let raicesDecoSvg = "";
        for (const cod of ordenPorNivel[0] || []) {
            const p = pos[cod];
            if (!p) continue;
            raicesDecoSvg += `
              <path d="M ${p.x} ${p.y + 24} Q ${p.x - 16} ${p.y + 44} ${p.x - 36} ${p.y + 56}" fill="none" stroke="#f59e0b" stroke-opacity="0.35" stroke-width="2" stroke-linecap="round" />
              <path d="M ${p.x} ${p.y + 24} Q ${p.x} ${p.y + 46} ${p.x} ${p.y + 58}" fill="none" stroke="#f59e0b" stroke-opacity="0.28" stroke-width="2" stroke-linecap="round" />
              <path d="M ${p.x} ${p.y + 24} Q ${p.x + 16} ${p.y + 44} ${p.x + 36} ${p.y + 56}" fill="none" stroke="#f59e0b" stroke-opacity="0.35" stroke-width="2" stroke-linecap="round" />
            `;
        }

        // Nodos circulares
        let nodosSvg = "";
        for (const cod of Object.keys(pos)) {
            const nodo = nodosMap[cod];
            const p = pos[cod];
            const ev = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(cod, grafoActual);
            const color = obtenerColorNodoYggdrasil(nodo, ev);
            const coincide = cumpleFiltrosNodo(nodo, ev, textoFiltro, rolFiltro);
            const opacidad = coincide ? 1 : 0.25;
            const alias = String(nodo.alias || nodo.nombre || cod).slice(0, 14);
            const icono = nodo.es_nodo_semilla || ev?.esCertificador ? "🌱" : String(nodo.rol || "").toUpperCase() === "MENSAJERO" ? "🛵" : "👤";

            nodosSvg += `
              <g class="ygg-nodo" transform="translate(${p.x}, ${p.y})" opacity="${opacidad}"
                 style="cursor:pointer;" onclick="prepararRutaHacia('${escaparHtml(cod)}')">
                <circle r="30" fill="${color}" fill-opacity="0.14" />
                <circle r="22" fill="#090710" stroke="${color}" stroke-width="2.6" />
                <text x="0" y="5" text-anchor="middle" font-size="14">${icono}</text>
                <text x="0" y="38" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="700">${escaparHtml(alias)}</text>
                <text x="0" y="51" text-anchor="middle" fill="${color}" font-size="9" font-family="ui-monospace, SFMono-Regular, monospace">${escaparHtml(cod)}</text>
              </g>
            `;
        }

        // Tarjeta resumen del nodo propio o raíz debajo del lienzo
        const tarjetasHtml = Object.keys(nodosMap)
            .map((cod) => {
                const n = nodosMap[cod];
                const ev = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(cod, grafoActual);
                if (!cumpleFiltrosNodo(n, ev, textoFiltro, rolFiltro)) return "";
                return renderizarTarjetaNodo(n, ev);
            })
            .join("");

        cont.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px; font-size:0.78rem; color:var(--muted);">
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <span>🟡 Semilla / Certificador</span>
              <span>🔵 Mensajero</span>
              <span>🟢 Cliente</span>
              <span>🟣 Negocio / Bodega</span>
              <span>🔴 Mita</span>
            </div>
            <div style="display:flex; gap:6px;">
              <button class="btn" style="padding:3px 9px;" onclick="zoomYggdrasil('out')">−</button>
              <button class="btn" style="padding:3px 9px;" onclick="zoomYggdrasil('reset')">↻</button>
              <button class="btn" style="padding:3px 9px;" onclick="zoomYggdrasil('in')">+</button>
            </div>
          </div>
          <div style="background:radial-gradient(circle at 50% 60%, #171226 0%, #07050c 72%); border:1px solid #2b2342; border-radius:12px; overflow:auto; max-height:520px; margin-bottom:14px;">
            <svg id="svg-yggdrasil-grafo" viewBox="0 0 ${width} ${height}" width="100%" height="${height}"
                 style="display:block; min-width:${Math.min(width, 460)}px; transition:transform 0.2s ease; transform:scale(${yggdrasilZoom}); transform-origin:center center;">
              <defs>${defsGradientes}</defs>
              <!-- Línea de suelo simbólica -->
              <line x1="20" y1="${baseY + 26}" x2="${width - 20}" y2="${baseY + 26}" stroke="#334155" stroke-dasharray="6 6" stroke-opacity="0.5" />
              ${raicesDecoSvg}
              ${ramasSvg}
              ${nodosSvg}
            </svg>
          </div>
          <div>${tarjetasHtml}</div>
        `;

        logWot("log", "YGGDRASIL_SVG_OK", {
            width,
            height,
            nodosDibujados: Object.keys(pos).length,
            enlacesDibujados: enlaces.length
        });
    }

    function renderizarExploradorArbol() {
        const cont = document.getElementById("contenedor-arbol-comunidad");
        if (!cont) {
            logWot(
                "error",
                "DOM_MISSING",
                'No existe #contenedor-arbol-comunidad en index.html. Verifica que <section id="vista-arbol"> esté presente.'
            );
            return;
        }

        const texto = (document.getElementById("filtro-texto")?.value || "").trim().toLowerCase();
        const rolFiltro = document.getElementById("filtro-rol")?.value || "TODOS";
        const modo = document.getElementById("modo-vista-arbol")?.value || "YGGDRASIL";
        const nodos = Object.values(grafoActual.nodos || {});

        logWot("log", "RENDER_ARBOL", {
            modo,
            rolFiltro,
            texto,
            totalNodos: nodos.length,
            totalAristas: Object.keys(grafoActual.aristas_aval || {}).length
        });

        if (!nodos.length) {
            cont.innerHTML = `<p style="color:var(--muted); text-align:center;">Aún no hay nodos sincronizados en el Keyserver (<strong>${escaparHtml(obtenerRaizKeyserver())}</strong>). Pulsa <strong>Sincronizar</strong> para publicar tu nodo.</p>`;
            return;
        }

        if (modo === "YGGDRASIL") {
            const { raices, hijosPorPadre } = construirMapaGenealogico();
            logWot("log", "YGGDRASIL_MAPA", {
                raices,
                enlacesPadreHijo: Object.fromEntries(
                    Object.entries(hijosPorPadre).map(([k, v]) => [k, Array.from(v)])
                )
            });
            renderizarArbolYggdrasil(cont, texto, rolFiltro);
            return;
        }

        if (modo === "DIRECTORIO") {
            const filtrados = nodos.filter((n) => {
                const ev = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(n.codigo, grafoActual);
                return cumpleFiltrosNodo(n, ev, texto, rolFiltro);
            });
            cont.innerHTML = filtrados.length
                ? filtrados
                      .map((n) =>
                          renderizarTarjetaNodo(n, global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(n.codigo, grafoActual))
                      )
                      .join("")
                : `<p style="color:var(--muted);">No hay miembros que coincidan con ese filtro.</p>`;
            return;
        }

        const { raices, hijosPorPadre } = construirMapaGenealogico();
        const visitados = new Set();
        let html = "";
        for (const r of raices) {
            html += renderizarSubRamaHtml(r, hijosPorPadre, visitados, texto, rolFiltro);
        }
        for (const n of nodos) {
            if (n?.codigo && !visitados.has(n.codigo)) {
                html += renderizarSubRamaHtml(n.codigo, hijosPorPadre, visitados, texto, rolFiltro);
            }
        }
        cont.innerHTML = html || `<p style="color:var(--muted);">Sin resultados en las ramas para este filtro.</p>`;
    }

    function prepararRutaHacia(codigoDestino) {
        const destInput = document.getElementById("ruta-destino");
        if (destInput) destInput.value = codigoDestino;
        const btnTab = document.querySelectorAll(".tab-btn")[1];
        cambiarVistaWoT("vista-ruta", btnTab);
        calcularYMostrarRuta();
    }

    /**
     * Búsqueda en anchura (BFS) del camino más corto de confianza entre origen y destino
     */
    function calcularYMostrarRuta() {
        const origen = (document.getElementById("ruta-origen")?.value || "").trim().toUpperCase();
        const destino = (document.getElementById("ruta-destino")?.value || "").trim().toUpperCase();
        const box = document.getElementById("resultado-ruta-confianza");
        if (!box) return;

        if (!origen || !destino) {
            box.innerHTML = `<p style="color:var(--amber);">Ingresa ambos códigos MCN-XXXX para trazar la ruta.</p>`;
            return;
        }
        if (origen === destino) {
            box.innerHTML = `<p style="color:var(--green);">Es tu propio nodo (${escaparHtml(origen)}).</p>`;
            return;
        }
        if (!grafoActual.nodos?.[origen] || !grafoActual.nodos?.[destino]) {
            const faltante = !grafoActual.nodos?.[origen] ? origen : destino;
            box.innerHTML = `<div class="nodo-item" style="border-color:var(--amber); margin-top:10px;">⚠️ El código <strong>${escaparHtml(faltante)}</strong> aún no figura publicado en el Keyserver activo.</div>`;
            return;
        }

        const ady = {};
        for (const a of Object.values(grafoActual.aristas_aval || {})) {
            if (!a?.origen || !a?.destino) continue;
            if (!ady[a.origen]) ady[a.origen] = [];
            if (!ady[a.destino]) ady[a.destino] = [];
            ady[a.origen].push({ nodo: a.destino, tipo: a.tipo });
            ady[a.destino].push({ nodo: a.origen, tipo: a.tipo });
        }

        const cola = [[{ nodo: origen, tipo: "INICIO" }]];
        const visitados = new Set([origen]);
        let caminoEncontrado = null;

        while (cola.length > 0) {
            const camino = cola.shift();
            const ultimo = camino[camino.length - 1].nodo;
            if (ultimo === destino) {
                caminoEncontrado = camino;
                break;
            }
            for (const vecino of ady[ultimo] || []) {
                if (!visitados.has(vecino.nodo)) {
                    visitados.add(vecino.nodo);
                    cola.push([...camino, vecino]);
                }
            }
        }

        if (!caminoEncontrado) {
            box.innerHTML = `<div class="nodo-item" style="border-color:var(--amber); margin-top:10px;">⚠️ No existe aún una cadena de firmas verificadas entre <strong>${escaparHtml(origen)}</strong> y <strong>${escaparHtml(destino)}</strong>. Solicita un aval presencial QR antes de operaciones de alto monto.</div>`;
            return;
        }

        const saltos = caminoEncontrado.length - 1;
        const pasosHtml = caminoEncontrado
            .map((p, idx) => {
                const alias = grafoActual.nodos[p.nodo]?.alias || p.nodo;
                const flecha = idx > 0 ? `<span style="color:var(--green); font-size:0.78rem;">──[${escaparHtml(p.tipo)}]──▶</span>` : "";
                return `${flecha}<div class="ruta-paso"><strong>${escaparHtml(alias)}</strong><br><span style="font-family:monospace; font-size:0.75rem; color:var(--cyan);">${escaparHtml(p.nodo)}</span></div>`;
            })
            .join("");

        box.innerHTML = `
          <p style="color:var(--green); margin-top:12px;">✅ Ruta verificada encontrada en <strong>${saltos} salto(s)</strong>:</p>
          <div class="ruta-cadena">${pasosHtml}</div>
        `;
    }

    /**
     * Renderiza incidentes abiertos para Minga de Auditoría (Jurado 2 de 3)
     */
    function renderizarCasosAuditoria() {
        const cont = document.getElementById("lista-casos-auditoria");
        if (!cont) return;

        const incidentes = Object.values(grafoActual.incidentes || {});
        if (!incidentes.length) {
            cont.innerHTML = `<div class="card" style="text-align:center; color:var(--muted);">🎉 No hay incidentes disputados pendientes de auditoría en este momento.</div>`;
            return;
        }

        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();

        cont.innerHTML = incidentes
            .sort((a, b) => (b.ts || 0) - (a.ts || 0))
            .map((inc) => {
                const dictamenes = Object.values(inc.dictamenes || {});
                const votosCulpable = dictamenes.filter((d) => d.veredicto === "CONFIRMADO").length;
                const votosExonerado = dictamenes.filter((d) => d.veredicto === "EXONERADO").length;
                const yaVote = Boolean(miCodigo && inc.dictamenes?.[miCodigo]);
                const permisoAud = global.MacondoWoTGuard?.puedeAuditarCasoMinga(inc);

                const btnEvidencia = inc.magnet_evidencia
                    ? `<button class="btn" onclick="abrirEvidenciaAuditor('${escaparHtml(inc.magnet_evidencia)}', '${escaparHtml(inc.hash_evidencia || "")}')">🧲 Descargar Prueba WebTorrent</button>`
                    : `<span class="badge">Hash: ${escaparHtml((inc.hash_evidencia || "Sin archivo").slice(0, 16))}...</span>`;

                let accionesHtml = `<span class="badge badge-ok">Dictamen cerrado: ${escaparHtml(inc.estado)}</span>`;
                if (inc.estado === "EN_AUDITORIA" || inc.estado === "ABIERTO") {
                    if (yaVote) {
                        accionesHtml = `<span class="badge badge-cert">✅ Ya emitiste tu dictamen en este caso (${dictamenes.length}/3 jurados)</span>`;
                    } else if (!permisoAud?.permitido) {
                        accionesHtml = `<span style="font-size:0.78rem; color:var(--amber);">🔒 ${escaparHtml(permisoAud?.motivo || "No habilitado")}</span>`;
                    } else {
                        accionesHtml = `
                          <button class="btn btn-red" onclick="emitirDictamenAuditoria('${escaparHtml(inc.id)}', 'CONFIRMADO')">⚠️ Confirmar Falta (Activa Mita)</button>
                          <button class="btn btn-green" onclick="emitirDictamenAuditoria('${escaparHtml(inc.id)}', 'EXONERADO')">✅ Exonerar Imputado</button>
                        `;
                    }
                }

                return `
                  <div class="card">
                    <div class="nodo-header">
                      <strong>Caso #${escaparHtml(inc.id)} · Imputado: ${escaparHtml(inc.imputado)}</strong>
                      <span class="badge ${inc.estado === "CONFIRMADO" ? "badge-mita" : "badge-amber"}">${escaparHtml(inc.estado || "EN_AUDITORIA")}</span>
                    </div>
                    <p style="font-size:0.85rem; margin:8px 0;">${escaparHtml(inc.motivo || "Disputa operativa")}</p>
                    <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                      Jurado (${dictamenes.length}/3): <strong>${votosCulpable}</strong> confirman falta · <strong>${votosExonerado}</strong> exoneran
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                      ${btnEvidencia}
                      ${accionesHtml}
                    </div>
                  </div>
                `;
            })
            .join("");
    }

    async function abrirEvidenciaAuditor(magnetURI, sha256) {
        if (!global.MacondoP2PEvidencia) return alert("Módulo WebTorrent no disponible.");
        const res = await global.MacondoP2PEvidencia.descargarYVerificarEvidenciaMagnet(magnetURI, sha256);
        if (!res.ok) {
            alert(`No se pudo descargar desde peers P2P: ${res.motivo}`);
            return;
        }
        window.open(res.objectUrl, "_blank");
    }

    async function emitirDictamenAuditoria(idIncidente, veredicto) {
        if (veredicto !== "CONFIRMADO" && veredicto !== "EXONERADO") return;

        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();
        if (!miCodigo) return alert("Activa tu Carné PGP primero.");

        const justificacion = prompt(`Escribe breve justificación técnica de tu dictamen (${veredicto}, máx. 240 caracteres):`);
        if (!justificacion || !justificacion.trim()) return;

        const base = obtenerBaseUrl();
        const raiz = obtenerRaizKeyserver();

        try {
            if (!grafoActual.nodos?.[miCodigo]) {
                await global.MacondoWoTKeyserver?.registrarNodoEnKeyserver();
            }

            const dictamen = {
                auditor: miCodigo,
                veredicto,
                justificacion: justificacion.trim().slice(0, 240),
                ts: Date.now()
            };

            const resDict = await fetch(
                `${base}/${raiz}/incidentes/${encodeURIComponent(idIncidente)}/dictamenes/${encodeURIComponent(miCodigo)}.json`,
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(dictamen)
                }
            );
            if (!resDict.ok) {
                throw new Error(`Firebase rechazó el dictamen (HTTP ${resDict.status}). Verifica que no hayas votado antes en este caso.`);
            }

            const inc = grafoActual.incidentes?.[idIncidente] || {};
            const todosDictamenes = { ...(inc.dictamenes || {}), [miCodigo]: dictamen };
            const lista = Object.values(todosDictamenes);
            const cConfirm = lista.filter((d) => d.veredicto === "CONFIRMADO").length;
            const cExon = lista.filter((d) => d.veredicto === "EXONERADO").length;

            if (cConfirm >= 2 || cExon >= 2) {
                const estadoFinal = cConfirm >= 2 ? "CONFIRMADO" : "EXONERADO";
                const patchInc = {
                    id: inc.id || idIncidente,
                    imputado: inc.imputado || "DESCONOCIDO",
                    estado: estadoFinal,
                    resuelto_ts: Date.now()
                };
                const resInc = await fetch(`${base}/${raiz}/incidentes/${encodeURIComponent(idIncidente)}.json`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(patchInc)
                });
                if (!resInc.ok) {
                    logWot("warn", "INCIDENTE_CIERRE", `No se pudo actualizar cierre del incidente: HTTP ${resInc.status}`);
                }
            }

            const nodoActual = grafoActual.nodos?.[miCodigo] || {};
            const nuevoTotalAud = Number(nodoActual.auditorias_completadas || 0) + 1;
            const resNodo = await fetch(`${base}/${raiz}/nodos/${encodeURIComponent(miCodigo)}.json`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ auditorias_completadas: nuevoTotalAud })
            });
            if (!resNodo.ok) {
                logWot("warn", "AUDITORIA_COUNT", `No se pudo actualizar auditorias_completadas: HTTP ${resNodo.status}`);
            }

            alert(
                nuevoTotalAud === 10
                    ? "🏅 ¡Felicitaciones! Completaste 10 auditorías de Minga y ascendiste automáticamente a CERTIFICADOR."
                    : `✅ Dictamen registrado como Minga de Auditoría (${nuevoTotalAud}/10 para Certificador).`
            );
            await refrescarGrafoKeyserver();
        } catch (err) {
            alert(`❌ Error al registrar dictamen: ${err.message}`);
        }
    }

    /**
     * Gobernanza: Voz (comentar) y Voto (aprobar/rechazar) según permisos del árbol
     */
    function renderizarGobernanza() {
        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();
        const est = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(miCodigo, grafoActual);
        const permisos = est?.permisos || [];

        const tieneVoz = permisos.some((p) => p.startsWith("VOZ_"));
        const tieneVoto = permisos.some((p) => p.startsWith("VOTO_"));

        const info = document.getElementById("info-permiso-gobernanza");
        if (info) {
            info.innerHTML = tieneVoto
                ? `🟢 Tienes <strong>VOZ Y VOTO</strong> activos (${escaparHtml(est.etiqueta)}).`
                : tieneVoz
                ? `🟡 Tienes derecho a <strong>VOZ</strong> (${escaparHtml(est.etiqueta)}). Sube al siguiente rango para habilitar VOTO.`
                : `⚪ Modo lectura. Sube a <strong>Cliente Nivel 2</strong> o <strong>Mensajero Oficial</strong> para participar con voz.`;
        }

        const formBox = document.getElementById("form-nueva-propuesta-box");
        if (formBox) formBox.style.display = tieneVoto ? "block" : "none";

        const cont = document.getElementById("lista-propuestas-gobernanza");
        if (!cont) return;

        const propuestas = Object.values(grafoActual.gobernanza || {});
        if (!propuestas.length) {
            cont.innerHTML = `<div class="card" style="text-align:center; color:var(--muted);">No hay propuestas activas en votación.</div>`;
            return;
        }

        cont.innerHTML = propuestas
            .sort((a, b) => (b.ts || 0) - (a.ts || 0))
            .map((p) => {
                const votos = Object.values(p.votos || {});
                const aFavor = votos.filter((v) => v.opcion === "SI").length;
                const enContra = votos.filter((v) => v.opcion === "NO").length;
                const yaVoto = Boolean(miCodigo && p.votos?.[miCodigo]);

                const controlesVoto =
                    tieneVoto && !yaVoto
                        ? `<button class="btn btn-green" onclick="votarPropuesta('${escaparHtml(p.id)}', 'SI')">👍 Votar SÍ</button>
                           <button class="btn btn-red" onclick="votarPropuesta('${escaparHtml(p.id)}', 'NO')">👎 Votar NO</button>`
                        : yaVoto
                        ? `<span class="badge badge-ok">✅ Voto registrado</span>`
                        : "";

                return `
                  <div class="card">
                    <div class="nodo-header">
                      <strong>${escaparHtml(p.titulo)}</strong>
                      <span class="badge">Autor: ${escaparHtml(p.autor)}</span>
                    </div>
                    <p style="font-size:0.85rem; margin:8px 0;">${escaparHtml(p.detalle)}</p>
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                      <span style="font-size:0.8rem; color:var(--cyan);">SÍ: <strong>${aFavor}</strong> · NO: <strong>${enContra}</strong></span>
                      <div style="display:flex; gap:6px;">${controlesVoto}</div>
                    </div>
                  </div>
                `;
            })
            .join("");
    }

    async function publicarPropuestaGobernanza() {
        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();
        const titulo = (document.getElementById("prop-titulo")?.value || "").trim().slice(0, 140);
        const detalle = (document.getElementById("prop-detalle")?.value || "").trim().slice(0, 1000);

        if (!miCodigo || !titulo || !detalle) return alert("Completa título y detalle.");

        const est = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(miCodigo, grafoActual);
        const tieneVoto = (est?.permisos || []).some((p) => p.startsWith("VOTO_"));
        if (!tieneVoto) return alert("Tu rango actual no tiene permiso para publicar propuestas de votación.");

        const id = `PROP_${Date.now()}`;
        const raiz = obtenerRaizKeyserver();

        try {
            const res = await fetch(`${obtenerBaseUrl()}/${raiz}/gobernanza/${id}.json`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, autor: miCodigo, titulo, detalle, ts: Date.now() })
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const inpTit = document.getElementById("prop-titulo");
            const inpDet = document.getElementById("prop-detalle");
            if (inpTit) inpTit.value = "";
            if (inpDet) inpDet.value = "";
            await refrescarGrafoKeyserver();
        } catch (err) {
            alert(`❌ No se pudo publicar la propuesta: ${err.message}`);
        }
    }

    async function votarPropuesta(idProp, opcion) {
        if (opcion !== "SI" && opcion !== "NO") return;
        const carne = obtenerMiCarne();
        const miCodigo = (carne?.codigo || carne?.id_firma_nodal || "").trim().toUpperCase();
        if (!miCodigo) return alert("Activa tu Carné PGP primero.");

        const est = global.MacondoWoTKeyserver?.evaluarNodoEnGrafo(miCodigo, grafoActual);
        const tieneVoto = (est?.permisos || []).some((p) => p.startsWith("VOTO_"));
        if (!tieneVoto) return alert("Tu rango actual no habilita el voto en asamblea.");

        const raiz = obtenerRaizKeyserver();
        try {
            const res = await fetch(
                `${obtenerBaseUrl()}/${raiz}/gobernanza/${encodeURIComponent(idProp)}/votos/${encodeURIComponent(miCodigo)}.json`,
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ votante: miCodigo, opcion, ts: Date.now() })
                }
            );
            if (!res.ok) throw new Error(`HTTP ${res.status} (es posible que ya hayas votado esta propuesta)`);
            await refrescarGrafoKeyserver();
        } catch (err) {
            alert(`❌ No se pudo registrar el voto: ${err.message}`);
        }
    }

    // Inicialización al cargar la PWA
    window.addEventListener("DOMContentLoaded", async () => {
        logWot("log", "INIT", {
            url: window.location.href,
            tieneKeyserver: Boolean(global.MacondoWoTKeyserver),
            tieneContenedorArbol: Boolean(document.getElementById("contenedor-arbol-comunidad")),
            tieneFiltroTexto: Boolean(document.getElementById("filtro-texto")),
            tieneModoVista: Boolean(document.getElementById("modo-vista-arbol"))
        });

        if ("serviceWorker" in navigator) {
            navigator.serviceWorker
                .register("./sw.js")
                .then(() => logWot("log", "SW", "Service Worker registrado."))
                .catch((err) => logWot("warn", "SW", err?.message || err));
        }

        const selEnv = document.getElementById("select-entorno-wot");
        if (selEnv && typeof global.MacondoWoTKeyserver?.obtenerEntornoActivo === "function") {
            selEnv.value = global.MacondoWoTKeyserver.obtenerEntornoActivo();
        }

        const params = new URLSearchParams(window.location.search);
        nodoFocoUrl = (params.get("nodo") || "").trim().toUpperCase();
        const inpFiltro = document.getElementById("filtro-texto");
        if (nodoFocoUrl && inpFiltro) {
            inpFiltro.value = nodoFocoUrl;
        }

        grafoActual = global.MacondoWoTKeyserver?.leerGrafoCache() || grafoActual;
        logWot("log", "CACHE_INICIAL", {
            nodos: Object.keys(grafoActual.nodos || {}).length,
            aristas: Object.keys(grafoActual.aristas_aval || {}).length
        });

        actualizarCabeceraYMetricas();
        renderizarExploradorArbol();
        await refrescarGrafoKeyserver();
    });

    global.cambiarVistaWoT = cambiarVistaWoT;
    global.cambiarEntornoWoT = cambiarEntornoWoT;
    global.refrescarGrafoKeyserver = refrescarGrafoKeyserver;
    global.renderizarExploradorArbol = renderizarExploradorArbol;
    global.zoomYggdrasil = zoomYggdrasil;
    global.prepararRutaHacia = prepararRutaHacia;
    global.calcularYMostrarRuta = calcularYMostrarRuta;
    global.abrirEvidenciaAuditor = abrirEvidenciaAuditor;
    global.emitirDictamenAuditoria = emitirDictamenAuditoria;
    global.publicarPropuestaGobernanza = publicarPropuestaGobernanza;
    global.votarPropuesta = votarPropuesta;
})(window);