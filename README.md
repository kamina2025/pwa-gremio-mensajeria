# 🌐 Estafeta Macondo P2P — Logística y Mensajería Cotidiana

> **Infraestructura abierta, _Local-First_ y cooperativa para domicilios, mandados y distribución urbana sin
> intermediarios extractivos.**

**Estafeta Macondo P2P** es la aplicación cotidiana de movilidad, mensajería exprés y distribución barrial integrada
dentro del ecosistema **Macondo P2P**. Conecta directamente a ciudadanos, comercios locales y mensajeros independientes
o agrupados en cooperativas mediante reglas transparentes, persistencia fuera de línea y gobernanza comunitaria.

---

## 🎯 Principios del Modelo

-  **0% Comisión a Comercios y 100% Honorario al Mensajero:** El valor del trayecto (calculado por distancia y tiempo
   real) va íntegro al trabajador. Los negocios aliados publican sus productos a precio real de mostrador.
-  **Sostenibilidad Transparente ($500 COP por servicio):** Cada orden operativa genera un aporte fijo de **$500 COP**,
   distribuido equitativamente:
   -  **$250 COP (50%) — Arca Común Cooperativa:** Fondo mutual administrado por los grupos cooperativos para auxilios,
      reparaciones y préstamos sin interés (con mora únicamente por incumplimiento).
   -  **$250 COP (50%) — Desarrollo y Mantenimiento:** Sostenimiento abierto del código, mapas e infraestructura. _(Los
      mensajeros independientes sin cooperativa aportan únicamente este tramo para mantener su visibilidad operativa al
      100%)._
-  **Fricción Gradual, Cero Bloqueos Punitivos:** El incumplimiento en el reporte del aporte ajusta gradualmente la
   visibilidad en el _pool_ de pedidos y pausa beneficios del arca común, sin desconectar ni expulsar arbitrariamente al
   trabajador.
-  **Reputación Desacoplada y Gobernanza Semestral:**
   -  La **Reputación Operativa** en Estafeta Macondo P2P se mide por cumplimiento de entregas, ausencia de incidencias
      y reciprocidad, de forma independiente a la reputación social general en Macondo P2P.
   -  Cada **6 meses**, los participantes con cumplimiento íntegro reciben un **token de reputación intransferible** que
      otorga voz y voto en las decisiones de la plataforma.

---

## 🧩 Arquitectura del Ecosistema

El repositorio está estructurado como un monorepo desacoplado de aplicaciones web progresivas (**PWA**) con arquitectura
**Local-First** (`IndexedDB` + `localStorage` + `Service Workers`):

```text
pwa-gremio-mensajeria/
├── pwa-cliente/        # Terminal ciudadana y directorio de comercios aliados (Estética Solarpunk)
├── pwa-mensajero/      # Consola táctica del mensajero: rutas, GPS, zonificación y libro contable
├── pwa-negocios/       # Terminal de comercios locales para domicilios exprés (0% comisión)
├── pwa-bodega/         # Módulo B2B de despacho por lotes, OCR/IA y créditos (1 CR = $500 COP)
├── pwa-explorador-wot/ # Explorador público del Árbol de Confianza (Web of Trust / Keyserver PGP)
├── shared/             # Núcleo compartido: identidad WoT, Carné Digital, QR offline y canal P2P
├── api/                # Endpoints complementarios (Vercel Serverless y actualización de paradas)
├── backent/            # Persistencia JSON protegida por .htaccess
├── api.php             # Endpoint REST principal de respaldo, sincronización y Gemini Cloud
└── save_pool.php       # Puente de persistencia atómica multi-estado
---
```

🛠️ Stack Tecnológico Frontend: HTML5, CSS3 modular (Skeuomorphism Blueprint & Solarpunk), JavaScript Vanilla (ES6+
Modules sin bundlers pesados).

Cartografía y Geocodificación: Leaflet + OpenStreetMap / Photon + utilidades geodésicas Haversine y zonificación
GeoJSON.

Persistencia y Sincronización: IndexedDB + localStorage como fuente primaria (offline-first), con sincronización hacia
Firebase Realtime Database, nodos P2P (WebTorrent para evidencias) y respaldo ligero.

Ingesta Inteligente: Procesamiento local de manifiestos y tirillas mediante Tesseract.js, PDF.js, SheetJS y soporte
opcional de Gemini API con respaldo heurístico.

🚀 Despliegue y Uso Local Clonar el repositorio:

Bash git clone
[https://github.com/kamina2025/pwa-gremio-mensajeria.git](https://github.com/kamina2025/pwa-gremio-mensajeria.git)
Ejecutar en entorno local:

Copiar .env.example a .env y configurar GEMINI_API_KEY si se desea OCR/optimización cloud.

Colocar la carpeta dentro de un servidor local (ej. htdocs en XAMPP, Laragon o npx serve .).

Acceder a /pwa-cliente/ para solicitar envíos o explorar comercios aliados.

Acceder a /pwa-mensajero/index2.html para operar la consola de rutas y tomar pedidos del pool.

Publicación estática:

Compatible con GitHub Pages para servir las interfaces PWA bajo HTTPS con soporte de instalación móvil (manifest.json +
sw.js).

🤝 Contribución y Licencia Proyecto desarrollado bajo filosofía de código abierto y soberanía tecnológica comunitaria
dentro de Macondo P2P. Las propuestas de mejora, auditorías de código y reportes de campo son bienvenidos mediante
Issues y Pull Requests.
