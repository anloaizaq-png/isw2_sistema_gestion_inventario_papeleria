/*
 * Pantalla Inventario — Bodegas y Movimientos (RNF17).
 * Bodegas, existencias, disponibilidad, movimientos (entradas, salidas y ajustes), traslados y kardex.
 * Todo pasa por el API Gateway con los endpoints de docs/api/inventario.md.
 */
(function () {
  "use strict";
  const { h, icono, insignia, boton, campo, selector } = UI;

  const POR_PAGINA = 25;
  const estado = {
    yo: null,
    bodegas: [],
    stock: [],
    movimientos: [],
    productos: new Map(), // id → {codigo, nombre, estado, precio_venta}
    existencias: new Map(), // existencia_id → {producto_id, bodega_id, ...}
    filtroTipo: "todos",
    verExistencias: POR_PAGINA,
    verMovimientos: POR_PAGINA,
    kardex: null, // {producto_id, bodega_id, filas, diferencia}
  };
  const $ = (id) => document.getElementById(id);

  // ---------- Nombres ----------
  const bodegaPorId = (id) => estado.bodegas.find((b) => b.id === id);
  const nombreBodega = (id) => (bodegaPorId(id) || {}).nombre || `Bodega #${id}`;
  const producto = (id) => estado.productos.get(id) || { codigo: `#${id}`, nombre: `Producto #${id}` };
  const nombreUsuario = (id) => (estado.yo && id === estado.yo.id ? estado.yo.nombre : id ? `Usuario #${id}` : "—");

  // ---------- Tipos de movimiento ----------
  // Mismo criterio que el servicio: SALIDA, REDUCCION y DESCUENTO restan. Cada traslado deja dos
  // movimientos con el mismo traslado_id: TRASLADO resta en el origen y TRASLADO_ENTRADA suma en el destino.
  const TIPOS = {
    ENTRADA: { texto: "Entrada", tono: "exito", signo: 1, grupo: "entradas" },
    AJUSTE: { texto: "Ajuste", tono: "aviso", signo: 1, grupo: "ajustes" },
    REDUCCION: { texto: "Ajuste negativo", tono: "aviso", signo: -1, grupo: "ajustes" },
    SALIDA: { texto: "Salida", tono: "rosa", signo: -1, grupo: "salidas" },
    DESCUENTO: { texto: "Salida por venta", tono: "rosa", signo: -1, grupo: "salidas" },
    DEVOLUCION: { texto: "Devolución", tono: "exito", signo: 1, grupo: "entradas" },
    TRASLADO: { texto: "Traslado (salida)", tono: "neutro", signo: -1, grupo: "traslados" },
    TRASLADO_ENTRADA: { texto: "Traslado (entrada)", tono: "neutro", signo: 1, grupo: "traslados" },
  };
  function tipoDe(tipo) {
    const t = String(tipo || "").toUpperCase();
    if (TIPOS[t]) return TIPOS[t];
    const resta = t.includes("SALIDA") || t.includes("REDUCCION");
    return { texto: tipo, tono: resta ? "rosa" : "exito", signo: resta ? -1 : 1, grupo: resta ? "salidas" : "entradas" };
  }
  const FILTROS = [
    ["todos", "Todos"],
    ["entradas", "Entradas"],
    ["salidas", "Salidas por venta"],
    ["ajustes", "Ajustes"],
    ["traslados", "Traslados"],
  ];

  // ---------- Carga de datos ----------
  async function cargarProductos() {
    // Catálogo para mostrar nombres; GET /api/productos pagina de a 100.
    try {
      for (let pagina = 1; pagina <= 50; pagina++) {
        const r = await CCP.api.get(`/api/productos?page=${pagina}&limit=100`);
        r.data.forEach((p) => estado.productos.set(p.id, p));
        if (pagina * r.limit >= r.total) break;
      }
    } catch (err) {
      if (err.status !== 403) UI.avisoError(err);
    }
  }

  async function cargarInventario() {
    const [bodegas, stock, movimientos] = await Promise.all([
      CCP.api.get("/api/inventario/bodegas"),
      CCP.api.get("/api/inventario/stock"),
      CCP.api.get("/api/inventario/movimientos"),
    ]);
    estado.bodegas = bodegas.sort((a, b) => a.id - b.id);
    estado.stock = stock;
    estado.movimientos = movimientos;
    estado.existencias = new Map(stock.map((e) => [e.id, e]));
  }

  async function recargar() {
    try {
      await cargarInventario();
      if (estado.kardex) await cargarKardex(estado.kardex.producto_id, estado.kardex.bodega_id);
      pintarTodo();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  // ---------- Acciones superiores ----------
  function pintarAcciones() {
    const caja = $("acciones");
    caja.replaceChildren();
    if (!CCP.tiene("inventario:escribir")) return;
    caja.append(
      boton("+ Nueva bodega", { estilo: "contorno", onclick: abrirNuevaBodega }),
      boton("+ Registrar entrada/ajuste", { estilo: "secundario", onclick: abrirMovimiento }),
      boton("Traslado entre bodegas", { icono: "swap_horiz", onclick: abrirTraslado })
    );
  }

  // ---------- Tarjetas de bodegas ----------
  const ICONOS_BODEGA = ["warehouse", "storefront", "inventory_2"];
  function pintarBodegas() {
    const caja = $("bodegas");
    caja.removeAttribute("aria-busy");
    caja.replaceChildren();
    if (!estado.bodegas.length) {
      caja.append(h("p", { class: "font-body text-body-md text-mauve-muted" }, "Aún no hay bodegas registradas."));
      return;
    }
    const filtro = $("filtro-bodega").value;
    estado.bodegas.forEach((b, i) => {
      const unidades = estado.stock.filter((e) => e.bodega_id === b.id).reduce((s, e) => s + e.cantidad, 0);
      const seleccionada = String(b.id) === filtro;
      caja.append(
        h(
          "button",
          {
            type: "button",
            "aria-pressed": seleccionada ? "true" : "false",
            title: "Ver existencias de esta bodega",
            class:
              "text-left h-full bg-surface-card border rounded-card p-5 shadow-sm flex flex-col justify-between gap-4 transition-colors duration-state-change hover:bg-cotton-pink-soft " +
              (seleccionada ? "border-rose-primary ring-2 ring-cotton-pink" : "border-rose-border"),
            onclick: () => {
              $("filtro-bodega").value = seleccionada ? "" : String(b.id);
              estado.verExistencias = POR_PAGINA;
              pintarBodegas();
              pintarExistencias();
            },
          },
          h(
            "span",
            { class: "flex flex-wrap items-start justify-between gap-3 w-full" },
            h(
              "span",
              { class: "flex items-center gap-3 min-w-0 flex-1 basis-40" },
              h("span", { class: "w-10 h-10 rounded-control bg-cotton-pink text-primary-deep inline-flex items-center justify-center shrink-0" }, icono(ICONOS_BODEGA[i % 3], "text-[20px]")),
              h(
                "span",
                { class: "flex flex-col min-w-0" },
                h("span", { class: "font-headline text-title-lg text-plum-ink truncate" }, b.nombre),
                h("span", { class: "font-body text-body-sm text-mauve-muted truncate" }, b.ubicacion)
              )
            ),
            b.activa ? insignia("Activa", "exito") : insignia("Inactiva", "error")
          ),
          h(
            "span",
            { class: "pt-3 border-t border-rose-border flex flex-wrap items-center justify-between gap-2 w-full" },
            h("span", { class: "font-label text-label-md text-mauve-muted" }, "Unidades almacenadas"),
            h("span", { class: "font-headline text-headline-md text-plum-ink tabular-nums" }, UI.numero(unidades) + " uds.")
          )
        )
      );
    });
  }

  function pintarSelectorBodegas() {
    const sel = $("filtro-bodega");
    const actual = sel.value;
    sel.replaceChildren(h("option", { value: "" }, "Todas"), ...estado.bodegas.map((b) => h("option", { value: String(b.id) }, b.nombre)));
    sel.value = estado.bodegas.some((b) => String(b.id) === actual) ? actual : "";
  }

  // ---------- Existencias ----------
  const textoBuscado = () => $("buscador").value.trim().toLowerCase();
  const coincideProducto = (id, texto) => {
    if (!texto) return true;
    const p = producto(id);
    return `${p.codigo} ${p.nombre}`.toLowerCase().includes(texto);
  };

  function celda(contenido, clases) {
    return h("td", { class: "px-4 py-3.5 " + (clases || "whitespace-nowrap") }, contenido);
  }
  const texto = (t, clases) => h("span", { class: clases || "font-body text-body-sm text-mauve-muted" }, t);
  const filaVacia = (columnas, mensaje) =>
    h("tr", {}, h("td", { colspan: String(columnas), class: "px-4 py-8 text-center font-body text-body-md text-mauve-muted" }, mensaje));

  function pintarExistencias() {
    const bodega = $("filtro-bodega").value;
    const buscado = textoBuscado();
    const filas = estado.stock
      .filter((e) => !bodega || String(e.bodega_id) === bodega)
      .filter((e) => coincideProducto(e.producto_id, buscado))
      .sort((a, b) => producto(a.producto_id).nombre.localeCompare(producto(b.producto_id).nombre) || a.bodega_id - b.bodega_id);

    $("sub-existencias").textContent = bodega ? `Stock en ${nombreBodega(Number(bodega))}` : "Stock por producto y bodega";
    const cuerpo = $("tabla-existencias");
    cuerpo.replaceChildren();
    if (!filas.length) cuerpo.append(filaVacia(8, buscado ? "Ningún producto coincide con la búsqueda." : "No hay existencias registradas."));
    for (const e of filas.slice(0, estado.verExistencias)) {
      const p = producto(e.producto_id);
      const disponible = e.cantidad - e.cantidad_reservada;
      const est =
        disponible <= 0 ? insignia("Agotado", "error") : e.stock_minimo > 0 && disponible <= e.stock_minimo ? insignia("Stock bajo", "aviso") : insignia("Normal", "exito");
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
          celda(texto(p.codigo, "font-mono text-mono-sm text-mauve-muted")),
          celda(texto(p.nombre, "font-body text-body-md text-plum-ink"), ""),
          celda(texto(nombreBodega(e.bodega_id))),
          celda(texto(UI.numero(e.cantidad), "font-label text-label-md text-plum-ink tabular-nums"), "text-right whitespace-nowrap"),
          celda(texto(UI.numero(e.cantidad_reservada), "font-body text-body-sm text-mauve-muted tabular-nums"), "text-right whitespace-nowrap"),
          celda(texto(UI.numero(disponible), "font-label text-label-md text-plum-ink tabular-nums"), "text-right whitespace-nowrap"),
          celda(est),
          celda(
            boton("Ver kardex", { estilo: "miniContorno", onclick: () => abrirKardex(e.producto_id, e.bodega_id) }),
            "text-right whitespace-nowrap"
          )
        )
      );
    }
    pintarPie("pie-existencias", Math.min(filas.length, estado.verExistencias), filas.length, "existencias", () => {
      estado.verExistencias += POR_PAGINA;
      pintarExistencias();
    });
  }

  function pintarPie(id, mostrados, total, nombre, verMas) {
    const pie = $(id);
    pie.replaceChildren(
      texto(`Mostrando ${UI.numero(mostrados)} de ${UI.numero(total)} ${nombre}`),
      mostrados < total ? boton("Mostrar más", { estilo: "miniContorno", onclick: verMas }) : h("span")
    );
  }

  // ---------- Movimientos ----------
  function pintarFiltros() {
    const caja = $("filtros-movimientos");
    caja.replaceChildren();
    if (estado.kardex) {
      caja.append(boton("Volver al historial", { estilo: "contorno", icono: "arrow_back", onclick: cerrarKardex }));
      return;
    }
    for (const [clave, etiqueta] of FILTROS) {
      const activo = estado.filtroTipo === clave;
      caja.append(
        h(
          "button",
          {
            type: "button",
            "aria-pressed": activo ? "true" : "false",
            class:
              "px-3.5 py-1.5 rounded-full transition-colors duration-state-change " +
              (activo ? "bg-rose-action text-light-on-primary" : "bg-cotton-pink-soft border border-rose-border text-plum-ink hover:bg-cotton-pink"),
            onclick: () => {
              estado.filtroTipo = clave;
              estado.verMovimientos = POR_PAGINA;
              pintarFiltros();
              pintarMovimientos();
            },
          },
          h("span", { class: "font-label text-label-sm" }, etiqueta)
        )
      );
    }
  }

  function cabecera(columnas) {
    $("cabecera-movimientos").replaceChildren(
      h(
        "tr",
        {},
        columnas.map(([t, derecha]) =>
          h("th", { scope: "col", class: "px-4 py-3.5 whitespace-nowrap" + (derecha ? " text-right" : "") }, h("span", { class: "font-label text-label-md text-mauve-muted" }, t))
        )
      )
    );
  }

  function cantidadFirmada(m) {
    const t = tipoDe(m.tipo);
    const clase = t.tono === "exito" ? "text-success" : t.tono === "aviso" ? "text-warning" : t.tono === "rosa" ? "text-primary-deep" : "text-plum-ink";
    const signo = t.signo > 0 ? "+" : "-";
    return texto(`${signo}${UI.numero(m.cantidad)} uds.`, "font-label text-label-md tabular-nums " + clase);
  }

  function pintarMovimientos() {
    if (estado.kardex) return pintarKardex();
    $("titulo-movimientos").textContent = "Historial de movimientos de inventario";
    $("sub-movimientos").textContent = "Registro cronológico de entradas, salidas, ajustes y traslados";
    $("aviso-kardex").classList.add("hidden");
    cabecera([["ID Operación"], ["Fecha"], ["Producto"], ["Bodega"], ["Tipo de movimiento"], ["Cantidad", true], ["Usuario responsable"]]);

    const buscado = textoBuscado();
    const filas = estado.movimientos.filter((m) => {
      if (estado.filtroTipo !== "todos" && tipoDe(m.tipo).grupo !== estado.filtroTipo) return false;
      if (!buscado) return true;
      const ex = estado.existencias.get(m.existencia_id);
      return (m.operacion_id || "").toLowerCase().includes(buscado) || (ex && coincideProducto(ex.producto_id, buscado));
    });

    // Bodega de la otra mitad de cada traslado, para mostrar "origen → destino".
    const bodegaPar = new Map();
    for (const m of estado.movimientos) {
      if (!m.traslado_id) continue;
      const lado = String(m.tipo).toUpperCase() === "TRASLADO_ENTRADA" ? "destino" : "origen";
      bodegaPar.set(`${m.traslado_id}:${lado}`, m.bodega_id);
    }

    const cuerpo = $("tabla-movimientos");
    cuerpo.replaceChildren();
    if (!filas.length) cuerpo.append(filaVacia(7, "No hay movimientos para este filtro."));
    for (const m of filas.slice(0, estado.verMovimientos)) {
      const ex = estado.existencias.get(m.existencia_id);
      const t = tipoDe(m.tipo);
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
          celda(h("span", { class: "font-mono text-mono-sm text-mauve-muted block max-w-[180px] truncate", title: m.operacion_id }, m.operacion_id || `MOV-${m.id}`)),
          celda(texto(UI.fecha(m.fecha), "font-body text-body-sm text-mauve-muted tabular-nums")),
          celda(texto(ex ? producto(ex.producto_id).nombre : "—", "font-body text-body-md text-plum-ink"), ""),
          celda(texto(bodegaDeMovimiento(m, bodegaPar))),
          celda(insignia(t.texto, t.tono)),
          celda(cantidadFirmada(m), "text-right whitespace-nowrap"),
          celda(texto(nombreUsuario(m.usuario_id), "font-body text-body-sm text-plum-ink"))
        )
      );
    }
    pintarPie("pie-movimientos", Math.min(filas.length, estado.verMovimientos), filas.length, "movimientos", () => {
      estado.verMovimientos += POR_PAGINA;
      pintarMovimientos();
    });
  }

  function bodegaDeMovimiento(m, bodegaPar) {
    if (!m.traslado_id) return nombreBodega(m.bodega_id);
    const entrada = String(m.tipo).toUpperCase() === "TRASLADO_ENTRADA";
    const otra = bodegaPar.get(`${m.traslado_id}:${entrada ? "origen" : "destino"}`);
    const otraNombre = otra ? nombreBodega(otra) : "otra bodega";
    return entrada ? `${otraNombre} → ${nombreBodega(m.bodega_id)}` : `${nombreBodega(m.bodega_id)} → ${otraNombre}`;
  }

  // ---------- Kardex ----------
  // No hay endpoint /kardex: se arma con GET /movimientos?producto_id&bodega_id, del más antiguo al más reciente.
  async function cargarKardex(productoId, bodegaId) {
    const movs = await CCP.api.get(`/api/inventario/movimientos?producto_id=${productoId}&bodega_id=${bodegaId}`);
    movs.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
    let saldo = 0;
    const filas = movs.map((m) => {
      const signo = tipoDe(m.tipo).signo;
      saldo += signo * m.cantidad;
      return { m, entrada: signo > 0 ? m.cantidad : 0, salida: signo < 0 ? m.cantidad : 0, saldo };
    });
    const ex = estado.stock.find((e) => e.producto_id === productoId && e.bodega_id === bodegaId);
    estado.kardex = { producto_id: productoId, bodega_id: bodegaId, filas, stock: ex ? ex.cantidad : 0, saldo };
  }

  async function abrirKardex(productoId, bodegaId) {
    try {
      await cargarKardex(productoId, bodegaId);
      pintarFiltros();
      pintarKardex();
      $("titulo-movimientos").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      UI.avisoError(err);
    }
  }

  function cerrarKardex() {
    estado.kardex = null;
    pintarFiltros();
    pintarMovimientos();
  }

  function pintarKardex() {
    const k = estado.kardex;
    const p = producto(k.producto_id);
    $("titulo-movimientos").textContent = `Kardex — ${p.nombre}`;
    $("sub-movimientos").textContent = `${p.codigo} · ${nombreBodega(k.bodega_id)} · saldo actual ${UI.numero(k.stock)} uds.`;
    const aviso = $("aviso-kardex");
    const diferencia = k.stock - k.saldo;
    if (diferencia !== 0) {
      aviso.textContent =
        `El saldo calculado (${UI.numero(k.saldo)}) difiere del stock actual (${UI.numero(k.stock)}) en ${UI.numero(diferencia)} uds. ` +
        "Puede que se haya registrado un movimiento mientras se cargaba la página: actualiza para volver a calcularlo.";
      aviso.classList.remove("hidden");
    } else {
      aviso.classList.add("hidden");
    }
    cabecera([["Fecha"], ["ID Operación"], ["Tipo"], ["Entrada", true], ["Salida", true], ["Saldo", true], ["Usuario responsable"]]);
    const cuerpo = $("tabla-movimientos");
    cuerpo.replaceChildren();
    if (!k.filas.length) cuerpo.append(filaVacia(7, "Este producto no tiene movimientos en esta bodega."));
    for (const f of k.filas) {
      const t = tipoDe(f.m.tipo);
      cuerpo.append(
        h(
          "tr",
          { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
          celda(texto(UI.fecha(f.m.fecha), "font-body text-body-sm text-mauve-muted tabular-nums")),
          celda(h("span", { class: "font-mono text-mono-sm text-mauve-muted block max-w-[180px] truncate", title: f.m.operacion_id }, f.m.operacion_id || `MOV-${f.m.id}`)),
          celda(insignia(t.texto, t.tono)),
          celda(texto(f.entrada ? "+" + UI.numero(f.entrada) : "", "font-label text-label-md text-success tabular-nums"), "text-right whitespace-nowrap"),
          celda(texto(f.salida ? "-" + UI.numero(f.salida) : "", "font-label text-label-md text-primary-deep tabular-nums"), "text-right whitespace-nowrap"),
          celda(texto(UI.numero(f.saldo), "font-label text-label-md text-plum-ink tabular-nums"), "text-right whitespace-nowrap"),
          celda(texto(nombreUsuario(f.m.usuario_id), "font-body text-body-sm text-plum-ink"))
        )
      );
    }
    $("pie-movimientos").replaceChildren(texto(`${UI.numero(k.filas.length)} movimientos · saldo final ${UI.numero(k.saldo)} uds.`), h("span"));
  }

  // ---------- Formularios ----------
  function opcionesProductos() {
    return [...estado.productos.values()]
      .filter((p) => p.estado !== "inactivo")
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .map((p) => ({ valor: p.id, texto: `${p.codigo} · ${p.nombre}` }));
  }
  // Si no se pudo leer el catálogo (sin permiso de Productos), se pide el ID.
  function controlProducto(valor) {
    const ops = opcionesProductos();
    if (ops.length) return selector("producto_id", ops, valor);
    return h("input", { type: "number", name: "producto_id", min: "1", required: true, value: valor || "" });
  }
  const opcionesBodegas = (soloActivas) =>
    estado.bodegas.filter((b) => !soloActivas || b.activa).map((b) => ({ valor: b.id, texto: b.nombre }));
  const entero = (form, nombre) => Number(form.elements[nombre].value);

  async function enviar(form, accion, exito) {
    UI.marcarErrores(form, {});
    try {
      const r = await accion();
      UI.aviso(exito(r), "exito");
      recargar();
      return true;
    } catch (err) {
      UI.marcarErrores(form, err.campos);
      UI.avisoError(err);
      return false;
    }
  }

  function abrirNuevaBodega() {
    const activa = h("input", { type: "checkbox", name: "activa", checked: true, class: "rounded border-rose-border text-rose-action focus:ring-cotton-pink" });
    UI.modal({
      titulo: "Nueva bodega",
      subtitulo: "Sede donde se almacena el inventario",
      textoEnviar: "Crear bodega",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Nombre", h("input", { name: "nombre", maxlength: "255", required: true })),
        campo("Ubicación", h("input", { name: "ubicacion", maxlength: "255", required: true })),
        h("label", { class: "flex items-center gap-2.5 font-body text-body-md text-plum-ink" }, activa, "Bodega activa")
      ),
      alEnviar: (form) =>
        enviar(
          form,
          () =>
            CCP.api.post("/api/inventario/bodegas", {
              nombre: form.elements.nombre.value.trim(),
              ubicacion: form.elements.ubicacion.value.trim(),
              activa: activa.checked,
            }),
          (b) => `Bodega "${b.nombre}" creada.`
        ),
    });
  }

  function abrirMovimiento() {
    // El operacion_id se genera al abrir el formulario y se reutiliza si el envío se reintenta:
    // así un doble clic o un reintento tras un error de red no registra el movimiento dos veces.
    const operacionId = "web-mov-" + CCP.uuid();
    UI.modal({
      titulo: "Registrar entrada o ajuste",
      subtitulo: "Las salidas y ajustes negativos no pueden dejar el stock en negativo",
      textoEnviar: "Registrar",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Producto", controlProducto()),
        campo("Bodega", selector("bodega_id", opcionesBodegas(true))),
        campo(
          "Tipo de movimiento",
          selector("tipo", [
            { valor: "ENTRADA", texto: "Entrada (+)" },
            { valor: "AJUSTE", texto: "Ajuste positivo (+)" },
            { valor: "REDUCCION", texto: "Ajuste negativo (−)" },
            { valor: "SALIDA", texto: "Salida (−)" },
          ])
        ),
        campo("Cantidad", h("input", { type: "number", name: "cantidad", min: "1", step: "1", required: true }))
      ),
      alEnviar: (form) =>
        enviar(
          form,
          () =>
            CCP.api.post("/api/inventario/movimientos", {
              operacion_id: operacionId,
              producto_id: entero(form, "producto_id"),
              bodega_id: entero(form, "bodega_id"),
              tipo: form.elements.tipo.value,
              cantidad: entero(form, "cantidad"),
            }),
          (m) => `Movimiento registrado: ${tipoDe(m.tipo).texto.toLowerCase()} de ${UI.numero(m.cantidad)} uds.`
        ),
    });
  }

  function abrirTraslado() {
    const operacionId = "web-traslado-" + CCP.uuid();
    const activas = opcionesBodegas(true);
    const prod = controlProducto();
    const origen = selector("bodega_origen_id", activas);
    const destino = selector("bodega_destino_id", activas, activas[1] && activas[1].valor);
    const ayuda = h("span", { class: "font-body text-body-sm text-mauve-muted" });
    const actualizarAyuda = () => {
      const ex = estado.stock.find((e) => e.producto_id === Number(prod.value) && e.bodega_id === Number(origen.value));
      ayuda.textContent = `Disponible en origen: ${UI.numero(ex ? ex.cantidad - ex.cantidad_reservada : 0)} uds.`;
    };
    prod.addEventListener("change", actualizarAyuda);
    prod.addEventListener("input", actualizarAyuda);
    origen.addEventListener("change", actualizarAyuda);
    actualizarAyuda();
    UI.modal({
      titulo: "Traslado entre bodegas",
      subtitulo: "Descuenta en la bodega de origen y suma en la de destino en una sola operación",
      textoEnviar: "Trasladar",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Producto", prod),
        h("div", { class: "grid grid-cols-2 gap-3" }, campo("Bodega de origen", origen), campo("Bodega de destino", destino)),
        ayuda,
        campo("Cantidad", h("input", { type: "number", name: "cantidad", min: "1", step: "1", required: true }))
      ),
      alEnviar: (form) =>
        enviar(
          form,
          () =>
            CCP.api.post("/api/inventario/traslados", {
              operacion_id: operacionId,
              producto_id: entero(form, "producto_id"),
              bodega_origen_id: entero(form, "bodega_origen_id"),
              bodega_destino_id: entero(form, "bodega_destino_id"),
              cantidad: entero(form, "cantidad"),
            }),
          (r) => `Traslado de ${UI.numero(r.cantidad)} uds. realizado: origen ${UI.numero(r.stock_origen)}, destino ${UI.numero(r.stock_destino)}.`
        ),
    });
  }

  function abrirDisponibilidad() {
    const resultado = h("div", { class: "hidden rounded-control px-4 py-3 font-body text-body-md", role: "status" });
    UI.modal({
      titulo: "Verificar disponibilidad",
      subtitulo: "Consulta si hay unidades suficientes antes de vender o trasladar",
      textoEnviar: "Consultar",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Producto", controlProducto()),
        campo("Bodega", selector("bodega_id", opcionesBodegas(false))),
        campo("Cantidad requerida", h("input", { type: "number", name: "cantidad", min: "1", step: "1", required: true, value: "1" })),
        resultado
      ),
      alEnviar: async (form) => {
        UI.marcarErrores(form, {});
        try {
          const q = new URLSearchParams({ producto_id: form.elements.producto_id.value, bodega_id: form.elements.bodega_id.value, cantidad: form.elements.cantidad.value });
          const r = await CCP.api.get("/api/inventario/disponibilidad?" + q);
          resultado.className = "rounded-control px-4 py-3 font-body text-body-md " + (r.disponible ? "bg-success-bg text-success" : "bg-error-bg text-error");
          resultado.textContent = r.disponible
            ? `Hay unidades suficientes: ${UI.numero(r.stock_disponible)} disponibles para ${UI.numero(r.cantidad_solicitada)} solicitadas.`
            : `No alcanza: ${UI.numero(r.stock_disponible)} disponibles para ${UI.numero(r.cantidad_solicitada)} solicitadas.`;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
        }
        return false; // el modal queda abierto para hacer otra consulta
      },
    });
  }

  // ---------- Inicio ----------
  function pintarTodo() {
    pintarAcciones();
    pintarSelectorBodegas();
    pintarBodegas();
    pintarExistencias();
    pintarFiltros();
    pintarMovimientos();
  }

  async function iniciar() {
    $("pie-gateway").textContent = CCP.gatewayUrl().replace(/^https?:\/\//, "");
    try {
      estado.yo = await UI.prepararShell(iniciar, "inventario:leer");
      if (!estado.yo) return;
      await Promise.all([cargarProductos(), cargarInventario()]);
      pintarTodo();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  $("filtro-bodega").addEventListener("change", () => {
    estado.verExistencias = POR_PAGINA;
    pintarBodegas();
    pintarExistencias();
  });
  $("buscador").addEventListener("input", () => {
    estado.verExistencias = POR_PAGINA;
    estado.verMovimientos = POR_PAGINA;
    pintarExistencias();
    if (!estado.kardex) pintarMovimientos();
  });
  $("btn-disponibilidad").addEventListener("click", abrirDisponibilidad);
  iniciar();
})();
