/*
 * Pantalla Proveedores y compras (RNF17).
 * Sugerencias de reabastecimiento (RF16), órdenes de compra con recepción, cancelación y
 * devolución (RF06, RF13), proveedores con sus productos (RF03) y devoluciones a proveedor.
 * Todo pasa por el API Gateway con los endpoints de docs/api/proveedores-compras.md.
 */
(function () {
  "use strict";
  const { h, insignia, boton, campo, selector } = UI;

  const POR_PAGINA = 20;
  const estado = {
    yo: null,
    proveedores: [], // página actual
    paginaProv: 1,
    totalProv: 0,
    todosProveedores: new Map(), // id -> proveedor (para nombres y selectores)
    productos: new Map(), // id -> producto (catálogo, para nombres y selectores)
    bodegas: [],
    ordenes: [],
    verOrdenes: POR_PAGINA,
    sugerencias: [],
    devoluciones: [],
  };
  const $ = (id) => document.getElementById(id);
  const puedeEscribir = () => CCP.tiene("compras:escribir");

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

  // ---------- PUT y DELETE ----------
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
  async function cargarCatalogos() {
    // Productos y proveedores completos, solo para mostrar nombres y llenar selectores.
    const tareas = [
      (async () => {
        for (let p = 1; p <= 100; p++) {
          const r = await CCP.api.get(`/api/productos?page=${p}&limit=100`);
          r.data.forEach((x) => estado.productos.set(x.id, x));
          if (p * r.limit >= r.total) break;
        }
      })(),
      (async () => {
        for (let p = 1; p <= 100; p++) {
          const r = await CCP.api.get(`/api/compras/proveedores?page=${p}&limit=100`);
          r.data.forEach((x) => estado.todosProveedores.set(x.id, x));
          if (p * r.limit >= r.total) break;
        }
      })(),
      CCP.api.get("/api/inventario/bodegas").then((b) => (estado.bodegas = b.filter((x) => x.activa !== false))).catch(() => (estado.bodegas = [])),
    ];
    await Promise.all(tareas);
  }

  async function cargarProveedores() {
    const q = new URLSearchParams({ page: String(estado.paginaProv), limit: String(POR_PAGINA) });
    const est = $("filtro-prov-estado").value;
    const texto = $("buscador").value.trim();
    if (est) q.set("estado", est);
    if (texto) q.set("nombre", texto);
    const r = await CCP.api.get("/api/compras/proveedores?" + q);
    estado.proveedores = r.data;
    estado.totalProv = r.total;
  }

  async function cargarOrdenes() {
    const est = $("filtro-orden-estado").value;
    estado.ordenes = await CCP.api.get("/api/compras/ordenes-compra" + (est ? "?estado=" + est : ""));
  }

  async function cargarSugerencias() {
    try {
      estado.sugerencias = await CCP.api.get("/api/compras/ordenes-compra/sugeridas");
    } catch (err) {
      estado.sugerencias = [];
      $("sub-sugerencias").textContent = "No se pudieron consultar las sugerencias: " + err.message;
    }
  }

  async function cargarDevoluciones() {
    estado.devoluciones = await CCP.api.get("/api/compras/devoluciones-proveedor");
  }

  async function recargar() {
    try {
      await Promise.all([cargarProveedores(), cargarOrdenes(), cargarSugerencias(), cargarDevoluciones()]);
      pintarTodo();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  // ---------- Nombres ----------
  const producto = (id) => estado.productos.get(id) || { codigo: `#${id}`, nombre: `Producto #${id}` };
  const nombreProducto = (id) => `${producto(id).codigo} · ${producto(id).nombre}`;
  const nombreProveedor = (id) => (estado.todosProveedores.get(id) || {}).nombre || (id ? `Proveedor #${id}` : "—");
  const opcionesProveedores = () =>
    [...estado.todosProveedores.values()].filter((p) => p.estado === "activo").sort((a, b) => b.id - a.id).map((p) => ({ valor: p.id, texto: `${p.nombre} (${p.nit})` }));
  const opcionesProductos = () =>
    [...estado.productos.values()].filter((p) => p.estado === "activo").sort((a, b) => b.id - a.id).map((p) => ({ valor: p.id, texto: `${p.codigo} · ${p.nombre}` }));
  const opcionesBodegas = () => estado.bodegas.map((b) => ({ valor: b.id, texto: b.nombre }));

  const ESTADOS = {
    pendiente: ["Pendiente", "aviso"],
    recibida_parcial: ["Recibida parcial", "rosa"],
    recibida_total: ["Recibida total", "exito"],
    cancelada: ["Cancelada", "neutro"],
  };

  const td = (contenido, der) => h("td", { class: "px-4 py-3 align-middle" + (der ? " text-right" : "") }, contenido);
  const texto = (t, clase) => h("span", { class: clase || "font-body text-body-md text-plum-ink" }, t);
  const filaVacia = (cols, msg) => h("tr", {}, h("td", { colspan: String(cols), class: "px-4 py-6 text-center font-body text-body-md text-mauve-muted" }, msg));

  async function ejecutar(accion, exito) {
    try {
      await accion();
      if (exito) UI.aviso(exito);
      await recargar();
      return true;
    } catch (err) {
      UI.avisoError(err);
      return false;
    }
  }

  // ---------- Acciones superiores ----------
  function pintarAcciones() {
    const caja = $("acciones");
    caja.replaceChildren();
    if (!puedeEscribir()) return;
    caja.append(
      boton("+ Nuevo proveedor", { estilo: "contorno", onclick: () => abrirProveedor(null) }),
      boton("+ Nueva orden de compra", { icono: "post_add", onclick: () => abrirOrden(null) })
    );
  }

  // ---------- Sugerencias (RF16) ----------
  function pintarSugerencias() {
    const cuerpo = $("tabla-sugerencias");
    cuerpo.replaceChildren();
    if (!estado.sugerencias.length) cuerpo.append(filaVacia(5, "No hay sugerencias pendientes."));
    estado.sugerencias.forEach((s) => {
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft" },
          td(texto(`#${s.id}`, "font-mono text-mono-sm text-mauve-muted")),
          td(texto(nombreProducto(s.producto_id))),
          td(texto(s.proveedor_id ? nombreProveedor(s.proveedor_id) : "Sin proveedor sugerido", "font-body text-body-sm text-mauve-muted")),
          td(texto(UI.numero(s.cantidad_sugerida), "font-body text-body-md text-plum-ink tabular-nums"), true),
          td(puedeEscribir() ? boton("Crear orden", { estilo: "mini", onclick: () => abrirOrden(s) }) : "", true)
        )
      );
    });
    $("pie-sugerencias").replaceChildren(texto(`${estado.sugerencias.length} sugerencia(s) pendiente(s)`, "font-body text-body-sm text-mauve-muted"));
  }

  // ---------- Órdenes de compra ----------
  function avance(o) {
    const sol = o.detalles.reduce((s, d) => s + d.cantidad_solicitada, 0);
    const rec = o.detalles.reduce((s, d) => s + d.cantidad_recibida, 0);
    return `${UI.numero(rec)} de ${UI.numero(sol)} recibidas`;
  }

  function pintarOrdenes() {
    const cuerpo = $("tabla-ordenes");
    cuerpo.replaceChildren();
    const visibles = estado.ordenes.slice(0, estado.verOrdenes);
    if (!visibles.length) cuerpo.append(filaVacia(8, "No hay órdenes de compra."));
    visibles.forEach((o) => {
      const [txtEstado, tono] = ESTADOS[o.estado] || [o.estado, "neutro"];
      const acciones = h("div", { class: "flex justify-end flex-wrap gap-1.5" }, boton("Ver", { estilo: "miniContorno", onclick: () => verOrden(o) }));
      if (puedeEscribir()) {
        if (o.estado === "pendiente" || o.estado === "recibida_parcial") acciones.append(boton("Recibir", { estilo: "mini", onclick: () => abrirRecepcion(o) }));
        if (o.estado === "pendiente") acciones.append(boton("Cancelar", { estilo: "miniContorno", onclick: () => cancelarOrden(o) }));
        if (o.detalles.some((d) => d.cantidad_recibida > d.cantidad_devuelta)) acciones.append(boton("Devolver", { estilo: "miniContorno", onclick: () => abrirDevolucion(o) }));
      }
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft" },
          td(texto(`OC-${o.id}`, "font-mono text-mono-sm text-plum-ink")),
          td(texto(nombreProveedor(o.proveedor_id))),
          td(texto(UI.fecha(o.fecha_creacion), "font-body text-body-sm text-mauve-muted")),
          td(insignia(o.origen === "alerta" ? "Sugerencia" : "Manual", o.origen === "alerta" ? "rosa" : "neutro")),
          td(texto(avance(o), "font-body text-body-sm text-mauve-muted")),
          td(texto(UI.moneda(o.total), "font-body text-body-md text-plum-ink tabular-nums"), true),
          td(insignia(txtEstado, tono)),
          td(acciones, true)
        )
      );
    });
    const pie = $("pie-ordenes");
    pie.replaceChildren(texto(`Mostrando ${visibles.length} de ${estado.ordenes.length} orden(es)`, "font-body text-body-sm text-mauve-muted"));
    if (estado.ordenes.length > estado.verOrdenes) {
      pie.append(boton("Ver más", { estilo: "miniContorno", onclick: () => { estado.verOrdenes += POR_PAGINA; pintarOrdenes(); } }));
    }
  }

  function verOrden(o) {
    const [txtEstado, tono] = ESTADOS[o.estado] || [o.estado, "neutro"];
    UI.modal({
      titulo: `Orden OC-${o.id}`,
      subtitulo: `${nombreProveedor(o.proveedor_id)} · ${UI.fecha(o.fecha_creacion)} · ${o.origen === "alerta" ? "desde sugerencia #" + o.sugerencia_id : "manual"}`,
      contenido: h(
        "div",
        { class: "flex flex-col gap-3" },
        h("div", { class: "flex items-center justify-between" }, insignia(txtEstado, tono), texto("Total " + UI.moneda(o.total), "font-headline text-title-md text-plum-ink")),
        h(
          "table",
          { class: "w-full text-left" },
          h("thead", {}, h("tr", {}, ...["Producto", "Pedida", "Recibida", "Devuelta", "Precio"].map((t, i) => h("th", { class: "py-1.5 font-label text-label-sm text-mauve-muted" + (i ? " text-right" : "") }, t)))),
          h(
            "tbody",
            {},
            ...o.detalles.map((d) =>
              h(
                "tr",
                { class: "border-t border-rose-border" },
                h("td", { class: "py-1.5 font-body text-body-sm" }, nombreProducto(d.producto_id)),
                ...[d.cantidad_solicitada, d.cantidad_recibida, d.cantidad_devuelta].map((n) => h("td", { class: "py-1.5 text-right tabular-nums" }, UI.numero(n))),
                h("td", { class: "py-1.5 text-right tabular-nums" }, UI.moneda(d.precio_unitario))
              )
            )
          )
        )
      ),
    });
  }

  // Nueva orden: manual, o desde una sugerencia (s) con el producto y la cantidad sugerida
  function abrirOrden(s) {
    if (!opcionesProveedores().length) {
      UI.aviso("Primero registra un proveedor activo.", "aviso");
      return;
    }
    const lineas = h("div", { class: "flex flex-col gap-2.5" });
    const total = texto("Total estimado: $0.00", "font-headline text-title-md text-plum-ink");
    const actualizarTotal = () => {
      let t = 0;
      lineas.querySelectorAll("[data-linea]").forEach((l) => (t += Number(l.querySelector("[name=cantidad]").value || 0) * Number(l.querySelector("[name=precio]").value || 0)));
      total.textContent = "Total estimado: " + UI.moneda(t);
    };
    const agregarLinea = (productoId, cantidad) => {
      const fila = h(
        "div",
        { "data-linea": "", class: "grid grid-cols-12 gap-2 items-end" },
        h("div", { class: "col-span-6" }, campo("Producto", selectorConBusqueda("producto", opcionesProductos(), productoId || "", "Buscar producto…"))),
        h("div", { class: "col-span-2" }, campo("Cantidad", h("input", { type: "number", name: "cantidad", min: "1", step: "1", value: cantidad || 1, oninput: actualizarTotal }))),
        h("div", { class: "col-span-3" }, campo("Precio unit.", h("input", { type: "number", name: "precio", min: "0", step: "0.01", value: "", oninput: actualizarTotal }))),
        h("div", { class: "col-span-1 pb-1" }, s ? "" : boton("✕", { estilo: "miniContorno", aria: "Quitar línea", onclick: () => { fila.remove(); actualizarTotal(); } }))
      );
      lineas.append(fila);
    };
    agregarLinea(s ? s.producto_id : null, s ? s.cantidad_sugerida : null);
    UI.modal({
      titulo: s ? `Orden desde la sugerencia #${s.id}` : "Nueva orden de compra",
      subtitulo: s ? "La orden queda con origen \"alerta\" y la sugerencia se marca como atendida." : "El total lo calcula el servicio con cantidad × precio unitario.",
      textoEnviar: "Crear orden",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Proveedor", selectorConBusqueda("proveedor_id", opcionesProveedores(), s && s.proveedor_id ? s.proveedor_id : "", "Buscar proveedor por nombre o NIT…")),
        lineas,
        s ? null : boton("+ Agregar producto", { estilo: "secundario", onclick: () => agregarLinea() }),
        total
      ),
      alEnviar: async (form) => {
        const detalles = [...lineas.querySelectorAll("[data-linea]")].map((l) => ({
          producto_id: Number(l.querySelector("[name=producto]").value),
          cantidad: Number(l.querySelector("[name=cantidad]").value),
          precio_unitario: Number(l.querySelector("[name=precio]").value),
        }));
        const filas = [...lineas.querySelectorAll("[data-linea]")];
        if (!filas.length || filas.some((l) => l.querySelector("[name=precio]").value === "" || Number(l.querySelector("[name=cantidad]").value) < 1)) {
          UI.aviso("Completa la cantidad y el precio unitario de cada producto.", "aviso");
          return false;
        }
        const cuerpo = { proveedor_id: Number(form.elements.proveedor_id.value), detalles };
        if (s) cuerpo.sugerencia_id = s.id;
        return ejecutar(() => CCP.api.post("/api/compras/ordenes-compra", cuerpo), "Orden de compra creada.");
      },
    });
  }

  function abrirRecepcion(o) {
    if (!estado.bodegas.length) {
      UI.aviso("No hay bodegas activas en Inventario (o tu rol no puede consultarlas).", "aviso");
      return;
    }
    const pendientes = o.detalles.filter((d) => d.cantidad_recibida < d.cantidad_solicitada);
    UI.modal({
      titulo: `Recibir mercancía · OC-${o.id}`,
      subtitulo: "Cada línea registra una entrada en Inventario. Deja en 0 lo que no llegó.",
      textoEnviar: "Registrar recepción",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Bodega de destino", selector("bodega_id", opcionesBodegas(), "")),
        ...pendientes.map((d) =>
          campo(
            `${nombreProducto(d.producto_id)} (faltan ${d.cantidad_solicitada - d.cantidad_recibida})`,
            h("input", { type: "number", name: "rec-" + d.producto_id, min: "0", max: String(d.cantidad_solicitada - d.cantidad_recibida), step: "1", value: String(d.cantidad_solicitada - d.cantidad_recibida) })
          )
        )
      ),
      alEnviar: async (form) => {
        const productos_recibidos = pendientes
          .map((d) => ({ producto_id: d.producto_id, cantidad: Number(form.elements["rec-" + d.producto_id].value || 0) }))
          .filter((l) => l.cantidad > 0);
        if (!productos_recibidos.length) {
          UI.aviso("Indica al menos una cantidad mayor que 0.", "aviso");
          return false;
        }
        return ejecutar(
          () => enviar("PUT", `/api/compras/ordenes-compra/${o.id}/recibir`, { bodega_id: Number(form.elements.bodega_id.value), productos_recibidos }),
          `Recepción de OC-${o.id} registrada en Inventario.`
        );
      },
    });
  }

  function cancelarOrden(o) {
    UI.modal({
      titulo: `Cancelar OC-${o.id}`,
      textoEnviar: "Cancelar orden",
      contenido: texto("Solo se cancelan órdenes pendientes. La orden queda en el historial como cancelada."),
      alEnviar: () => ejecutar(() => enviar("PUT", `/api/compras/ordenes-compra/${o.id}/cancelar`), `Orden OC-${o.id} cancelada.`),
    });
  }

  function abrirDevolucion(o) {
    if (!estado.bodegas.length) {
      UI.aviso("No hay bodegas activas en Inventario (o tu rol no puede consultarlas).", "aviso");
      return;
    }
    const devolvibles = o.detalles.filter((d) => d.cantidad_recibida > d.cantidad_devuelta);
    UI.modal({
      titulo: `Devolver al proveedor · OC-${o.id}`,
      subtitulo: "Se descuenta del inventario de la bodega elegida. Deja en 0 lo que no se devuelve.",
      textoEnviar: "Registrar devolución",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Bodega de origen", selector("bodega_id", opcionesBodegas(), "")),
        campo("Motivo *", h("input", { name: "motivo", maxlength: "255", required: true, placeholder: "Producto defectuoso, error en el pedido…" })),
        ...devolvibles.map((d) =>
          campo(
            `${nombreProducto(d.producto_id)} (se pueden devolver ${d.cantidad_recibida - d.cantidad_devuelta})`,
            h("input", { type: "number", name: "dev-" + d.producto_id, min: "0", max: String(d.cantidad_recibida - d.cantidad_devuelta), step: "1", value: "0" })
          )
        )
      ),
      alEnviar: async (form) => {
        const productos = devolvibles
          .map((d) => ({ producto_id: d.producto_id, cantidad: Number(form.elements["dev-" + d.producto_id].value || 0) }))
          .filter((l) => l.cantidad > 0);
        if (!productos.length || !form.elements.motivo.value.trim()) {
          UI.aviso("Indica el motivo y al menos una cantidad mayor que 0.", "aviso");
          return false;
        }
        return ejecutar(
          () => CCP.api.post("/api/compras/devoluciones-proveedor", { orden_compra_id: o.id, bodega_id: Number(form.elements.bodega_id.value), motivo: form.elements.motivo.value.trim(), productos }),
          `Devolución de OC-${o.id} registrada.`
        );
      },
    });
  }

  // ---------- Proveedores ----------
  function pintarProveedores() {
    const cuerpo = $("tabla-proveedores");
    cuerpo.replaceChildren();
    if (!estado.proveedores.length) cuerpo.append(filaVacia(6, "No hay proveedores que coincidan."));
    estado.proveedores.forEach((p) => {
      const acciones = h("div", { class: "flex justify-end flex-wrap gap-1.5" }, boton("Productos", { estilo: "miniContorno", onclick: () => verProductosProveedor(p) }));
      if (puedeEscribir()) {
        acciones.append(boton("Editar", { estilo: "mini", onclick: () => abrirProveedor(p) }));
        if (p.estado === "activo") acciones.append(boton("Dar de baja", { estilo: "miniContorno", onclick: () => bajaProveedor(p) }));
      }
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft" },
          td(h("div", { class: "flex flex-col" }, texto(p.nombre), texto(p.email || "—", "font-body text-body-sm text-mauve-muted"))),
          td(texto(p.nit, "font-mono text-mono-sm text-plum-ink")),
          td(texto(p.contacto_nombre || "—", "font-body text-body-sm text-plum-ink")),
          td(texto(p.telefono || "—", "font-body text-body-sm text-mauve-muted")),
          td(insignia(p.estado === "activo" ? "Activo" : "Inactivo", p.estado === "activo" ? "exito" : "neutro")),
          td(acciones, true)
        )
      );
    });
    const paginas = Math.max(1, Math.ceil(estado.totalProv / POR_PAGINA));
    const ir = async (n) => {
      estado.paginaProv = n;
      try {
        await cargarProveedores();
        pintarProveedores();
      } catch (err) {
        UI.avisoError(err);
      }
    };
    const anterior = boton("Anterior", { estilo: "miniContorno", icono: "chevron_left", onclick: () => ir(estado.paginaProv - 1) });
    const siguiente = boton("Siguiente", { estilo: "miniContorno", icono: "chevron_right", onclick: () => ir(estado.paginaProv + 1) });
    anterior.disabled = estado.paginaProv <= 1;
    siguiente.disabled = estado.paginaProv >= paginas;
    $("pie-proveedores").replaceChildren(
      texto(`${UI.numero(estado.totalProv)} proveedor(es) · página ${estado.paginaProv} de ${paginas}`, "font-body text-body-sm text-mauve-muted"),
      h("div", { class: "flex gap-2" }, anterior, siguiente)
    );
  }

  function abrirProveedor(p) {
    const nuevo = !p;
    const v = p || {};
    UI.modal({
      titulo: nuevo ? "Nuevo proveedor" : `Editar ${v.nombre}`,
      subtitulo: "NIT de 6 a 12 dígitos, con dígito de verificación opcional (900123456-7). No se puede repetir.",
      textoEnviar: nuevo ? "Registrar" : "Guardar",
      contenido: h(
        "div",
        { class: "grid grid-cols-1 sm:grid-cols-2 gap-4" },
        h("div", { class: "sm:col-span-2" }, campo("Nombre o razón social *", h("input", { name: "nombre", required: true, maxlength: "150", value: v.nombre || "" }))),
        campo("NIT *", h("input", { name: "nit", required: true, maxlength: "30", placeholder: "900123456-7", value: v.nit || "" })),
        campo("Persona de contacto", h("input", { name: "contacto_nombre", maxlength: "150", value: v.contacto_nombre || "" })),
        campo("Teléfono", h("input", { name: "telefono", maxlength: "30", value: v.telefono || "" })),
        campo("Correo", h("input", { type: "email", name: "email", maxlength: "150", placeholder: "ventas@proveedor.com", value: v.email || "" })),
        h("div", { class: "sm:col-span-2" }, campo("Dirección", h("input", { name: "direccion", maxlength: "200", value: v.direccion || "" }))),
        nuevo ? null : campo("Estado", selector("estado", [{ valor: "activo", texto: "Activo" }, { valor: "inactivo", texto: "Inactivo" }], v.estado))
      ),
      alEnviar: async (form) => {
        const f = form.elements;
        const vacio = (x) => (x.value.trim() === "" ? null : x.value.trim());
        const datos = {
          nombre: f.nombre.value.trim(),
          nit: f.nit.value.trim(),
          contacto_nombre: vacio(f.contacto_nombre),
          telefono: vacio(f.telefono),
          email: vacio(f.email),
          direccion: vacio(f.direccion),
          estado: nuevo ? "activo" : f.estado.value,
        };
        UI.marcarErrores(form, {});
        try {
          const r = nuevo ? await CCP.api.post("/api/compras/proveedores", datos) : await enviar("PUT", `/api/compras/proveedores/${v.id}`, datos);
          estado.todosProveedores.set(r.id, r);
          UI.aviso(nuevo ? `Proveedor ${datos.nombre} registrado.` : `Proveedor ${datos.nombre} actualizado.`);
          await recargar();
          return true;
        } catch (err) {
          // Mensajes claros en lugar del patrón técnico que devuelve la validación del servicio
          const ejemplos = {
            nit: "NIT no válido. Escribe de 6 a 12 números y, si tiene, guion y dígito de verificación. Ejemplo: 900123456-7",
            email: "Correo no válido. Ejemplo: ventas@proveedor.com",
          };
          const malos = Object.keys(err.campos || {}).filter((c) => ejemplos[c]);
          malos.forEach((c) => (err.campos[c] = ejemplos[c]));
          if (malos.length) err.message = "Revisa los campos marcados en el formulario.";
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  function bajaProveedor(p) {
    UI.modal({
      titulo: `Dar de baja ${p.nombre}`,
      textoEnviar: "Dar de baja",
      contenido: texto("El proveedor queda inactivo: no se borra y sus órdenes siguen en el historial. No se le pueden crear órdenes nuevas."),
      alEnviar: () =>
        ejecutar(async () => {
          const r = await enviar("DELETE", `/api/compras/proveedores/${p.id}`);
          estado.todosProveedores.set(r.id, r);
        }, `Proveedor ${p.nombre} dado de baja.`),
    });
  }

  async function verProductosProveedor(p) {
    let asociados = [];
    try {
      asociados = await CCP.api.get(`/api/compras/proveedores/${p.id}/productos`);
    } catch (err) {
      UI.avisoError(err);
      return;
    }
    const lista = h(
      "ul",
      { class: "flex flex-col gap-1.5" },
      asociados.length
        ? asociados.map((a) => h("li", { class: "font-body text-body-md text-plum-ink" }, nombreProducto(a.producto_id)))
        : h("li", { class: "font-body text-body-md text-mauve-muted" }, "Aún no tiene productos asociados.")
    );
    const ids = new Set(asociados.map((a) => a.producto_id));
    const opciones = opcionesProductos().filter((o) => !ids.has(o.valor));
    const puedeAsociar = puedeEscribir() && p.estado === "activo" && opciones.length;
    UI.modal({
      titulo: `Productos de ${p.nombre}`,
      subtitulo:
        "Productos que este proveedor puede suministrar (se usan al hacer pedidos). El proveedor principal de cada producto se elige aparte, en el Catálogo.",
      textoEnviar: "Asociar producto",
      contenido: h("div", { class: "flex flex-col gap-4" }, lista, puedeAsociar ? campo("Producto", selectorConBusqueda("producto_id", opciones, "", "Buscar producto por código o nombre…")) : null),
      alEnviar: puedeAsociar
        ? (form) => ejecutar(() => CCP.api.post(`/api/compras/proveedores/${p.id}/productos`, { producto_id: Number(form.elements.producto_id.value) }), "Producto asociado.")
        : null,
    });
  }

  // ---------- Devoluciones ----------
  function pintarDevoluciones() {
    const cuerpo = $("tabla-devoluciones");
    cuerpo.replaceChildren();
    const visibles = estado.devoluciones.slice().sort((a, b) => b.id - a.id).slice(0, POR_PAGINA);
    if (!visibles.length) cuerpo.append(filaVacia(5, "No hay devoluciones a proveedor."));
    visibles.forEach((d) =>
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft" },
          td(texto(`#${d.id}`, "font-mono text-mono-sm text-mauve-muted")),
          td(texto(`OC-${d.orden_compra_id}`, "font-mono text-mono-sm text-plum-ink")),
          td(texto(UI.fecha(d.fecha_creacion || d.fecha), "font-body text-body-sm text-mauve-muted")),
          td(texto((d.detalles || []).map((x) => `${producto(x.producto_id).codigo} × ${x.cantidad}`).join(", ") || "—", "font-body text-body-sm text-plum-ink")),
          td(texto(d.motivo, "font-body text-body-sm text-plum-ink"))
        )
      )
    );
    $("pie-devoluciones").replaceChildren(texto(`Mostrando ${visibles.length} de ${estado.devoluciones.length} devolución(es)`, "font-body text-body-sm text-mauve-muted"));
  }

  // ---------- Inicio ----------
  function pintarTodo() {
    pintarAcciones();
    pintarSugerencias();
    pintarOrdenes();
    pintarProveedores();
    pintarDevoluciones();
  }

  async function iniciar() {
    $("pie-gateway").textContent = CCP.gatewayUrl().replace(/^https?:\/\//, "");
    try {
      estado.yo = await UI.prepararShell(iniciar, "compras:leer");
      if (!estado.yo) return;
      await cargarCatalogos();
      await recargar();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  let espera = null;
  $("buscador").addEventListener("input", () => {
    clearTimeout(espera);
    espera = setTimeout(async () => {
      estado.paginaProv = 1;
      try {
        await cargarProveedores();
        pintarProveedores();
      } catch (err) {
        UI.avisoError(err);
      }
    }, 350);
  });
  $("filtro-prov-estado").addEventListener("change", async () => {
    estado.paginaProv = 1;
    try {
      await cargarProveedores();
      pintarProveedores();
    } catch (err) {
      UI.avisoError(err);
    }
  });
  $("filtro-orden-estado").addEventListener("change", async () => {
    estado.verOrdenes = POR_PAGINA;
    try {
      await cargarOrdenes();
      pintarOrdenes();
    } catch (err) {
      UI.avisoError(err);
    }
  });
  iniciar();
})();
