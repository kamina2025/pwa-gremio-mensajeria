/**
 * PROTOCOLO MACONDO - MENÚ ORBITAL Y OVERLAY RADIAL CYBERPUNK (MODO RUTA & MODO PEDIDO)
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
        constructor(posicion, handlers = {}, opciones = {}) {
            const coords = normalizarLatLngLeaflet(posicion);
            this.posicion = { lat: coords.lat, lng: coords.lng };
            this.coordenadasValidas = coords.valida;
            this.handlers = handlers || {};
            this.modo = String(opciones.modo || this.detectarModoAutomatico()).toLowerCase();
            this.container = null;
            this.mapa = null;
            this._onMapMove = this.draw.bind(this);
            this._handleKeyDown = null;
            this.injectStyles();
        }

        detectarModoAutomatico() {
            if (typeof window.esModoPedidoActivo === "function") {
                return window.esModoPedidoActivo() ? "pedido" : "ruta";
            }

            if (window.modoOperacionMapa === "ruta" || window.modoOperacionMapa === "pedido") {
                return window.modoOperacionMapa;
            }

            const parada = this.handlers?.parada;
            if (
                parada &&
                (parada.contratoId ||
                    parada.tipoParada === "RECOGIDA" ||
                    parada.tipoParada === "ENTREGA" ||
                    /^#?(SOL|MAC|CTR)-/i.test(String(parada.id || "")))
            ) {
                return "pedido";
            }

            return "ruta";
        }

        injectStyles() {
            if (typeof document === "undefined" || document.getElementById("cyberpunk-orbital-styles")) return;
            const style = document.createElement("style");
            style.id = "cyberpunk-orbital-styles";
            style.textContent = `
                .cyberpunk-cross-menu {
                    position: absolute;
                    width: 156px;
                    height: 156px;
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
                    width: 118px;
                    height: 118px;
                    transform: translate3d(-50%, -50%, 0);
                    border: 1px dashed rgba(0, 229, 255, 0.45);
                    border-radius: 50%;
                    pointer-events: none;
                    box-shadow: 0 0 12px rgba(0, 229, 255, 0.18), inset 0 0 12px rgba(0, 229, 255, 0.15);
                }
                .cyberpunk-cross-menu.modo-pedido .orbital-ring-bg {
                    border-color: rgba(57, 255, 20, 0.55);
                    box-shadow: 0 0 14px rgba(57, 255, 20, 0.25), inset 0 0 12px rgba(57, 255, 20, 0.16);
                }
                .cyber-btn {
                    position: absolute;
                    width: 38px;
                    height: 38px;
                    margin-left: -19px;
                    margin-top: -19px;
                    background: #0d1117;
                    border: 2px solid var(--neon-cyan, #00e5ff);
                    color: var(--neon-cyan, #00e5ff);
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-family: 'Fira Code', monospace;
                    font-size: 14px;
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
                .cyber-btn:active, .cyber-btn:hover {
                    background: var(--neon-cyan, #00e5ff);
                    color: #0d1117;
                    transform: scale(1.14);
                }
                .cyber-btn.danger {
                    border-color: var(--neon-magenta, #ff3366);
                    color: var(--neon-magenta, #ff3366);
                    box-shadow: 0 0 8px rgba(255, 51, 102, 0.65);
                }
                .cyber-btn.danger:active, .cyber-btn.danger:hover {
                    background: var(--neon-magenta, #ff3366);
                    color: #0d1117;
                }
                .cyber-btn.amber {
                    border-color: var(--neon-amber, #ffb300);
                    color: var(--neon-amber, #ffb300);
                    box-shadow: 0 0 8px rgba(255, 179, 0, 0.65);
                }
                .cyber-btn.amber:active, .cyber-btn.amber:hover {
                    background: var(--neon-amber, #ffb300);
                    color: #0d1117;
                }
                .cyber-btn.green {
                    border-color: var(--neon-green, #39ff14);
                    color: var(--neon-green, #39ff14);
                    box-shadow: 0 0 8px rgba(57, 255, 20, 0.65);
                }
                .cyber-btn.green:active, .cyber-btn.green:hover {
                    background: var(--neon-green, #39ff14);
                    color: #0d1117;
                }
            `;
            document.head.appendChild(style);
        }

        obtenerAccionesOrbitales() {
            if (this.modo === "pedido") {
                return [
                    { key: "edit", icono: "✏️", titulo: "Editar Parada", clase: "", handler: this.handlers.onEdit },
                    { key: "move", icono: "📍", titulo: "Mover Punto Geodésico", clase: "", handler: this.handlers.onMove },
                    { key: "call", icono: "📞", titulo: "Llamar Cliente", clase: "green", handler: this.handlers.onCall },
                    { key: "copy", icono: "📋", titulo: "Copiar Coordenadas", clase: "", handler: this.handlers.onCopyGPS },
                    { key: "report", icono: "📷", titulo: "Reportar Novedad y Evidencias", clase: "amber", handler: this.handlers.onReport },
                    { key: "nav", icono: "🧭", titulo: "Viajar con GPS", clase: "green", handler: this.handlers.onExternalNav }
                ];
            }

            return [
                { key: "edit", icono: "✏️", titulo: "Editar Parada (N)", clase: "", handler: this.handlers.onEdit },
                { key: "seq", icono: "▲", titulo: "Subir en Secuencia (NE)", clase: "amber", handler: this.handlers.onSequence },
                { key: "move", icono: "📍", titulo: "Mover Punto Geodésico (E)", clase: "", handler: this.handlers.onMove },
                { key: "call", icono: "📞", titulo: "Llamar Cliente (SE)", clase: "green", handler: this.handlers.onCall },
                { key: "del", icono: "🗑️", titulo: "Eliminar Parada (S)", clase: "danger", handler: this.handlers.onDelete },
                { key: "copy", icono: "📋", titulo: "Copiar Coordenadas (SO)", clase: "", handler: this.handlers.onCopyGPS },
                { key: "report", icono: "📷", titulo: "Reportar Novedad / Evidencias (O)", clase: "amber", handler: this.handlers.onReport },
                { key: "nav", icono: "🧭", titulo: "Viajar con GPS (NO)", clase: "green", handler: this.handlers.onExternalNav }
            ];
        }

        addTo(mapa) {
            this.setMap(mapa);
            return this;
        }

        setMap(mapa) {
            if (this.mapa) {
                this.onRemove();
            }
            if (!mapa) return;
            this.mapa = mapa;
            this.onAdd();
            this.draw();
        }

        onAdd() {
            this.container = document.createElement("div");
            this.container.className = `cyberpunk-cross-menu modo-${this.modo}`;

            const ring = document.createElement("div");
            ring.className = "orbital-ring-bg";
            this.container.appendChild(ring);

            const acciones = this.obtenerAccionesOrbitales();
            const total = acciones.length;
            const centro = 78;
            const radio = 58;

            acciones.forEach((acc, idx) => {
                const anguloRad = (-Math.PI / 2) + (idx * (2 * Math.PI)) / total;
                const left = Math.round(centro + radio * Math.cos(anguloRad));
                const top = Math.round(centro + radio * Math.sin(anguloRad));

                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = `cyber-btn ${acc.clase}`.trim();
                btn.style.left = `${left}px`;
                btn.style.top = `${top}px`;
                btn.title = acc.titulo;
                btn.setAttribute("aria-label", acc.titulo);
                btn.textContent = acc.icono;

                btn.addEventListener("click", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (navigator.vibrate) navigator.vibrate(25);
                    console.log(`📢 [MENU_ORBITAL:${this.modo.toUpperCase()}]: ${acc.titulo}`);
                    if (typeof acc.handler === "function") acc.handler();
                    this.cerrar();
                });

                this.container.appendChild(btn);
            });

            ["pointerdown", "touchstart", "click", "dblclick"].forEach((evtName) => {
                this.container.addEventListener(
                    evtName,
                    (e) => {
                        e.stopPropagation();
                    },
                    { passive: true }
                );
            });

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

        draw() {
            if (!this.mapa || !this.container || typeof this.mapa.latLngToLayerPoint !== "function") return;
            const point = this.mapa.latLngToLayerPoint([this.posicion.lat, this.posicion.lng]);
            if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

            const margenSuperior = 84;
            const margenInferior = this.modo === "pedido" ? 148 : 88;
            const size = typeof this.mapa.getSize === "function" ? this.mapa.getSize() : null;
            let x = point.x;
            let y = point.y;

            if (size && typeof this.mapa.containerPointToLayerPoint === "function") {
                const minC = this.mapa.containerPointToLayerPoint([margenSuperior, margenSuperior]);
                const maxC = this.mapa.containerPointToLayerPoint([
                    Math.max(margenSuperior, size.x - margenSuperior),
                    Math.max(margenSuperior, size.y - margenInferior)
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