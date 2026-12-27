/**
 * ICONOGRAFÍA Y TRAZADO SOLARPUNK PARA LEAFLET (MODO VERIFICACIÓN Y RUTA)
 * Ruta: pwa-cliente/modulos/solarpunk-map-icons.js
 */

function sanitizarEtiqueta(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

export const SolarpunkMap = {
    // 1. Brote / Semilla (Validación y ajuste fino de dirección)
    iconoBrote() {
        return L.divIcon({
            className: "pin-solarpunk-wrapper",
            html: `
        <svg viewBox="0 0 48 60" width="42" height="52" aria-hidden="true">
          <defs>
            <filter id="glow-brote" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#F59F00" flood-opacity="0.55"/>
            </filter>
          </defs>
          <g filter="url(#glow-brote)">
            <path d="M24 6 C13 6 6 15 6 25 C6 38 24 54 24 54 C24 54 42 38 42 25 C42 15 35 6 24 6 Z"
                  fill="#132A1C" stroke="#D4A373" stroke-width="2"/>
            <path d="M24 10 C15.5 10 10 17 10 25 C10 35 24 48 24 48 C24 48 38 35 38 25 C38 17 32.5 10 24 10 Z"
                  fill="none" stroke="#A3B18A" stroke-width="0.8" stroke-dasharray="3 2" opacity="0.7"/>
            <path d="M24 37 Q24 25 24 19" stroke="#82C91E" stroke-width="2.2" fill="none" stroke-linecap="round"/>
            <path d="M24 28 Q16 26 15 19 Q21 19 24 28 Z" fill="#51CF66"/>
            <path d="M24 24 Q32 22 33 15 Q27 15 24 24 Z" fill="#94D82D"/>
            <circle cx="24" cy="38" r="3.5" fill="#FFE066" stroke="#D4A373" stroke-width="1"/>
          </g>
        </svg>`,
            iconSize: [42, 52],
            iconAnchor: [21, 47],
            tooltipAnchor: [0, -44]
        });
    },

    // 2. Origen A (Flor Solar / Girasol Art Nouveau)
    iconoOrigenA() {
        return L.divIcon({
            className: "pin-solarpunk-wrapper",
            html: `
        <svg viewBox="0 0 56 70" width="48" height="60" aria-hidden="true">
          <defs>
            <linearGradient id="gradSolarA" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#FFF3BF"/>
              <stop offset="50%" stop-color="#FCC419"/>
              <stop offset="100%" stop-color="#E67700"/>
            </linearGradient>
            <filter id="glow-a" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="3" stdDeviation="3.5" flood-color="#F59F00" flood-opacity="0.6"/>
            </filter>
          </defs>
          <g filter="url(#glow-a)">
            <path d="M28 4 C14 4 4 14 4 28 C4 44 28 65 28 65 C28 65 52 44 52 28 C52 14 42 4 28 4 Z"
                  fill="#1B3B2B" stroke="#F59F00" stroke-width="2.5"/>
            <circle cx="28" cy="27" r="16" fill="none" stroke="#FFE066" stroke-width="2" stroke-dasharray="3 2.5"/>
            <circle cx="28" cy="27" r="12" fill="url(#gradSolarA)" stroke="#FFF9DB" stroke-width="1.2"/>
            <text x="28" y="32.5" font-family="system-ui, sans-serif" font-weight="800" font-size="15" fill="#132A1C" text-anchor="middle">A</text>
          </g>
        </svg>`,
            iconSize: [48, 60],
            iconAnchor: [24, 56],
            tooltipAnchor: [0, -50]
        });
    },

    // 3. Parada Intermedia (Nodo de Savia / Capullo numerado con IDs únicos)
    iconoParada(numero = 1) {
        const numSeguro = sanitizarEtiqueta(numero);
        const uid = String(numero).replace(/[^a-zA-Z0-9_-]/g, "") || "1";
        return L.divIcon({
            className: "pin-solarpunk-wrapper",
            html: `
        <svg viewBox="0 0 44 54" width="38" height="46" aria-hidden="true">
          <defs>
            <linearGradient id="gradParada-${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#FFD43B"/>
              <stop offset="100%" stop-color="#20C997"/>
            </linearGradient>
            <filter id="glow-parada-${uid}" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#20C997" flood-opacity="0.55"/>
            </filter>
          </defs>
          <g filter="url(#glow-parada-${uid})">
            <path d="M22 4 C12 4 5 12 5 22 C5 34 22 50 22 50 C22 50 39 34 39 22 C39 12 32 4 22 4 Z"
                  fill="#0F291E" stroke="url(#gradParada-${uid})" stroke-width="2.2"/>
            <path d="M10 24 Q14 14 22 12 Q30 14 34 24" fill="none" stroke="#D4A373" stroke-width="1.2" opacity="0.85"/>
            <circle cx="22" cy="22" r="10" fill="url(#gradParada-${uid})" stroke="#E6FCF5" stroke-width="1"/>
            <text x="22" y="26.5" font-family="system-ui, sans-serif" font-weight="800" font-size="12" fill="#081C15" text-anchor="middle">${numSeguro}</text>
          </g>
        </svg>`,
            iconSize: [38, 46],
            iconAnchor: [19, 43],
            tooltipAnchor: [0, -38]
        });
    },

    // 4. Destino B (Copa Frondosa / Meta)
    iconoDestinoB() {
        return L.divIcon({
            className: "pin-solarpunk-wrapper",
            html: `
        <svg viewBox="0 0 56 70" width="48" height="60" aria-hidden="true">
          <defs>
            <linearGradient id="gradCopaB" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stop-color="#69DB7C"/>
              <stop offset="100%" stop-color="#2B8A3E"/>
            </linearGradient>
            <filter id="glow-b" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="3" stdDeviation="3.5" flood-color="#51CF66" flood-opacity="0.6"/>
            </filter>
          </defs>
          <g filter="url(#glow-b)">
            <path d="M28 4 C14 4 4 14 4 28 C4 44 28 65 28 65 C28 65 52 44 52 28 C52 14 42 4 28 4 Z"
                  fill="#0B2216" stroke="#51CF66" stroke-width="2.5"/>
            <path d="M28 11 C36.5 11 43 18 43 27 C43 35.5 36.5 42 28 42 C19.5 42 13 35.5 13 27 C13 18 19.5 11 28 11 Z"
                  fill="url(#gradCopaB)" stroke="#D4A373" stroke-width="1.5"/>
            <circle cx="28" cy="27" r="11" fill="#0B2216" opacity="0.25"/>
            <text x="28" y="32.5" font-family="system-ui, sans-serif" font-weight="800" font-size="15" fill="#FFFFFF" text-anchor="middle">B</text>
          </g>
        </svg>`,
            iconSize: [48, 60],
            iconAnchor: [24, 56],
            tooltipAnchor: [0, -50]
        });
    },

    // 5. Ruta animada: Tallo base + flujo de energía/savia
    dibujarRutaAnimada(map, coordenadasLatLng) {
        if (!map || !Array.isArray(coordenadasLatLng) || coordenadasLatLng.length < 2) {
            return null;
        }

        const lineaBase = L.polyline(coordenadasLatLng, {
            color: "#2B8A3E",
            weight: 7,
            opacity: 0.55,
            lineCap: "round",
            lineJoin: "round"
        }).addTo(map);

        const lineaFlujo = L.polyline(coordenadasLatLng, {
            color: "#FFE066",
            weight: 3,
            opacity: 0.95,
            dashArray: "8, 10",
            lineCap: "round",
            lineJoin: "round",
            className: "ruta-solarpunk-flujo"
        }).addTo(map);

        return L.layerGroup([lineaBase, lineaFlujo]);
    }
};

if (typeof window !== "undefined") {
    window.SolarpunkMap = SolarpunkMap;
}