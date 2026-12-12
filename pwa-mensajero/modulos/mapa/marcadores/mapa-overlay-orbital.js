/**
 * PROTOCOLO MACONDO - MENÚ ORBITAL Y OVERLAY RADIAL CYBERPUNK
 * Ubicación: pwa-mensajero/modulos/mapa/marcadores/mapa-overlay-orbital.js
 * Arquitectura: Leaflet Custom Pane Overlay / Orbital UI ($0.00 COP)
 */

export function obtenerClaseMenuRadialOverlay() {
    if (window.MenuRadialOverlayClass) {
        return window.MenuRadialOverlayClass;
    }

    function normalizarLatLngLeaflet(posicion) {
        if (Array.isArray(posicion) && posicion.length >= 2) {
            const lat = Number(posicion[0]);
            const lng = Number(posicion[1]);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                return { lat, lng, valida: true };
            }
        }
        const rawLat = typeof posicion?.lat === "function" ? posicion.lat() : posicion?.lat;
        const rawLng = typeof posicion?.lng === "function" ? posicion.lng() : posicion?.lng;
        const lat = Number(rawLat);
        const lng = Number(rawLng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            return { lat, lng, valida: true };
        }
        return { lat: 3.4516, lng: -76.532, valida: false };
    }

    class MenuRadialOverlay {
        constructor(posicion, handlers = {}) {
            const coords = normalizarLatLngLeaflet(posicion);
            this.posicion = { lat: coords.lat, lng: coords.lng };
            this.coordenadasValidas = coords.valida;
            this.handlers = handlers || {};
            this.container = null;
            this.mapa = null;
            this._onMapMove = this.draw.bind(this);
            this._handleKeyDown = null;
            this.injectStyles();
        }

        injectStyles() {
            if (typeof document === "undefined" || document.getElementById("cyberpunk-orbital-styles")) return;
            const style = document.createElement("style");
            style.id = "cyberpunk-orbital-styles";
            style.textContent = `
                .cyberpunk-cross-menu {
                    position: absolute;
                    width: 150px;
                    height: 150px;
                    transform: translate3d(-50%, -50%, 0);
                    pointer-events: none;
                    z-index: 99999 !important;
                    touch-action: manipulation;
                    will-change: left, top;
                }
                .orbital-ring-bg {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    width: 116px;
                    height: 116px;
                    transform: translate3d(-50%, -50%, 0);
                    border: 1px dashed rgba(0, 229, 255, 0.45);
                    border-radius: 50%;
                    pointer-events: none;
                    box-shadow: 0 0 12px rgba(0, 229, 255, 0.18), inset 0 0 12px rgba(0, 229, 255, 0.15);
                }
                .cyber-btn {
                    position: absolute;
                    width: 38px;
                    height: 38px;
                    background: #0d1117;
                    border: 2px solid var(--neon-cyan, #00e5ff);
                    color: var(--neon-cyan, #00e5ff);
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-family: 'Fira Code', monospace;
                    font-size: 13px;
                    font-weight: bold;
                    cursor: pointer;
                    pointer-events: auto;
                    box-shadow: 0 0 8px rgba(0, 229, 255, 0.65);
                    transition: transform 0.15s ease, background-color 0.15s ease;
                    touch-action: manipulation;
                    -webkit-tap-highlight-color: transparent;
                    user-select: none;
                    box-sizing: border-box;
                }
                .cyber-btn:active {
                    background: var(--neon-cyan, #00e5ff);
                    color: #0d1117;
                    transform: scale(1.12);
                }
                .cyber-btn.danger {
                    border-color: var(--neon-magenta, #ff3366);
                    color: var(--neon-magenta, #ff3366);
                    box-shadow: 0 0 8px rgba(255, 51, 102, 0.65);
                }
                .cyber-btn.danger:active {
                    background: var(--neon-magenta, #ff3366);
                    color: #0d1117;
                }
                .cyber-btn.amber {
                    border-color: var(--neon-amber, #ffb300);
                    color: var(--neon-amber, #ffb300);
                    box-shadow: 0 0 8px rgba(255, 179, 0, 0.65);
                }
                .cyber-btn.amber:active {
                    background: var(--neon-amber, #ffb300);
                    color: #0d1117;
                }
                .cyber-btn.green {
                    border-color: var(--neon-green, #39ff14);
                    color: var(--neon-green, #39ff14);
                    box-shadow: 0 0 8px rgba(57, 255, 20, 0.65);
                }
                .cyber-btn.green:active {
                    background: var(--neon-green, #39ff14);
                    color: #0d1117;
                }
                .cyber-btn-norte    { top: 16px;  left: 56px; }
                .cyber-btn-noreste  { top: 33px;  left: 97px; }
                .cyber-btn-este     { top: 74px;  left: 114px; }
                .cyber-btn-sudeste  { top: 115px; left: 97px; }
                .cyber-btn-sur      { top: 132px; left: 56px; }
                .cyber-btn-suroeste { top: 115px; left: 15px; }
                .cyber-btn-oeste    { top: 74px;  left: -2px; }
                .cyber-btn-noroeste { top: 33px;  left: 15px; }
            `;
            document.head.appendChild(style);
        }

        addTo(mapa) {
            this.setMap(mapa);
            return this;
        }

        setMap(mapa) {
            if (this.mapa) {
                this.onRemove();
            }
            if (!mapa) {
                return;
            }
            this.mapa = mapa;
            this.onAdd();
            this.draw();
        }

        onAdd() {
            this.container = document.createElement("div");
            this.container.className = "cyberpunk-cross-menu";
            this.container.innerHTML = `
                <div class="orbital-ring-bg"></div>
                <button type="button" class="cyber-btn cyber-btn-norte" title="Editar Parada (N)" aria-label="Editar">✏️</button>
                <button type="button" class="cyber-btn cyber-btn-noreste amber" title="Subir en Secuencia (NE)" aria-label="Secuencia">▲</button>
                <button type="button" class="cyber-btn cyber-btn-este" title="Mover Punto Geodésico (E)" aria-label="Mover">📍</button>
                <button type="button" class="cyber-btn cyber-btn-sudeste green" title="Llamar Cliente (SE)" aria-label="Llamar">📞</button>
                <button type="button" class="cyber-btn cyber-btn-sur danger" title="Eliminar Parada (S)" aria-label="Eliminar">🗑️</button>
                <button type="button" class="cyber-btn cyber-btn-suroeste" title="Copiar Coordenadas (SO)" aria-label="Copiar">📋</button>
                <button type="button" class="cyber-btn cyber-btn-oeste amber" title="Reportar Novedad / Evidencias (O)" aria-label="Reportar">📷</button>
                <button type="button" class="cyber-btn cyber-btn-noroeste green" title="Viajar con GPS (NO)" aria-label="Viajar">🧭</button>
            `;
            this.attachEvents();

            this._handleKeyDown = (e) => {
                if (e.key === "Escape") this.cerrar();
            };
            document.addEventListener("keydown", this._handleKeyDown);

            if (this.mapa && typeof this.mapa.getPanes === "function") {
                const panes = this.mapa.getPanes();
                const paneDestino = panes?.popupPane || panes?.overlayPane || this.mapa.getContainer();
                if (paneDestino) {
                    paneDestino.appendChild(this.container);
                }
                this.mapa.on("move zoom viewreset", this._onMapMove);
            }
        }

        onRemove() {
            if (this._handleKeyDown) {
                document.removeEventListener("keydown", this._handleKeyDown);
                this._handleKeyDown = null;
            }
            if (this.mapa && typeof this.mapa.off === "function") {
                this.mapa.off("move zoom viewreset", this._onMapMove);
            }
            if (this.container && this.container.parentNode) {
                this.container.parentNode.removeChild(this.container);
            }
            this.container = null;
            this.mapa = null;
            if (window.overlayMenuActivo === this) {
                window.overlayMenuActivo = null;
            }
        }

        attachEvents() {
            if (!this.container) return;

            ["pointerdown", "touchstart", "click", "dblclick"].forEach((evtName) => {
                this.container.addEventListener(
                    evtName,
                    (e) => {
                        e.stopPropagation();
                    },
                    { passive: true }
                );
            });

            const bindAction = (selector, actionName, handler) => {
                const btn = this.container.querySelector(selector);
                if (btn) {
                    btn.addEventListener("click", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        console.log(`📢 [MENU_ORBITAL]: Acción ${actionName} ejecutada`);
                        if (typeof handler === "function") handler();
                        this.cerrar();
                    });
                }
            };

            bindAction(".cyber-btn-norte", "NORTE (Editar)", this.handlers.onEdit);
            bindAction(".cyber-btn-noreste", "NORESTE (Mover Secuencia)", this.handlers.onSequence);
            bindAction(".cyber-btn-este", "ESTE (Mover Punto)", this.handlers.onMove);
            bindAction(".cyber-btn-sudeste", "SUDESTE (Llamar)", this.handlers.onCall);
            bindAction(".cyber-btn-sur", "SUR (Eliminar)", this.handlers.onDelete);
            bindAction(".cyber-btn-suroeste", "SUROESTE (Copiar GPS)", this.handlers.onCopyGPS);
            bindAction(".cyber-btn-oeste", "OESTE (Reportar/Evidencias)", this.handlers.onReport);
            bindAction(".cyber-btn-noroeste", "NOROESTE (Viajar GPS)", this.handlers.onExternalNav);
        }

        draw() {
            if (!this.mapa || !this.container || typeof this.mapa.latLngToLayerPoint !== "function") return;
            const point = this.mapa.latLngToLayerPoint([this.posicion.lat, this.posicion.lng]);
            if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

            const margen = 84;
            const size = typeof this.mapa.getSize === "function" ? this.mapa.getSize() : null;
            let x = point.x;
            let y = point.y;

            if (size && typeof this.mapa.containerPointToLayerPoint === "function") {
                const minC = this.mapa.containerPointToLayerPoint([margen, margen]);
                const maxC = this.mapa.containerPointToLayerPoint([
                    Math.max(margen, size.x - margen),
                    Math.max(margen, size.y - margen)
                ]);
                if (minC && maxC) {
                    x = Math.min(Math.max(x, minC.x), maxC.x);
                    y = Math.min(Math.max(y, minC.y), maxC.y);
                }
            }

            this.container.style.left = `${x}px`;
            this.container.style.top = `${y}px`;
        }

        cerrar() {
            this.setMap(null);
        }
    }

    window.MenuRadialOverlayClass = MenuRadialOverlay;
    return MenuRadialOverlay;
}

if (typeof window !== "undefined") {
    window.obtenerClaseMenuRadialOverlay = obtenerClaseMenuRadialOverlay;
}