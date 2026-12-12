# 🌐 [NOMBRE_PROYECTO] — Logística y Mensajería Cotidiana (Macondo P2P)

> **Infraestructura abierta, *Local-First* y cooperativa para domicilios, mandados y distribución urbana sin intermediarios extractivos.**

**[NOMBRE_PROYECTO]** es la aplicación cotidiana de movilidad, mensajería exprés y distribución barrial integrada dentro del ecosistema **Macondo P2P**. Conecta directamente a ciudadanos, comercios locales y mensajeros independientes o agrupados en cooperativas mediante reglas transparentes, persistencia fuera de línea y gobernanza comunitaria.

---

## 🎯 Principios del Modelo

- **0% Comisión a Comercios y 100% Honorario al Mensajero:** El valor del trayecto (calculado por distancia y tiempo real) va íntegro al trabajador. Los negocios aliados publican sus productos a precio real de mostrador.
- **Sostenibilidad Transparente ($500 COP por servicio):** Cada orden operativa genera un aporte fijo de **$500 COP**, distribuido equitativamente:
  - **$250 COP (50%) — Arca Común Cooperativa:** Fondo mutual administrado por los grupos cooperativos para auxilios, reparaciones y préstamos sin interés (con mora únicamente por incumplimiento).
  - **$250 COP (50%) — Desarrollo y Mantenimiento:** Sostenimiento abierto del código, mapas e infraestructura. *(Los mensajeros independientes sin cooperativa aportan únicamente este tramo para mantener su visibilidad operativa al 100%).*
- **Fricción Gradual, Cero Bloqueos Punitivos:** El incumplimiento en el reporte del aporte ajusta gradualmente la visibilidad en el *pool* de pedidos y pausa beneficios del arca común, sin desconectar ni expulsar arbitrariamente al trabajador.
- **Reputación Desacoplada y Gobernanza Semestral:**
  - La **Reputación Operativa** en [NOMBRE_PROYECTO] se mide por cumplimiento de entregas, ausencia de incidencias y reciprocidad, de forma independiente a la reputación social general en Macondo P2P.
  - Cada **6 meses**, los participantes con cumplimiento íntegro reciben un **token de reputación intransferible** que otorga voz y voto en las decisiones de la plataforma.

---

## 🧩 Arquitectura del Ecosistema

El repositorio está estructurado como un monorepo desacoplado de aplicaciones web progresivas (**PWA**) con arquitectura **Local-First** (`IndexedDB` + `localStorage` + `Service Workers`):

```text
pwa-gremio-mensajeria/
├── pwa-cliente/        # Terminal ciudadana y directorio de comercios aliados (Estética Solarpunk)
├── pwa-mensajero/      # Consola táctica del mensajero: rutas, GPS, zonificación y libro contable
├── pwa-bodega/         # Módulo de despacho por lotes, OCR/IA y modelo de créditos (1 CR = $500 COP)
└── api.php             # Endpoint ligero de respaldo y sincronización de estado
```

---

## 🛠️ Stack Tecnológico

- **Frontend:** HTML5, CSS3 modular (*Skeuomorphism Blueprint* & *Solarpunk*), JavaScript Vanilla (ES6+ Modules sin *bundlers* pesados).
- **Cartografía y Geocodificación:** Leaflet + OpenStreetMap / Photon + utilidades geodésicas Haversine y zonificación GeoJSON.
- **Persistencia y Sincronización:** `IndexedDB` + `localStorage` como fuente primaria (*offline-first*), con sincronización hacia Firebase Realtime Database, nodos P2P (WebTorrent para evidencias) y respaldo ligero.
- **Ingesta Inteligente:** Procesamiento local de manifiestos y tirillas mediante Tesseract.js, PDF.js, SheetJS y soporte opcional de Gemini API con respaldo heurístico.

---

## 🚀 Despliegue y Uso Local

1. **Clonar el repositorio:**
   ```bash
   git clone https://github.com/kamina2025/pwa-gremio-mensajeria.git
   ```

2. **Ejecutar en entorno local:**
   - Colocar la carpeta dentro de un servidor local (ej. `htdocs` en XAMPP, Laragon o `npx serve .`).
   - Acceder a `/pwa-cliente/` para solicitar envíos o explorar comercios aliados.
   - Acceder a `/pwa-mensajero/index2.html` para operar la consola de rutas y tomar pedidos del *pool*.

3. **Publicación estática:**
   - Compatible con **GitHub Pages** para servir las interfaces PWA bajo HTTPS con soporte de instalación móvil (`manifest.json` + `sw.js`).

---

## 🤝 Contribución y Licencia

Proyecto desarrollado bajo filosofía de código abierto y soberanía tecnológica comunitaria dentro de **Macondo P2P**. Las propuestas de mejora, auditorías de código y reportes de campo son bienvenidos mediante *Issues* y *Pull Requests*.