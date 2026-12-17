/**
 * ECOSISTEMA MACONDO P2P - ORQUESTADOR MODULAR UNIFICADO (CARNÉ + ÁRBOL DE CONFIANZA/HUMANIDAD + MINGA/MITA)
 * Ubicación: shared/macondo-perfil-carne-ui.js
 */

(function () {
    const STORAGE_ACORDEONES_KEY = "MCN_UI_ACORDEONES_STATE";
    let modulosCargadosPromise = null;

    function cargarSubmodulos() {
        if (!modulosCargadosPromise) {
            modulosCargadosPromise = Promise.all([
                import("./carne-ui/carne-config-sanitizador.js"),
                import("./carne-ui/carne-estilos.js"),
                import("./carne-ui/qr-scanner-modal.js"),
                import("./carne-ui/arbol-confianza-svg.js")
            ]).then(([cfg, estilos, modalQR, arbolSVG]) => ({
                ...cfg,
                ...estilos,
                ...modalQR,
                ...arbolSVG
            }));
        }
        return modulosCargadosPromise;
    }

    function inyectarEstilosAcordeonMacondo() {
        if (document.getElementById("mcn-acordeon-styles")) return;
        const style = document.createElement("style");
        style.id = "mcn-acordeon-styles";
        style.textContent = `
            details.mcn-acordeon {
                padding: 0;
                overflow: hidden;
                transition: border-color 0.2s ease, box-shadow 0.2s ease;
            }
            details.mcn-acordeon > summary.mcn-acordeon-summary {
                list-style: none;
                cursor: pointer;
                padding: 14px 16px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                user-select: none;
                -webkit-tap-highlight-color: transparent;
            }
            details.mcn-acordeon > summary.mcn-acordeon-summary::-webkit-details-marker {
                display: none;
            }
            details.mcn-acordeon > summary.mcn-acordeon-summary:hover {
                background: rgba(255, 255, 255, 0.03);
            }
            .mcn-acordeon-izq {
                display: flex;
                align-items: center;
                gap: 10px;
                min-width: 0;
                flex: 1;
            }
            .mcn-acordeon-icono {
                font-size: 1.25rem;
                flex-shrink: 0;
            }
            .mcn-acordeon-titulos {
                display: flex;
                flex-direction: column;
                min-width: 0;
            }
            .mcn-acordeon-titulos strong {
                font-size: 0.96rem;
                line-height: 1.25;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .mcn-acordeon-titulos small {
                font-size: 0.75rem;
                color: var(--mcn-muted, #94a3b8);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .mcn-acordeon-der {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-shrink: 0;
            }
            .mcn-acordeon-chevron {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 24px;
                height: 24px;
                border-radius: 50%;
                border: 1px solid var(--mcn-border, rgba(255, 255, 255, 0.16));
                font-size: 0.72rem;
                transition: transform 0.22s ease;
            }
            details.mcn-acordeon[open] .mcn-acordeon-chevron {
                transform: rotate(180deg);
            }
            .mcn-acordeon-body {
                padding: 4px 16px 16px 16px;
                border-top: 1px dashed var(--mcn-border, rgba(255, 255, 255, 0.14));
                animation: mcnAcordeonFade 0.18s ease-out;
            }
            @keyframes mcnAcordeonFade {
                from { opacity: 0; transform: translateY(-4px); }
                to { opacity: 1; transform: translateY(0); }
            }
        `;
        document.head.appendChild(style);
    }

    function obtenerEstadoAcordeones() {
        try {
            const raw = sessionStorage.getItem(STORAGE_ACORDEONES_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && typeof parsed === "object") {
                return {
                    identidad: parsed.identidad !== false,
                    arbol: Boolean(parsed.arbol),
                    mingas: Boolean(parsed.mingas)
                };
            }
        } catch {
            // Ignorar storage bloqueado o corrupto
        }
        return { identidad: true, arbol: false, mingas: false };
    }

    function guardarEstadoAcordeon(clave, abierto) {
        try {
            const actual = obtenerEstadoAcordeones();
            actual[clave] = Boolean(abierto);
            sessionStorage.setItem(STORAGE_ACORDEONES_KEY, JSON.stringify(actual));
        } catch {
            // Ignorar error de cuota
        }
    }

    function decodificarTokenQRPayload(tokenRaw) {
        if (!String(tokenRaw || "").startsWith("MCNQR1.")) return null;
        try {
            const b64Url = tokenRaw.split(".")[1] || "";
            const b64 = b64Url.replace(/-/g, "+").replace(/_/g, "/");
            const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
            const bin = atob(padded);
            const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
            return JSON.parse(new TextDecoder().decode(bytes));
        } catch {
            return null;
        }
    }

    /**
     * Sincroniza encuentro humano + aval + rol de red en almacenamiento local sin sobrescribir roles ya resueltos
     */
    function enriquecerUltimoAvalConRol(codigoDestino, rolRedPorDefecto, esPresencialQR = false) {
        let avales = [];
        try {
            avales = JSON.parse(localStorage.getItem("MACONDO_WOT_CONFIANZA") || "[]");
        } catch {
            return;
        }
        if (!Array.isArray(avales) || !avales.length) return;

        const targetIdx = avales.findIndex(
            (a) =>
                (codigoDestino && a.payload?.para_codigo === codigoDestino) ||
                String(a.payload?.para_codigo || "").startsWith("MCNQR1.")
        );
        const idx = targetIdx >= 0 ? targetIdx : 0;
        const reg = avales[idx];
        if (!reg?.payload) return;

        if (String(reg.payload.para_codigo || "").startsWith("MCNQR1.")) {
            const parsed = decodificarTokenQRPayload(reg.payload.para_codigo);
            if (parsed?.iss) reg.payload.para_codigo = String(parsed.iss).toUpperCase();
            if (parsed?.rol && !reg.payload.rol_red) reg.payload.rol_red = String(parsed.rol).toUpperCase();
        }

        if (rolRedPorDefecto && (!reg.payload.rol_red || codigoDestino)) {
            reg.payload.rol_red = rolRedPorDefecto;
        }
        if (esPresencialQR) {
            reg.payload.verificado_qr = true;
        }

        try {
            localStorage.setItem("MACONDO_WOT_CONFIANZA", JSON.stringify(avales));
        } catch {
            // Ignorar fallo de escritura
        }
    }

    function construirTarjetaGobernanzaKeyserver(ui, carne, rol, esCyber) {
        const { escapeHTML } = ui;
        const estadoWoT = window.MacondoWoTKeyserver?.obtenerEstadoPropioEvaluado
            ? window.MacondoWoTKeyserver.obtenerEstadoPropioEvaluado()
            : null;

        const etiquetaNivel = escapeHTML(
            estadoWoT?.etiqueta || (rol === "MENSAJERO" ? "Mensajero Iniciado" : "Cliente Nivel 1")
        );
        const progresoPct = Math.max(0, Math.min(100, Number(estadoWoT?.siguienteNivel?.progresoPct ?? 10)));
        const faltanteTxt = escapeHTML(
            estadoWoT?.siguienteNivel?.faltante || "Sincroniza con la red para actualizar firmas"
        );
        const enMita = Boolean(estadoWoT?.mita?.enMita);
        const esCertificador = Boolean(estadoWoT?.esCertificador);
        const codigo = encodeURIComponent(carne?.codigo || carne?.id_firma_nodal || "");

        const alertaMitaHTML = enMita
            ? `<div class="mcn-lista-item" style="border-left-color: var(--mcn-amber); background: rgba(245, 158, 11, 0.12); margin-bottom: 10px;">
                   <strong style="color: var(--mcn-amber);">⚠️ Mita Activa (${Number(estadoWoT.mita.diasRestantes || 0)} días restantes)</strong><br>
                   <span style="font-size:0.8rem;">${escapeHTML(estadoWoT.mita.motivo || "Reparación pendiente")}. Completa tus tareas restaurativas para recuperar tu rango.</span>
               </div>`
            : "";

        const badgeCertificador = esCertificador
            ? `<span class="mcn-badge" style="border-color: var(--mcn-amber); color: var(--mcn-amber);">🏅 CERTIFICADOR</span>`
            : `<span class="mcn-badge" style="border-color: var(--mcn-accent-soft); color: var(--mcn-accent-soft);">⚖️ AUDITOR MINGA</span>`;

        return `
            <div class="mcn-card" style="border-left-color: var(--mcn-accent-soft);">
                <div class="mcn-titulo">
                    <span>🎖️ ${esCyber ? "_RANGO_Y_ARBOL_COMUNITARIO" : "Rango y Gobernanza en la Red"}</span>
                    ${badgeCertificador}
                </div>

                <p class="mcn-subtitulo" style="margin-bottom: 6px;">
                    Nivel actual: <strong style="color: var(--mcn-accent);">${etiquetaNivel}</strong>
                </p>

                ${alertaMitaHTML}

                <div class="mcn-barra-progreso-bg">
                    <div class="mcn-barra-progreso-fill" style="width: ${progresoPct}%;"></div>
                </div>
                <p class="mcn-subtitulo" style="font-size: 0.78rem; margin-bottom: 12px;">
                    Siguiente meta (${progresoPct}%): <strong>${faltanteTxt}</strong>
                </p>

                <div class="mcn-grid-2" style="margin-bottom: 0;">
                    <a href="../pwa-explorador-wot/index.html?nodo=${codigo}"
                       class="mcn-btn mcn-btn-primario"
                       style="text-decoration: none; text-align: center;">
                        🌳 ${esCyber ? "_ABRIR_EXPLORADOR_ARBOL_WOT" : "Explorar Árbol de la Comunidad"}
                    </a>
                    <button type="button" class="mcn-btn mcn-btn-secundario" data-action="sincronizar-keyserver">
                        🔄 ${esCyber ? "_SINCRONIZAR_KEYSERVER" : "Sincronizar Firmas"}
                    </button>
                </div>
            </div>
        `;
    }

    async function renderizarInterfazCarneMacondo(contenedorId, opciones = {}) {
        const ui = await cargarSubmodulos();
        ui.inyectarEstilosPerfilUniversal();
        inyectarEstilosAcordeonMacondo();

        const contenedor = document.getElementById(contenedorId);
        if (!contenedor) return;

        const rol = (opciones.rol || "CIUDADANO").toUpperCase();
        contenedor.className = ui.detectarClaseTema(rol);

        const carne = window.MacondoIdentidad?.obtenerCarneNormalizado
            ? window.MacondoIdentidad.obtenerCarneNormalizado()
            : ui.leerJSONStorage("MACONDO_MI_CEDULA", null);

        if (!carne || !(carne.codigo || carne.id_firma_nodal)) {
            renderizarPantallaCreacion(ui, contenedor, rol, opciones.onCarneListo);
        } else {
            renderizarPanelPerfilCompleto(ui, contenedor, carne, rol, opciones.onCarneListo);
        }
    }

    function renderizarPantallaCreacion(ui, contenedor, rol, onCarneListo) {
        const { ETIQUETAS_ROL, escapeHTML } = ui;
        const meta = ETIQUETAS_ROL[rol] || ETIQUETAS_ROL.CIUDADANO;
        const esCyber = contenedor.classList.contains("mcn-tema-cyber");

        contenedor.innerHTML = `
            <div class="mcn-card">
                <h3 class="mcn-titulo">${meta.icono} ${esCyber ? "_ACTIVAR_CARNE_DIGITAL_MACONDO" : "Activa tu Carné Digital Macondo"}</h3>
                <p class="mcn-subtitulo">
                    Tu carné funciona en toda la red Macondo sin correos ni contraseñas. Genera llaves criptográficas para firmar QRs de Confianza, Humanidad y Mingas.
                </p>

                <form id="mcn-form-crear-carne">
                    <div class="mcn-grid-2">
                        <div>
                            <label class="mcn-label" for="mcn-inp-nombre">Tu nombre o nombre del local *</label>
                            <input class="mcn-input" id="mcn-inp-nombre" type="text" autocomplete="name" placeholder="${escapeHTML(meta.placeholder)}" required />
                        </div>
                        <div>
                            <label class="mcn-label" for="mcn-inp-tel">Celular de contacto *</label>
                            <input class="mcn-input" id="mcn-inp-tel" type="tel" inputmode="numeric" maxlength="10" placeholder="Ej: 3150000000" required />
                        </div>
                    </div>

                    <div class="mcn-grid-2">
                        <div>
                            <label class="mcn-label" for="mcn-inp-barrio">Barrio o comuna principal *</label>
                            <input class="mcn-input" id="mcn-inp-barrio" type="text" placeholder="Ej: Comuna 8 / Barrio Obrero" required />
                        </div>
                        <div>
                            <label class="mcn-label" for="mcn-inp-invitador">¿Alguien te invitó? (Opcional)</label>
                            <input class="mcn-input" id="mcn-inp-invitador" type="text" autocapitalize="characters" placeholder="Código MCN-XXXX o vacío" />
                        </div>
                    </div>

                    <div style="margin-bottom: 12px;">
                        <label class="mcn-label" for="mcn-inp-proposito">Tu compromiso humano en la red (Opcional)</label>
                        <input class="mcn-input" id="mcn-inp-proposito" type="text" placeholder="Ej: Trato amable, comercio justo y apoyo entre vecinos" />
                    </div>

                    <button type="submit" class="mcn-btn mcn-btn-primario">
                        ✨ ${esCyber ? "_GENERAR_CARNE_Y_FIRMA_QR" : "Activar mi Carné Digital"}
                    </button>
                </form>

                <div style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--mcn-border); text-align: center;">
                    <button type="button" class="mcn-btn mcn-btn-secundario" style="width: 100%;" data-action="recuperar-carne">
                        📂 ${esCyber ? "_RECUPERAR_CON_COPIA_SEGURIDAD (.MACONDO)" : "Recuperar mi cuenta con copia de seguridad"}
                    </button>
                </div>
            </div>
        `;

        contenedor.onclick = (e) => {
            if (e.target.closest('[data-action="recuperar-carne"]')) {
                window.abrirSelectorRecuperarCarne?.();
            }
        };

        document.getElementById("mcn-form-crear-carne").onsubmit = async (e) => {
            e.preventDefault();
            const btnSubmit = e.target.querySelector('button[type="submit"]');
            if (btnSubmit) btnSubmit.disabled = true;

            try {
                if (!window.MacondoIdentidad?.crearCarneDigitalMacondo) {
                    throw new Error("El motor criptográfico de identidad aún está cargando.");
                }

                const nuevoCarne = await window.MacondoIdentidad.crearCarneDigitalMacondo({
                    nombre: document.getElementById("mcn-inp-nombre").value,
                    telefono: document.getElementById("mcn-inp-tel").value,
                    barrio: document.getElementById("mcn-inp-barrio").value,
                    quienTeInvito: document.getElementById("mcn-inp-invitador").value.trim().toUpperCase() || "NODO_SEMILLA",
                    propositoHumano: document.getElementById("mcn-inp-proposito").value,
                    rol
                });

                guardarEstadoAcordeon("identidad", true);
                if (typeof onCarneListo === "function") onCarneListo(nuevoCarne);
                await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
            } catch (err) {
                alert(err?.message || "No se pudo crear el Carné Digital.");
                if (btnSubmit) btnSubmit.disabled = false;
            }
        };
    }

    function renderizarPanelPerfilCompleto(ui, contenedor, carne, rol, onCarneListo) {
        const {
            ETIQUETAS_ROL,
            ROLES_RED_CONFIANZA,
            PLANTILLAS_MINGA,
            PLANTILLAS_MITA,
            escapeHTML,
            leerJSONStorage,
            normalizarCodigoNodo,
            construirArbolConfianzaSVG,
            renderizarDetalleNodo,
            abrirModalActoQRMacondo
        } = ui;

        const meta = ETIQUETAS_ROL[rol] || ETIQUETAS_ROL.CIUDADANO;
        const esCyber = contenedor.classList.contains("mcn-tema-cyber");
        const estadoAcordeones = obtenerEstadoAcordeones();

        const avales = leerJSONStorage("MACONDO_WOT_CONFIANZA", []);
        const mingasYMitas = leerJSONStorage("MACONDO_MINGA_MITA_LEDGER", []);
        const encuentrosHumanos = leerJSONStorage("MACONDO_HUMANIDAD_LEDGER", []);

        const repComunitaria = Number(carne.reputacion?.confianza_comunitaria ?? 60);
        const repOperativa = Number(carne.reputacion?.cumplimiento_operativo ?? 100);
        const nivelHumanidad = Number(carne.humanidad?.nivel_humanidad ?? 70);
        const totalEncuentros = Math.max(
            Number(carne.humanidad?.encuentros_cara_a_cara ?? 0),
            encuentrosHumanos.length,
            avales.filter((a) => a.payload?.verificado_qr).length
        );
        const proposito = escapeHTML(carne.humanidad?.proposito || "Trato digno y apoyo mutuo en mi barrio");

        const arbolSVG = construirArbolConfianzaSVG(carne, avales, esCyber);
        const tarjetaGobernanza = construirTarjetaGobernanzaKeyserver(ui, carne, rol, esCyber);

        const opcionesRolesForm = Object.entries(ROLES_RED_CONFIANZA)
            .filter(([k]) => k !== "NEGOCIO")
            .map(([k, v]) => `<option value="${k}">${v.icono} ${v.titulo}</option>`)
            .join("");

        const htmlMingaMita = mingasYMitas.length
            ? mingasYMitas.slice(0, 6).map((item, idx) => {
                const esMinga = item.payload?.tipo === "MINGA_COOPERATIVA";
                const tituloCrudo = esMinga ? item.payload?.tarea : item.payload?.motivo;
                const tituloBadge = esMinga ? `🌱 Minga: ${escapeHTML(tituloCrudo)}` : `🛠️ Mita: ${escapeHTML(tituloCrudo)}`;
                const estado = escapeHTML(item.payload?.estado || (esMinga ? "EN_PROGRESO" : "EN_REPARACION"));
                const checklist = Array.isArray(item.payload?.checklist) ? item.payload.checklist : [];
                const totalPasos = checklist.length;
                const pasosHechos = checklist.filter((p) => p.hecho).length;
                const pct = totalPasos > 0 ? Math.round((pasosHechos / totalPasos) * 100) : 0;

                const htmlChecklist = totalPasos > 0
                    ? `<ul class="mcn-checklist-ul">
                        ${checklist.map((paso, pIdx) => `
                            <li>
                                <label class="mcn-check-row">
                                    <input type="checkbox" ${paso.hecho ? "checked" : ""}
                                           data-action="toggle-check" data-idx="${idx}" data-paso="${pIdx}" />
                                    <span class="${paso.hecho ? "mcn-check-hecho" : ""}">${escapeHTML(paso.texto)}</span>
                                </label>
                            </li>`).join("")}
                       </ul>`
                    : "";

                return `
                    <div class="mcn-lista-item" style="border-left-color: ${esMinga ? "var(--mcn-accent)" : "var(--mcn-amber)"};">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                            <strong>${tituloBadge}</strong>
                            <span class="mcn-badge" style="font-size:0.7rem; padding:2px 7px;">${pasosHechos}/${totalPasos} (${pct}%)</span>
                        </div>
                        <div class="mcn-barra-progreso-bg">
                            <div class="mcn-barra-progreso-fill" style="width:${pct}%; background:${esMinga ? "var(--mcn-accent)" : "var(--mcn-amber)"};"></div>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
                            <span style="color:var(--mcn-muted); font-size:0.78rem;">Estado: <strong>${estado.replace(/_/g, " ")}</strong></span>
                            <button type="button" class="mcn-btn mcn-btn-secundario" style="min-height:34px; padding:4px 10px; font-size:0.74rem;"
                                    data-action="abrir-qr" data-modo="GENERAR"
                                    data-acto="${esMinga ? "MINGA_VALIDACION" : "MITA_VALIDACION"}"
                                    data-titulo="${escapeHTML(tituloCrudo)}">
                                📱 QR Cierre / Testigo
                            </button>
                        </div>
                        ${htmlChecklist}
                    </div>`;
            }).join("")
            : `<p class="mcn-subtitulo" style="margin:0;">Sin Mingas ni Mitas activas. Crea una o escanea el QR de un compañero para validar su jornada.</p>`;

        contenedor.innerHTML = `
            <!-- ACORDEÓN 1: IDENTIDAD DIGITAL, MÉTRICAS Y RESPALDO -->
            <details class="mcn-card mcn-acordeon" data-acordeon="identidad" ${estadoAcordeones.identidad ? "open" : ""}>
                <summary class="mcn-acordeon-summary">
                    <div class="mcn-acordeon-izq">
                        <span class="mcn-acordeon-icono" aria-hidden="true">${meta.icono}</span>
                        <div class="mcn-acordeon-titulos">
                            <strong>${escapeHTML(carne.nombre)}</strong>
                            <small>${meta.titulo} · Humanidad ${nivelHumanidad}% · Confianza ${repComunitaria}%</small>
                        </div>
                    </div>
                    <div class="mcn-acordeon-der">
                        <span class="mcn-badge" title="Tu código único Macondo">${escapeHTML(carne.codigo)}</span>
                        <span class="mcn-acordeon-chevron" aria-hidden="true">▼</span>
                    </div>
                </summary>

                <div class="mcn-acordeon-body">
                    <p class="mcn-subtitulo" style="margin-top:8px;">
                        Rol: <strong>${meta.titulo}</strong> · Sector: ${escapeHTML(carne.barrio || "Cali")} · Cel: ${escapeHTML(carne.telefono || "No registrado")}
                    </p>

                    <div class="mcn-metricas">
                        <div class="mcn-metrica-box">
                            <div class="mcn-metrica-valor" style="color:var(--mcn-human);">${nivelHumanidad}%</div>
                            <div class="mcn-metrica-lbl">Humanidad Viva</div>
                        </div>
                        <div class="mcn-metrica-box">
                            <div class="mcn-metrica-valor">${repComunitaria}%</div>
                            <div class="mcn-metrica-lbl">Confianza Red</div>
                        </div>
                        <div class="mcn-metrica-box">
                            <div class="mcn-metrica-valor">${repOperativa}%</div>
                            <div class="mcn-metrica-lbl">Cumplimiento</div>
                        </div>
                    </div>

                    <div class="mcn-lista-item" style="border-left-color: var(--mcn-human); margin-bottom:10px; padding:8px 12px;">
                        <span style="font-size:0.74rem; color:var(--mcn-muted);">Mi compromiso humano:</span>
                        <strong style="display:block;">"${proposito}"</strong>
                    </div>

                    <div class="mcn-grid-2" style="margin-bottom:0;">
                        <button type="button" class="mcn-btn mcn-btn-secundario" data-action="descargar-respaldo">
                            💾 ${esCyber ? "_GUARDAR_RESPALDO (.MACONDO)" : "Guardar Copia de Seguridad"}
                        </button>
                        <button type="button" class="mcn-btn mcn-btn-secundario" data-action="recuperar-carne">
                            📂 ${esCyber ? "_CARGAR_OTRO_CARNE" : "Recuperar / Cambiar Carné"}
                        </button>
                    </div>
                </div>
            </details>

            <!-- ACORDEÓN 2: ÁRBOL DE CONFIANZA Y HUMANIDAD UNIFICADO -->
            <details class="mcn-card mcn-acordeon" data-acordeon="arbol" style="border-left-color: var(--mcn-human);" ${estadoAcordeones.arbol ? "open" : ""}>
                <summary class="mcn-acordeon-summary">
                    <div class="mcn-acordeon-izq">
                        <span class="mcn-acordeon-icono" aria-hidden="true">🌳</span>
                        <div class="mcn-acordeon-titulos">
                            <strong>${esCyber ? "_ARBOL_CONFIANZA_Y_HUMANIDAD" : "Árbol de Confianza y Humanidad"}</strong>
                            <small>Avales PGP, órbitas vecinales y encuentros QR</small>
                        </div>
                    </div>
                    <div class="mcn-acordeon-der">
                        <span class="mcn-badge">${avales.length} nodos · ${totalEncuentros} vivos</span>
                        <span class="mcn-acordeon-chevron" aria-hidden="true">▼</span>
                    </div>
                </summary>

                <div class="mcn-acordeon-body">
                    <p class="mcn-subtitulo" style="margin-top:8px;">
                        Avalar a alguien certifica su presencia humana y lo integra a tu red con su rol. Toca un nodo en el árbol para ver o editar su rol.
                    </p>

                    ${arbolSVG}

                    <div id="mcn-detalle-nodo-seleccionado" class="mcn-detalle-nodo-box" style="display:none;"></div>

                    <div class="mcn-grid-2" style="margin-bottom:10px;">
                        <button type="button" class="mcn-btn mcn-btn-primario" data-action="abrir-qr" data-modo="GENERAR" data-acto="AVAL_ARBOL">
                            📱 ${esCyber ? "_MI_QR_AVAL_Y_HUMANIDAD" : "Mostrar QR de Aval y Humanidad"}
                        </button>
                        <button type="button" class="mcn-btn mcn-btn-humano" data-action="abrir-qr" data-modo="ESCANEAR" data-acto="AUTO">
                            📷 ${esCyber ? "_ESCANEAR_QR_COMPAÑERO" : "Escanear QR para Avalar"}
                        </button>
                    </div>

                    <button type="button" class="mcn-btn mcn-btn-secundario" style="width:100%; margin-bottom:10px;"
                            data-action="toggle-panel" data-target="mcn-panel-nuevo-aval">
                        ✍️ ${esCyber ? "_AVALAR_Y_ASIGNAR_ROL_MANUAL" : "Avalar por Código MCN y Asignar Rol"}
                    </button>

                    <div id="mcn-panel-nuevo-aval" class="mcn-panel-desplegable" style="display:none;">
                        <form id="mcn-form-aval">
                            <div class="mcn-grid-2">
                                <div>
                                    <label class="mcn-label" for="mcn-aval-codigo">Código del Carné *</label>
                                    <input class="mcn-input" id="mcn-aval-codigo" autocapitalize="characters" placeholder="Ej: MCN-249FD14E" required />
                                </div>
                                <div>
                                    <label class="mcn-label" for="mcn-aval-nombre">Nombre o comercio *</label>
                                    <input class="mcn-input" id="mcn-aval-nombre" placeholder="Ej: Angela / Tienda Don Pepe" required />
                                </div>
                            </div>

                            <div class="mcn-grid-2">
                                <div>
                                    <label class="mcn-label" for="mcn-aval-rol-red">Rol en tu red de confianza *</label>
                                    <select class="mcn-select" id="mcn-aval-rol-red">
                                        ${opcionesRolesForm}
                                    </select>
                                </div>
                                <div>
                                    <label class="mcn-label" for="mcn-aval-nivel">Órbita de cercanía</label>
                                    <select class="mcn-select" id="mcn-aval-nivel">
                                        <option value="RESPALDO_PLENO" selected>Órbita 1 · Confianza plena (Humano verificado)</option>
                                        <option value="TRABAJO_COMPROBADO">Órbita 2 · Ya trabajamos juntos y cumplió</option>
                                        <option value="CONOCIDO_BARRIO">Órbita 3 · Vecino o local conocido del barrio</option>
                                    </select>
                                </div>
                            </div>

                            <div style="margin-bottom:10px;">
                                <label class="mcn-label" for="mcn-aval-nota">Nota o respaldo humano (opcional)</label>
                                <input class="mcn-input" id="mcn-aval-nota" placeholder="Ej: Nos conocemos en el barrio, siempre puntual" />
                            </div>

                            <button type="submit" class="mcn-btn mcn-btn-primario">🌳💗 Avalar, Certificar Humanidad y Asignar Rol</button>
                        </form>
                    </div>
                </div>
            </details>

            <!-- ACORDEÓN 3: MINGA Y MITA CON VALIDACIÓN POR QR -->
            <details class="mcn-card mcn-acordeon" data-acordeon="mingas" ${estadoAcordeones.mingas ? "open" : ""}>
                <summary class="mcn-acordeon-summary">
                    <div class="mcn-acordeon-izq">
                        <span class="mcn-acordeon-icono" aria-hidden="true">🌿</span>
                        <div class="mcn-acordeon-titulos">
                            <strong>${esCyber ? "_MINGAS_Y_MITAS_QR" : "Mingas y Mitas Comunitarias"}</strong>
                            <small>Jornadas colectivas, turnos restaurativos y checklists QR</small>
                        </div>
                    </div>
                    <div class="mcn-acordeon-der">
                        <span class="mcn-badge">${mingasYMitas.length} registradas</span>
                        <span class="mcn-acordeon-chevron" aria-hidden="true">▼</span>
                    </div>
                </summary>

                <div class="mcn-acordeon-body">
                    <p class="mcn-subtitulo" style="margin-top:8px;">
                        Verifica jornadas colectivas (<strong>Minga</strong>) o turnos restaurativos (<strong>Mita</strong>) escaneando el QR del coordinador o testigo.
                    </p>

                    <div class="mcn-grid-2" style="margin-bottom: 10px;">
                        <button type="button" class="mcn-btn mcn-btn-primario" data-action="abrir-qr" data-modo="ESCANEAR" data-acto="AUTO">
                            📷 ${esCyber ? "_ESCANEAR_QR_MINGA_MITA" : "Escanear QR de Minga / Mita"}
                        </button>
                        <button type="button" class="mcn-btn mcn-btn-secundario" data-action="abrir-qr" data-modo="GENERAR" data-acto="MINGA_VALIDACION" data-titulo="Jornada Comunitaria Barrial">
                            📱 ${esCyber ? "_EMITIR_QR_ASISTENCIA_MINGA" : "Emitir QR de Asistencia Minga"}
                        </button>
                    </div>

                    <div class="mcn-grid-2" style="margin-bottom: 12px;">
                        <button type="button" class="mcn-btn mcn-btn-secundario" data-action="abrir-form-mm" data-tipo="MINGA">
                            🌱 ${esCyber ? "_NUEVA_MINGA_CHECKLIST" : "Crear Checklist Minga"}
                        </button>
                        <button type="button" class="mcn-btn mcn-btn-alerta" data-action="abrir-form-mm" data-tipo="MITA">
                            🛠️ ${esCyber ? "_NUEVA_MITA_CHECKLIST" : "Crear Checklist Mita"}
                        </button>
                    </div>

                    <div id="mcn-panel-crear-minga" class="mcn-panel-desplegable" style="display:none;">
                        <form id="mcn-form-minga">
                            <label class="mcn-label" for="mcn-minga-plantilla">Elige una Minga rápida o escríbela abajo:</label>
                            <select class="mcn-select" id="mcn-minga-plantilla" style="margin-bottom:10px;">
                                <option value="MAPEO_BARRIO">Mapeo y verificación de direcciones del barrio</option>
                                <option value="APOYO_ACOPIO">Apoyo en punto de acopio o comercio aliado</option>
                                <option value="MENTORIA_NUEVO">Mentoría y bienvenida a nuevo miembro</option>
                                <option value="PERSONALIZADA">Otra tarea voluntaria personalizada...</option>
                            </select>
                            <label class="mcn-label" for="mcn-minga-titulo">Nombre de la Minga *</label>
                            <input class="mcn-input" id="mcn-minga-titulo" style="margin-bottom:10px;" required />
                            <label class="mcn-label" for="mcn-minga-pasos">Lista de pasos (1 paso por línea) *</label>
                            <textarea class="mcn-textarea" id="mcn-minga-pasos" style="margin-bottom:10px;" required></textarea>
                            <button type="submit" class="mcn-btn mcn-btn-primario">🌱 Crear Checklist de Minga</button>
                        </form>
                    </div>

                    <div id="mcn-panel-crear-mita" class="mcn-panel-desplegable" style="display:none; border-color:var(--mcn-amber);">
                        <form id="mcn-form-mita">
                            <label class="mcn-label" for="mcn-mita-plantilla">Tipo de reparación (Mita):</label>
                            <select class="mcn-select" id="mcn-mita-plantilla" style="margin-bottom:10px;">
                                <option value="RETRASO_ENTREGA">Retraso o inconveniente en una entrega</option>
                                <option value="ERROR_OPERATIVO">Error en dirección, paquete o coordinación</option>
                                <option value="PERSONALIZADA">Otro acuerdo restaurativo personalizado...</option>
                            </select>
                            <label class="mcn-label" for="mcn-mita-motivo">¿Qué ocurrió? *</label>
                            <input class="mcn-input" id="mcn-mita-motivo" style="margin-bottom:10px;" required />
                            <label class="mcn-label" for="mcn-mita-compromiso">Compromiso de reparación *</label>
                            <input class="mcn-input" id="mcn-mita-compromiso" style="margin-bottom:10px;" required />
                            <label class="mcn-label" for="mcn-mita-pasos">Pasos para reparar y limpiar historial (1 por línea) *</label>
                            <textarea class="mcn-textarea" id="mcn-mita-pasos" style="margin-bottom:10px;" required></textarea>
                            <button type="submit" class="mcn-btn mcn-btn-alerta" style="width:100%;">🛠️ Activar Checklist de Mita</button>
                        </form>
                    </div>

                    ${htmlMingaMita}
                </div>
            </details>

            <!-- TARJETA 4: GOBERNANZA Y KEYSERVER WOT -->
            ${tarjetaGobernanza}
        `;

        // Persistir estado abierto/cerrado de cada acordeón
        contenedor.querySelectorAll("details.mcn-acordeon[data-acordeon]").forEach((det) => {
            det.addEventListener("toggle", () => {
                guardarEstadoAcordeon(det.dataset.acordeon, det.open);
            });
        });

        const aplicarPlantillaMinga = (clave) => {
            const tpl = PLANTILLAS_MINGA[clave];
            document.getElementById("mcn-minga-titulo").value = tpl ? tpl.titulo : "";
            document.getElementById("mcn-minga-pasos").value = tpl ? tpl.pasos.join("\n") : "";
        };

        const aplicarPlantillaMita = (clave) => {
            const tpl = PLANTILLAS_MITA[clave];
            document.getElementById("mcn-mita-motivo").value = tpl ? tpl.titulo : "";
            document.getElementById("mcn-mita-compromiso").value = tpl ? tpl.compromiso : "";
            document.getElementById("mcn-mita-pasos").value = tpl ? tpl.pasos.join("\n") : "";
        };

        aplicarPlantillaMinga("MAPEO_BARRIO");
        aplicarPlantillaMita("RETRASO_ENTREGA");

        document.getElementById("mcn-minga-plantilla").onchange = (e) => aplicarPlantillaMinga(e.target.value);
        document.getElementById("mcn-mita-plantilla").onchange = (e) => aplicarPlantillaMita(e.target.value);

        const manejarAccionElemento = async (el) => {
            const action = el.dataset.action;
            if (action === "abrir-qr") {
                await abrirModalActoQRMacondo(
                    el.dataset.modo || "GENERAR",
                    el.dataset.acto || "AVAL_ARBOL",
                    el.dataset.titulo ? { titulo: el.dataset.titulo } : {},
                    async (resQR) => {
                        if (!resQR?.tipoActo || resQR.tipoActo === "AVAL_ARBOL" || resQR.tipoActo === "HUMANIDAD_VIVA") {
                            enriquecerUltimoAvalConRol(null, "VECINO", true);
                        }
                        await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
                    }
                );
            } else if (action === "descargar-respaldo") {
                window.descargarArchivoCarneMacondo?.();
            } else if (action === "recuperar-carne") {
                window.abrirSelectorRecuperarCarne?.();
            } else if (action === "toggle-panel") {
                const target = document.getElementById(el.dataset.target);
                if (target) target.style.display = target.style.display === "none" ? "block" : "none";
            } else if (action === "abrir-form-mm") {
                const pMinga = document.getElementById("mcn-panel-crear-minga");
                const pMita = document.getElementById("mcn-panel-crear-mita");
                if (el.dataset.tipo === "MINGA") {
                    if (pMita) pMita.style.display = "none";
                    if (pMinga) pMinga.style.display = pMinga.style.display === "none" ? "block" : "none";
                } else {
                    if (pMinga) pMinga.style.display = "none";
                    if (pMita) pMita.style.display = pMita.style.display === "none" ? "block" : "none";
                }
            } else if (action === "inspeccionar-nodo") {
                const idx = Number(el.dataset.idx);
                const listaActual = leerJSONStorage("MACONDO_WOT_CONFIANZA", []);
                renderizarDetalleNodo(listaActual[idx], idx, document.getElementById("mcn-detalle-nodo-seleccionado"));
            } else if (action === "sincronizar-keyserver") {
                el.disabled = true;
                try {
                    if (window.MacondoWoTKeyserver?.registrarNodoEnKeyserver) {
                        await window.MacondoWoTKeyserver.registrarNodoEnKeyserver();
                    }
                    if (window.MacondoWoTKeyserver?.sincronizarGrafoCompleto) {
                        await window.MacondoWoTKeyserver.sincronizarGrafoCompleto(true);
                    }
                    await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
                } catch (err) {
                    alert(err?.message || "No se pudo sincronizar con el Keyserver.");
                    el.disabled = false;
                }
            }
        };

        // Delegación centralizada de clics y teclado accesible (SVG nodos)
        contenedor.onclick = async (e) => {
            const el = e.target.closest("[data-action]");
            if (!el) return;
            await manejarAccionElemento(el);
        };

        contenedor.onkeydown = async (e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            const el = e.target.closest('[role="button"][data-action]');
            if (!el) return;
            e.preventDefault();
            await manejarAccionElemento(el);
        };

        // Delegación de cambios en checklists y edición de rol/órbita en el árbol
        contenedor.onchange = async (e) => {
            const chk = e.target.closest('[data-action="toggle-check"]');
            if (chk) {
                chk.disabled = true;
                const res = await window.MacondoIdentidad.alternarPasoChecklistMingaMita(
                    Number(chk.dataset.idx),
                    Number(chk.dataset.paso)
                );
                if (res?.ok) {
                    if (res.recienCompletado) {
                        alert(
                            res.estado === "REPARADO_SIN_MANCHA"
                                ? "✅ ¡Mita completada al 100%! Tu historial ha quedado limpio y restaurado."
                                : "🌱 ¡Minga completada al 100%! Tu confianza comunitaria ha subido."
                        );
                    }
                    await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
                } else {
                    chk.disabled = false;
                }
                return;
            }

            const selNodo = e.target.closest('[data-action="actualizar-nodo-arbol"]');
            if (selNodo) {
                const idx = Number(selNodo.dataset.idx);
                const campo = selNodo.dataset.campo;
                const listaActual = leerJSONStorage("MACONDO_WOT_CONFIANZA", []);
                if (listaActual[idx]?.payload) {
                    listaActual[idx].payload[campo] = selNodo.value;
                    localStorage.setItem("MACONDO_WOT_CONFIANZA", JSON.stringify(listaActual));
                    await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
                }
            }
        };

        // Envío del formulario unificado: Aval + Humanidad + Rol en la red
        document.getElementById("mcn-form-aval").onsubmit = async (e) => {
            e.preventDefault();
            const btnSubmit = e.target.querySelector('button[type="submit"]');
            if (btnSubmit) btnSubmit.disabled = true;

            try {
                const codigoDestino = normalizarCodigoNodo(document.getElementById("mcn-aval-codigo").value);
                const nombreDestino = document.getElementById("mcn-aval-nombre").value.trim();
                const rolRed = document.getElementById("mcn-aval-rol-red").value;
                const nivelConocimiento = document.getElementById("mcn-aval-nivel").value;
                const comentario = document.getElementById("mcn-aval-nota").value.trim();

                await window.MacondoIdentidad.emitirAvalConfianza({
                    codigoDestino,
                    nombreDestino,
                    nivelConocimiento,
                    rolRed,
                    comentario
                });

                enriquecerUltimoAvalConRol(codigoDestino, rolRed, nivelConocimiento === "RESPALDO_PLENO");

                if (typeof window.MacondoIdentidad.registrarEncuentroHumano === "function") {
                    await window.MacondoIdentidad.registrarEncuentroHumano({
                        codigoCompanero: codigoDestino,
                        nombreCompanero: nombreDestino,
                        contexto: `Aval en red (${ROLES_RED_CONFIANZA[rolRed]?.corto || rolRed})`
                    }).catch(() => {});
                }

                guardarEstadoAcordeon("arbol", true);
                await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
            } catch (err) {
                alert(err?.message || "No se pudo registrar el aval.");
                if (btnSubmit) btnSubmit.disabled = false;
            }
        };

        document.getElementById("mcn-form-minga").onsubmit = async (e) => {
            e.preventDefault();
            const btnSubmit = e.target.querySelector('button[type="submit"]');
            if (btnSubmit) btnSubmit.disabled = true;

            try {
                await window.MacondoIdentidad.registrarMingaVoluntaria({
                    tituloTarea: document.getElementById("mcn-minga-titulo").value,
                    pasosChecklist: document.getElementById("mcn-minga-pasos").value.split("\n")
                });
                guardarEstadoAcordeon("mingas", true);
                await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
            } catch (err) {
                alert(err?.message || "No se pudo crear la Minga.");
                if (btnSubmit) btnSubmit.disabled = false;
            }
        };

        document.getElementById("mcn-form-mita").onsubmit = async (e) => {
            e.preventDefault();
            const btnSubmit = e.target.querySelector('button[type="submit"]');
            if (btnSubmit) btnSubmit.disabled = true;

            try {
                await window.MacondoIdentidad.acordarMitaRestaurativa({
                    motivoIncidente: document.getElementById("mcn-mita-motivo").value,
                    compromisoReparacion: document.getElementById("mcn-mita-compromiso").value,
                    pasosChecklist: document.getElementById("mcn-mita-pasos").value.split("\n")
                });
                guardarEstadoAcordeon("mingas", true);
                await renderizarInterfazCarneMacondo(contenedor.id, { rol, onCarneListo });
            } catch (err) {
                alert(err?.message || "No se pudo activar la Mita.");
                if (btnSubmit) btnSubmit.disabled = false;
            }
        };
    }

    window.renderizarInterfazCarneMacondo = renderizarInterfazCarneMacondo;
    window.montarCarneDigitalMensajeroUI = () => renderizarInterfazCarneMacondo("macondo-perfil-mensajero", { rol: "MENSAJERO" });
    window.montarCarneDigitalCiudadanoUI = () => renderizarInterfazCarneMacondo("macondo-perfil-universal", { rol: "CIUDADANO" });
    window.abrirModalActoQRMacondo = async (modoInicial, tipoActo, meta, contenedorId, rol) => {
        const ui = await cargarSubmodulos();
        ui.inyectarEstilosPerfilUniversal();
        return ui.abrirModalActoQRMacondo(modoInicial, tipoActo, meta, async (resQR) => {
            if (!resQR?.tipoActo || resQR.tipoActo === "AVAL_ARBOL" || resQR.tipoActo === "HUMANIDAD_VIVA") {
                enriquecerUltimoAvalConRol(null, "VECINO", true);
            }
            if (contenedorId) await renderizarInterfazCarneMacondo(contenedorId, { rol });
        });
    };
    window.cerrarModalActoQRMacondo = async () => {
        const ui = await cargarSubmodulos();
        ui.cerrarModalActoQRMacondo();
    };
})();