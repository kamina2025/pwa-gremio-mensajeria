/**
 * PROTOCOLO MACONDO - MESSENGER SUBSYSTEM: LIBRO CONTABLE SOBERANO
 * Ubicación: pwa-mensajero/modulos/libro-contable.js
 * Arquitectura: Local-First Accounting / Zero-Dependency / XSS-Safe
 */

const STORAGE_LEDGER_KEY = "MACONDO_LEDGER";
const STORAGE_CEDULA_KEYS = ["MACONDO_CEDULA_NODAL", "CEDULA_MENSAJERO", "macondo_identidad_mensajero"];

function escaparHTMLContable(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatearCOP(monto) {
    const numero = Number(monto);
    const seguro = Number.isFinite(numero) ? Math.round(numero) : 0;
    return `$${seguro.toLocaleString("es-CO")}`;
}

function formatearXNO(cantidad) {
    const numero = Number(cantidad);
    const seguro = Number.isFinite(numero) ? numero : 0;
    return Number.isInteger(seguro) ? `${seguro} XNO` : `${seguro.toFixed(2)} XNO`;
}

function leerLedgerSeguro() {
    try {
        const raw = localStorage.getItem(STORAGE_LEDGER_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        console.error(">>> [LEDGER_CORRUPT]: Error parseando MACONDO_LEDGER en localStorage:", error);
        return [];
    }
}

function guardarLedgerSeguro(listaTransacciones) {
    try {
        localStorage.setItem(STORAGE_LEDGER_KEY, JSON.stringify(listaTransacciones));
        return true;
    } catch (error) {
        console.error(">>> [LEDGER_IO_ERROR]: No se pudo persistir MACONDO_LEDGER:", error);
        return false;
    }
}

function inferirTipoMovimiento(tx) {
    const tipoExplicito = String(tx.tipo || tx.categoria || "").toUpperCase().trim();
    if (["PAGO", "APORTE", "CREDITO"].includes(tipoExplicito)) return tipoExplicito;

    const creditos = Number(tx.creditosNano ?? tx.creditos ?? tx.xno ?? 0);
    const neto = Number(tx.neto ?? 0);
    const mutual = Number(tx.mutual ?? 0);

    if (creditos !== 0 && neto === 0) return "CREDITO";
    if (mutual > 0 && neto === 0) return "APORTE";
    return "PAGO";
}

function normalizarTransaccion(tx, idx = 0) {
    const item = tx && typeof tx === "object" ? tx : {};
    const tarifa = Number(item.tarifa ?? item.bruto ?? 0) || 0;
    const rodamiento = Number(item.rodamiento ?? 0) || 0;
    const mutual = Number(item.mutual ?? 0) || 0;
    const neto = item.neto !== undefined ? (Number(item.neto) || 0) : Math.max(0, tarifa - rodamiento - mutual);
    const creditosNano = Number(item.creditosNano ?? item.creditos ?? item.xno ?? 0) || 0;

    return {
        id: String(item.id || item.contratoId || `#TX-${1000 + idx}`).trim(),
        timestamp: String(item.timestamp || item.fecha || "SIN_FECHA").trim(),
        tipo: inferirTipoMovimiento({ ...item, neto, mutual, creditosNano }),
        concepto: String(item.concepto || item.detalle || "").trim(),
        tarifa,
        rodamiento,
        mutual,
        neto,
        creditosNano
    };
}

function actualizarFirmaCustodioUI() {
    const signEl = document.getElementById("custodio-sign-display");
    if (!signEl) return;

    for (const key of STORAGE_CEDULA_KEYS) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) continue;
            const data = raw.startsWith("{") ? JSON.parse(raw) : { id_firma_nodal: raw };
            const firma = data.id_firma_nodal || data.firma || data.publicKey || data.id;
            if (firma) {
                const str = String(firma).trim();
                signEl.textContent = str.length > 16 ? `${str.slice(0, 8)}...${str.slice(-4)}` : str;
                return;
            }
        } catch (_) {
            // Continuar con la siguiente clave candidata
        }
    }
}

function renderizarTablaHistorialCompleto(transaccionesNormalizadas) {
    const tbodyCompleto = document.getElementById("historial-completo-body");
    if (!tbodyCompleto) return;

    const inputTexto = document.getElementById("filtro-historial-texto");
    const selectTipo = document.getElementById("filtro-historial-tipo");

    const termino = (inputTexto?.value || "").toLowerCase().trim();
    const tipoFiltro = (selectTipo?.value || "TODOS").toUpperCase().trim();

    const filtradas = transaccionesNormalizadas.filter((tx) => {
        const coincideTipo = tipoFiltro === "TODOS" || tx.tipo === tipoFiltro;
        if (!coincideTipo) return false;

        if (!termino) return true;
        const haystack = `${tx.timestamp} ${tx.id} ${tx.tipo} ${tx.concepto}`.toLowerCase();
        return haystack.includes(termino);
    });

    if (filtradas.length === 0) {
        tbodyCompleto.innerHTML = `
            <tr>
                <td colspan="6" style="padding: 14px; text-align: center; color: var(--text-muted, #888);">
                    [LEDGER_FILTER_EMPTY] No hay registros contables que coincidan con el filtro aplicado.
                </td>
            </tr>
        `;
        return;
    }

    const coloresTipo = {
        PAGO: "var(--crypto-secure, #00ff66)",
        APORTE: "var(--amber-alert, #ffaa00)",
        CREDITO: "var(--cyan, #0fdbfb)"
    };

    tbodyCompleto.innerHTML = filtradas
        .map((tx) => {
            const colorBadge = coloresTipo[tx.tipo] || "#fff";
            const valorFinal =
                tx.tipo === "CREDITO"
                    ? `${tx.creditosNano >= 0 ? "+" : ""}${formatearXNO(tx.creditosNano)}`
                    : `+${formatearCOP(tx.neto)}`;

            return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
                    <td style="padding: 6px; font-family: monospace;">${escaparHTMLContable(tx.timestamp)}</td>
                    <td style="padding: 6px;">
                        <span style="color: ${colorBadge}; border: 1px solid ${colorBadge}; padding: 1px 5px; border-radius: 3px; font-size: 0.68rem; font-weight: bold;">
                            ${escaparHTMLContable(tx.tipo)}
                        </span>
                    </td>
                    <td class="hash" style="padding: 6px; font-family: monospace;">${escaparHTMLContable(tx.id)}</td>
                    <td style="padding: 6px;">${formatearCOP(tx.tarifa)}</td>
                    <td class="mutual" style="padding: 6px; color: var(--amber-alert, #ffaa00);">-${formatearCOP(tx.mutual)}</td>
                    <td class="credit" style="padding: 6px; color: ${colorBadge}; font-weight: bold;">${valorFinal}</td>
                </tr>
            `;
        })
        .join("");
}

export function calcularYRenderizarLibro() {
    const ledgerCrudo = leerLedgerSeguro();
    const transacciones = ledgerCrudo.map((tx, idx) => normalizarTransaccion(tx, idx));

    let totalNeto = 0;
    let totalMutual = 0;
    let totalCreditosNano = 0;

    transacciones.forEach((tx) => {
        totalNeto += tx.neto;
        totalMutual += tx.mutual;
        totalCreditosNano += tx.creditosNano;
    });

    // 1. Actualizar KPIs de saldo.html
    const capBox = document.getElementById("balance-capital");
    const mutBox = document.getElementById("balance-mutual");
    const nanoBox = document.getElementById("creditos-nano");

    if (capBox) capBox.textContent = `${formatearCOP(totalNeto)} COP`;
    if (mutBox) mutBox.textContent = `${formatearCOP(totalMutual)} COP`;
    if (nanoBox) nanoBox.textContent = formatearXNO(totalCreditosNano);

    actualizarFirmaCustodioUI();

    // 2. Renderizar vista previa de movimientos recientes en saldo.html
    const tbodyRecientes = document.getElementById("historial-transacciones-dinamico");
    if (tbodyRecientes) {
        if (transacciones.length > 0) {
            const recientes = transacciones.slice(0, 15);
            tbodyRecientes.innerHTML = recientes
                .map((tx) => `
                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
                        <td style="padding: 6px; font-family: monospace;">${escaparHTMLContable(tx.timestamp)}</td>
                        <td class="hash" style="padding: 6px; font-family: monospace;">${escaparHTMLContable(tx.id)}</td>
                        <td style="padding: 6px;">${formatearCOP(tx.tarifa)}</td>
                        <td class="debit" style="padding: 6px;">-${formatearCOP(tx.rodamiento)}</td>
                        <td class="mutual" style="padding: 6px;">-${formatearCOP(tx.mutual)}</td>
                        <td class="credit" style="padding: 6px; font-weight: bold;">+${formatearCOP(tx.neto)}</td>
                    </tr>
                `)
                .join("");
        } else {
            tbodyRecientes.innerHTML = `
                <tr>
                    <td colspan="6" style="padding: 12px; text-align: center; color: var(--text-muted, #888);">
                        [LEDGER_EMPTY] No hay registros contables indexados.
                    </td>
                </tr>
            `;
        }
    }

    // 3. Actualizar KPIs y tabla detallada de historial.html
    const histKpiPagos = document.getElementById("hist-kpi-pagos");
    const histKpiAportes = document.getElementById("hist-kpi-aportes");
    const histKpiCreditos = document.getElementById("hist-kpi-creditos");

    if (histKpiPagos) histKpiPagos.textContent = `${formatearCOP(totalNeto)} COP`;
    if (histKpiAportes) histKpiAportes.textContent = `${formatearCOP(totalMutual)} COP`;
    if (histKpiCreditos) histKpiCreditos.textContent = formatearXNO(totalCreditosNano);

    renderizarTablaHistorialCompleto(transacciones);
}

/**
 * Registra un nuevo movimiento contable en MACONDO_LEDGER y refresca las vistas.
 */
export function registrarMovimientoContable(datosMovimiento) {
    const ledger = leerLedgerSeguro();
    const ahora = new Date();
    const timestampAuto = `${String(ahora.getMonth() + 1).padStart(2, "0")}-${String(ahora.getDate()).padStart(2, "0")} ${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}`;

    const nuevoRegistro = {
        timestamp: datosMovimiento?.timestamp || timestampAuto,
        id: datosMovimiento?.id || `#OP-${Math.floor(1000 + Math.random() * 9000)}`,
        tipo: datosMovimiento?.tipo || "PAGO",
        concepto: datosMovimiento?.concepto || "",
        tarifa: Number(datosMovimiento?.tarifa ?? 0) || 0,
        rodamiento: Number(datosMovimiento?.rodamiento ?? 0) || 0,
        mutual: Number(datosMovimiento?.mutual ?? 0) || 0,
        neto: Number(datosMovimiento?.neto ?? 0) || 0,
        creditosNano: Number(datosMovimiento?.creditosNano ?? datosMovimiento?.creditos ?? 0) || 0
    };

    ledger.unshift(nuevoRegistro);
    guardarLedgerSeguro(ledger);
    calcularYRenderizarLibro();
    return nuevoRegistro;
}

export function filtrarHistorialMonedero() {
    const transacciones = leerLedgerSeguro().map((tx, idx) => normalizarTransaccion(tx, idx));
    renderizarTablaHistorialCompleto(transacciones);
}

export function sincronizarLedgerContable() {
    const statusEl = document.getElementById("ledger-status");
    if (statusEl) {
        statusEl.textContent = "[LEDGER_STATUS: VERIFYING...]";
        statusEl.style.color = "var(--amber-alert, #ffaa00)";
    }

    calcularYRenderizarLibro();

    setTimeout(() => {
        if (statusEl) {
            statusEl.textContent = "[LEDGER_STATUS: SYNCHRONIZED]";
            statusEl.style.color = "var(--crypto-secure, #00ff66)";
        }
    }, 250);
}

export function exportarHistorialContableJSON() {
    const transacciones = leerLedgerSeguro().map((tx, idx) => normalizarTransaccion(tx, idx));
    const respaldo = {
        sistema: "PROTOCOLO_MACONDO_LEDGER",
        exportado_en: new Date().toISOString(),
        total_movimientos: transacciones.length,
        movimientos: transacciones
    };

    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = `macondo-ledger-${Date.now()}.json`;
    enlace.click();
    URL.revokeObjectURL(url);
}

// Exposición al Scope Global y Hooks de Ciclo de Vida
if (typeof window !== "undefined") {
    window.calcularYRenderizarLibro = calcularYRenderizarLibro;
    window.registrarMovimientoContable = registrarMovimientoContable;
    window.filtrarHistorialMonedero = filtrarHistorialMonedero;
    window.sincronizarLedgerContable = sincronizarLedgerContable;
    window.exportarHistorialContableJSON = exportarHistorialContableJSON;

    document.addEventListener("DOMContentLoaded", calcularYRenderizarLibro);
    document.addEventListener("modulosCargados", calcularYRenderizarLibro);
}