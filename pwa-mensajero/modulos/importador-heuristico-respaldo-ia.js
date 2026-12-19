/**
 * PROTOCOLO MACONDO - EXTRACTOR HEURÍSTICO PRIORITARIO CON RESPALDO IA BAJO DEMANDA
 * Ubicación: pwa-mensajero/modulos/importador-heuristico-respaldo-ia.js
 * Prioriza el parseo local determinista ($0 COP, baja latencia) y reserva la IA
 * para fotografías de tirillas o casos donde la heurística no logra extraer datos válidos.
 */

const REGEX_CELULAR_CO = /\b(3\d{9})\b/;
const REGEX_DIRECCION_CO = /\b(?:cll|calle|cra|carrera|kr|av|avenida|diag|diagonal|tv|transversal|autop|mz|manzana|urb|urbanizacion|barrio)\b/i;
const REGEX_SSC_VALIDO = /^(?:#|SSC-?|PNT-?)?[A-Z0-9-]*\d+[A-Z0-9-]{2,14}$/i;

function limpiarTextoBase(texto = "") {
  return String(texto || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function esRegistroValido(item) {
  if (!item) return false;
  const tieneDir = typeof item.direccion === "string" && item.direccion.trim().length >= 5;
  const tieneDest = typeof item.destinatario === "string" && item.destinatario.trim().length >= 2;
  return tieneDir || tieneDest;
}

/**
 * Heurística rápida en un solo pase para texto plano, CSV/TSV o tirillas copiadas como texto.
 * @param {string} textoBruto
 * @returns {{ puntos: Array<Object>, necesitaIA: boolean, motivoIA: string|null }}
 */
export function extraerPuntosPorHeuristica(textoBruto) {
  const limpio = limpiarTextoBase(textoBruto);
  if (!limpio) {
    return {
      puntos: [],
      necesitaIA: true,
      motivoIA: "TEXTO_VACIO_O_FOTOGRAFIA_TIRILLA"
    };
  }

  const lineas = limpio
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^(destinatario|nombre|direccion|dirección|telefono|teléfono|ssc|id)\b/i.test(l));

  const puntos = [];
  let lineasSinResolver = 0;

  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i];
    const telMatch = linea.match(REGEX_CELULAR_CO);
    const telefono = telMatch ? telMatch[1] : "";
    const resto = telefono ? linea.replace(telMatch[0], " ").replace(/\s+/g, " ").trim() : linea;

    let destinatario = "";
    let direccion = "";
    let ssc = "";

    const campos = resto.split(/\s*[|;\t]+\s*|\s*,\s*/).filter(Boolean);

    if (campos.length >= 2) {
      destinatario = campos[0].trim();
      direccion = campos[1].trim();

      if (campos[2]) {
        const extra = campos[2].trim();
        if (REGEX_SSC_VALIDO.test(extra) && !REGEX_CELULAR_CO.test(extra)) {
          ssc = extra;
        } else if (!REGEX_CELULAR_CO.test(extra)) {
          direccion = `${direccion}, ${extra}`;
        }
      }
    } else {
      const idxDir = resto.search(REGEX_DIRECCION_CO);
      if (idxDir > 0) {
        destinatario = resto.slice(0, idxDir).replace(/[-–:]+$/, "").trim();
        direccion = resto.slice(idxDir).trim();
      } else if (idxDir === 0) {
        direccion = resto;
        destinatario = `Destinatario ${i + 1}`;
      } else {
        const tokens = resto.split(" ");
        if (tokens.length >= 3) {
          destinatario = tokens[0];
          direccion = tokens.slice(1).join(" ");
        } else {
          direccion = resto;
        }
      }
    }

    const registro = {
      id: ssc || `PAR-${Date.now()}-${i + 1}`,
      ssc: ssc || "",
      destinatario: destinatario || `Destinatario ${i + 1}`,
      direccion,
      telefono: telefono || "3000000000",
      origenExtraccion: "HEURISTICA_LOCAL",
      confianza: direccion.length >= 6 && Boolean(telefono) ? "alta" : "media"
    };

    if (esRegistroValido(registro)) {
      puntos.push(registro);
    } else {
      lineasSinResolver++;
    }
  }

  const necesitaIA = puntos.length === 0 || lineasSinResolver > 0;
  const motivoIA =
    puntos.length === 0
      ? "HEURISTICA_SIN_RESULTADOS"
      : lineasSinResolver > 0
        ? `LINEAS_AMBIGUAS_${lineasSinResolver}`
        : null;

  return { puntos, necesitaIA, motivoIA };
}

/**
 * Respaldo bajo demanda mediante IA (para fotografías de tirillas o casos donde la heurística falla).
 * @param {{ texto?: string, fileData?: string, mimeType?: string, endpointApi?: string }} opciones
 * @returns {Promise<Array<Object>>}
 */
export async function extraerConRespaldoIA({
  texto = "",
  fileData = null,
  mimeType = null,
  endpointApi = undefined
} = {}) {
  const baseEndpoint = endpointApi || (typeof window !== "undefined" && window.ENDPOINT_API_PHP ? window.ENDPOINT_API_PHP : "../api.php");
  const url = `${baseEndpoint}?action=extraer_puntos_documento`;
  const payload = fileData && mimeType
    ? { file_data: fileData, mime_type: mimeType, texto_contexto: texto }
    : { texto };

  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload)
  });

  if (!resp.ok) {
    throw new Error(`Fallo en respaldo IA (HTTP ${resp.status})`);
  }

  const data = await resp.json();
  const rawLista = Array.isArray(data?.puntos) ? data.puntos : Array.isArray(data?.data) ? data.data : [];

  return rawLista
    .filter(esRegistroValido)
    .map((item, idx) => ({
      id: String(item.id || item.ssc || `IA-${Date.now()}-${idx + 1}`),
      ssc: String(item.ssc || ""),
      destinatario: String(item.destinatario || `Destinatario ${idx + 1}`).trim(),
      direccion: String(item.direccion || "").trim(),
      telefono: String(item.telefono || "3000000000").trim(),
      puntoOrigen: item.puntoOrigen ? String(item.puntoOrigen).trim() : "",
      cuotaModeradora: item.cuotaModeradora ?? 0,
      carga: item.carga ? String(item.carga).trim() : "Paquete Estándar",
      origenExtraccion: "IA_RESPALDO",
      confianza: "alta"
    }));
}

/**
 * Orquestador principal: ejecuta primero la heurística local; solo invoca IA si se fuerza
 * (ej. fotografía de tirilla) o si la heurística no produce resultados y se habilita fallback automático.
 */
export async function extraerPuntosPriorizandoHeuristica({
  texto = "",
  fileData = null,
  mimeType = null,
  permitirFallbackAutomaticoIA = false,
  endpointApi = undefined
} = {}) {
  const esFotografiaTirilla = Boolean(fileData && mimeType && mimeType.startsWith("image/"));

  if (!esFotografiaTirilla) {
    const resultadoHeuristica = extraerPuntosPorHeuristica(texto);
    if (resultadoHeuristica.puntos.length > 0 && !resultadoHeuristica.necesitaIA) {
      return {
        puntos: resultadoHeuristica.puntos,
        fuente: "HEURISTICA_LOCAL",
        sugiereIA: false,
        motivoIA: null
      };
    }

    if (!permitirFallbackAutomaticoIA) {
      return {
        puntos: resultadoHeuristica.puntos,
        fuente: "HEURISTICA_LOCAL",
        sugiereIA: true,
        motivoIA: resultadoHeuristica.motivoIA || "REVISION_RECOMENDADA_IA",
        consultarIA: () => extraerConRespaldoIA({ texto, fileData, mimeType, endpointApi })
      };
    }
  }

  const puntosIA = await extraerConRespaldoIA({ texto, fileData, mimeType, endpointApi });
  return {
    puntos: puntosIA,
    fuente: "IA_RESPALDO",
    sugiereIA: false,
    motivoIA: null
  };
}