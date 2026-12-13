/*
 * Reportes (RF11). Endpoints de docs/api/alertas-analitica.md, sección Reportes:
 *   - existencias  GET /api/alertas/reportes/existencias
 *   - valorizacion GET /api/alertas/reportes/valorizacion
 *   - ventas       GET /api/alertas/reportes/ventas?desde&hasta
 *   - compras      GET /api/alertas/reportes/compras?desde&hasta
 *   - rotacion     GET /api/alertas/reportes/rotacion?desde&hasta&orden&limite
 *   - bajo-stock   GET /api/alertas/reportes/bajo-stock
 * Solo ventas, compras y rotación usan el filtro de fechas. Si Productos no responde, algunos
 * reportes llegan sin código ni nombre y con "advertencia": se muestra como aviso.
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const PESTANAS = [
    { clave: "existencias", texto: "Existencias" },
    { clave: "valorizacion", texto: "Valorización" },
    { clave: "ventas", texto: "Ventas" },
    { clave: "compras", texto: "Compras" },
    { clave: "rotacion", texto: "Rotación" },
    { clave: "bajo-stock", texto: "Bajo stock" },
  ];
  const CON_FECHAS = new Set(["ventas", "compras", "rotacion"]);
  const datos = {}; // clave → respuesta (o Error)
  const rotacion = { orden: "mayor", limite: "10" };
  let activa = () => "existencias";

  const claseControl = "rounded-control border border-rose-border bg-surface-card px-3 py-1.5 text-body-sm text-plum-ink focus:border-rose-primary focus:ring-2 focus:ring-cotton-pink focus:outline-none";

  // ---------- Resumen (tarjetas pequeñas) ----------
  function dato(titulo, valor) {
    return h(
      "div",
      { class: "flex flex-col gap-0.5 px-4 py-3 rounded-control bg-cotton-pink-soft border border-rose-border min-w-[150px]" },
      h("span", { class: "font-label text-label-sm text-mauve-muted" }, titulo),
      h("span", { class: "font-headline text-title-lg text-plum-ink tabular-nums" }, valor)
    );
  }

  const estadoOrden = (e) => String(e || "—").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

  // ---------- Definición de cada reporte ----------
  const REPORTES = {
    existencias: {
      ruta: () => "/api/alertas/reportes/existencias",
      resumen: (r) => [dato("Productos", UI.numero(r.total_productos)), dato("Unidades", UI.numero(r.total_unidades)), dato("Generado", UI.fecha(r.fecha_generacion))],
      columnas: [["Producto"], ["Stock total", "der"], ["Por bodega"]],
      fila: (i) => [
        AB.celdaProducto(i.producto_id, i),
        AB.celdaNumero(`${UI.numero(i.stock_total)} uds.`, true),
        AB.celda(
          h("div", { class: "flex flex-wrap gap-1.5" }, ...(i.bodegas || []).map((b) => UI.insignia(`${AB.nombreBodega(b.bodega_id)}: ${UI.numero(b.cantidad)}`, "neutro"))),
          ""
        ),
      ],
      vacio: "No hay existencias registradas.",
    },
    valorizacion: {
      ruta: () => "/api/alertas/reportes/valorizacion",
      resumen: (r) => [dato("Valor total", UI.moneda(r.valor_total)), dato("Criterio", r.criterio === "precio_venta" ? "Precio de venta" : r.criterio), dato("Generado", UI.fecha(r.fecha_generacion))],
      columnas: [["Producto"], ["Stock", "der"], ["Precio de venta", "der"], ["Valor", "der"]],
      fila: (i) => [
        AB.celdaProducto(i.producto_id, i),
        AB.celdaNumero(UI.numero(i.stock_total)),
        AB.celdaNumero(i.precio_venta === null ? "Sin precio" : UI.moneda(i.precio_venta)),
        AB.celdaNumero(i.valor === null ? "—" : UI.moneda(i.valor), true),
      ],
      vacio: "No hay productos con stock.",
    },
    ventas: {
      ruta: (desde, hasta) => `/api/alertas/reportes/ventas?desde=${desde}&hasta=${hasta}`,
      resumen: (r) => [dato("Período", `${AB.dia(r.desde)} – ${AB.dia(r.hasta)}`), dato("Unidades vendidas", UI.numero(r.total_unidades)), dato("Ingresos", UI.moneda(r.total_ingresos))],
      columnas: [["Producto"], ["Unidades vendidas", "der"], ["Ingresos", "der"]],
      fila: (i) => [AB.celdaProducto(i.producto_id, i), AB.celdaNumero(UI.numero(i.unidades_vendidas)), AB.celdaNumero(UI.moneda(i.ingresos), true)],
      vacio: "No hay ventas confirmadas en este período.",
    },
    compras: {
      ruta: (desde, hasta) => `/api/alertas/reportes/compras?desde=${desde}&hasta=${hasta}`,
      resumen: (r) => [
        dato("Período", `${AB.dia(r.desde)} – ${AB.dia(r.hasta)}`),
        dato("Órdenes", UI.numero(r.numero_ordenes)),
        dato("Total comprado", UI.moneda(r.total_comprado)),
        ...Object.entries(r.por_estado || {}).map(([e, v]) => dato(estadoOrden(e), `${UI.numero(v.ordenes)} · ${UI.moneda(v.total)}`)),
      ],
      columnas: [["Orden"], ["Proveedor"], ["Fecha de creación"], ["Estado"], ["Total", "der"]],
      fila: (i) => [
        AB.celda(AB.texto(`OC-${i.id}`, "font-mono text-mono-sm text-plum-ink")),
        AB.celda(AB.texto(AB.nombreProveedor(i.proveedor_id), "font-body text-body-sm text-plum-ink")),
        AB.celda(AB.texto(UI.fecha(i.fecha_creacion))),
        AB.celda(UI.insignia(estadoOrden(i.estado), i.estado === "cancelada" ? "error" : String(i.estado).startsWith("recibida") ? "exito" : "aviso")),
        AB.celdaNumero(UI.moneda(i.total), true),
      ],
      sinBusqueda: true,
      extra(r) {
        if (!(r.por_proveedor || []).length) return null;
        return h(
          "div",
          { class: "border-t border-rose-border" },
          h("h3", { class: "px-5 pt-4 pb-2 font-headline text-title-md text-plum-ink" }, "Resumen por proveedor (sin órdenes canceladas)"),
          AB.tabla(
            [["Proveedor"], ["Órdenes", "der"], ["Total", "der"]],
            r.por_proveedor.map((p) =>
              AB.fila(AB.celda(AB.texto(AB.nombreProveedor(p.proveedor_id), "font-body text-body-sm text-plum-ink")), AB.celdaNumero(UI.numero(p.ordenes)), AB.celdaNumero(UI.moneda(p.total), true))
            )
          )
        );
      },
      vacio: "No hay órdenes de compra en este período.",
    },
    rotacion: {
      parametros() {
        const orden = UI.selector("orden", [{ valor: "mayor", texto: "Mayor rotación" }, { valor: "menor", texto: "Menor rotación" }], rotacion.orden);
        orden.className = claseControl;
        orden.id = "param-orden";
        orden.addEventListener("change", () => (rotacion.orden = orden.value));
        const limite = h("input", { id: "param-limite", name: "limite", type: "number", min: "1", max: "100", step: "1", value: rotacion.limite, class: claseControl + " w-24" });
        limite.addEventListener("input", () => (rotacion.limite = limite.value));
        return [
          h("div", { class: "flex flex-col gap-1.5" }, h("label", { for: "param-orden", class: "font-label text-label-md text-mauve-muted" }, "Orden"), orden),
          h("div", { class: "flex flex-col gap-1.5" }, h("label", { for: "param-limite", class: "font-label text-label-md text-mauve-muted" }, "Cantidad"), limite),
        ];
      },
      ruta(desde, hasta) {
        const limite = Number(rotacion.limite);
        if (!Number.isInteger(limite) || limite < 1 || limite > 100) throw new Error("La cantidad debe estar entre 1 y 100.");
        return `/api/alertas/reportes/rotacion?desde=${desde}&hasta=${hasta}&orden=${rotacion.orden}&limite=${limite}`;
      },
      resumen: (r) => [dato("Período", `${AB.dia(r.desde)} – ${AB.dia(r.hasta)}`), dato("Orden", r.orden === "menor" ? "Menor rotación" : "Mayor rotación")],
      columnas: [["#", "der"], ["Producto"], ["Unidades vendidas", "der"], ["Índice de rotación", "der"], ["Nivel"]],
      fila: (i, n) => [
        AB.celdaNumero(String(n + 1)),
        AB.celdaProducto(i.producto_id, i),
        AB.celdaNumero(UI.numero(i.unidades_vendidas)),
        AB.celdaNumero(AB.decimal(i.indice_rotacion), true),
        AB.celda(AB.etiqueta(AB.NIVELES, i.nivel)),
      ],
      vacio: "No hay productos con ventas ni stock en este período.",
    },
    "bajo-stock": {
      ruta: () => "/api/alertas/reportes/bajo-stock",
      resumen: (r) => [dato("Productos", UI.numero(r.total)), dato("Multiplicador aplicado", AB.multiplicador(r.multiplicador_aplicado)), dato("Generado", UI.fecha(r.fecha_generacion))],
      columnas: [["Producto"], ["Bodega"], ["Stock actual", "der"], ["Umbral aplicado", "der"], ["Tipo"], ["Orden", "der"]],
      fila: (i) => [
        AB.celdaProducto(i.producto_id, i),
        AB.celda(AB.texto(AB.nombreBodega(i.bodega_id))),
        AB.celdaNumero(`${UI.numero(i.stock_actual)} uds.`, true),
        AB.celdaNumero(`${UI.numero(i.umbral_aplicado)} uds.`),
        AB.celda(AB.etiqueta(AB.TIPOS_ALERTA, i.tipo)),
        AB.celda(AB.enlaceGenerarOrden(), "text-right whitespace-nowrap"),
      ],
      vacio: "Ningún producto está en o bajo su umbral.",
    },
  };

  // ---------- Pintado ----------
  function pintarFiltro() {
    const clave = activa();
    const usaFechas = CON_FECHAS.has(clave);
    $("desde").disabled = !usaFechas;
    $("hasta").disabled = !usaFechas;
    $("desde").parentElement.classList.toggle("opacity-50", !usaFechas);
    $("hasta").parentElement.classList.toggle("opacity-50", !usaFechas);
    $("nota-fechas").classList.toggle("hidden", usaFechas);
    const vista = REPORTES[clave];
    $("parametros").replaceChildren(...(vista.parametros ? vista.parametros() : []));
  }

  function pintarContenido() {
    const clave = activa();
    const vista = REPORTES[clave];
    const r = datos[clave];
    if (r === undefined) {
      $("resumen").replaceChildren();
      $("contenido").replaceChildren(AB.mensaje("Generando reporte…"));
      $("pie").replaceChildren();
      return;
    }
    if (r instanceof Error) {
      $("resumen").replaceChildren();
      $("contenido").replaceChildren(AB.mensaje("No se pudo generar el reporte: " + r.message, "error"));
      $("pie").replaceChildren();
      return;
    }
    const buscado = $("buscador").value.trim().toLowerCase();
    const items = r.items || [];
    const filas = vista.sinBusqueda ? items : items.filter((i) => AB.coincide(i.producto_id, buscado, i));
    $("resumen").replaceChildren(...vista.resumen(r));
    $("contenido").replaceChildren(
      ...[
        r.advertencia ? AB.franjaAviso(r.advertencia) : null,
        AB.tabla(vista.columnas, filas.map((i, n) => AB.fila(...vista.fila(i, n))), buscado && !vista.sinBusqueda ? "Ningún producto coincide con la búsqueda." : vista.vacio),
        vista.extra ? vista.extra(r) : null,
      ].filter(Boolean)
    );
    $("pie").replaceChildren(
      AB.texto(`Mostrando ${UI.numero(filas.length)} de ${UI.numero(items.length)} filas` + (r.fecha_generacion ? ` · Generado ${UI.fecha(r.fecha_generacion)}` : "")),
      h("span")
    );
  }

  async function generar() {
    const clave = activa();
    const vista = REPORTES[clave];
    const desde = $("desde").value;
    const hasta = $("hasta").value;
    let ruta;
    try {
      if (CON_FECHAS.has(clave)) {
        if (!desde || !hasta) throw new Error("Elige las fechas desde y hasta.");
        if (hasta < desde) throw new Error("La fecha hasta no puede ser anterior a desde.");
      }
      ruta = vista.ruta(desde, AB.hastaParaConsulta(hasta));
    } catch (err) {
      UI.aviso(err.message, "aviso");
      return;
    }
    // Contador de consultas en curso: el botón se desactiva mientras haya alguna, pero cambiar de
    // pestaña siempre dispara su propia consulta (UI.ocupado la ignoraría con el botón desactivado).
    const btn = $("btn-generar");
    enCurso += 1;
    btn.disabled = true;
    delete datos[clave];
    pintarContenido();
    try {
      datos[clave] = await AlertasApi.get(ruta);
    } catch (err) {
      datos[clave] = err;
      UI.avisoError(err);
    } finally {
      enCurso -= 1;
      btn.disabled = enCurso > 0;
    }
    if (activa() === clave) pintarContenido();
  }
  let enCurso = 0;

  function alCambiarPestana(clave) {
    pintarFiltro();
    pintarContenido();
    if (datos[clave] === undefined) generar();
  }

  $("desde").value = AB.inicioMesISO();
  $("hasta").value = AB.hoyISO();
  $("filtro-fechas").addEventListener("submit", (e) => {
    e.preventDefault();
    generar();
  });
  $("buscador").addEventListener("input", pintarContenido);

  AB.iniciar(async () => {
    activa = AB.pestanas($("pestanas"), PESTANAS, alCambiarPestana);
    pintarFiltro();
    await Promise.all([AB.cargarProductos(), AB.cargarBodegas(), AB.cargarProveedores(), generar()]);
    pintarContenido(); // repinta con nombres de bodegas, productos y proveedores
  });
})();
