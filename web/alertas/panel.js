/*
 * Panel principal de Alertas y Analítica (RF14), sobre la plantilla panel_principal_cotton_cloud_paper.
 *   - Indicadores: GET /api/alertas/panel (por defecto, el mes en curso).
 *   - Alertas de reabastecimiento: las abiertas (pendiente y en_gestion, como "alertas_abiertas" del panel),
 *     con GET /api/alertas/?estado=pendiente y ?estado=en_gestion; "Generar orden" lleva a Compras.
 *   - Clasificación ABC: GET /api/alertas/analitica/clasificacion-abc + GET /api/alertas/reportes/ventas
 *     del mismo mes, para mostrar la participación de cada clase en los ingresos.
 *   - Rotación: conteos alta/media/baja del panel.
 *   - Temporada vigente: GET /api/alertas/temporadas.
 */
(function () {
  "use strict";
  const { h, icono, insignia } = UI;
  const { $ } = AB;

  const ALERTAS_EN_PANEL = 6;
  const estado = { alertas: [], totalAlertas: 0 };

  // ---------- Indicadores ----------
  function pintarIndicadores(p) {
    const caja = $("indicadores");
    caja.removeAttribute("aria-busy");
    const detalle = (t, clases) => h("span", { class: clases || "font-body text-body-sm text-mauve-muted tabular-nums" }, t);
    caja.replaceChildren(
      AB.indicador(
        "Productos con stock",
        "inventory_2",
        UI.numero(p.existencias.productos_con_stock),
        detalle(`${UI.numero(p.existencias.total_unidades)} uds.`)
      ),
      AB.indicador(
        "Stock bajo / Alertas",
        "sell",
        UI.numero(p.productos_bajo_stock),
        detalle(`${UI.numero(p.productos_agotados)} ${p.productos_agotados === 1 ? "agotado" : "agotados"}`, "font-label text-label-sm px-2.5 py-0.5 rounded-full bg-rose-coral-bg text-primary-deep shrink-0 tabular-nums"),
        "bg-rose-coral-bg"
      ),
      AB.indicador("Ventas del período", "payments", UI.moneda(p.ventas.ingresos), detalle(`${UI.numero(p.ventas.unidades_vendidas)} uds. vendidas`)),
      AB.indicador("Valor del inventario", "account_balance_wallet", UI.moneda(p.valor_inventario), detalle(`${UI.numero(p.alertas_abiertas)} alertas abiertas`))
    );
    $("actualizado").textContent = `Período ${AB.dia(p.desde)} – ${AB.dia(p.hasta)} · Actualizado ${UI.fecha(p.fecha_generacion)}`;
  }

  function errorIndicadores(err) {
    const caja = $("indicadores");
    caja.removeAttribute("aria-busy");
    caja.replaceChildren(h("p", { class: "font-body text-body-md text-error sm:col-span-2 lg:col-span-4" }, "No se pudieron calcular los indicadores: " + err.message));
    $("actualizado").textContent = "Sin datos";
  }

  // ---------- Alertas de reabastecimiento ----------
  const ICONO_TIPO = { agotado: "remove_shopping_cart", stock_bajo: "trending_down", sin_movimiento: "hourglass_empty" };

  function pintarAlertas() {
    const caja = $("lista-alertas");
    const buscado = $("buscador").value.trim().toLowerCase();
    const lista = estado.alertas.filter((a) => AB.coincide(a.producto_id, buscado));
    $("total-alertas").textContent = `${UI.numero(estado.totalAlertas)} ${estado.totalAlertas === 1 ? "abierta" : "abiertas"}`;
    caja.replaceChildren();
    if (!lista.length) {
      caja.append(
        h("p", { class: "py-6 text-center font-body text-body-md text-mauve-muted" }, buscado ? "Ninguna alerta coincide con la búsqueda." : "No hay alertas abiertas.")
      );
      return;
    }
    for (const a of lista) {
      const p = AB.producto(a.producto_id);
      const mult = Number(a.multiplicador_aplicado || 1);
      caja.append(
        h(
          "div",
          { class: "py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3" },
          h(
            "div",
            { class: "flex items-center gap-3 min-w-0" },
            h(
              "span",
              { class: "w-10 h-10 rounded-control bg-cotton-pink-soft border border-rose-border text-rose-primary inline-flex items-center justify-center shrink-0" },
              icono(ICONO_TIPO[a.tipo] || "warning", "text-[20px]")
            ),
            h(
              "div",
              { class: "flex flex-col gap-0.5 min-w-0" },
              h(
                "div",
                { class: "flex flex-wrap items-center gap-2" },
                h("span", { class: "font-body text-title-md text-plum-ink" }, p.nombre),
                AB.etiqueta(AB.TIPOS_ALERTA, a.tipo),
                a.estado === "en_gestion" ? AB.etiqueta(AB.ESTADOS_ALERTA, a.estado) : null,
                mult > 1
                  ? h(
                      "span",
                      { class: "inline-flex items-center px-2 py-0.5 rounded-control bg-rose-action text-light-on-primary tabular-nums" },
                      h("span", { class: "font-label text-label-sm" }, "Temporada " + AB.multiplicador(mult))
                    )
                  : null
              ),
              h(
                "span",
                { class: "font-body text-body-sm text-mauve-muted tabular-nums" },
                "Stock actual: ",
                h("strong", { class: "text-primary-deep" }, `${UI.numero(a.stock_actual)} uds.`),
                ` · Umbral: ${UI.numero(a.umbral_aplicado)} uds. · ${UI.fecha(a.fecha_generacion, false)}`
              )
            )
          ),
          a.tipo === "sin_movimiento" ? null : AB.enlaceGenerarOrden()
        )
      );
    }
  }

  // El filtro estado del servicio acepta un solo valor: se piden las pendientes y las en gestión.
  async function cargarAlertasAbiertas() {
    const [pendientes, enGestion] = await Promise.all(
      ["pendiente", "en_gestion"].map((e) => AlertasApi.get(`/api/alertas/?estado=${e}&limite=${ALERTAS_EN_PANEL}`))
    );
    estado.alertas = [...pendientes.items, ...enGestion.items]
      .sort((a, b) => String(b.fecha_generacion).localeCompare(String(a.fecha_generacion)) || b.id - a.id)
      .slice(0, ALERTAS_EN_PANEL);
    estado.totalAlertas = pendientes.total + enGestion.total;
  }

  // ---------- Clasificación ABC ----------
  const COLOR_BARRA = { A: "bg-rose-action", B: "bg-rose-primary", C: "bg-rose-border" };

  async function cargarABC() {
    const clasificacion = await AlertasApi.get("/api/alertas/analitica/clasificacion-abc");
    if (!clasificacion.length) {
      $("barras-abc").replaceChildren(h("p", { class: "font-body text-body-md text-mauve-muted" }, "Aún no hay productos con stock ni ventas para clasificar."));
      return;
    }
    // La clasificación usa los ingresos del mes en curso (UTC) del servicio; se piden las ventas del mismo período.
    const periodo = clasificacion[0].periodo_calculo; // "AAAA-MM"
    const hastaUTC = new Date().toISOString().slice(0, 10);
    const hasta = hastaUTC.startsWith(periodo) ? hastaUTC : AB.hoyISO();
    let ingresos = new Map();
    let totalIngresos = 0;
    try {
      const ventas = await AlertasApi.get(`/api/alertas/reportes/ventas?desde=${periodo}-01&hasta=${hasta}`);
      ingresos = new Map(ventas.items.map((v) => [v.producto_id, Number(v.ingresos)]));
      totalIngresos = Number(ventas.total_ingresos);
    } catch (err) {
      UI.aviso("No se pudo calcular la participación en ingresos: " + err.message, "aviso", err.requestId);
    }

    const clases = { A: { productos: 0, ingresos: 0 }, B: { productos: 0, ingresos: 0 }, C: { productos: 0, ingresos: 0 } };
    for (const c of clasificacion) {
      const cl = clases[c.categoria];
      if (!cl) continue;
      cl.productos += 1;
      cl.ingresos += ingresos.get(c.producto_id) || 0;
    }
    const porcentaje = (v) => (totalIngresos > 0 ? (v * 100) / totalIngresos : 0);

    $("sub-abc").textContent = `Participación en los ingresos de ${AB.dia(periodo + "-01").slice(3)} y velocidad de salida`;
    $("barras-abc").replaceChildren(
      ...["A", "B", "C"].map((clave) => {
        const pct = porcentaje(clases[clave].ingresos);
        return h(
          "div",
          { class: "flex flex-col gap-1.5" },
          h(
            "div",
            { class: "flex items-center justify-between gap-2" },
            h("span", { class: "font-label text-label-md text-plum-ink" }, `${AB.CLASES_ABC[clave].texto} · ${UI.numero(clases[clave].productos)} productos`),
            h(
              "span",
              { class: "font-label text-label-md tabular-nums " + (clave === "A" ? "text-primary-deep" : "text-mauve-muted") },
              totalIngresos > 0 ? `${AB.decimal(pct, 1)}% de ingresos` : "Sin ventas"
            )
          ),
          h(
            "div",
            {
              class: "w-full h-3 rounded-full bg-cotton-pink-soft overflow-hidden",
              role: "meter",
              "aria-valuemin": "0",
              "aria-valuemax": "100",
              "aria-valuenow": String(Math.round(pct)),
              "aria-label": `${AB.CLASES_ABC[clave].texto}: ${AB.decimal(pct, 1)}% de los ingresos`,
            },
            h("div", { class: "h-full rounded-full " + COLOR_BARRA[clave], style: `width: ${Math.min(100, pct).toFixed(1)}%` })
          )
        );
      })
    );

    const filas = ["A", "B", "C"].map((clave) =>
      h(
        "tr",
        { class: "hover:bg-cotton-pink-soft transition-colors duration-state-change" },
        h("td", { class: "px-4 py-2.5" }, h("span", { class: "font-body text-body-sm text-plum-ink" }, `${AB.CLASES_ABC[clave].texto} (${AB.CLASES_ABC[clave].detalle})`)),
        h("td", { class: "px-4 py-2.5 text-right" }, h("span", { class: "font-body text-body-sm text-plum-ink tabular-nums" }, UI.numero(clases[clave].productos))),
        h("td", { class: "px-4 py-2.5 text-right" }, h("span", { class: "font-body text-body-sm text-plum-ink tabular-nums" }, UI.moneda(clases[clave].ingresos)))
      )
    );
    $("tabla-abc").replaceChildren(
      h(
        "div",
        { class: "border border-rose-border rounded-control overflow-hidden" },
        h(
          "table",
          { class: "w-full text-left border-collapse" },
          h(
            "thead",
            { class: "bg-cotton-pink-soft border-b border-rose-border" },
            h(
              "tr",
              {},
              h("th", { scope: "col", class: "px-4 py-2.5" }, h("span", { class: "font-label text-label-md text-mauve-muted" }, "Clase")),
              h("th", { scope: "col", class: "px-4 py-2.5 text-right" }, h("span", { class: "font-label text-label-md text-mauve-muted" }, "Productos")),
              h("th", { scope: "col", class: "px-4 py-2.5 text-right" }, h("span", { class: "font-label text-label-md text-mauve-muted" }, "Ingresos"))
            )
          ),
          h("tbody", { class: "divide-y divide-rose-border" }, filas)
        )
      )
    );
  }

  function pintarRotacion(rotacion) {
    $("rotacion-panel").replaceChildren(
      h("span", { class: "font-label text-label-md text-mauve-muted" }, "Rotación del período (productos por nivel)"),
      h(
        "div",
        { class: "flex flex-wrap gap-2" },
        ...["alta", "media", "baja"].map((nivel) =>
          h(
            "a",
            {
              href: "analitica.html#rotacion",
              class: "inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-cotton-pink-soft border border-rose-border hover:bg-cotton-pink transition-colors duration-state-change",
            },
            insignia(AB.NIVELES[nivel].texto, AB.NIVELES[nivel].tono),
            h("span", { class: "font-label text-label-md text-plum-ink tabular-nums" }, UI.numero(rotacion[nivel] || 0))
          )
        )
      )
    );
  }

  // ---------- Temporada vigente ----------
  async function pintarTemporada() {
    const temporadas = await AlertasApi.get("/api/alertas/temporadas");
    const hoy = AB.hoyISO();
    const vigentes = temporadas.filter((t) => t.fecha_inicio <= hoy && t.fecha_fin >= hoy);
    const chip = $("temporada-vigente");
    if (!vigentes.length) {
      chip.classList.add("hidden");
      return;
    }
    const mayor = vigentes.reduce((m, t) => (Number(t.multiplicador) > Number(m.multiplicador) ? t : m));
    chip.textContent = `Temporada vigente: ${mayor.nombre} (${AB.multiplicador(mayor.multiplicador)}, hasta ${AB.dia(mayor.fecha_fin)})`;
    chip.classList.remove("hidden");
  }

  // ---------- Carga ----------
  async function cargar() {
    const [panel, alertas] = await Promise.allSettled([
      AlertasApi.get("/api/alertas/panel"),
      cargarAlertasAbiertas(),
      AB.cargarProductos(),
      pintarTemporada().catch(() => {}),
    ]);

    if (panel.status === "fulfilled") {
      pintarIndicadores(panel.value);
      pintarRotacion(panel.value.rotacion);
    } else {
      errorIndicadores(panel.reason);
      UI.avisoError(panel.reason);
    }

    if (alertas.status === "fulfilled") {
      pintarAlertas();
    } else {
      $("total-alertas").textContent = "—";
      $("lista-alertas").replaceChildren(h("p", { class: "py-6 text-center font-body text-body-md text-error" }, "No se pudieron cargar las alertas: " + alertas.reason.message));
    }

    try {
      await cargarABC();
    } catch (err) {
      $("barras-abc").replaceChildren(h("p", { class: "font-body text-body-md text-error" }, "No se pudo calcular la clasificación ABC: " + err.message));
    }
  }

  function pintarAcciones() {
    const boton = AB.botonEvaluar(cargar);
    $("acciones").replaceChildren(...(boton ? [boton] : []));
  }

  $("buscador").addEventListener("input", pintarAlertas);
  AB.iniciar(async () => {
    pintarAcciones();
    await cargar();
  });
})();
