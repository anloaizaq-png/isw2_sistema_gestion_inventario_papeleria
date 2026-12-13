/*
 * Umbrales de stock mínimo.
 *   - Listado: GET /api/alertas/umbrales → [{id, producto_id, bodega_id, stock_minimo, activo}].
 *   - Crear: POST /api/alertas/umbrales {producto_id, bodega_id, stock_minimo}.
 *   - Editar: PUT /api/alertas/umbrales/{id} {producto_id, bodega_id, stock_minimo, activo}.
 *     Se reenvía el "activo" actual, porque el servicio lo pone en true si no llega.
 * Las acciones de escritura solo se muestran con alertas:escribir.
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const FILTROS = [
    ["todos", "Todos"],
    ["activos", "Activos"],
    ["inactivos", "Inactivos"],
  ];
  const POR_PAGINA = 50; // el servicio devuelve todos los umbrales (también los inactivos): se pintan de a 50
  const estado = { umbrales: [], filtro: "activos", ver: POR_PAGINA };

  async function cargar() {
    try {
      estado.umbrales = await AlertasApi.get("/api/alertas/umbrales");
      pintar();
    } catch (err) {
      $("tabla").replaceChildren(AB.mensaje("No se pudieron cargar los umbrales: " + err.message, "error"));
      UI.avisoError(err);
    }
  }

  function pintarFiltros() {
    $("filtro-activo").replaceChildren(
      ...FILTROS.map(([clave, texto]) =>
        AB.pildora(texto, estado.filtro === clave, () => {
          estado.filtro = clave;
          estado.ver = POR_PAGINA;
          pintarFiltros();
          pintar();
        })
      )
    );
  }

  function pintar() {
    const buscado = $("buscador").value.trim().toLowerCase();
    const lista = estado.umbrales
      .filter((u) => estado.filtro === "todos" || (estado.filtro === "activos" ? u.activo : !u.activo))
      .filter((u) => AB.coincide(u.producto_id, buscado))
      .sort((a, b) => AB.producto(a.producto_id).nombre.localeCompare(AB.producto(b.producto_id).nombre) || (a.bodega_id || 0) - (b.bodega_id || 0));
    const escribir = AB.puedeEscribir();
    const columnas = [["Producto"], ["Bodega"], ["Stock mínimo", "der"], ["Estado"]];
    if (escribir) columnas.push(["Acciones", "der"]);
    const filas = lista.slice(0, estado.ver).map((u) =>
      AB.fila(
        AB.celdaProducto(u.producto_id),
        AB.celda(AB.texto(AB.nombreBodega(u.bodega_id), "font-body text-body-sm " + (u.bodega_id ? "text-plum-ink" : "text-mauve-muted"))),
        AB.celdaNumero(`${UI.numero(u.stock_minimo)} uds.`, true),
        AB.celda(u.activo ? UI.insignia("Activo", "exito") : UI.insignia("Inactivo", "neutro")),
        escribir ? AB.celda(UI.boton("Editar", { estilo: "miniContorno", icono: "edit", onclick: () => abrirFormulario(u) }), "text-right whitespace-nowrap") : null
      )
    );
    $("tabla").replaceChildren(
      AB.tabla(columnas, filas, buscado ? "Ningún umbral coincide con la búsqueda." : estado.umbrales.length ? "No hay umbrales con este filtro." : "Aún no hay umbrales configurados.")
    );
    const activos = estado.umbrales.filter((u) => u.activo).length;
    const mostrados = Math.min(lista.length, estado.ver);
    $("pie").replaceChildren(
      AB.texto(`Mostrando ${UI.numero(mostrados)} de ${UI.numero(lista.length)} · ${UI.numero(activos)} activos y ${UI.numero(estado.umbrales.length - activos)} inactivos en total`),
      mostrados < lista.length
        ? UI.boton("Mostrar más", {
            estilo: "miniContorno",
            onclick: () => {
              estado.ver += POR_PAGINA;
              pintar();
            },
          })
        : h("span")
    );
  }

  // ---------- Formulario (crear o editar) ----------
  function controlProducto(valor) {
    const productos = AB.listaProductos();
    if (!productos.length) {
      return AB.entrada({ type: "number", name: "producto_id", min: "1", step: "1", required: true, value: valor ?? "" });
    }
    const opciones = [{ valor: "", texto: "Selecciona un producto" }, ...productos.map((p) => ({ valor: p.id, texto: `${p.codigo} · ${p.nombre}` + (p.estado && p.estado !== "activo" ? " (inactivo)" : "") }))];
    // Si el umbral apunta a un producto que no está en el catálogo, se conserva como opción.
    if (valor && !productos.some((p) => p.id === valor)) opciones.push({ valor, texto: `Producto #${valor}` });
    return UI.selector("producto_id", opciones, valor ?? "");
  }

  function controlBodega(valor) {
    const bodegas = AB.listaBodegas();
    if (!bodegas.length) {
      return AB.entrada({ type: "number", name: "bodega_id", min: "1", step: "1", value: valor ?? "", placeholder: "Vacío = todas las bodegas" });
    }
    const opciones = [{ valor: "", texto: "Todas las bodegas (suma)" }, ...bodegas.map((b) => ({ valor: b.id, texto: b.nombre }))];
    if (valor && !bodegas.some((b) => b.id === valor)) opciones.push({ valor, texto: `Bodega #${valor}` });
    return UI.selector("bodega_id", opciones, valor ?? "");
  }

  function abrirFormulario(umbral) {
    const editar = !!umbral;
    const producto = controlProducto(editar ? umbral.producto_id : null);
    const bodega = controlBodega(editar ? umbral.bodega_id : null);
    const minimo = AB.entrada({ type: "number", name: "stock_minimo", min: "0", step: "1", required: true, value: editar ? umbral.stock_minimo : "" });
    UI.modal({
      titulo: editar ? `Editar umbral de ${AB.producto(umbral.producto_id).nombre}` : "Nuevo umbral",
      subtitulo: "Se genera una alerta cuando el stock llega al stock mínimo × el multiplicador de la temporada vigente.",
      textoEnviar: editar ? "Guardar cambios" : "Crear umbral",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        UI.campo("Producto", producto),
        UI.campo("Bodega", bodega, "Sin bodega, el umbral se compara con la suma de todas las bodegas."),
        UI.campo("Stock mínimo (uds.)", minimo)
      ),
      alEnviar: async (form) => {
        const entero = (v) => (v === "" ? null : Number(v));
        const cuerpo = {
          producto_id: entero(producto.value),
          bodega_id: entero(bodega.value),
          stock_minimo: entero(minimo.value),
        };
        const errores = {};
        if (!Number.isInteger(cuerpo.producto_id) || cuerpo.producto_id <= 0) errores.producto_id = "Selecciona un producto.";
        if (cuerpo.bodega_id !== null && (!Number.isInteger(cuerpo.bodega_id) || cuerpo.bodega_id <= 0)) errores.bodega_id = "La bodega debe ser un entero positivo.";
        if (!Number.isInteger(cuerpo.stock_minimo) || cuerpo.stock_minimo < 0) errores.stock_minimo = "Ingresa un número entero mayor o igual a 0.";
        UI.marcarErrores(form, errores);
        if (Object.keys(errores).length) return false;
        try {
          if (editar) {
            cuerpo.activo = umbral.activo;
            await AlertasApi.put(`/api/alertas/umbrales/${umbral.id}`, cuerpo);
          } else {
            await AlertasApi.post("/api/alertas/umbrales", cuerpo);
          }
          UI.aviso(editar ? "Umbral actualizado." : "Umbral creado.", "exito");
          await cargar();
          return true;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  $("buscador").addEventListener("input", () => {
    estado.ver = POR_PAGINA;
    pintar();
  });
  pintarFiltros();

  AB.iniciar(async () => {
    $("acciones").replaceChildren(...(AB.puedeEscribir() ? [UI.boton("+ Nuevo umbral", { onclick: () => abrirFormulario(null) })] : []));
    await Promise.all([AB.cargarProductos(), AB.cargarBodegas(), cargar()]);
    if (estado.umbrales.length) pintar();
  });
})();
