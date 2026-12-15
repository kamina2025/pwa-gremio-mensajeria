/**
 * PROTOCOLO MACONDO - RENDERIZADO UI Y BUFFER LOCAL SEGURO DE POOL/TRÁNSITO
 * Ubicación: pwa-mensajero/modulos/persistencia/pool-transito-render.js
 */

import { escaparAtributoHTML } from "./contrato-normalizador.js";

export function leerDiccionarioLocalSeguro(clave) {
    try {
        const raw = localStorage.getItem(clave);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (err) {
        console.warn(`⚠️ [LOCAL_STORAGE_PARSE_WARN]: Reseteando clave corrupta ${clave}:`, err);
        return {};
    }
}

export function guardarDiccionarioLocalSeguro(clave, data) {
    try {
        localStorage.setItem(clave, JSON.stringify(data || {}));
    } catch (err) {
        console.warn(`⚠️ [LOCAL_STORAGE_WRITE_WARN]: No se pudo persistir ${clave}:`, err);
    }
}

export function actualizarBadgesEstadoPool(enVivo, totalDisponibles) {
    const badgeRed = document.getElementById("badge-pool-estado-red");
    const badgeContador = document.getElementById("badge-pool-contador");
    const badgeSync = document.getElementById("badge-pool-ultima-sync");

    if (badgeRed) {
        badgeRed.textContent = enVivo ? "[NODO_POOL: FIREBASE_LIVE]" : "[NODO_POOL: CACHÉ_OFFLINE]";
        badgeRed.style.color = enVivo ? "var(--crypto-secure, #00ff66)" : "var(--amber-alert, #ffaa00)";
    }
    if (badgeContador) {
        badgeContador.textContent = `${totalDisponibles} DISPONIBLE${totalDisponibles === 1 ? "" : "S"}`;
    }
    if (badgeSync) {
        const hora = new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        badgeSync.textContent = `Última sincronización: ${hora} (${enVivo ? "Nube" : "Local"})`;
    }
}

export function renderizarListaPoolDOM(contenedor, disponibles) {
    contenedor.innerHTML = "";

    if (disponibles.length === 0) {
        contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted)">[POOL_IDLE] No hay contratos disponibles dentro de tu radio de 6 km.</div>`;
        return;
    }

    const fragment = document.createDocumentFragment();

    disponibles.forEach((lote) => {
        const idSeguro = escaparAtributoHTML(lote.id);
        const tipoSeguro = escaparAtributoHTML(lote.origenTipo);
        const remitenteSeguro = escaparAtributoHTML(lote.remitente);
        const recogidaSegura = escaparAtributoHTML(lote.puntoRecogida);
        const destinoSeguro = escaparAtributoHTML(lote.direccion);
        const destinatarioSeguro = escaparAtributoHTML(lote.destinatario);
        const cargaSegura = escaparAtributoHTML(lote.carga);
        const honorario = Math.round(lote.liquidacion?.honorario_mensajero_cop || 0);
        const totalCliente = Math.round(lote.liquidacion?.cobro_total_cliente_cop || honorario);

        const meta = lote._radarMeta;
        const nivelNum = Number(meta?.nivelRadar?.nivel ?? 1);
        const colorNivel = nivelNum === 1 ? "#00ff66" : nivelNum === 2 ? "#ffaa00" : "#ff4466";
        const distTexto =
            meta?.distanciaMensajeroKm !== undefined ? ` • NIVEL ${nivelNum} (${meta.distanciaMensajeroKm} km)` : "";

        const tarjeta = document.createElement("div");
        tarjeta.className = "panel-maquina tarjeta-pedido";
        tarjeta.style.marginBottom = "10px";
        tarjeta.style.borderLeft = `4px solid ${colorNivel}`;
        tarjeta.innerHTML = `
            <div class="header-status">
                <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">[ID: ${idSeguro}]</span>
                <span style="color: ${colorNivel}; font-size: 0.75rem; font-weight: bold;">[${tipoSeguro}${escaparAtributoHTML(distTexto)}]</span>
            </div>
            <div style="font-family:monospace; font-size:0.8rem; margin: 8px 0; color:#bbb; line-height: 1.45;">
                • Origen: <strong style="color:#fff;">${remitenteSeguro}</strong> (${recogidaSegura})<br>
                • Entrega: <span style="color:var(--crypto-secure, #00ff66);">${destinoSeguro}</span> (${destinatarioSeguro})<br>
                • Detalle: ${cargaSegura}<br>
                • Cobro Cliente: $${totalCliente.toLocaleString("es-CO")} COP<br>
                • Tu Honorario Íntegro: <span style="color:var(--crypto-secure, #00ff66); font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span>
            </div>
            <button class="btn-terminal btn-crypto" style="width:100%;" onclick="procesarCustodiaPorId('${idSeguro}')">
                EXECUTE_CUSTODY_ASIGNATION (TOMAR PEDIDO)
            </button>
        `;
        fragment.appendChild(tarjeta);
    });

    contenedor.appendChild(fragment);
}

export function renderizarListaTransitoDOM(contenedor, lotes) {
    if (lotes.length === 0) {
        contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted)">[CONTRATO_VACÍO] No tiene vectores en tránsito sobre el asfalto.</div>`;
        return;
    }

    contenedor.innerHTML = lotes
        .map((lote) => {
            const idSeguro = escaparAtributoHTML(lote.id);
            const recogidaSegura = escaparAtributoHTML(lote.puntoRecogida);
            const destinoSeguro = escaparAtributoHTML(lote.direccion);
            const destinatarioSeguro = escaparAtributoHTML(lote.destinatario);
            const honorario = Math.round(lote.liquidacion?.honorario_mensajero_cop || 0);

            return `
            <div class="panel-maquina tarjeta-pedido" style="border-color: var(--neon-blue, #00e5ff); box-shadow: 0 0 10px rgba(0,229,255,0.1);">
                <div class="header-status">
                    <span style="color: var(--neon-blue, #00e5ff);">[EN_MOTO: ${idSeguro}]</span>
                    <span style="color: #fff;">${destinatarioSeguro}</span>
                </div>
                <div style="font-family:monospace; font-size:0.75rem; margin:6px 0; color:#aaa;">
                    • Origen: ${recogidaSegura}<br>
                    • Destino: <span style="color:#fff;">${destinoSeguro}</span><br>
                    • Honorario Retenido: <span style="color:var(--crypto-secure, #00ff66); font-weight:bold;">$${honorario.toLocaleString("es-CO")} COP</span>
                </div>
                <button class="btn-terminal" onclick="liquidarEntregaEnAsfalto('${idSeguro}')" style="border-color: var(--crypto-secure, #00ff66); color: var(--crypto-secure, #00ff66); width: 100%; font-weight: bold; margin-top: 4px;">
                    [✅] VALIDAR_TOKEN_Y_LIQUIDAR_ENTREGA
                </button>
            </div>
        `;
        })
        .join("");
}

export function renderizarListaFinalizadosDOM(contenedor, todos, filtroTexto = "") {
    const totalHonorarios = todos.reduce(
        (acc, item) => acc + Number(item.liquidacion?.honorario_mensajero_cop || 0),
        0
    );
    const totalAporteRed = todos.reduce(
        (acc, item) => acc + Number(item.liquidacion?.tarifa_servicio_cop || 0),
        0
    );

    const elTotal = document.getElementById("kpi-finalizados-total");
    const elHon = document.getElementById("kpi-finalizados-honorarios");
    const elRed = document.getElementById("kpi-finalizados-red");

    if (elTotal) elTotal.textContent = String(todos.length);
    if (elHon) elHon.textContent = `$${Math.round(totalHonorarios).toLocaleString("es-CO")}`;
    if (elRed) elRed.textContent = `$${Math.round(totalAporteRed).toLocaleString("es-CO")}`;

    const termino = String(filtroTexto || "").trim().toLowerCase();
    const filtrados = termino
        ? todos.filter((item) =>
              [item.id, item.destinatario, item.direccion, item.puntoRecogida, item.tokenCierre].some((campo) =>
                  String(campo || "").toLowerCase().includes(termino)
              )
          )
        : todos;

    if (filtrados.length === 0) {
        contenedor.innerHTML = `<div class="panel-maquina" style="text-align:center;color:var(--text-muted, #aaa)">[HISTORIAL_VACÍO] No hay entregas finalizadas que coincidan.</div>`;
        return;
    }

    contenedor.innerHTML = filtrados
        .map((item) => {
            const idSeguro = escaparAtributoHTML(item.id);
            const destSeguro = escaparAtributoHTML(item.destinatario);
            const dirSegura = escaparAtributoHTML(item.direccion);
            const tokenSeguro = escaparAtributoHTML(item.tokenCierre || "N/A");
            const fechaTexto = item.fechaFinalizacion
                ? new Date(item.fechaFinalizacion).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })
                : "Sin fecha";
            const honorario = Math.round(item.liquidacion?.honorario_mensajero_cop || 0);

            return `
                <div class="panel-maquina tarjeta-pedido" style="border-color: rgba(0,255,102,0.35); margin-bottom: 8px;">
                    <div class="header-status">
                        <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">[✅ ${idSeguro}]</span>
                        <span style="font-size: 0.75rem; color: #aaa;">${escaparAtributoHTML(fechaTexto)}</span>
                    </div>
                    <div style="font-family: monospace; font-size: 0.78rem; margin-top: 6px; color: #ccc;">
                        • Destinatario: <strong style="color:#fff;">${destSeguro}</strong><br>
                        • Entrega: ${dirSegura}<br>
                        • Sello Token: <span style="color: var(--neon-blue, #00e5ff);">${tokenSeguro}</span><br>
                        • Honorario Liberado: <span style="color: var(--crypto-secure, #00ff66); font-weight: bold;">$${honorario.toLocaleString("es-CO")} COP</span>
                    </div>
                </div>
            `;
        })
        .join("");
}