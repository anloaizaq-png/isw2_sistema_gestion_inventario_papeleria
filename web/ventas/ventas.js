/*
 * Pantalla Ventas y Pedidos (RNF17).
 * Listado paginado con filtros, detalle rápido, nueva venta, confirmación (descuenta stock),
 * cancelación y devoluciones. Todo pasa por el API Gateway con los endpoints de docs/api/ventas.md.
 */
(function () {
  "use strict";
  const { h, insignia, boton, campo, selector } = UI;

  const POR_PAGINA = 15;
  const estado = {
    yo: null,
    bodegas: new Map(),
    productos: new Map(),
    filtroEstado: "",
    pagina: 0,
    ventas: [],
    hayMas: false,
    busquedaDirecta: null, // venta encontrada por número en el buscador
    seleccion: null, // venta seleccionada (con detalles)
    devoluciones: [],
    // operacion_id pendiente por venta: se reutiliza solo si el resultado de la confirmación es incierto
    // (sin respuesta, 5xx o 504), para que un reintento no descuente dos veces.
    opConfirmacion: new Map(),
  };
  const $ = (id) => document.getElementById(id);

  const ESTADOS = {
    pendiente: { texto: "Pendiente", tono: "aviso" },
    confirmada: { texto: "Confirmada", tono: "exito" },
    cancelada: { texto: "Cancelada", tono: "rosa" },
  };
  const FILTROS = [
    ["", "Todas"],
    ["pendiente", "Pendiente"],
    ["confirmada", "Confirmada"],
    ["cancelada", "Cancelada"],
  ];

  const codigoVenta = (id) => "VTA-" + String(id).padStart(4, "0");
  const nombreBodega = (id) => (estado.bodegas.get(id) || {}).nombre || `Bodega #${id}`;
  const producto = (id) => estado.productos.get(id) || { codigo: `#${id}`, nombre: `Producto #${id}`, precio_venta: 0 };
  const puedeEscribir = () => CCP.tiene("ventas:escribir");
  // Un 4xx es definitivo (la operación no se aplicó o se compensó): el siguiente intento usa un operacion_id nuevo.
  const esDefinitivo = (err) => err.status >= 400 && err.status < 500;

  // ---------- Carga de catálogos ----------
  async function cargarCatalogos() {
    const bodegas = CCP.api
      .get("/api/inventario/bodegas")
      .then((lista) => lista.forEach((b) => estado.bodegas.set(b.id, b)))
      .catch((err) => err.status !== 403 && UI.avisoError(err));
    const productos = (async () => {
      try {
        for (let pagina = 1; pagina <= 50; pagina++) {
          const r = await CCP.api.get(`/api/productos?page=${pagina}&limit=100`);
          r.data.forEach((p) => estado.productos.set(p.id, p));
          if (pagina * r.limit >= r.total) break;
        }
      } catch (err) {
        if (err.status !== 403) UI.avisoError(err);
      }
    })();
    await Promise.all([bodegas, productos]);
  }

  // ---------- Listado ----------
  // Las fechas del filtro son días locales; el servicio compara en UTC sin zona.
  function limiteDia(valor, finDelDia) {
    if (!valor) return null;
    const [a, m, d] = valor.split("-").map(Number);
    const fecha = finDelDia ? new Date(a, m - 1, d, 23, 59, 59) : new Date(a, m - 1, d, 0, 0, 0);
    return fecha.toISOString().slice(0, 19);
  }

  async function cargarVentas() {
    const q = new URLSearchParams();
    if (estado.filtroEstado) q.set("estado", estado.filtroEstado);
    const desde = limiteDia($("date-from").value, false);
    const hasta = limiteDia($("date-to").value, true);
    if (desde) q.set("fecha_inicio", desde);
    if (hasta) q.set("fecha_fin", hasta);
    // Se pide una venta de más para saber si existe la página siguiente.
    q.set("limit", String(POR_PAGINA + 1));
    q.set("offset", String(estado.pagina * POR_PAGINA));
    const lista = await CCP.api.get("/api/ventas?" + q);
    estado.hayMas = lista.length > POR_PAGINA;
    estado.ventas = lista.slice(0, POR_PAGINA);
  }

  async function recargarLista() {
    try {
      await cargarVentas();
      pintarLista();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  function pintarFiltros() {
    const caja = $("filtros-estado");
    caja.replaceChildren();
    for (const [clave, etiqueta] of FILTROS) {
      const activo = estado.filtroEstado === clave;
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
              estado.filtroEstado = clave;
              estado.pagina = 0;
              pintarFiltros();
              recargarLista();
            },
          },
          h("span", { class: "font-label text-label-sm" }, etiqueta)
        )
      );
    }
  }

  function pintarAcciones() {
    const caja = $("acciones");
    caja.replaceChildren();
    if (puedeEscribir()) caja.append(boton("+ Nueva venta / pedido", { onclick: abrirNuevaVenta }));
  }

  function celda(contenido, clases) {
    return h("td", { class: "px-2.5 py-3.5 whitespace-nowrap " + (clases || "") }, contenido);
  }

  function accionesFila(v) {
    const caja = h("div", { class: "inline-flex items-center justify-end gap-1" });
    const detener = (fn) => (e) => {
      e.stopPropagation();
      fn(e.currentTarget);
    };
    if (v.estado === "pendiente" && puedeEscribir()) {
      caja.append(
        boton("Confirmar", { estilo: "mini", onclick: detener((b) => UI.ocupado(b, () => confirmar(v))) }),
        boton("Cancelar", { estilo: "miniContorno", onclick: detener(() => abrirCancelacion(v)) })
      );
    } else {
      caja.append(boton("Ver detalle", { estilo: "miniContorno", onclick: detener(() => seleccionar(v.id)) }));
      if (v.estado === "confirmada" && puedeEscribir()) {
        caja.append(boton("Devolución", { estilo: "miniContorno", onclick: detener(() => seleccionar(v.id).then(abrirDevolucion)) }));
      }
    }
    return caja;
  }

  function filtrarPorBuscador(lista) {
    const t = $("buscador").value.trim().toLowerCase();
    if (!t) return lista;
    return lista.filter(
      (v) => codigoVenta(v.id).toLowerCase().includes(t) || v.detalles.some((d) => producto(d.producto_id).nombre.toLowerCase().includes(t))
    );
  }

  function pintarLista() {
    const cuerpo = $("tabla-ventas");
    cuerpo.replaceChildren();
    const lista = estado.busquedaDirecta ? [estado.busquedaDirecta] : filtrarPorBuscador(estado.ventas);
    if (!lista.length) {
      cuerpo.append(h("tr", {}, h("td", { colspan: "6", class: "px-4 py-8 text-center font-body text-body-md text-mauve-muted" }, "No hay ventas para estos filtros.")));
    }
    for (const v of lista) {
      const sel = estado.seleccion && estado.seleccion.id === v.id;
      const est = ESTADOS[v.estado] || { texto: v.estado, tono: "neutro" };
      cuerpo.append(
        h(
          "tr",
          {
            tabindex: "0",
            "aria-selected": sel ? "true" : "false",
            class: "cursor-pointer transition-colors duration-state-change " + (sel ? "bg-cotton-pink-soft" : "hover:bg-cotton-pink-soft"),
            onclick: () => seleccionar(v.id),
            onkeydown: (e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), seleccionar(v.id)),
          },
          celda(h("span", { class: "font-mono text-mono-sm " + (sel ? "text-primary-deep" : "text-mauve-muted") }, codigoVenta(v.id))),
          celda(h("span", { class: "font-body text-body-sm text-plum-ink tabular-nums" }, UI.fecha(v.fecha, false))),
          celda(h("span", { class: "font-body text-body-sm text-mauve-muted" }, nombreBodega(v.bodega_id))),
          celda(h("span", { class: "font-label text-label-md tabular-nums " + (v.estado === "cancelada" ? "text-mauve-muted" : "text-plum-ink") }, UI.moneda(v.total)), "text-right"),
          celda(insignia(est.texto, est.tono)),
          celda(accionesFila(v), "text-right")
        )
      );
    }
    pintarPaginacion();
  }

  function pintarPaginacion() {
    const pie = $("paginacion");
    if (estado.busquedaDirecta) {
      pie.replaceChildren(h("span", { class: "font-body text-body-sm text-mauve-muted" }, "Resultado de la búsqueda por número de venta"), h("span"));
      return;
    }
    const desde = estado.pagina * POR_PAGINA + (estado.ventas.length ? 1 : 0);
    const hasta = estado.pagina * POR_PAGINA + estado.ventas.length;
    const anterior = boton("Anterior", { estilo: "miniContorno", icono: "chevron_left", onclick: () => cambiarPagina(-1) });
    const siguiente = boton("Siguiente", { estilo: "miniContorno", onclick: () => cambiarPagina(1) });
    anterior.disabled = estado.pagina === 0;
    siguiente.disabled = !estado.hayMas;
    pie.replaceChildren(
      h("span", { class: "font-body text-body-sm text-mauve-muted tabular-nums" }, estado.ventas.length ? `Ventas ${desde}–${hasta}` : "Sin resultados"),
      h("div", { class: "flex items-center gap-2" }, anterior, h("span", { class: "font-label text-label-sm text-mauve-muted tabular-nums" }, `Página ${estado.pagina + 1}`), siguiente)
    );
  }

  function cambiarPagina(delta) {
    estado.pagina = Math.max(0, estado.pagina + delta);
    recargarLista();
  }

  // ---------- Detalle rápido ----------
  async function seleccionar(id) {
    try {
      const [venta, devoluciones] = await Promise.all([CCP.api.get(`/api/ventas/${id}`), CCP.api.get(`/api/ventas/${id}/devoluciones`)]);
      estado.seleccion = venta;
      estado.devoluciones = devoluciones;
      pintarDetalle();
      pintarLista();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  function devueltoPorDetalle() {
    const total = new Map();
    for (const dev of estado.devoluciones) for (const d of dev.detalles) total.set(d.detalle_venta_id, (total.get(d.detalle_venta_id) || 0) + d.cantidad);
    return total;
  }

  const linea = (izq, der, clases) =>
    h("div", { class: "flex items-center justify-between gap-3" }, h("span", { class: "font-body text-body-sm text-mauve-muted" }, izq), h("span", { class: clases || "font-body text-body-sm text-plum-ink tabular-nums" }, der));

  function pintarDetalle() {
    const v = estado.seleccion;
    const caja = $("detalle");
    caja.replaceChildren();
    if (!v) {
      caja.append(h("p", { class: "font-body text-body-md text-mauve-muted" }, "Selecciona una venta para ver su detalle."));
      return;
    }
    const est = ESTADOS[v.estado] || { texto: v.estado, tono: "neutro" };
    const devuelto = devueltoPorDetalle();
    const unidadesDevueltas = [...devuelto.values()].reduce((s, n) => s + n, 0);

    caja.append(
      h(
        "header",
        { class: "flex items-start justify-between gap-2 pb-3 border-b border-rose-border" },
        h(
          "div",
          { class: "flex flex-col gap-0.5" },
          h("h2", { class: "font-headline text-title-lg text-plum-ink" }, "Detalle rápido de venta"),
          h("span", { class: "font-mono text-mono-sm text-mauve-muted" }, `${codigoVenta(v.id)} · ${nombreBodega(v.bodega_id)}`)
        ),
        insignia(est.texto, est.tono)
      ),
      h(
        "div",
        { class: "flex flex-col divide-y divide-rose-border" },
        v.detalles.map((d) =>
          h(
            "div",
            { class: "py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3" },
            h(
              "div",
              { class: "flex flex-col gap-0.5 min-w-0" },
              h("span", { class: "font-body text-body-md text-plum-ink" }, producto(d.producto_id).nombre),
              h("span", { class: "font-body text-body-sm text-mauve-muted tabular-nums" }, `${UI.numero(d.cantidad)} uds. × ${UI.moneda(d.precio_unitario)}`),
              devuelto.get(d.id) ? h("span", { class: "font-body text-body-sm text-primary-deep tabular-nums" }, `${UI.numero(devuelto.get(d.id))} devueltas`) : null
            ),
            h("span", { class: "font-label text-label-md text-plum-ink tabular-nums shrink-0" }, UI.moneda(d.subtotal))
          )
        )
      ),
      h(
        "div",
        { class: "pt-3 border-t border-rose-border flex flex-col gap-2" },
        linea("Fecha", UI.fecha(v.fecha)),
        linea("Ítems", `${v.detalles.length} · ${UI.numero(v.detalles.reduce((s, d) => s + d.cantidad, 0))} uds.`),
        unidadesDevueltas ? linea("Unidades devueltas", UI.numero(unidadesDevueltas)) : null,
        v.estado === "cancelada" && v.motivo_cancelacion ? linea("Motivo de cancelación", v.motivo_cancelacion) : null,
        h(
          "div",
          { class: "pt-2 border-t border-rose-border flex items-center justify-between" },
          h("span", { class: "font-headline text-title-md text-plum-ink" }, v.estado === "cancelada" ? "Total (cancelada)" : "Total a cobrar"),
          h("span", { class: "font-headline text-headline-md tabular-nums " + (v.estado === "cancelada" ? "text-mauve-muted line-through" : "text-primary-deep") }, UI.moneda(v.total))
        )
      )
    );

    if (estado.devoluciones.length) {
      caja.append(
        h(
          "div",
          { class: "pt-3 border-t border-rose-border flex flex-col gap-2" },
          h("h3", { class: "font-headline text-title-md text-plum-ink" }, "Devoluciones"),
          estado.devoluciones.map((dev) =>
            h(
              "div",
              { class: "rounded-control bg-cotton-pink-soft border border-rose-border px-3 py-2 flex flex-col gap-0.5" },
              h(
                "div",
                { class: "flex items-center justify-between gap-2" },
                h("span", { class: "font-label text-label-md text-plum-ink" }, dev.motivo || "Devolución"),
                h("span", { class: "font-body text-body-sm text-mauve-muted tabular-nums" }, UI.fecha(dev.fecha, false))
              ),
              h(
                "span",
                { class: "font-body text-body-sm text-mauve-muted" },
                dev.detalles
                  .map((d) => {
                    const dv = v.detalles.find((x) => x.id === d.detalle_venta_id);
                    return `${UI.numero(d.cantidad)} × ${dv ? producto(dv.producto_id).nombre : "ítem " + d.detalle_venta_id}`;
                  })
                  .join(", ")
              )
            )
          )
        )
      );
    }

    if (!puedeEscribir()) return;
    const pie = h("footer", { class: "flex flex-col gap-2.5 pt-2" });
    if (v.estado === "pendiente") {
      const confirmarBtn = boton("Confirmar venta y descontar stock", { ancho: true, onclick: () => UI.ocupado(confirmarBtn, () => confirmar(v)) });
      pie.append(confirmarBtn, boton("Cancelar pedido", { estilo: "contorno", ancho: true, onclick: () => abrirCancelacion(v) }));
    } else if (v.estado === "confirmada") {
      const quedan = v.detalles.some((d) => d.cantidad > (devuelto.get(d.id) || 0));
      const devBtn = boton("Registrar devolución", { estilo: "contorno", ancho: true, onclick: abrirDevolucion });
      devBtn.disabled = !quedan;
      pie.append(devBtn);
      if (!quedan) pie.append(h("span", { class: "font-body text-body-sm text-mauve-muted text-center" }, "Todas las unidades ya fueron devueltas."));
    }
    if (pie.childNodes.length) caja.append(pie);
  }

  async function refrescarTras(id) {
    await recargarLista();
    if (id) await seleccionar(id);
  }

  // ---------- Confirmación ----------
  // Ventas e Inventario solo conocen los ids ("Stock insuficiente para producto 1 en bodega 1"):
  // se reemplazan por el nombre del producto y de la bodega que la pantalla ya tiene cargados.
  function conNombres(err) {
    if (!err || typeof err.message !== "string") return err;
    err.message = err.message
      .replace(/\bproducto (\d+)/gi, (_, id) => `"${producto(Number(id)).nombre}"`)
      .replace(/\bbodega (\d+)/gi, (_, id) => nombreBodega(Number(id)));
    return err;
  }

  async function confirmar(v) {
    const op = estado.opConfirmacion.get(v.id) || "web-conf-" + v.id + "-" + CCP.uuid();
    estado.opConfirmacion.set(v.id, op);
    try {
      const r = await CCP.api.post(`/api/ventas/${v.id}/confirmacion`, { operacion_id: op });
      estado.opConfirmacion.delete(v.id);
      UI.aviso(r.idempotente ? `${codigoVenta(v.id)} ya estaba confirmada.` : `${codigoVenta(v.id)} confirmada. Stock descontado en ${nombreBodega(v.bodega_id)}.`, "exito");
      await refrescarTras(v.id);
    } catch (err) {
      if (esDefinitivo(err)) estado.opConfirmacion.delete(v.id);
      UI.avisoError(conNombres(err));
      if (esDefinitivo(err)) refrescarTras(estado.seleccion && estado.seleccion.id);
    }
  }

  // ---------- Cancelación ----------
  function abrirCancelacion(v) {
    UI.modal({
      titulo: `Cancelar ${codigoVenta(v.id)}`,
      subtitulo: "Solo se cancelan pedidos pendientes. No afecta el inventario porque aún no se descontó stock.",
      textoEnviar: "Cancelar pedido",
      contenido: campo("Motivo (opcional)", h("input", { name: "motivo", maxlength: "255", placeholder: "Ej.: el cliente desiste de la compra" })),
      alEnviar: async (form) => {
        try {
          const motivo = form.elements.motivo.value.trim();
          await CCP.api.post(`/api/ventas/${v.id}/cancelacion`, motivo ? { motivo } : {});
          UI.aviso(`${codigoVenta(v.id)} cancelada.`, "exito");
          refrescarTras(v.id);
          return true;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  // ---------- Devolución ----------
  function abrirDevolucion() {
    const v = estado.seleccion;
    if (!v || v.estado !== "confirmada") return;
    const devuelto = devueltoPorDetalle();
    let operacionId = "web-dev-" + v.id + "-" + CCP.uuid();
    const entradas = v.detalles.map((d) => {
      const restante = d.cantidad - (devuelto.get(d.id) || 0);
      const input = h("input", {
        type: "number",
        name: "detalle_" + d.id,
        min: "0",
        max: String(restante),
        step: "1",
        value: "0",
        disabled: restante <= 0,
        class: UI.CLASE_CAMPO + " w-24 text-right tabular-nums",
        "aria-label": "Unidades a devolver de " + producto(d.producto_id).nombre,
      });
      return { d, restante, input };
    });
    UI.modal({
      titulo: `Registrar devolución · ${codigoVenta(v.id)}`,
      subtitulo: "Las unidades devueltas se reintegran al stock de la bodega de la venta",
      textoEnviar: "Registrar devolución",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        h(
          "div",
          { class: "flex flex-col divide-y divide-rose-border border border-rose-border rounded-control" },
          entradas.map(({ d, restante, input }) =>
            h(
              "div",
              { class: "px-3 py-2.5 flex items-center justify-between gap-3" },
              h(
                "div",
                { class: "flex flex-col min-w-0" },
                h("span", { class: "font-body text-body-md text-plum-ink" }, producto(d.producto_id).nombre),
                h("span", { class: "font-body text-body-sm text-mauve-muted tabular-nums" }, `Vendidas ${UI.numero(d.cantidad)} · pueden devolverse ${UI.numero(restante)}`)
              ),
              input
            )
          )
        ),
        campo("Motivo", h("input", { name: "motivo", maxlength: "255", value: "Devolución de cliente" }))
      ),
      alEnviar: async (form) => {
        const detalles = entradas.map(({ d, input }) => ({ detalle_venta_id: d.id, cantidad: Number(input.value) || 0 })).filter((x) => x.cantidad > 0);
        const excedido = entradas.find(({ input, restante }) => Number(input.value) > restante);
        if (excedido) {
          UI.aviso(`No se pueden devolver más de ${UI.numero(excedido.restante)} uds. de ${producto(excedido.d.producto_id).nombre}.`, "error");
          return false;
        }
        if (!detalles.length) {
          UI.aviso("Indica al menos una unidad a devolver.", "aviso");
          return false;
        }
        try {
          await CCP.api.post(`/api/ventas/${v.id}/devoluciones`, {
            operacion_id: operacionId,
            motivo: form.elements.motivo.value.trim() || "Devolución de cliente",
            detalles,
          });
          UI.aviso(`Devolución registrada: ${UI.numero(detalles.reduce((s, x) => s + x.cantidad, 0))} uds. reintegradas al stock.`, "exito");
          refrescarTras(v.id);
          return true;
        } catch (err) {
          if (esDefinitivo(err)) operacionId = "web-dev-" + v.id + "-" + CCP.uuid();
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  // ---------- Nueva venta ----------
  function abrirNuevaVenta() {
    const bodegasActivas = [...estado.bodegas.values()].filter((b) => b.activa).map((b) => ({ valor: b.id, texto: b.nombre }));
    const productos = [...estado.productos.values()]
      .filter((p) => p.estado !== "inactivo")
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .map((p) => ({ valor: p.id, texto: `${p.codigo} · ${p.nombre} · ${UI.moneda(p.precio_venta)}` }));
    const bodega = bodegasActivas.length ? selector("bodega_id", bodegasActivas) : h("input", { type: "number", name: "bodega_id", min: "1", required: true });
    const lineas = h("div", { class: "flex flex-col gap-2.5" });
    const total = h("span", { class: "font-headline text-headline-md text-primary-deep tabular-nums" }, UI.moneda(0));

    function recalcular() {
      let suma = 0;
      lineas.querySelectorAll("[data-linea]").forEach((fila) => {
        suma += producto(Number(fila.querySelector("[name=producto]").value)).precio_venta * (Number(fila.querySelector("[name=cantidad]").value) || 0);
      });
      total.textContent = UI.moneda(suma);
    }

    let temporizador = null;
    function verificarStock() {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => {
        lineas.querySelectorAll("[data-linea]").forEach(async (fila) => {
          const ayuda = fila.querySelector("[data-stock]");
          const pid = fila.querySelector("[name=producto]").value;
          const cant = Number(fila.querySelector("[name=cantidad]").value) || 0;
          if (!pid || !bodega.value) return (ayuda.textContent = "");
          try {
            const r = await CCP.api.get(`/api/inventario/stock?producto_id=${pid}&bodega_id=${bodega.value}`);
            const disp = r.length ? r[0].cantidad - r[0].cantidad_reservada : 0;
            ayuda.textContent = `Disponible en la bodega: ${UI.numero(disp)} uds.` + (cant > disp ? " · no alcanza para confirmar" : "");
            ayuda.className = "font-body text-body-sm " + (cant > disp ? "text-error" : "text-mauve-muted");
          } catch (_) {
            ayuda.textContent = "";
          }
        });
      }, 250);
    }

    function agregarLinea() {
      const prod = productos.length ? selector("producto", productos) : h("input", { type: "number", name: "producto", min: "1", placeholder: "ID del producto", required: true });
      if (!prod.className) prod.className = UI.CLASE_CAMPO;
      prod.setAttribute("aria-label", "Producto");
      const cant = h("input", { type: "number", name: "cantidad", min: "1", step: "1", value: "1", required: true, "aria-label": "Cantidad", class: UI.CLASE_CAMPO + " w-24 text-right tabular-nums" });
      const fila = h(
        "div",
        { "data-linea": "", class: "flex flex-col gap-1" },
        h(
          "div",
          { class: "flex items-center gap-2" },
          h("div", { class: "flex-1 min-w-0" }, prod),
          cant,
          h(
            "button",
            {
              type: "button",
              class: "inline-flex items-center justify-center w-9 h-9 rounded-control border border-rose-border text-mauve-muted hover:text-plum-ink hover:bg-cotton-pink",
              "aria-label": "Quitar producto",
              onclick: () => {
                if (lineas.children.length > 1) fila.remove();
                recalcular();
              },
            },
            UI.icono("delete")
          )
        ),
        h("span", { "data-stock": "", class: "font-body text-body-sm text-mauve-muted" })
      );
      for (const el of [prod, cant]) {
        el.addEventListener("input", () => (recalcular(), verificarStock()));
        el.addEventListener("change", () => (recalcular(), verificarStock()));
      }
      lineas.append(fila);
      recalcular();
      verificarStock();
    }

    bodega.addEventListener("change", verificarStock);
    agregarLinea();

    UI.modal({
      titulo: "Nueva venta / pedido",
      subtitulo: "Se crea como pendiente. El stock se descuenta al confirmarla.",
      textoEnviar: "Crear pedido",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        campo("Bodega de despacho", bodega),
        h(
          "div",
          { class: "flex flex-col gap-2", "data-campo": "detalles" },
          h("span", { class: "font-label text-label-md text-mauve-muted" }, "Productos"),
          lineas,
          h("div", {}, boton("+ Agregar producto", { estilo: "miniContorno", onclick: agregarLinea })),
          h("span", { class: "font-body text-body-sm text-error hidden", "data-error": "" })
        ),
        h(
          "div",
          { class: "pt-3 border-t border-rose-border flex items-center justify-between" },
          h("span", { class: "font-headline text-title-md text-plum-ink" }, "Total estimado"),
          total
        ),
        h("p", { class: "font-body text-body-sm text-mauve-muted" }, "El precio final lo toma el servicio de Ventas del catálogo de Productos.")
      ),
      alEnviar: async (form) => {
        // Si el mismo producto aparece en dos líneas, se suman sus cantidades.
        const porProducto = new Map();
        lineas.querySelectorAll("[data-linea]").forEach((fila) => {
          const pid = Number(fila.querySelector("[name=producto]").value);
          const cant = Number(fila.querySelector("[name=cantidad]").value) || 0;
          if (pid && cant > 0) porProducto.set(pid, (porProducto.get(pid) || 0) + cant);
        });
        if (!porProducto.size) {
          UI.aviso("Agrega al menos un producto con cantidad mayor que cero.", "aviso");
          return false;
        }
        try {
          const venta = await CCP.api.post("/api/ventas", {
            bodega_id: Number(bodega.value),
            detalles: [...porProducto].map(([producto_id, cantidad]) => ({ producto_id, cantidad })),
          });
          UI.aviso(`${codigoVenta(venta.id)} creada como pendiente por ${UI.moneda(venta.total)}. Confírmala para descontar el stock.`, "exito");
          estado.filtroEstado = "";
          estado.pagina = 0;
          pintarFiltros();
          refrescarTras(venta.id);
          return true;
        } catch (err) {
          UI.marcarErrores(form, err.campos);
          UI.avisoError(err);
          return false;
        }
      },
    });
  }

  // ---------- Buscador ----------
  // "VTA-0042" o "42" busca esa venta en el servidor; cualquier otro texto filtra la página actual.
  let esperaBusqueda = null;
  function alBuscar() {
    clearTimeout(esperaBusqueda);
    esperaBusqueda = setTimeout(async () => {
      const t = $("buscador").value.trim();
      const m = t.match(/^(?:vta-?)?0*(\d+)$/i);
      estado.busquedaDirecta = null;
      if (m) {
        try {
          estado.busquedaDirecta = await CCP.api.get(`/api/ventas/${m[1]}`);
        } catch (err) {
          if (err.status !== 404) UI.avisoError(err);
        }
      }
      pintarLista();
    }, 300);
  }

  // ---------- Inicio ----------
  async function iniciar() {
    $("pie-gateway").textContent = CCP.gatewayUrl().replace(/^https?:\/\//, "");
    try {
      estado.yo = await UI.prepararShell(iniciar, "ventas:leer");
      if (!estado.yo) return;
      pintarAcciones();
      pintarFiltros();
      await Promise.all([cargarCatalogos(), cargarVentas()]);
      pintarLista();
      pintarDetalle();
    } catch (err) {
      UI.avisoError(err);
    }
  }

  for (const id of ["date-from", "date-to"]) {
    $(id).addEventListener("change", () => {
      estado.pagina = 0;
      recargarLista();
    });
  }
  $("buscador").addEventListener("input", alBuscar);
  iniciar();
})();
