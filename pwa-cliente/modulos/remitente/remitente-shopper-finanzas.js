/**
 * PROTOCOLO MACONDO SOLAR - SUBMODALIDADES (DIRECTO / SHOPPER) Y FINANZAS EXTERNAS
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/remitente/remitente-shopper-finanzas.js
 */

import { escaparHTML } from "../cliente-dom-utils.js";
import { SHOPPER_TARIFAS, calcularRecargoShopperPorArticulos } from "../cliente-tarifas-gps.js";

let subModalidadActiva = "ENVIO_DIRECTO";
let tareasShopperLista = [""];
let voucherCargadoEstado = null; // { hashSha256, dataUrl, nombreArchivo }

export function obtenerSubModalidadActiva() {
    return subModalidadActiva;
}

export function obtenerVoucherCargado() {
    return voucherCargadoEstado;
}

export function limpiarVoucherCargado() {
    voucherCargadoEstado = null;
}

export function obtenerTareasShopperLimpias() {
    return tareasShopperLista
        .map((t) => String(t || "").trim())
        .filter((t) => t.length > 0)
        .map((descripcion, i) => ({
            orden: i + 1,
            descripcion,
            completada: false
        }));
}

export function obtenerResumenTarifaShopperActiva() {
    if (subModalidadActiva !== "SHOPPER_TAREAS") {
        return { cantidadArticulos: 0, baseShopperCop: 0, bonificacionShopperCop: 0, recargoShopperTotalCop: 0 };
    }
    return calcularRecargoShopperPorArticulos(obtenerTareasShopperLimpias().length);
}

export function renderizarListaTareasShopperDOM() {
    const contenedor = document.getElementById("lista-tareas-shopper-inputs");
    if (!contenedor) return;

    contenedor.innerHTML = tareasShopperLista
        .map(
            (texto, idx) => `
            <div class="input-con-geo mb-2">
                <input
                    type="text"
                    class="input-solar input-tarea-shopper"
                    data-tarea-idx="${idx}"
                    value="${escaparHTML(texto)}"
                    placeholder="Artículo / tarea ${idx + 1}: Ej. 1 libra de arroz o pedir combo para llevar" />
                ${
                    tareasShopperLista.length > 1
                        ? `<button type="button" class="btn-pill-peligro" data-action="eliminar-tarea-shopper" data-index="${idx}" aria-label="Eliminar tarea">✕</button>`
                        : ""
                }
            </div>
        `
        )
        .join("");

    contenedor.querySelectorAll(".input-tarea-shopper").forEach((inp) => {
        inp.addEventListener("input", (e) => {
            const idx = Number(e.target.getAttribute("data-tarea-idx"));
            if (Number.isInteger(idx) && idx >= 0 && idx < tareasShopperLista.length) {
                tareasShopperLista[idx] = e.target.value;
            }
        });
    });
}

export function seleccionarSubModalidadEnvio(modo = "ENVIO_DIRECTO", onCambioCallback = null) {
    const modoNorm = String(modo || "").trim().toUpperCase();
    const esShopper = modoNorm === "SHOPPER_TAREAS" || modoNorm === "SHOPPER";
    subModalidadActiva = esShopper ? "SHOPPER_TAREAS" : "ENVIO_DIRECTO";

    const btnDirecto = document.getElementById("btn-modo-envio-directo");
    const btnShopper = document.getElementById("btn-modo-shopper-tareas");
    const badge = document.getElementById("badge-submodalidad-activa");
    const desc = document.getElementById("descripcion-submodalidad");
    const panelTareas = document.getElementById("panel-shopper-tareas");
    const tituloPaso1 = document.getElementById("titulo-paso-1");
    const subtituloPaso1 = document.getElementById("subtitulo-paso-1");
    const selectTipo = document.getElementById("comun-tipo-envio");

    if (btnDirecto) {
        btnDirecto.className = `btn-solar ${!esShopper ? "btn-solar-primario" : "btn-solar-secundario"}`;
        btnDirecto.setAttribute("aria-pressed", String(!esShopper));
    }
    if (btnShopper) {
        btnShopper.className = `btn-solar ${esShopper ? "btn-solar-primario" : "btn-solar-secundario"}`;
        btnShopper.setAttribute("aria-pressed", String(esShopper));
    }
    if (badge) {
        badge.textContent = esShopper ? "Modo 2 · Shopper Tareas" : "Modo 1 · Punto a Punto";
    }
    if (desc) {
        desc.innerHTML = esShopper
            ? "<strong>Modo 2 (Shopper):</strong> +$2.000 COP de gestión. Si supera 5 artículos: +$500 COP. Si supera 10 artículos (mercado): +$1.000 COP (no acumulativo)."
            : "<strong>Modo 1 (Recoge / Entrega):</strong> El paquete ya está listo en el Punto A y el mensajero lo traslada directo al Punto B.";
    }
    if (panelTareas) {
        panelTareas.style.display = esShopper ? "block" : "none";
    }
    if (tituloPaso1) {
        tituloPaso1.textContent = esShopper
            ? "Comercio o Punto de Gestión (Shopper)"
            : "Punto de Recogida (Remitente)";
    }
    if (subtituloPaso1) {
        subtituloPaso1.textContent = esShopper
            ? "Lugar donde el mensajero realizará las compras o tareas"
            : "Quien entrega el paquete en el punto A";
    }
    if (selectTipo && esShopper) {
        selectTipo.value = "diligencia";
    }

    if (esShopper) {
        if (tareasShopperLista.length === 0) tareasShopperLista = [""];
        renderizarListaTareasShopperDOM();
    }

    if (typeof onCambioCallback === "function") {
        onCambioCallback();
    }
}

export function agregarTareaShopper(onCambioCallback = null) {
    if (tareasShopperLista.length >= 20) {
        alert("🌿 Puedes definir hasta 20 artículos o tareas por cada encargo Shopper.");
        return;
    }
    tareasShopperLista.push("");
    renderizarListaTareasShopperDOM();
    if (typeof onCambioCallback === "function") onCambioCallback();
}

export function eliminarTareaShopper(index, onCambioCallback = null) {
    if (tareasShopperLista.length <= 1) return;
    if (!Number.isInteger(index) || index < 0 || index >= tareasShopperLista.length) return;
    tareasShopperLista.splice(index, 1);
    renderizarListaTareasShopperDOM();
    if (typeof onCambioCallback === "function") onCambioCallback();
}

export function toggleAdelantoShopper(activo) {
    const grupo = document.getElementById("grupo-adelanto-shopper");
    if (grupo) grupo.style.display = activo ? "block" : "none";
}

export function validarReglasShopperYFinanzas(estadoPagoMercancia) {
    const tareasValidas = subModalidadActiva === "SHOPPER_TAREAS" ? obtenerTareasShopperLimpias() : [];
    if (subModalidadActiva === "SHOPPER_TAREAS" && tareasValidas.length === 0) {
        return {
            ok: false,
            error: "🛒 En Modo Shopper debes escribir al menos un artículo o tarea para el mensajero."
        };
    }

    const requiereAdelanto =
        subModalidadActiva === "SHOPPER_TAREAS" &&
        Boolean(document.getElementById("shopper-requiere-adelanto")?.checked);
    const montoAdelanto = Number(document.getElementById("shopper-monto-adelanto")?.value || 0);

    if (
        requiereAdelanto &&
        (montoAdelanto <= 0 || montoAdelanto > SHOPPER_TARIFAS.TOPE_ADELANTO_EFECTIVO_COP)
    ) {
        return {
            ok: false,
            error: `🛡️ Por seguridad, el adelanto en efectivo del mensajero debe ser entre $1.000 y $${SHOPPER_TARIFAS.TOPE_ADELANTO_EFECTIVO_COP.toLocaleString("es-CO")} COP.`
        };
    }

    if (estadoPagoMercancia === "YA_PAGADO_POR_REMITENTE" && !voucherCargadoEstado?.hashSha256) {
        return {
            ok: false,
            error: "🧾 Indicaste que ya pagaste la mercancía por fuera. Debes subir el voucher/comprobante antes de continuar."
        };
    }

    return {
        ok: true,
        tareasValidas,
        requiereAdelanto,
        topeAdelantoCop: requiereAdelanto ? montoAdelanto : 0
    };
}

export function cambiarMetodoPagoMensajero(metodo) {
    const alerta = document.getElementById("alerta-transferencia-mensajero");
    if (alerta) {
        alerta.style.display = metodo === "TRANSFERENCIA_AL_ENTREGAR" ? "flex" : "none";
    }
}

export function cambiarEstadoPagoMercancia(estado) {
    const yaPago = estado === "YA_PAGADO_POR_REMITENTE";
    const grupoCanal = document.getElementById("grupo-canal-pago-mercancia");
    const grupoVoucher = document.getElementById("grupo-voucher-mercancia");

    if (grupoCanal) grupoCanal.style.display = yaPago ? "block" : "none";
    if (grupoVoucher) grupoVoucher.style.display = yaPago ? "block" : "none";

    if (!yaPago) {
        voucherCargadoEstado = null;
    }
}

async function calcularHashSha256Buffer(arrayBuffer) {
    if (window.crypto?.subtle) {
        const hashBuf = await window.crypto.subtle.digest("SHA-256", arrayBuffer);
        const hex = Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
            .toUpperCase();
        return `SHA256:${hex.slice(0, 12)}...${hex.slice(-6)}`;
    }
    return `SHA256:LOCAL_${Date.now().toString(16).toUpperCase()}`;
}

function comprimirImagenVoucher(file) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                const maxSide = 720;
                const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", 0.68));
            };
            img.onerror = () => resolve(null);
            img.src = ev.target.result;
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
    });
}

export async function procesarVoucherPagoExterno(inputEl) {
    const statusEl = document.getElementById("voucher-hash-status");
    const file = inputEl?.files?.[0];
    if (!file) {
        voucherCargadoEstado = null;
        if (statusEl) {
            statusEl.textContent = "⚠️ Adjunta la captura del comprobante para respaldar al mensajero.";
            statusEl.style.color = "var(--solar-amber)";
        }
        return;
    }

    if (statusEl) {
        statusEl.textContent = "🔐 Calculando sello SHA-256 y optimizando comprobante...";
        statusEl.style.color = "var(--solar-amber)";
    }

    try {
        const buffer = await file.arrayBuffer();
        const [hashSha256, dataUrl] = await Promise.all([
            calcularHashSha256Buffer(buffer),
            comprimirImagenVoucher(file)
        ]);

        voucherCargadoEstado = {
            hashSha256,
            dataUrl,
            nombreArchivo: file.name
        };

        if (statusEl) {
            statusEl.textContent = `✅ Voucher verificado (${hashSha256}) listo para el mensajero.`;
            statusEl.style.color = "var(--chlorophyll)";
        }
    } catch {
        voucherCargadoEstado = null;
        if (statusEl) {
            statusEl.textContent = "❌ No se pudo procesar la imagen del comprobante. Intenta con otra captura.";
            statusEl.style.color = "var(--danger-coral)";
        }
    }
}

export function reiniciarEstadoShopperYFinanzas(onCambioCallback = null) {
    const fileVoucher = document.getElementById("comun-voucher-file");
    if (fileVoucher) fileVoucher.value = "";

    const chkAdelanto = document.getElementById("shopper-requiere-adelanto");
    if (chkAdelanto) chkAdelanto.checked = false;
    toggleAdelantoShopper(false);

    const selEstadoMerc = document.getElementById("comun-estado-pago-mercancia");
    if (selEstadoMerc) selEstadoMerc.value = "NO_APLICA";
    cambiarEstadoPagoMercancia("NO_APLICA");

    const selPago = document.getElementById("comun-pago");
    if (selPago) selPago.value = "EFECTIVO_ORIGEN";
    cambiarMetodoPagoMensajero("EFECTIVO_ORIGEN");

    tareasShopperLista = [""];
    voucherCargadoEstado = null;
    seleccionarSubModalidadEnvio("ENVIO_DIRECTO", onCambioCallback);
}