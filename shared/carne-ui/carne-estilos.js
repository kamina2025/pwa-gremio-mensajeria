/**
 * ECOSISTEMA MACONDO P2P - HOJA DE ESTILOS DUAL (SOLARPUNK + CYBERPUNK + MODAL QR)
 * Ubicación: shared/carne-ui/carne-estilos.js
 */

export function inyectarEstilosPerfilUniversal() {
    if (document.getElementById("estilos-macondo-carne-ui")) return;
    const style = document.createElement("style");
    style.id = "estilos-macondo-carne-ui";
    style.textContent = `
        .mcn-wrap {
            --mcn-bg: linear-gradient(160deg, rgba(12, 34, 27, 0.96), rgba(7, 22, 18, 0.98));
            --mcn-surface: rgba(6, 17, 14, 0.82);
            --mcn-border: rgba(52, 211, 153, 0.32);
            --mcn-accent: #10b981;
            --mcn-accent-soft: #6ee7b7;
            --mcn-accent-text: #042f2e;
            --mcn-amber: #fbbf24;
            --mcn-human: #f472b6;
            --mcn-text: #ecfdf5;
            --mcn-muted: #a7f3d0;
            --mcn-radius: 16px;
            --mcn-btn-radius: 10px;
            --mcn-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            --mcn-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .mcn-wrap.mcn-tema-cyber {
            --mcn-bg: #12091b;
            --mcn-surface: #0c080f;
            --mcn-border: #291f33;
            --mcn-accent: var(--neon-green, #00ff66);
            --mcn-accent-soft: var(--neon-cyan, #00e5ff);
            --mcn-accent-text: #05070a;
            --mcn-amber: var(--neon-amber, #ffaa00);
            --mcn-human: var(--neon-purple, #d946ef);
            --mcn-text: #f1ecf5;
            --mcn-muted: #9ca3af;
            --mcn-radius: 4px;
            --mcn-btn-radius: 2px;
            --mcn-font: var(--cyber-font, "Fira Code", "JetBrains Mono", monospace);
            --mcn-mono: var(--cyber-font, "Fira Code", "JetBrains Mono", monospace);
        }
        .mcn-card {
            background: var(--mcn-bg);
            border: 1px solid var(--mcn-border);
            border-radius: var(--mcn-radius);
            padding: 16px;
            color: var(--mcn-text);
            font-family: var(--mcn-font);
            margin-bottom: 14px;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
        }
        .mcn-tema-cyber .mcn-card { border-left: 3px solid var(--mcn-accent); box-shadow: none; }
        .mcn-titulo {
            margin: 0 0 6px 0;
            font-size: 1.05rem;
            font-weight: 700;
            color: var(--mcn-accent-soft);
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 8px;
        }
        .mcn-tema-cyber .mcn-titulo { text-transform: uppercase; letter-spacing: 0.5px; font-size: 0.94rem; }
        .mcn-subtitulo { margin: 0 0 12px 0; font-size: 0.85rem; color: var(--mcn-muted); line-height: 1.45; }
        .mcn-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 12px; }
        .mcn-label { display: block; font-size: 0.78rem; color: var(--mcn-muted); margin-bottom: 5px; font-weight: 600; }
        .mcn-tema-cyber .mcn-label { text-transform: uppercase; color: var(--mcn-accent-soft); font-size: 0.72rem; }
        .mcn-input, .mcn-select, .mcn-textarea {
            width: 100%;
            box-sizing: border-box;
            min-height: 44px;
            padding: 10px 12px;
            border-radius: var(--mcn-btn-radius);
            border: 1px solid var(--mcn-border);
            background: var(--mcn-surface);
            color: #ffffff;
            font-family: inherit;
            font-size: 16px;
        }
        .mcn-textarea { min-height: 76px; resize: vertical; }
        .mcn-btn {
            cursor: pointer;
            border: none;
            border-radius: var(--mcn-btn-radius);
            min-height: 44px;
            padding: 10px 14px;
            font-family: inherit;
            font-weight: 700;
            font-size: 0.85rem;
            touch-action: manipulation;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
        }
        .mcn-btn:active { transform: scale(0.98); }
        .mcn-btn-primario { background: var(--mcn-accent); color: var(--mcn-accent-text); width: 100%; }
        .mcn-btn-secundario { background: rgba(16, 185, 129, 0.12); color: var(--mcn-accent-soft); border: 1px solid var(--mcn-accent-soft); }
        .mcn-tema-cyber .mcn-btn-secundario { background: transparent; text-transform: uppercase; font-size: 0.76rem; }
        .mcn-btn-alerta { background: rgba(245, 158, 11, 0.14); color: var(--mcn-amber); border: 1px solid var(--mcn-amber); }
        .mcn-tema-cyber .mcn-btn-alerta { background: transparent; text-transform: uppercase; font-size: 0.76rem; }
        .mcn-btn-humano { background: rgba(244, 114, 182, 0.14); color: var(--mcn-human); border: 1px solid var(--mcn-human); }
        .mcn-tema-cyber .mcn-btn-humano { background: transparent; text-transform: uppercase; font-size: 0.76rem; }
        .mcn-badge {
            background: rgba(16, 185, 129, 0.16);
            border: 1px solid var(--mcn-accent);
            color: var(--mcn-accent);
            padding: 4px 10px;
            border-radius: var(--mcn-btn-radius);
            font-size: 0.78rem;
            font-weight: 700;
            font-family: var(--mcn-mono);
            max-width: 100%;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            display: inline-block;
            vertical-align: middle;
        }
        .mcn-chip-rol {
            background: rgba(244, 114, 182, 0.14);
            border: 1px solid var(--mcn-human);
            color: var(--mcn-human);
            padding: 2px 8px;
            border-radius: 99px;
            font-size: 0.72rem;
            font-weight: 700;
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }
        .mcn-metricas { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 14px 0; }
        .mcn-metrica-box { background: var(--mcn-surface); border: 1px solid var(--mcn-border); border-radius: var(--mcn-btn-radius); padding: 10px 6px; text-align: center; }
        .mcn-metrica-valor { font-size: 1.18rem; font-weight: 800; color: var(--mcn-accent); font-family: var(--mcn-mono); }
        .mcn-metrica-lbl { font-size: 0.72rem; color: var(--mcn-muted); margin-top: 2px; }
        .mcn-arbol-contenedor { background: var(--mcn-surface); border: 1px solid var(--mcn-border); border-radius: var(--mcn-radius); padding: 10px; margin-bottom: 12px; text-align: center; }
        .mcn-arbol-svg { width: 100%; max-width: 380px; height: auto; display: block; margin: 0 auto; }
        .mcn-nodo-interactivo { cursor: pointer; }
        .mcn-leyenda-anillos { display: flex; justify-content: center; flex-wrap: wrap; gap: 10px; font-size: 0.74rem; color: var(--mcn-muted); margin-top: 6px; }
        .mcn-detalle-nodo-box { background: rgba(16, 185, 129, 0.08); border: 1px solid var(--mcn-accent-soft); border-radius: var(--mcn-btn-radius); padding: 10px 12px; margin-bottom: 12px; font-size: 0.84rem; }
        .mcn-lista-item { background: var(--mcn-surface); border: 1px solid var(--mcn-border); border-left: 3px solid var(--mcn-accent); padding: 12px; border-radius: var(--mcn-btn-radius); margin-bottom: 10px; font-size: 0.85rem; }
        .mcn-barra-progreso-bg { width: 100%; height: 7px; background: rgba(255, 255, 255, 0.1); border-radius: 99px; overflow: hidden; margin: 8px 0; }
        .mcn-barra-progreso-fill { height: 100%; background: var(--mcn-accent); transition: width 0.25s ease; }
        .mcn-checklist-ul { list-style: none; margin: 8px 0 0 0; padding: 0; }
        .mcn-check-row { display: flex; align-items: flex-start; gap: 10px; padding: 7px 6px; border-radius: 6px; cursor: pointer; }
        .mcn-check-row input[type="checkbox"] { width: 20px; height: 20px; accent-color: var(--mcn-accent); flex-shrink: 0; }
        .mcn-check-hecho { text-decoration: line-through; opacity: 0.65; }
        .mcn-panel-desplegable { background: var(--mcn-surface); border: 1px dashed var(--mcn-border); border-radius: var(--mcn-btn-radius); padding: 12px; margin-bottom: 12px; }
        .mcn-qr-overlay {
            position: fixed;
            inset: 0;
            background: rgba(3, 8, 12, 0.9);
            backdrop-filter: blur(6px);
            z-index: 999999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 14px;
        }
        .mcn-qr-modal {
            background: #0b1318;
            border: 2px solid #00e5ff;
            border-radius: 14px;
            width: 100%;
            max-width: 420px;
            max-height: 92vh;
            overflow-y: auto;
            padding: 16px;
            color: #ecfdf5;
            font-family: system-ui, -apple-system, sans-serif;
        }
        .mcn-qr-video {
            width: 100%;
            max-height: 260px;
            background: #000;
            border-radius: 10px;
            border: 1px solid #00ff66;
            object-fit: cover;
        }
    `;
    document.head.appendChild(style);
}

export function detectarClaseTema(rol) {
    const esCyber =
        document.body?.classList.contains("cyber-theme") ||
        rol === "MENSAJERO" ||
        rol === "BODEGA" ||
        rol === "NEGOCIO";
    return esCyber ? "mcn-wrap mcn-tema-cyber" : "mcn-wrap";
}