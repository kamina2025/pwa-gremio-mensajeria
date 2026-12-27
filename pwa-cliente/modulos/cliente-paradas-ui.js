/**
 * PROTOCOLO MACONDO - GESTOR DE PARADAS ADICIONALES CON CONSTRUCTOR Y CONTACTO
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-paradas-ui.js
 */

import { estadoCliente } from "./cliente-config.js";
import {
    montarConstructorDireccion,
    obtenerEstructuraDesdeInput,
    geocodificarDireccionEstructuradaCali
} from "./cliente-constructor-direccion.js";

estadoCliente.paradasAdicionales = estadoCliente.paradasAdicionales || [];

function limpiarCelularCO(valorRaw) {
    let digitos = String(valorRaw || "").replace(/\D/g, "");
    if (digitos.length === 12 && digitos.startsWith("573")) {
        digitos = digitos.slice(2);
    }
    return digitos.slice(0, 10);
}

function esCelularCOValido(digitos) {
    return /^3\d{9}$/.test(digitos);
}

/**
 * Crea una nueva parada intermedia y la renderiza con constructor de dirección,
 * nombre, teléfono validado (10 dígitos) y nota.
 */
export function agregarParadaAdicionalUI({
    contenedorListaId = "lista-paradas-adicionales",
    onParadasActualizadas = null
} = {}) {
    const contenedor = document.getElementById(contenedorListaId);
    if (!contenedor) return null;

    const uid = `parada_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const paradaObj = {
        id: uid,
        direccion: "",
        nombre: "",
        telefono: "",
        nota: "",
        estructura: null,
        lat: null,
        lon: null,
        lng: null,
        latInicial: null,
        lonInicial: null,
        ajusteMetros: 0,
        verificado: false
    };

    estadoCliente.paradasAdicionales.push(paradaObj);

    const card = document.createElement("div");
    card.className = "parada-adicional-card";
    card.id = `card-${uid}`;
    card.style.cssText =
        "border:1px solid rgba(56,189,248,0.28); border-radius:10px; padding:12px; margin-bottom:10px; background:rgba(15,23,42,0.55);";

    card.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <strong class="parada-titulo-num" style="color:#38bdf8; font-size:0.9rem;">
          Parada intermedia #${estadoCliente.paradasAdicionales.length}
        </strong>
        <button type="button" class="btn-eliminar-parada" data-id="${uid}"
          style="background:rgba(239,68,68,0.15); border:1px solid rgba(239,68,68,0.5); color:#fca5a5; border-radius:50%; width:28px; height:28px; cursor:pointer;">
          ✕
        </button>
      </div>

      <div id="builder-contenedor-${uid}" style="margin-bottom:8px;"></div>
      <input type="text" id="input-dir-${uid}" placeholder="Dirección libre o lugar conocido"
        style="display:none; width:100%; padding:9px 10px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; margin-bottom:6px;" />

      <div id="geo-log-${uid}" style="font-size:0.76rem; color:#94a3b8; margin-bottom:8px;">
        🧭 Completa la dirección para ubicar el pin en el mapa.
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
        <div>
          <label for="nombre-${uid}" style="display:block; font-size:0.75rem; color:#cbd5e1; margin-bottom:3px;">Nombre de contacto</label>
          <input type="text" id="nombre-${uid}" placeholder="Ej: Lupa / Ana Pérez"
            style="width:100%; padding:9px 10px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.86rem;" />
        </div>
        <div>
          <label for="tel-${uid}" style="display:block; font-size:0.75rem; color:#cbd5e1; margin-bottom:3px;">Teléfono (10 dígitos)</label>
          <input type="tel" id="tel-${uid}" inputmode="numeric" maxlength="14" placeholder="Ej: 3001234567"
            style="width:100%; padding:9px 10px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.86rem;" />
          <div id="tel-err-${uid}" style="font-size:0.7rem; color:#fca5a5; margin-top:2px; display:none;">
            Debe tener 10 dígitos y empezar en 3.
          </div>
        </div>
      </div>

      <div>
        <label for="nota-${uid}" style="display:block; font-size:0.75rem; color:#cbd5e1; margin-bottom:3px;">Nota / Instrucción</label>
        <input type="text" id="nota-${uid}" placeholder="Ej: Entregar cajas, preguntar en portería..."
          style="width:100%; padding:9px 10px; border-radius:8px; border:1px solid rgba(255,255,255,0.18); background:rgba(15,23,42,0.85); color:#f8fafc; font-size:0.86rem;" />
      </div>
    `;

    contenedor.appendChild(card);

    const inputDir = document.getElementById(`input-dir-${uid}`);
    const inpNombre = document.getElementById(`nombre-${uid}`);
    const inpTel = document.getElementById(`tel-${uid}`);
    const telErr = document.getElementById(`tel-err-${uid}`);
    const inpNota = document.getElementById(`nota-${uid}`);
    const logEl = document.getElementById(`geo-log-${uid}`);
    let geoSeq = 0;

    const sigueActiva = () => estadoCliente.paradasAdicionales.some((p) => p.id === uid);

    const notificar = () => {
        if (typeof onParadasActualizadas === "function") {
            onParadasActualizadas(estadoCliente.paradasAdicionales);
        }
    };

    const resolverYNotificar = async (estructura, textoFormateado) => {
        const seqActual = ++geoSeq;
        if (!sigueActiva()) return;

        paradaObj.direccion = textoFormateado;
        paradaObj.estructura = estructura;
        paradaObj.lat = null;
        paradaObj.lon = null;
        paradaObj.lng = null;
        paradaObj.verificado = false;
        estadoCliente.distanciaOsrmKm = null;

        if (!textoFormateado) {
            notificar();
            return;
        }

        if (logEl) {
            logEl.textContent = "🧭 Ubicando esquina exacta de la parada...";
            logEl.style.color = "#94a3b8";
        }

        const res = await geocodificarDireccionEstructuradaCali(estructura, textoFormateado);

        // Descarta si el usuario siguió editando o eliminó la parada
        if (seqActual !== geoSeq || !sigueActiva()) return;

        if (res) {
            paradaObj.lat = Number(res.lat);
            paradaObj.lon = Number(res.lon);
            paradaObj.lng = Number(res.lon);
            paradaObj.latInicial = paradaObj.lat;
            paradaObj.lonInicial = paradaObj.lon;
            paradaObj.ajusteMetros = 0;
            paradaObj.verificado = false;
            if (logEl) {
                logEl.textContent = `🌿 Ubicada (${res.fuente}): ${res.queryUsada}`;
                logEl.style.color = "var(--chlorophyll, #22c55e)";
            }
        } else if (logEl) {
            logEl.textContent = "⚠️ Cruce no hallado en OSM; usa el pin en el mapa para ubicarla.";
            logEl.style.color = "var(--solar-amber, #f59e0b)";
        }

        notificar();
    };

    montarConstructorDireccion({
        contenedorId: `builder-contenedor-${uid}`,
        inputDestinoId: `input-dir-${uid}`,
        onDireccionActualizada: async (textoFormateado, estructura) => {
            await resolverYNotificar(estructura, textoFormateado);
        }
    });

    inputDir?.addEventListener("change", async () => {
        const texto = inputDir.value.trim();
        const est = obtenerEstructuraDesdeInput(inputDir);
        await resolverYNotificar(est, texto);
    });

    inpNombre?.addEventListener("input", () => {
        paradaObj.nombre = inpNombre.value.trim();
    });

    inpTel?.addEventListener("input", () => {
        const limpio = limpiarCelularCO(inpTel.value);
        if (inpTel.value !== limpio) inpTel.value = limpio;
        paradaObj.telefono = limpio;

        if (!limpio) {
            inpTel.style.borderColor = "rgba(255,255,255,0.18)";
            if (telErr) telErr.style.display = "none";
        } else if (esCelularCOValido(limpio)) {
            inpTel.style.borderColor = "var(--chlorophyll, #22c55e)";
            if (telErr) telErr.style.display = "none";
        } else {
            inpTel.style.borderColor = "#ef4444";
            if (telErr) telErr.style.display = "block";
        }
    });

    inpNota?.addEventListener("input", () => {
        paradaObj.nota = inpNota.value.trim();
    });

    card.querySelector(".btn-eliminar-parada")?.addEventListener("click", () => {
        geoSeq += 1; // Invalida cualquier geocodificación en vuelo
        estadoCliente.paradasAdicionales = estadoCliente.paradasAdicionales.filter((p) => p.id !== uid);
        estadoCliente.distanciaOsrmKm = null;
        card.remove();
        renumerarParadasUI(contenedorListaId);
        notificar();
    });

    return paradaObj;
}

export function renumerarParadasUI(contenedorListaId = "lista-paradas-adicionales") {
    const contenedor = document.getElementById(contenedorListaId);
    if (!contenedor) return;
    contenedor.querySelectorAll(".parada-titulo-num").forEach((el, idx) => {
        el.textContent = `Parada intermedia #${idx + 1}`;
    });
}