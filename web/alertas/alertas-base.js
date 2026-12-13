/*
 * Base compartida de las pantallas de Alertas y Analítica (web/alertas/).
 *
 *   - AB.iniciar(cargar): sesión (UI.prepararShell), pie con el Gateway, pestañas entre
 *     las pantallas del módulo, contador de la campana y luego cargar(yo).
 *   - Catálogo de productos y bodegas para mostrar nombres (los endpoints de Alertas solo
 *     devuelven producto_id y bodega_id).
 *   - Etiquetas de estados y tipos, fechas, tablas y pestañas con las clases de la plantilla.
 *
 * Requiere: ../comun/api.js, ../comun/ui.js y alertas-api.js.
 */
(function () {
  "use strict";
  const { h, icono, insignia } = UI;
  const $ = (id) => document.getElementById(id);

  // ---------- Pantallas del módulo ----------
  const PANTALLAS = [
    { archivo: "index.html", texto: "Panel", icono: "dashboard" },
    { archivo: "alertas.html", texto: "Alertas", icono: "notifications" },
    { archivo: "umbrales.html", texto: "Umbrales", icono: "tune" },
    { archivo: "temporadas.html", texto: "Temporadas", icono: "event" },
    { archivo: "analitica.html", texto: "Analítica", icono: "insights" },
    { archivo: "sugerencias.html", texto: "Sugerencias", icono: "add_shopping_cart" },
    { archivo: "reportes.html", texto: "Reportes", icono: "summarize" },
  ];

  // La sección de sugerencias de la pantalla de Compras (web/compras/index.html, id="titulo-sugerencias").
  const URL_COMPRAS_SUGERENCIAS = "../compras/#titulo-sugerencias";

  function pintarNavegacion() {
    const nav = $("nav-alertas");
    if (!nav) return;
    const actual = location.pathname.split("/").pop() || "index.html";
    nav.replaceChildren(
      ...PANTALLAS.map((p) => {
        const activa = p.archivo === actual;
        return h(
          "a",
          {
            href: p.archivo,
            "aria-current": activa ? "page" : false,
            class:
              "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full transition-colors duration-state-change " +
              (activa ? "bg-rose-action text-light-on-primary" : "bg-surface-card border border-rose-border text-plum-ink hover:bg-cotton-pink"),
          },
          icono(p.icono),
          h("span", { class: "font-label text-label-md" }, p.texto)
        );
      })
    );
  }

  // ---------- Campana: alertas pendientes ----------
  async function pintarCampana() {
    const insigniaCampana = $("campana-total");
    if (!insigniaCampana) return;
    try {
      const r = await AlertasApi.get("/api/alertas/?estado=pendiente&limite=1");
      const total = r.total || 0;
      insigniaCampana.textContent = total > 99 ? "99+" : String(total);
      insigniaCampana.parentElement.classList.toggle("hidden", total === 0);
      $("campana").setAttribute("aria-label", `Ver ${total} alertas pendientes`);
    } catch (_) {
      /* la campana es informativa: si falla, la pantalla muestra su propio error */
    }
  }

  // ---------- Arranque ----------
  async function iniciar(cargar) {
    const pie = $("pie-gateway");
    if (pie) pie.textContent = CCP.gatewayUrl().replace(/^https?:\/\//, "");
    pintarNavegacion();
    const arrancar = async () => {
      try {
        const yo = await UI.prepararShell(arrancar, "alertas:leer");
        if (!yo) return;
        pintarCampana();
        await cargar(yo);
      } catch (err) {
        UI.avisoError(err);
      }
    };
    await arrancar();
  }

  const puedeEscribir = () => CCP.tiene("alertas:escribir");

  // ---------- Catálogo de productos y bodegas ----------
  const productos = new Map();
  const bodegas = new Map();
  let cargaProductos = null;
  let cargaBodegas = null;
  const proveedores = new Map();
  let cargaProveedores = null;

  // GET /api/productos pagina de a 100 ({data, total, limit}). Si falla, se muestran ids.
  function cargarProductos() {
    if (!cargaProductos) {
      cargaProductos = (async () => {
        try {
          for (let pagina = 1; pagina <= 50; pagina++) {
            const r = await CCP.api.get(`/api/productos?page=${pagina}&limit=100`);
            (r.data || []).forEach((p) => productos.set(p.id, p));
            if (pagina * r.limit >= r.total) break;
          }
        } catch (err) {
          if (err.status !== 403) UI.aviso("No se pudo cargar el catálogo de productos: se muestran los identificadores.", "aviso", err.requestId);
        }
      })();
    }
    return cargaProductos;
  }

  // GET /api/inventario/bodegas (arreglo con id y nombre). Si falla, se muestran ids.
  function cargarBodegas() {
    if (!cargaBodegas) {
      cargaBodegas = CCP.api
        .get("/api/inventario/bodegas")
        .then((lista) => (lista || []).forEach((b) => bodegas.set(b.id, b)))
        .catch(() => {});
    }
    return cargaBodegas;
  }

  // GET /api/compras/proveedores pagina de a 100 ({data, total, limit}). Requiere compras:leer;
  // sin ese permiso (o si falla) se muestran ids.
  function cargarProveedores() {
    if (!cargaProveedores) {
      cargaProveedores = (async () => {
        if (!CCP.tiene("compras:leer")) return;
        try {
          for (let pagina = 1; pagina <= 50; pagina++) {
            const r = await CCP.api.get(`/api/compras/proveedores?page=${pagina}&limit=100`);
            (r.data || []).forEach((p) => proveedores.set(p.id, p));
            if (pagina * r.limit >= r.total) break;
          }
        } catch (_) {
          /* se muestran los identificadores */
        }
      })();
    }
    return cargaProveedores;
  }
  const nombreProveedor = (id) => (proveedores.get(id) || {}).nombre || `Proveedor #${id}`;

  // Usa el código y nombre del reporte si vienen; si no, los del catálogo; si no, el id.
  function producto(id, fila) {
    const p = productos.get(id) || {};
    return {
      codigo: (fila && fila.codigo) || p.codigo || `#${id}`,
      nombre: (fila && fila.nombre) || p.nombre || `Producto #${id}`,
    };
  }
  const nombreBodega = (id) => (id === null || id === undefined ? "Todas las bodegas" : (bodegas.get(id) || {}).nombre || `Bodega #${id}`);
  const listaProductos = () => [...productos.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  const listaBodegas = () => [...bodegas.values()].sort((a, b) => a.id - b.id);

  function coincide(id, texto, fila) {
    if (!texto) return true;
    const p = producto(id, fila);
    return `${p.codigo} ${p.nombre}`.toLowerCase().includes(texto);
  }

  // ---------- Etiquetas (valores de alertas-analitica/rutas/) ----------
  const ESTADOS_ALERTA = {
    pendiente: { texto: "Pendiente", tono: "aviso" },
    en_gestion: { texto: "En gestión", tono: "rosa" },
    atendida: { texto: "Atendida", tono: "exito" },
    descartada: { texto: "Descartada", tono: "neutro" },
  };
  const TIPOS_ALERTA = {
    stock_bajo: { texto: "Stock bajo", tono: "aviso" },
    agotado: { texto: "Agotado", tono: "error" },
    sin_movimiento: { texto: "Sin movimiento", tono: "neutro" },
  };
  const ESTADOS_SUGERENCIA = {
    pendiente: { texto: "Pendiente", tono: "aviso" },
    atendida: { texto: "Atendida", tono: "exito" },
  };
  const NIVELES = {
    alta: { texto: "Alta", tono: "exito" },
    media: { texto: "Media", tono: "aviso" },
    baja: { texto: "Baja", tono: "rosa" },
  };
  const CLASES_ABC = {
    A: { texto: "Clase A", tono: "rosa", detalle: "hasta el 80 % de los ingresos" },
    B: { texto: "Clase B", tono: "aviso", detalle: "del 80 % al 95 % de los ingresos" },
    C: { texto: "Clase C", tono: "neutro", detalle: "el 5 % restante o sin ventas" },
  };

  function etiqueta(mapa, valor) {
    const e = mapa[valor];
    return e ? insignia(e.texto, e.tono) : insignia(String(valor || "—").replace(/_/g, " "), "neutro");
  }
  const textoDe = (mapa, valor) => (mapa[valor] ? mapa[valor].texto : String(valor || "—").replace(/_/g, " "));

  // ---------- Fechas ----------
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const dosDigitos = (n) => String(n).padStart(2, "0");
  // Fecha local en AAAA-MM-DD (para inputs type="date" y parámetros desde/hasta).
  const aISO = (d) => `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
  const hoyISO = () => aISO(new Date());
  // Los servicios guardan y filtran las fechas en UTC. En Colombia (UTC−5), desde las 19:00 el día UTC
  // ya es el siguiente, así que "hasta hoy" en hora local dejaría fuera lo registrado esa noche.
  // Si el rango llega hasta hoy, se pide hasta el día UTC cuando va adelantado.
  const hastaParaConsulta = (hasta) => {
    const hoyUTC = new Date().toISOString().slice(0, 10);
    return hasta >= hoyISO() && hoyUTC > hasta ? hoyUTC : hasta;
  };
  const inicioMesISO = () => {
    const d = new Date();
    return aISO(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  // "2027-01-10" → "10 ene 2027" (sin pasar por Date, para no correr el día por la zona horaria).
  function dia(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? `${m[3]} ${MESES[Number(m[2]) - 1]} ${m[1]}` : "—";
  }

  // ---------- Números ----------
  function decimal(n, decimales) {
    if (n === null || n === undefined) return "—";
    return Number(n).toLocaleString("en-US", { minimumFractionDigits: decimales ?? 2, maximumFractionDigits: decimales ?? 2 });
  }
  const multiplicador = (n) => "x" + Number(n || 1).toLocaleString("en-US", { maximumFractionDigits: 2 });

  // ---------- Tablas ----------
  const texto = (t, clases) => h("span", { class: clases || "font-body text-body-sm text-mauve-muted" }, t);
  const celda = (contenido, clases) => h("td", { class: "px-4 py-3.5 " + (clases ?? "whitespace-nowrap") }, contenido);
  const celdaNumero = (n, fuerte) =>
    celda(texto(n, (fuerte ? "font-label text-label-md text-plum-ink" : "font-body text-body-sm text-plum-ink") + " tabular-nums"), "text-right whitespace-nowrap");
  const filaVacia = (columnas, mensaje) =>
    h("tr", {}, h("td", { colspan: String(columnas), class: "px-4 py-8 text-center font-body text-body-md text-mauve-muted" }, mensaje));
  const fila = (...celdas) => h("tr", { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" }, ...celdas);

  // Celda de producto: código en mono y nombre.
  function celdaProducto(id, datos) {
    const p = producto(id, datos);
    return celda(
      h(
        "div",
        { class: "flex flex-col gap-0.5 min-w-[11rem]" },
        texto(p.nombre, "font-body text-body-md text-plum-ink"),
        texto(p.codigo, "font-mono text-mono-sm text-mauve-muted")
      ),
      ""
    );
  }

  // Encabezado de tabla: columnas = [["Texto", "der"|undefined], ...]
  function cabecera(columnas) {
    return h(
      "tr",
      {},
      ...columnas.map(([t, alineacion]) =>
        h(
          "th",
          { scope: "col", class: "px-4 py-3.5 whitespace-nowrap" + (alineacion === "der" ? " text-right" : "") },
          h("span", { class: "font-label text-label-md text-mauve-muted" }, t)
        )
      )
    );
  }

  // Tabla completa con el estilo de la plantilla.
  function tabla(columnas, filas, mensajeVacio) {
    return h(
      "div",
      { class: "overflow-x-auto" },
      h(
        "table",
        { class: "w-full text-left border-collapse" },
        h("thead", { class: "bg-cotton-pink-soft border-b border-rose-border" }, cabecera(columnas)),
        h("tbody", { class: "divide-y divide-rose-border" }, filas.length ? filas : filaVacia(columnas.length, mensajeVacio || "Sin datos."))
      )
    );
  }

  // Botones tipo píldora (filtros y pestañas).
  function pildora(textoBoton, activa, onclick, extra) {
    return h(
      "button",
      {
        type: "button",
        "aria-pressed": activa ? "true" : "false",
        class:
          "px-3.5 py-1.5 rounded-full transition-colors duration-state-change " +
          (activa ? "bg-rose-action text-light-on-primary" : "bg-cotton-pink-soft border border-rose-border text-plum-ink hover:bg-cotton-pink"),
        onclick,
        ...(extra || {}),
      },
      h("span", { class: "font-label text-label-md" }, textoBoton)
    );
  }

  // Pestañas accesibles: lista = [{clave, texto}], la activa se recuerda en el hash (#clave).
  function pestanas(contenedor, lista, alCambiar) {
    const inicial = location.hash.slice(1);
    let activa = lista.some((p) => p.clave === inicial) ? inicial : lista[0].clave;
    function pintar() {
      contenedor.replaceChildren(
        ...lista.map((p) =>
          h(
            "button",
            {
              type: "button",
              role: "tab",
              id: "pestana-" + p.clave,
              "aria-selected": p.clave === activa ? "true" : "false",
              class:
                "px-4 py-2.5 -mb-px border-b-2 transition-colors duration-state-change whitespace-nowrap " +
                (p.clave === activa ? "border-rose-action text-primary-deep" : "border-transparent text-mauve-muted hover:text-plum-ink"),
              onclick: () => {
                if (p.clave === activa) return;
                activa = p.clave;
                history.replaceState(null, "", "#" + activa);
                pintar();
                alCambiar(activa);
              },
            },
            h("span", { class: "font-label text-label-lg" }, p.texto)
          )
        )
      );
    }
    contenedor.setAttribute("role", "tablist");
    pintar();
    return () => activa;
  }

  // Tarjeta de indicador (estilo card-elevated de la plantilla).
  function indicador(titulo, nombreIcono, valor, detalle, tonoIcono) {
    return h(
      "article",
      { class: "h-full bg-surface-card border border-rose-border rounded-card p-5 shadow-sm flex flex-col justify-between gap-3" },
      h(
        "header",
        { class: "flex items-center justify-between gap-2" },
        h("span", { class: "font-label text-label-md text-mauve-muted" }, titulo),
        h(
          "span",
          { class: "w-9 h-9 rounded-control " + (tonoIcono || "bg-cotton-pink") + " text-primary-deep inline-flex items-center justify-center shrink-0" },
          icono(nombreIcono, "text-[20px]")
        )
      ),
      h(
        "div",
        { class: "flex flex-wrap items-center justify-between gap-2 min-w-0" },
        h("span", { class: "font-display text-display-lg text-plum-ink tabular-nums" }, valor),
        detalle
      )
    );
  }

  // Mensaje dentro de una tarjeta (carga, vacío o error).
  const mensaje = (t, tono) =>
    h("p", { class: "px-5 py-8 text-center font-body text-body-md " + (tono === "error" ? "text-error" : "text-mauve-muted") }, t);

  // Aviso amarillo (p. ej., "advertencia" de los reportes).
  const franjaAviso = (t) =>
    h("div", { class: "px-5 py-3 border-b border-rose-border bg-warning-bg text-warning font-body text-body-sm flex items-center gap-2" }, icono("warning"), t);

  // Enlace "Generar orden" hacia Compras (la orden se crea allá, desde la sugerencia).
  function enlaceGenerarOrden() {
    return h(
      "a",
      {
        href: URL_COMPRAS_SUGERENCIAS,
        title: "Crear la orden de compra en Proveedores y Compras",
        class:
          "inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-control bg-cotton-pink hover:bg-rose-border text-primary-deep transition-colors duration-state-change shrink-0",
      },
      h("span", { class: "font-label text-label-md" }, "Generar orden")
    );
  }

  // Campo de fecha o número con la clase de la plantilla.
  const entrada = (attrs) => h("input", { class: UI.CLASE_CAMPO, ...attrs });

  // Botón "Evaluar stock" (POST /api/alertas/evaluar), solo con alertas:escribir.
  function botonEvaluar(despues) {
    if (!puedeEscribir()) return null;
    const btn = UI.boton("Evaluar stock", {
      icono: "fact_check",
      onclick: () =>
        UI.ocupado(btn, async () => {
          try {
            const r = await AlertasApi.post("/api/alertas/evaluar");
            UI.aviso(`Se evaluaron ${UI.numero(r.productos_evaluados)} productos y se generaron ${UI.numero(r.alertas_generadas)} alertas nuevas.`, "exito");
            pintarCampana();
            if (despues) await despues(r);
          } catch (err) {
            UI.avisoError(err);
          }
        }),
    });
    btn.title = "Compara el stock de Inventario con los umbrales y genera alertas y sugerencias";
    return btn;
  }

  window.AB = {
    $,
    iniciar,
    puedeEscribir,
    pintarCampana,
    cargarProductos,
    cargarBodegas,
    cargarProveedores,
    nombreProveedor,
    producto,
    nombreBodega,
    listaProductos,
    listaBodegas,
    coincide,
    ESTADOS_ALERTA,
    TIPOS_ALERTA,
    ESTADOS_SUGERENCIA,
    NIVELES,
    CLASES_ABC,
    etiqueta,
    textoDe,
    aISO,
    hoyISO,
    hastaParaConsulta,
    inicioMesISO,
    dia,
    decimal,
    multiplicador,
    texto,
    celda,
    celdaNumero,
    celdaProducto,
    fila,
    filaVacia,
    cabecera,
    tabla,
    pildora,
    pestanas,
    indicador,
    mensaje,
    franjaAviso,
    enlaceGenerarOrden,
    entrada,
    botonEvaluar,
    URL_COMPRAS_SUGERENCIAS,
  };
})();
