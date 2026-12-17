/**
 * CONECTOR DE INTERFAZ COTIDIANA PARA DESCARGA Y RESTAURACIÓN DEL CARNÉ MACONDO
 * Ubicación: shared/macondo-respaldo-ui.js
 */

async function refrescarContenedoresCarneMontados() {
    if (document.getElementById("macondo-perfil-mensajero") && typeof window.montarCarneDigitalMensajeroUI === "function") {
        await window.montarCarneDigitalMensajeroUI();
    }
    if (document.getElementById("macondo-perfil-universal") && typeof window.montarCarneDigitalCiudadanoUI === "function") {
        await window.montarCarneDigitalCiudadanoUI();
    }
}

async function descargarArchivoCarneMacondo() {
    if (!window.MacondoIdentidad?.exportarCopiaSeguridad) {
        alert("El módulo de identidad aún está cargando. Intenta en un segundo.");
        return;
    }

    const pin = prompt(
        "Crea un PIN de 4 a 6 números para proteger tu copia de seguridad:\n" +
        "(Lo necesitarás si cambias de celular)"
    );
    if (!pin) return;

    try {
        const contenido = await window.MacondoIdentidad.exportarCopiaSeguridad(pin);
        const info = JSON.parse(contenido);
        const codigo = String(info?.codigo || "NODO").replace(/[^A-Z0-9_-]/gi, "_");
        const blob = new Blob([contenido], { type: "application/json" });
        const url = URL.createObjectURL(blob);

        const enlace = document.createElement("a");
        enlace.href = url;
        enlace.download = `Carne_Macondo_${codigo}.macondo`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        alert(
            "¡Listo! Tu copia de seguridad se descargó.\n\n" +
            "Consejo: Guárdala en un lugar seguro y no la compartas con nadie."
        );
    } catch (err) {
        alert(err?.message || "No se pudo generar la copia de seguridad.");
    }
}

function abrirSelectorRecuperarCarne() {
    if (!window.MacondoIdentidad?.importarCopiaSeguridad) {
        alert("El módulo de identidad aún está cargando. Intenta en un segundo.");
        return;
    }

    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".macondo,.json,application/json";

    input.onchange = async (e) => {
        const archivo = e.target.files?.[0];
        if (!archivo) return;

        const pin = prompt("Escribe el PIN con el que protegiste esta copia de seguridad:");
        if (!pin) return;

        try {
            const texto = await archivo.text();
            // importarCopiaSeguridad() ya emite "macondo:carne-actualizado" con origen "IMPORTACION"
            const carneRecuperado = await window.MacondoIdentidad.importarCopiaSeguridad(texto, pin);

            await refrescarContenedoresCarneMontados();
            alert(`¡Bienvenido de vuelta, ${carneRecuperado.nombre}! Tu Carné (${carneRecuperado.codigo}) fue restaurado.`);
        } catch (err) {
            alert(err?.message || "No se pudo restaurar el archivo .macondo.");
        }
    };

    input.click();
}

window.descargarArchivoCarneMacondo = descargarArchivoCarneMacondo;
window.abrirSelectorRecuperarCarne = abrirSelectorRecuperarCarne;