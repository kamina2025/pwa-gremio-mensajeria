/**
 * PROTOCOLO MACONDO - CAPA DE PERSISTENCIA LOCAL (INDEXEDDB)
 * Ubicación: pwa-mensajero/modulos/db/indexed-store.js
 * Arquitectura: Singleton / Local-First / Atomic Transactions + Sync Queue
 */

const CLAVE_ESTADO_NAVEGACION = "macondo_ultimo_estado_mapa";

export class IndexedStore {
  constructor(dbName = "PWA_Mensajero_DB", defaultStore = "paradas_rutas") {
    this.dbName = dbName;
    this.defaultStore = defaultStore;
    this.dbVersion = 2;
    this._dbPromise = null;
  }

  async openDB() {
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onerror = () => {
        console.error("❌ [INDEXED_STORE]: Error al abrir IndexedDB:", request.error);
        this._dbPromise = null;
        reject(request.error);
      };

      request.onblocked = () => {
        console.warn("⚠️ [INDEXED_STORE]: Apertura bloqueada por otra pestaña activa.");
        this._dbPromise = null;
        reject(new Error("IndexedDB bloqueada por otra instancia abierta."));
      };

      request.onsuccess = () => {
        const db = request.result;

        db.onversionchange = () => {
          db.close();
          this._dbPromise = null;
          console.warn("⚠️ [INDEXED_STORE]: Cambio de versión detectado. Conexión cerrada.");
        };

        db.onclose = () => {
          console.warn("⚠️ [INDEXED_STORE]: Conexión cerrada. Reiniciando pool...");
          this._dbPromise = null;
        };

        resolve(db);
      };

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains("paradas_rutas")) {
          const store = db.createObjectStore("paradas_rutas", { keyPath: "id" });
          store.createIndex("secuencia", "secuencia", { unique: false });
          store.createIndex("estado", "estado", { unique: false });
          store.createIndex("sincronizado", "sincronizado", { unique: false });
        }

        if (!db.objectStoreNames.contains("planillas")) {
          db.createObjectStore("planillas", { keyPath: "id" });
        }

        if (!db.objectStoreNames.contains("planillas_pdf")) {
          db.createObjectStore("planillas_pdf", { keyPath: "id" });
        }

        if (!db.objectStoreNames.contains("sincronizacion_pendiente")) {
          db.createObjectStore("sincronizacion_pendiente", { keyPath: "id", autoIncrement: true });
        }
      };
    });

    return this._dbPromise;
  }

  async _execTx(storeName, mode, callback) {
    const db = await this.openDB();

    if (!db.objectStoreNames.contains(storeName)) {
      throw new Error(`El almacén '${storeName}' no existe en ${this.dbName}.`);
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result = null;

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => {
        console.error(`❌ [INDEXED_STORE]: Error en transacción '${storeName}':`, tx.error);
        reject(tx.error);
      };
      tx.onabort = () => reject(tx.error || new Error(`Transacción en '${storeName}' abortada.`));

      result = callback(store, tx);
    });
  }

  // --- CRUD ATÓMICO DE PARADAS ---

  async guardarColeccionParadas(paradas = []) {
    if (!Array.isArray(paradas)) return false;

    return this._execTx("paradas_rutas", "readwrite", (store) => {
      store.clear();
      paradas.forEach((parada, idx) => {
        if (!parada || typeof parada !== "object") return;
        const idUnico = String(parada.id || parada.ssc || `PNT-${idx + 1}`).trim();
        const registro = {
          ...parada,
          id: idUnico,
          ssc: String(parada.ssc || idUnico),
          secuencia: parada.secuencia ?? idx + 1,
          sincronizado: parada.sincronizado ?? false
        };
        store.put(registro);
      });
      return true;
    });
  }

  async obtenerParadas() {
    return this._execTx("paradas_rutas", "readonly", (store) => {
      return new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => {
          const lista = (req.result || []).sort((a, b) => (a.secuencia ?? 0) - (b.secuencia ?? 0));
          resolve(lista);
        };
        req.onerror = () => reject(req.error);
      });
    });
  }

  async actualizarParada(parada) {
    const idClave = parada?.id || parada?.ssc;
    if (!idClave) return false;

    return this._execTx("paradas_rutas", "readwrite", (store) => {
      store.put({
        ...parada,
        id: String(idClave).trim(),
        sincronizado: false
      });
      return true;
    });
  }

  async eliminarParada(idParada) {
    if (idParada === undefined || idParada === null) return false;
    return this._execTx("paradas_rutas", "readwrite", (store) => {
      store.delete(String(idParada).trim());
      return true;
    });
  }

  async limpiarStore(storeName = "paradas_rutas") {
    return this._execTx(storeName, "readwrite", (store) => {
      store.clear();
      return true;
    });
  }

  // --- COLA OFFLINE DE SINCRONIZACIÓN ---

  async encolarSincronizacion(operacion) {
    return this._execTx("sincronizacion_pendiente", "readwrite", (store) => {
      store.add({
        ...operacion,
        timestamp: new Date().toISOString(),
        reintentos: 0
      });
      return true;
    });
  }

  async obtenerColaSincronizacion() {
    return this._execTx("sincronizacion_pendiente", "readonly", (store) => {
      return new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    });
  }

  async eliminarDeColaSincronizacion(idCola) {
    return this._execTx("sincronizacion_pendiente", "readwrite", (store) => {
      store.delete(idCola);
      return true;
    });
  }

  // --- ESTADO DE NAVEGACIÓN ---

  async guardarUltimoEstadoNavegacion(estado) {
    try {
      const payload = {
        paradaId: estado?.paradaId || null,
        indexParada: estado?.indexParada ?? -1,
        zoom: estado?.zoom || 16,
        centro: estado?.centro || null,
        updated_at: new Date().toISOString()
      };
      localStorage.setItem(CLAVE_ESTADO_NAVEGACION, JSON.stringify(payload));
    } catch (error) {
      console.error("❌ [PERSISTENCIA_MAPA]: Error guardando estado:", error);
    }
  }

  async obtenerUltimoEstadoNavegacion() {
    try {
      const data = localStorage.getItem(CLAVE_ESTADO_NAVEGACION);
      return data ? JSON.parse(data) : null;
    } catch (error) {
      console.error("❌ [PERSISTENCIA_MAPA]: Error leyendo estado:", error);
      return null;
    }
  }
}

export const indexedStore = new IndexedStore();

export async function guardarUltimoEstadoNavegacion(estado) {
  return indexedStore.guardarUltimoEstadoNavegacion(estado);
}

export async function obtenerUltimoEstadoNavegacion() {
  return indexedStore.obtenerUltimoEstadoNavegacion();
}

if (typeof window !== "undefined") {
  window.IndexedStore = IndexedStore;
  window.indexedStore = indexedStore;
  window.guardarUltimoEstadoNavegacion = guardarUltimoEstadoNavegacion;
  window.obtenerUltimoEstadoNavegacion = obtenerUltimoEstadoNavegacion;
}