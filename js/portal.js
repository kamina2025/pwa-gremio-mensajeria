(function () {
  const TEMAS = [
    { id: "solarpunk", label: "🌱 Solarpunk", href: "./css/theme-solarpunk.css", color: "#061511" },
    { id: "cyberpunk", label: "⚡ Cyberpunk", href: "./css/theme-cyberpunk.css", color: "#050911" },
    { id: "clockpunk", label: "⚙️ Clockpunk", href: "./css/theme-clockpunk.css", color: "#15120f" }
  ];

  const STORAGE_KEY = "macondo_portal_tema";
  const linkTema = document.getElementById("theme-stylesheet");
  const metaColor = document.getElementById("meta-theme-color");
  const btnTema = document.getElementById("btn-cambiar-tema");
  const botonesTab = document.querySelectorAll(".tab-btn[data-vista]");
  const vistas = document.querySelectorAll(".vista-hoja");

  function aplicarTema(idTema) {
    const tema = TEMAS.find((t) => t.id === idTema) || TEMAS[0];
    if (linkTema) linkTema.setAttribute("href", tema.href);
    if (metaColor) metaColor.setAttribute("content", tema.color);
    if (btnTema) {
      btnTema.innerHTML = `${tema.label} <span class="tema-ciclo">↻</span>`;
    }
    try {
      localStorage.setItem(STORAGE_KEY, tema.id);
    } catch (_) {}
  }

  if (btnTema) {
    btnTema.addEventListener("click", () => {
      const actual = localStorage.getItem(STORAGE_KEY) || TEMAS[0].id;
      const idx = TEMAS.findIndex((t) => t.id === actual);
      const siguiente = TEMAS[(idx + 1) % TEMAS.length];
      aplicarTema(siguiente.id);
    });
  }

  const temaGuardado = (() => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (_) {
      return null;
    }
  })();
  aplicarTema(temaGuardado || "solarpunk");

  function activarVista(nombreVista, actualizarHash = true) {
    const destino = document.getElementById(`vista-${nombreVista}`);
    if (!destino) return;

    vistas.forEach((v) => v.classList.remove("activa"));
    destino.classList.add("activa");

    botonesTab.forEach((btn) => {
      btn.classList.toggle("activo", btn.getAttribute("data-vista") === nombreVista);
    });

    if (actualizarHash && window.location.hash !== `#${nombreVista}`) {
      history.replaceState(null, "", `#${nombreVista}`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  botonesTab.forEach((btn) => {
    btn.addEventListener("click", () => activarVista(btn.getAttribute("data-vista")));
  });

  document.querySelectorAll("[data-ir]").forEach((btn) => {
    btn.addEventListener("click", () => activarVista(btn.getAttribute("data-ir")));
  });

  const hashInicial = window.location.hash.replace("#", "").trim();
  if (hashInicial && document.getElementById(`vista-${hashInicial}`)) {
    activarVista(hashInicial, false);
  }
})();