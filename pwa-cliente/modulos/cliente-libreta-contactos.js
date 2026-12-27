/**
 * PROTOCOLO MACONDO SOLAR - LIBRETA DE CONTACTOS LOCAL (PC, iOS Y ANDROID)
 * Ruta: pwa-gremio-mensajeria/pwa-cliente/modulos/cliente-libreta-contactos.js
 */

import {
    obtenerLibretaContactos,
    guardarContactoEnLibreta,
    eliminarContactoDeLibreta,
    obtenerDestinatariosRecientes,
    buscarContactoFrecuentePorTelefono,
    normalizarTelefonoComparable
} from "./cliente-persistencia.js";

let targetActivo = "destino";
let callbackSeleccion = null;
let callbackCambio = null;
let modalInicializado = false;
let coordsEditando = { lat: null, lng: null };

export function soportaAgendaAndroid() {
    return (
        typeof navigator !== "undefined" &&
        "contacts" in navigator &&
        "ContactsManager" in window
    );
}

function obtenerContactosCombinados() {
    const guardados = obtenerLibretaContactos().map((c) => ({ ...c, _origen: "GUARDADO" }));
    const clavesGuardadas = new Set(
        guardados.map((c) => {
            const tel = normalizarTelefonoComparable(c.telefono);
            const dir = String(c.direccion || "").trim().toLowerCase();
            return tel ? `${tel}|${dir}` : `${String(c.nombre || "").trim().toLowerCase()}|${dir}`;
        })
    );

    const recientes = obtenerDestinatariosRecientes(30)
        .filter((r) => {
            const tel = normalizarTelefonoComparable(r.telefono);
            const dir = String(r.direccion || "").trim().toLowerCase();
            const clave = tel ? `${tel}|${dir}` : `${String(r.nombre || "").trim().toLowerCase()}|${dir}`;
            return !clavesGuardadas.has(clave);
        })
        .map((r, idx) => ({
            id: `rec_${idx}_${normalizarTelefonoComparable(r.telefono) || "sin"}`,
            alias: "",
            nombre: r.nombre,
            telefono: normalizarTelefonoComparable(r.telefono),
            direccion: r.direccion,
            nota: "",
            lat: r.lat ?? null,
            lng: r.lng ?? null,
            _origen: "RECIENTE"
        }));

    return [...guardados, ...recientes];
}

function mostrarFeedbackModal(texto, esError = false) {
    const el = document.getElementById("libreta-feedback");
    if (!el) return;
    el.textContent = texto || "";
    el.style.display = texto ? "block" : "none";
    el.style.color = esError ? "#ff7675" : "#2ee59d";
}

function alternarModoEditor(mostrar, contacto = null) {
    const boxLista = document.getElementById("bloque-lista-contactos");
    const formEdit = document.getElementById("form-editar-contacto");
    const btnEliminar = document.getElementById("btn-eliminar-edit-contacto");

    if (!boxLista || !formEdit) return;

    boxLista.style.display = mostrar ? "none" : "flex";
    formEdit.style.display = mostrar ? "block" : "none";
    mostrarFeedbackModal("");

    if (!mostrar) return;

    const esGuardado = contacto && contacto._origen === "GUARDADO" && contacto.id;
    document.getElementById("cnt-edit-id").value = esGuardado ? contacto.id : "";
    document.getElementById("cnt-edit-alias").value = contacto?.alias || "";
    document.getElementById("cnt-edit-nombre").value = contacto?.nombre || "";
    document.getElementById("cnt-edit-tel").value = contacto?.telefono || "";
    document.getElementById("cnt-edit-dir").value = contacto?.direccion || "";
    document.getElementById("cnt-edit-nota").value = contacto?.nota || "";

    coordsEditando = {
        lat: Number.isFinite(Number(contacto?.lat)) ? Number(contacto.lat) : null,
        lng: Number.isFinite(Number(contacto?.lng)) ? Number(contacto.lng) : null
    };

    if (btnEliminar) {
        btnEliminar.style.display = esGuardado ? "inline-flex" : "none";
    }

    document.getElementById("cnt-edit-nombre")?.focus();
}

function crearTarjetaContactoUI(contacto) {
    const details = document.createElement("details");
    details.className = "desglose-caja";
    details.style.padding = "10px 12px";

    const summary = document.createElement("summary");
    summary.style.cursor = "pointer";
    summary.style.display = "flex";
    summary.style.alignItems = "center";
    summary.style.justifyContent = "space-between";
    summary.style.gap = "8px";
    summary.style.listStyle = "none";

    const titulo = document.createElement("span");
    const prefijo = contacto.alias ? `${contacto.alias} · ` : "";
    const strong = document.createElement("strong");
    strong.textContent = `${prefijo}${contacto.nombre}`;
    titulo.appendChild(strong);

    const badge = document.createElement("span");
    badge.className = "pill-telemetria";
    badge.textContent = contacto._origen === "GUARDADO" ? "Guardado" : "Reciente";

    summary.append(titulo, badge);

    const cuerpo = document.createElement("div");
    cuerpo.style.marginTop = "10px";
    cuerpo.style.paddingTop = "8px";
    cuerpo.style.borderTop = "1px solid rgba(46, 229, 157, 0.2)";
    cuerpo.style.display = "flex";
    cuerpo.style.flexDirection = "column";
    cuerpo.style.gap = "4px";

    const pTel = document.createElement("span");
    pTel.className = "telemetria-texto";
    pTel.textContent = `📱 ${contacto.telefono || "Sin celular registrado"}`;

    const pDir = document.createElement("span");
    pDir.className = "telemetria-texto";
    pDir.textContent = `📍 ${contacto.direccion}`;

    cuerpo.append(pTel, pDir);

    if (contacto.nota) {
        const pNota = document.createElement("span");
        pNota.className = "telemetria-texto";
        pNota.textContent = `📝 ${contacto.nota}`;
        cuerpo.appendChild(pNota);
    }

    const acciones = document.createElement("div");
    acciones.style.display = "grid";
    acciones.style.gridTemplateColumns = "1fr 1fr";
    acciones.style.gap = "8px";
    acciones.style.marginTop = "8px";

    const btnSel = document.createElement("button");
    btnSel.type = "button";
    btnSel.className = "btn-solar btn-solar-primario btn-onb-grande";
    btnSel.textContent = "✅ Seleccionar";
    btnSel.addEventListener("click", async () => {
        cerrarLibretaContactos();
        if (typeof callbackSeleccion === "function") {
            await callbackSeleccion(contacto, targetActivo);
        }
    });

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "btn-solar btn-solar-secundario btn-onb-grande";
    btnEdit.textContent = "✏️ Editar";
    btnEdit.addEventListener("click", () => {
        alternarModoEditor(true, contacto);
    });

    acciones.append(btnSel, btnEdit);
    cuerpo.appendChild(acciones);
    details.append(summary, cuerpo);

    return details;
}

export function renderizarListaLibreta() {
    const cont = document.getElementById("lista-libreta-contactos");
    if (!cont) return;

    const filtro = String(document.getElementById("input-buscar-contacto")?.value || "")
        .trim()
        .toLowerCase();

    const todos = obtenerContactosCombinados();
    const filtrados = filtro
        ? todos.filter((c) => {
              const texto = `${c.alias} ${c.nombre} ${c.telefono} ${c.direccion} ${c.nota}`.toLowerCase();
              return texto.includes(filtro);
          })
        : todos;

    cont.replaceChildren();

    if (!filtrados.length) {
        const vacio = document.createElement("p");
        vacio.className = "telemetria-texto";
        vacio.style.textAlign = "center";
        vacio.style.padding = "16px 8px";
        vacio.textContent = filtro
            ? "No hay contactos que coincidan con tu búsqueda."
            : "Aún no tienes contactos guardados. Toca '+ Nuevo' para crear el primero.";
        cont.appendChild(vacio);
        return;
    }

    filtrados.forEach((c) => cont.appendChild(crearTarjetaContactoUI(c)));
}

export function abrirLibretaContactos(target = "destino") {
    const modal = document.getElementById("modal-libreta-contactos");
    if (!modal) return;

    targetActivo = target === "origen" ? "origen" : "destino";

    const titulo = document.getElementById("titulo-modal-contactos");
    if (titulo) {
        titulo.textContent =
            targetActivo === "origen"
                ? "📒 Contactos para Origen"
                : "📒 Contactos para Entrega";
    }

    const inputBuscar = document.getElementById("input-buscar-contacto");
    if (inputBuscar) inputBuscar.value = "";

    const btnImportAndroid = document.getElementById("btn-importar-agenda-android");
    if (btnImportAndroid) {
        btnImportAndroid.style.display = soportaAgendaAndroid() ? "inline-flex" : "none";
    }

    alternarModoEditor(false);
    renderizarListaLibreta();
    modal.style.display = "flex";
}

export function cerrarLibretaContactos() {
    const modal = document.getElementById("modal-libreta-contactos");
    if (modal) modal.style.display = "none";
}

async function importarDesdeAgendaAndroidAlEditor() {
    if (!soportaAgendaAndroid()) return;
    try {
        const seleccion = await navigator.contacts.select(["name", "tel"], { multiple: false });
        if (!seleccion || !seleccion.length) return;

        const contacto = seleccion[0];
        const nombre = String(contacto.name?.[0] || "").trim();
        const tel = normalizarTelefonoComparable(contacto.tel?.[0] || "");
        const previo = tel ? buscarContactoFrecuentePorTelefono(tel) : null;

        alternarModoEditor(true, {
            nombre: nombre || previo?.nombre || "",
            telefono: tel,
            direccion: previo?.direccion || "",
            nota: previo?.nota || "",
            lat: previo?.lat ?? null,
            lng: previo?.lng ?? null
        });
        mostrarFeedbackModal(
            previo
                ? "Contacto y dirección previa cargados. Revisa y guarda."
                : "Nombre y celular importados. Completa la dirección y guarda."
        );
    } catch {
        // Cancelado por el usuario
    }
}

export function guardarActualEnLibreta(target = "destino") {
    const esOrigen = target === "origen";
    const nombre = document.getElementById(esOrigen ? "remitente-nombre" : "destinatario-nombre")?.value.trim() || "";
    const tel = document.getElementById(esOrigen ? "remitente-tel" : "destinatario-tel")?.value.trim() || "";
    const dir = document.getElementById(esOrigen ? "comun-origen" : "comun-destino")?.value.trim() || "";

    if (!nombre || !dir) {
        abrirLibretaContactos(target);
        alternarModoEditor(true, { nombre, telefono: tel, direccion: dir });
        mostrarFeedbackModal("Completa al menos nombre y dirección para guardar.", true);
        return;
    }

    const res = guardarContactoEnLibreta({ nombre, telefono: tel, direccion: dir });
    if (res.ok) {
        if (typeof callbackCambio === "function") callbackCambio();
        const btn = document.getElementById(esOrigen ? "btn-guardar-cnt-origen" : "btn-guardar-cnt-destino");
        if (btn) {
            const previo = btn.textContent;
            btn.textContent = "✓ Guardado en contactos";
            setTimeout(() => { btn.textContent = previo; }, 1800);
        }
    }
}

export function inicializarLibretaContactos({ onSeleccionar, onCambio } = {}) {
    callbackSeleccion = onSeleccionar || null;
    callbackCambio = onCambio || null;

    if (modalInicializado) return;
    const modal = document.getElementById("modal-libreta-contactos");
    if (!modal) return;
    modalInicializado = true;

    document.getElementById("btn-cerrar-modal-contactos")?.addEventListener("click", cerrarLibretaContactos);

    modal.addEventListener("click", (e) => {
        if (e.target === modal) cerrarLibretaContactos();
    });

    document.getElementById("input-buscar-contacto")?.addEventListener("input", renderizarListaLibreta);

    document.getElementById("btn-nuevo-contacto")?.addEventListener("click", () => {
        alternarModoEditor(true, null);
    });

    document.getElementById("btn-importar-agenda-android")?.addEventListener("click", importarDesdeAgendaAndroidAlEditor);

    document.getElementById("btn-cancelar-edit-contacto")?.addEventListener("click", () => {
        alternarModoEditor(false);
    });

    document.getElementById("btn-guardar-edit-contacto")?.addEventListener("click", () => {
        const res = guardarContactoEnLibreta({
            id: document.getElementById("cnt-edit-id")?.value || null,
            alias: document.getElementById("cnt-edit-alias")?.value || "",
            nombre: document.getElementById("cnt-edit-nombre")?.value || "",
            telefono: document.getElementById("cnt-edit-tel")?.value || "",
            direccion: document.getElementById("cnt-edit-dir")?.value || "",
            nota: document.getElementById("cnt-edit-nota")?.value || "",
            lat: coordsEditando.lat,
            lng: coordsEditando.lng
        });

        if (!res.ok) {
            mostrarFeedbackModal(res.error, true);
            return;
        }

        alternarModoEditor(false);
        renderizarListaLibreta();
        mostrarFeedbackModal("Contacto guardado en tu libreta.");
        if (typeof callbackCambio === "function") callbackCambio();
    });

    document.getElementById("btn-eliminar-edit-contacto")?.addEventListener("click", () => {
        const id = document.getElementById("cnt-edit-id")?.value || "";
        if (!id) return;
        eliminarContactoDeLibreta(id);
        alternarModoEditor(false);
        renderizarListaLibreta();
        mostrarFeedbackModal("Contacto eliminado.");
        if (typeof callbackCambio === "function") callbackCambio();
    });
}