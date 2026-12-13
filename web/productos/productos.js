/*
 * Pantalla Catálogo de productos (RNF17).
 * Productos (listado paginado, búsqueda, alta, edición, baja y reactivación) y categorías
 * (alta, edición y eliminación). Todo pasa por el API Gateway con los endpoints de docs/api/productos.md.
 */
(function () {
  "use strict";
  const { h, insignia, boton, campo, selector } = UI;

  const POR_PAGINA = 20;
  const estado = {
    yo: null,
    pagina: 1,
    total: 0,
    productos: [],
    busqueda: false, // true: se muestran resultados de /buscar (sin paginación)
    categorias: [], // todas, para nombres y selectores
    paginaCat: 1,
    stock: null, // Map producto_id -> unidades (null si el rol no puede leer Inventario)
    proveedores: null, // lista de proveedores activos (null si el rol no puede leer Compras)
  };
  const $ = (id) => document.getElementById(id);
  const puedeEscribir = () => CCP.tiene("productos:escribir");

  // Lista desplegable con buscador: con miles de registros (los crean las pruebas de rendimiento)
  // un <select> simple no sirve. Muestra hasta 50 coincidencias, las más recientes primero,
  // y siempre conserva la opción elegida.
  function selectorConBusqueda(nombre, opciones, valor, ayuda) {
    const sel = UI.selector(nombre, [], "");
    const filtro = h("input", { type: "search", placeholder: ayuda || "Escribe para buscar…", class: UI.CLASE_CAMPO + " mb-1.5", "aria-label": "Buscar" });
    const vacia = opciones.find((o) => o.valor === "");
    const llenar = () => {
      const actual = sel.value || String(valor || "");
      const t = filtro.value.trim().toLowerCase();
      const lista = opciones.filter((o) => o.valor !== "" && (!t || o.texto.toLowerCase().includes(t))).slice(0, 50);
      const elegida = opciones.find((o) => String(o.valor) === actual && o.valor !== "");
      if (elegida && !lista.includes(elegida)) lista.unshift(elegida);
      sel.replaceChildren(...(vacia ? [vacia] : []).concat(lista).map((o) => h("option", { value: String(o.valor), selected: String(o.valor) === actual }, o.texto)));
    };
    filtro.addEventListener("input", llenar);
    // Enter en el buscador no envía el formulario: elige la primera coincidencia
    filtro.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const t = filtro.value.trim().toLowerCase();
      const primera = [...sel.options].find((o) => o.value !== "" && (!t || o.text.toLowerCase().includes(t)));
      if (primera) sel.value = primera.value;
      sel.focus();
    });
    llenar();
    return h("div", { class: "flex flex-col", "data-campo": nombre }, filtro, sel);
  }

  // ---------- PUT, PATCH y DELETE ----------
  // web/comun/api.js ofrece get y post. Para las demás operaciones se usa la misma sesión
  // (token, X-Request-Id y URL del Gateway). Si el cliente común las agrega, se usan esas.
  async function enviar(metodo, ruta, cuerpo) {
    const propio = CCP.api[metodo.toLowerCase()];
    if (propio) return propio(ruta, cuerpo);
    const hacer = async () => {
      const sesion = JSON.parse(localStorage.getItem("ccp_sesion") || "{}");
      const requestId = CCP.uuid();
      const cabeceras = { "X-Request-Id": requestId, Authorization: "Bearer " + (sesion.accessToken || "") };
      if (cuerpo !== undefined) cabeceras["Content-Type"] = "application/json";
      let r;
      try {
        r = await fetch(CCP.gatewayUrl() + ruta, { method: metodo, headers: cabeceras, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
      } catch (_) {
        throw new CCP.ApiError(0, `No se pudo conectar con el Gateway (${CCP.gatewayUrl()}).`, requestId);
      }
      return { r, requestId };
    };
    let { r, requestId } = await hacer();
    if (r.status === 401) {
      await CCP.api.get("/api/auth/me"); // el cliente común renueva el token (o pide iniciar sesión)
      ({ r, requestId } = await hacer());
    }
    const texto = await r.text();
    let datos = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch (_) {
      datos = texto;
    }
    if (!r.ok) {
      const campos = {};
      let mensaje = `Error inesperado (HTTP ${r.status}).`;
      if (datos && Array.isArray(datos.detail)) {
        mensaje = "Revisa los datos: " + datos.detail.map((e) => {
          const c = (e.loc || []).filter((p) => p !== "body").join(".");
          if (c) campos[c] = e.msg;
          return c ? `${c}: ${e.msg}` : e.msg;
        }).join("; ");
      } else if (datos && (datos.detail || datos.message)) {
        mensaje = datos.detail || datos.message;
      } else if (r.status === 403) {
        mensaje = "No tienes permiso para esta acción.";
      }
      throw new CCP.ApiError(r.status, mensaje, requestId, campos);
    }
    return datos;
  }

  // ---------- Carga ----------
  async function cargarCategorias() {
    const todas = [];
    for (let p = 1; p <= 50; p++) {
      const r = await CCP.api.get(`/api/productos/categorias?page=${p}&limit=100`);
      todas.push(...r.data);
      if (p * r.limit >= r.total) break;
    }
    estado.categorias = todas;
  }

  async function cargarStock() {
    // Unidades totales por producto (todas las bodegas). Solo informativo: si el rol no
    // puede leer Inventario, la columna muestra "—".
    try {
      const filas = await CCP.api.get("/api/inventario/stock");
      const m = new Map();
      filas.forEach((e) => m.set(e.producto_id, (m.get(e.producto_id) || 0) + Number(e.cantidad || 0)));
      estado.stock = m;
    } catch (_) {
      estado.stock = null;
    }
  }

  async function cargarProveedores() {
    // Todos los proveedores activos, para elegir el proveedor principal. Si el rol no puede
    // leer Compras, el campo queda como número.
    try {
      const todos = [];
      for (let p = 1; p <= 100; p++) {
        const r = await CCP.api.get(`/api/compras/proveedores?estado=activo&page=${p}&limit=100`);
        todos.push(...r.data);
        if (p * r.limit >= r.total) break;
      }
      estado.proveedores = todos.sort((a, b) => b.id - a.id); // los más recientes primero
    } catch (_) {
      estado.proveedores = null;
    }
  }

  async function cargarProductos() {
    const texto = $("buscador").value.trim();
    const categoria = $("filtro-categoria").value;
    const est = $("filtro-estado").value;
    if (texto) {
      // RF12: búsqueda por código, código de barras, nombre o marca
      const q = new URLSearchParams({ [$("buscar-por").value]: texto, limit: "100" });
      if (categoria) q.set("categoria", nombreCategoria(Number(categoria)));
      let lista = await CCP.api.get("/api/productos/buscar?" + q);
      if (est) lista = lista.filter((p) => p.estado === est);
      estado.productos = lista;
      estado.total = lista.length;
      estado.busqueda = true;
    } else {
      const q = new URLSearchParams({ page: String(estado.pagina), limit: String(POR_PAGINA) });
      if (categoria) q.set("categoria_id", categoria);
      if (est) q.set("estado", est);
      const r = await CCP.api.get("/api/productos?" + q);
      estado.productos = r.data;
      estado.total = r.total;
      estado.busqueda = false;
    }
  }

  async function recargarProductos() {
    try {
      await cargarProductos();
      pintarProductos();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  async function recargarTodo() {
    try {
      await Promise.all([cargarCategorias(), cargarStock()]);
      await cargarProductos();
      pintarTodo();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  // ---------- Nombres ----------
  const categoriaPorId = (id) => estado.categorias.find((c) => c.id === id);
  const nombreCategoria = (id) => (id ? (categoriaPorId(id) || {}).nombre || `#${id}` : "—");
  function rutaCategoria(id) {
    const c = categoriaPorId(id);
    if (!c) return id ? `#${id}` : "Sin categoría";
    return c.categoria_padre_id ? `${nombreCategoria(c.categoria_padre_id)} › ${c.nombre}` : c.nombre;
  }
  function opcionesCategoria(conVacia) {
    const ops = conVacia ? [{ valor: "", texto: "Sin categoría" }] : [];
    const raices = estado.categorias.filter((c) => !c.categoria_padre_id).sort((a, b) => a.nombre.localeCompare(b.nombre));
    raices.forEach((r) => {
      ops.push({ valor: r.id, texto: r.nombre });
      estado.categorias
        .filter((c) => c.categoria_padre_id === r.id)
        .sort((a, b) => a.nombre.localeCompare(b.nombre))
        .forEach((s) => ops.push({ valor: s.id, texto: `   ${r.nombre} › ${s.nombre}` }));
    });
    return ops;
  }

  // ---------- Acciones superiores ----------
  function pintarAcciones() {
    const caja = $("acciones");
    caja.replaceChildren();
    if (!puedeEscribir()) return;
    caja.append(
      boton("+ Nueva categoría", { estilo: "contorno", onclick: () => abrirCategoria(null) }),
      boton("+ Nuevo producto", { icono: "add_box", onclick: () => abrirProducto(null) })
    );
  }

  function pintarFiltroCategorias() {
    const sel = $("filtro-categoria");
    const actual = sel.value;
    sel.replaceChildren(h("option", { value: "" }, "Todas"));
    opcionesCategoria(false).forEach((o) => sel.append(h("option", { value: String(o.valor), selected: String(o.valor) === actual }, o.texto)));
  }

  // ---------- Tabla de productos ----------
  const td = (contenido, der) => h("td", { class: "px-4 py-3 align-middle" + (der ? " text-right" : "") }, contenido);

  function pintarProductos() {
    const cuerpo = $("tabla-productos");
    cuerpo.replaceChildren();
    if (!estado.productos.length) {
      cuerpo.append(h("tr", {}, h("td", { colspan: "8", class: "px-4 py-6 text-center font-body text-body-md text-mauve-muted" }, "No hay productos que coincidan.")));
    }
    estado.productos.forEach((p) => {
      const acciones = h("div", { class: "flex justify-end gap-1.5" });
      if (puedeEscribir()) {
        acciones.append(boton("Editar", { estilo: "mini", onclick: () => abrirProducto(p) }));
        acciones.append(
          p.estado === "activo"
            ? boton("Dar de baja", { estilo: "miniContorno", onclick: () => darDeBaja(p) })
            : boton("Reactivar", { estilo: "miniContorno", onclick: () => reactivar(p) })
        );
      }
      const stock = estado.stock ? estado.stock.get(p.id) || 0 : null;
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
          td(h("span", { class: "font-mono text-mono-sm text-plum-ink" }, p.codigo)),
          td(
            h(
              "div",
              { class: "flex flex-col" },
              h("span", { class: "font-body text-body-md text-plum-ink" }, p.nombre),
              h("span", { class: "font-body text-body-sm text-mauve-muted" }, [p.marca, p.codigo_barras].filter(Boolean).join(" · ") || "—")
            )
          ),
          td(h("span", { class: "font-body text-body-sm text-plum-ink" }, rutaCategoria(p.categoria_id))),
          td(h("span", { class: "font-body text-body-sm text-mauve-muted" }, p.unidad_medida || "—")),
          td(h("span", { class: "font-body text-body-md text-plum-ink tabular-nums" }, UI.moneda(p.precio_venta)), true),
          td(
            stock === null
              ? h("span", { class: "text-mauve-muted" }, "—")
              : h("span", { class: "font-body text-body-md tabular-nums " + (stock === 0 ? "text-error" : "text-plum-ink") }, UI.numero(stock)),
            true
          ),
          td(insignia(p.estado === "activo" ? "Activo" : "Inactivo", p.estado === "activo" ? "exito" : "neutro")),
          td(acciones, true)
        )
      );
    });
    pintarPie();
  }

  function pintarPie() {
    const pie = $("pie-productos");
    pie.replaceChildren();
    if (estado.busqueda) {
      pie.append(h("span", { class: "font-body text-body-sm text-mauve-muted" }, `${UI.numero(estado.total)} resultado(s) de la búsqueda`));
      $("sub-productos").textContent = "Resultados de la búsqueda";
      return;
    }
    const paginas = Math.max(1, Math.ceil(estado.total / POR_PAGINA));
    $("sub-productos").textContent = `${UI.numero(estado.total)} producto(s) en total`;
    const ir = (n) => {
      estado.pagina = n;
      recargarProductos();
    };
    const anterior = boton("Anterior", { estilo: "miniContorno", icono: "chevron_left", onclick: () => ir(estado.pagina - 1) });
    const siguiente = boton("Siguiente", { estilo: "miniContorno", icono: "chevron_right", onclick: () => ir(estado.pagina + 1) });
    anterior.disabled = estado.pagina <= 1;
    siguiente.disabled = estado.pagina >= paginas;
    pie.append(
      h("span", { class: "font-body text-body-sm text-mauve-muted" }, `Página ${estado.pagina} de ${paginas}`),
      h("div", { class: "flex gap-2" }, anterior, siguiente)
    );
  }

  // ---------- Formulario de producto ----------
  async function abrirProducto(p) {
    await cargarProveedores();
    const nuevo = !p;
    const v = p || {};
    const controlProveedor = estado.proveedores
      ? selectorConBusqueda("proveedor_id", [{ valor: "", texto: "Sin proveedor" }, ...estado.proveedores.map((x) => ({ valor: x.id, texto: `${x.nombre} (${x.nit})` }))], v.proveedor_id || "", "Buscar proveedor por nombre o NIT…")
      : h("input", { type: "number", name: "proveedor_id", min: "1", step: "1", value: v.proveedor_id || "" });
    UI.modal({
      titulo: nuevo ? "Nuevo producto" : `Editar ${v.codigo}`,
      subtitulo: nuevo ? "Los campos con * son obligatorios. El código no se puede repetir." : "Se guardan todos los campos (PUT).",
      textoEnviar: nuevo ? "Crear producto" : "Guardar cambios",
      contenido: h(
        "div",
        { class: "grid grid-cols-1 sm:grid-cols-2 gap-4" },
        campo("Código *", h("input", { name: "codigo", required: true, maxlength: "50", value: v.codigo || "" })),
        campo("Código de barras", h("input", { name: "codigo_barras", maxlength: "50", value: v.codigo_barras || "" })),
        h("div", { class: "sm:col-span-2" }, campo("Nombre *", h("input", { name: "nombre", required: true, maxlength: "150", value: v.nombre || "" }))),
        campo("Precio de venta *", h("input", { type: "number", name: "precio_venta", min: "0", step: "0.01", required: true, value: v.precio_venta ?? "" })),
        campo("Unidad de medida", h("input", { name: "unidad_medida", maxlength: "30", placeholder: "unidad, paquete, caja", value: v.unidad_medida || "" })),
        campo("Categoría", selector("categoria_id", opcionesCategoria(true), v.categoria_id || "")),
        campo("Marca", h("input", { name: "marca", maxlength: "100", value: v.marca || "" })),
        h("div", { class: "sm:col-span-2" }, campo("Proveedor principal", controlProveedor)),
        h("div", { class: "sm:col-span-2" }, campo("Descripción", h("textarea", { name: "descripcion", rows: "2" }, v.descripcion || "")))
      ),
      alEnviar: async (form) => {
        const f = form.elements;
        const vacio = (x) => (x.value.trim() === "" ? null : x.value.trim());
        const datos = {
          codigo: f.codigo.value.trim(),
          nombre: f.nombre.value.trim(),
          precio_venta: f.precio_venta.value === "" ? null : Number(f.precio_venta.value),
          codigo_barras: vacio(f.codigo_barras),
          unidad_medida: vacio(f.unidad_medida),
          marca: vacio(f.marca),
          descripcion: vacio(f.descripcion),
          categoria_id: f.categoria_id.value ? Number(f.categoria_id.value) : null,
          proveedor_id: f.proveedor_id.value ? Number(f.proveedor_id.value) : null,
          estado: v.estado || "activo",
        };
        UI.marcarErrores(form, {});
        try {
          if (nuevo) await CCP.api.post("/api/productos", datos);
          else await enviar("PUT", `/api/productos/${v.id}`, datos);
          UI.aviso(nuevo ? `Producto ${datos.codigo} creado.` : `Producto ${datos.codigo} actualizado.`);
          await recargarProductos();
          return true;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  function confirmar(titulo, texto, textoBoton, accion) {
    UI.modal({
      titulo,
      textoEnviar: textoBoton,
      contenido: h("p", { class: "font-body text-body-md text-plum-ink" }, texto),
      alEnviar: async () => {
        try {
          await accion();
          return true;
        } catch (err) {
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  function darDeBaja(p) {
    confirmar(
      `Dar de baja ${p.codigo}`,
      `"${p.nombre}" quedará inactivo. No se borra: sigue disponible en el historial de inventario, ventas y compras, y se puede reactivar.`,
      "Dar de baja",
      async () => {
        await enviar("DELETE", `/api/productos/${p.id}`);
        UI.aviso(`Producto ${p.codigo} dado de baja.`);
        await recargarProductos();
      }
    );
  }

  async function reactivar(p) {
    try {
      await enviar("PATCH", `/api/productos/${p.id}`, { estado: "activo" });
      UI.aviso(`Producto ${p.codigo} reactivado.`);
      await recargarProductos();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  // ---------- Categorías ----------
  function pintarCategorias() {
    const cuerpo = $("tabla-categorias");
    cuerpo.replaceChildren();
    // El buscador de arriba también filtra las categorías (por su nombre o el de su categoría padre)
    const filtro = $("buscador").value.trim().toLowerCase();
    const coincide = (c) =>
      !filtro || c.nombre.toLowerCase().includes(filtro) || (c.categoria_padre_id && nombreCategoria(c.categoria_padre_id).toLowerCase().includes(filtro));
    const orden = opcionesCategoria(false).map((o) => categoriaPorId(o.valor)).filter(coincide);
    const pag = Math.max(1, Math.ceil(orden.length / POR_PAGINA));
    estado.paginaCat = Math.min(estado.paginaCat, pag);
    const visibles = orden.slice((estado.paginaCat - 1) * POR_PAGINA, estado.paginaCat * POR_PAGINA);
    if (!visibles.length) {
      cuerpo.append(h("tr", {}, h("td", { colspan: "4", class: "px-4 py-6 text-center font-body text-body-md text-mauve-muted" }, filtro ? "Ninguna categoría coincide con la búsqueda." : "Aún no hay categorías.")));
    }
    visibles.forEach((c) => {
      const acciones = h("div", { class: "flex justify-end gap-1.5" });
      if (puedeEscribir()) {
        acciones.append(
          boton("Editar", { estilo: "mini", onclick: () => abrirCategoria(c) }),
          boton("Eliminar", { estilo: "miniContorno", onclick: () => eliminarCategoria(c) })
        );
      }
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
          td(h("span", { class: "font-body text-body-md text-plum-ink" + (c.categoria_padre_id ? " pl-5" : "") }, c.nombre)),
          td(insignia(c.categoria_padre_id ? "Subcategoría" : "Categoría", c.categoria_padre_id ? "neutro" : "rosa")),
          td(h("span", { class: "font-body text-body-sm text-mauve-muted" }, c.categoria_padre_id ? nombreCategoria(c.categoria_padre_id) : "—")),
          td(acciones, true)
        )
      );
    });
    const pie = $("pie-categorias");
    const anterior = boton("Anterior", { estilo: "miniContorno", icono: "chevron_left", onclick: () => { estado.paginaCat--; pintarCategorias(); } });
    const siguiente = boton("Siguiente", { estilo: "miniContorno", icono: "chevron_right", onclick: () => { estado.paginaCat++; pintarCategorias(); } });
    anterior.disabled = estado.paginaCat <= 1;
    siguiente.disabled = estado.paginaCat >= pag;
    pie.replaceChildren(
      h("span", { class: "font-body text-body-sm text-mauve-muted" }, `${UI.numero(orden.length)} categoría(s) · página ${estado.paginaCat} de ${pag}`),
      h("div", { class: "flex gap-2" }, anterior, siguiente)
    );
  }

  function abrirCategoria(c) {
    const nueva = !c;
    const v = c || {};
    const padres = [{ valor: "", texto: "Ninguna (categoría principal)" }].concat(
      estado.categorias.filter((x) => !x.categoria_padre_id && x.id !== v.id).map((x) => ({ valor: x.id, texto: x.nombre }))
    );
    UI.modal({
      titulo: nueva ? "Nueva categoría" : `Editar ${v.nombre}`,
      subtitulo: "Solo hay dos niveles: categoría y subcategoría.",
      textoEnviar: nueva ? "Crear" : "Guardar",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Nombre *", h("input", { name: "nombre", required: true, maxlength: "100", value: v.nombre || "" })),
        campo("Categoría padre", selector("categoria_padre_id", padres, v.categoria_padre_id || ""))
      ),
      alEnviar: async (form) => {
        const datos = {
          nombre: form.elements.nombre.value.trim(),
          categoria_padre_id: form.elements.categoria_padre_id.value ? Number(form.elements.categoria_padre_id.value) : null,
        };
        UI.marcarErrores(form, {});
        try {
          if (nueva) await CCP.api.post("/api/productos/categorias", datos);
          else await enviar("PUT", `/api/productos/categorias/${v.id}`, datos);
          UI.aviso(nueva ? `Categoría ${datos.nombre} creada.` : `Categoría ${datos.nombre} actualizada.`);
          await recargarTodo();
          return true;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  function eliminarCategoria(c) {
    confirmar(
      `Eliminar ${c.nombre}`,
      "Solo se puede eliminar una categoría sin subcategorías ni productos.",
      "Eliminar",
      async () => {
        await enviar("DELETE", `/api/productos/categorias/${c.id}`);
        UI.aviso(`Categoría ${c.nombre} eliminada.`);
        await recargarTodo();
      }
    );
  }

  // ---------- Inicio ----------
  function pintarTodo() {
    pintarAcciones();
    pintarFiltroCategorias();
    pintarProductos();
    pintarCategorias();
  }

  async function iniciar() {
    $("pie-gateway").textContent = CCP.gatewayUrl().replace(/^https?:\/\//, "");
    try {
      estado.yo = await UI.prepararShell(iniciar, "productos:leer");
      if (!estado.yo) return;
      await Promise.all([cargarCategorias(), cargarStock(), cargarProveedores()]);
      await cargarProductos();
      pintarTodo();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  let espera = null;
  $("buscador").addEventListener("input", () => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      estado.pagina = 1;
      estado.paginaCat = 1;
      pintarCategorias();
      recargarProductos();
    }, 350);
  });
  ["buscar-por", "filtro-categoria", "filtro-estado"].forEach((id) =>
    $(id).addEventListener("change", () => {
      estado.pagina = 1;
      recargarProductos();
    })
  );
  iniciar();
})();
