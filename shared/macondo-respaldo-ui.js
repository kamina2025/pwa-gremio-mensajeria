/**
 * CONECTOR DE INTERFAZ COTIDIANA PARA DESCARGA Y RESTAURACIÓN DEL CARNÉ MACONDO
 */

async function descargarArchivoCarneMacondo() {
    const pin = prompt(
        "Crea un PIN de 4 a 6 números para proteger tu copia de seguridad:\n" +
        "(Lo necesitarás si cambias de celular)"
    );
    if (!pin) return;

    try {
        const contenido = await window.MacondoIdentidad.exportarCopiaSeguridad(pin);
        const info = JSON.parse(contenido);
        const blob = new Blob([contenido], { type: "application/json" });
        const url = URL.createObjectURL(blob);

        const enlace = document.createElement("a");
        enlace.href = url;
        enlace.download = `Carne_Macondo_${info.codigo}.macondo`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        URL.revokeObjectURL(url);

        alert(
            "¡Listo! Tu copia de seguridad se descargó.\n\n" +
            "Consejo: Guárdala en un lugar seguro y no la compartas con nadie."
        );
    } catch (err) {
        alert(err.message);
    }
}

function abrirSelectorRecuperarCarne() {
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
            const carneRecuperado = await window.MacondoIdentidad.importarCopiaSeguridad(texto, pin);
            alert(`¡Bienvenido de vuelta, ${carneRecuperado.nombre}! Tu Carné (${carneRecuperado.codigo}) fue restaurado.`);
            window.location.reload();
        } catch (err) {
            alert(err.message);
        }
    };

    input.click();
}

window.descargarArchivoCarneMacondo = descargarArchivoCarneMacondo;
window.abrirSelectorRecuperarCarne = abrirSelectorRecuperarCarne;