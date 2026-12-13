/*
 * Alertas de stock.
 *   - Listado paginado con filtros: GET /api/alertas/?estado&tipo&pagina&limite → {total, items}.
 *   - Cambio de estado: PATCH /api/alertas/{id}/estado {estado} (permiso alertas:escribir).
 *   - Evaluar stock: POST /api/alertas/evaluar (permiso alertas:escribir).
 * El estado inicial del filtro puede venir en la URL (?estado=pendiente), como lo enlaza la campana.
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const LIMITE = 20;
  const FILTROS_ESTADO = [["", "Todas"], ...Object.entries(AB.ESTADOS_ALERTA).map(([v, e]) => [v, e.texto])];
  const inicial = new URLSearchParams(location.search).get("estado");
  const estado = {
    yo: null,
    estado: AB.ESTADOS_ALERTA[inicial] ? inicial : "",
    pagina: 1,
    total: 0,
    items: [],
  };

  // ---------- Filtros ----------
  function pintarFiltros() {
    $("filtro-estado").replaceChildren(
      ...FILTROS_ESTADO.map(([valor, texto]) =>
        AB.pildora(texto, estado.estado === valor, () => {
          if (estado.estado === valor) return;
          estado.estado = valor;
          estado.pagina = 1;
          const url = new URL(location.href);
          if (valor) url.searchParams.set("estado", valor);
          else url.searchParams.delete("estado");
          history.replaceState(null, "", url);
          pintarFiltros();
          cargar();
        })
      )
    );
  }

  // ---------- Datos ----------
  async function cargar() {
    const q = new URLSearchParams({ pagina: String(estado.pagina), limite: String(LIMITE) });
    if (estado.estado) q.set("estado", estado.estado);
    const tipo = $("filtro-tipo").value;
    if (tipo) q.set("tipo", tipo);
    try {
      const r = await AlertasApi.get("/api/alertas/?" + q.toString());
      estado.total = r.total;
      estado.items = r.items;
      // Si la página quedó vacía (p. ej., tras cambiar estados), se vuelve a la última con datos.
      if (!r.items.length && estado.pagina > 1) {
        estado.pagina = Math.max(1, Math.ceil(r.total / LIMITE));
        return cargar();
      }
      pintar();
      return true;
    } catch (err) {
      $("tabla").replaceChildren(AB.mensaje("No se pudieron cargar las alertas: " + err.message, "error"));
      $("pie").replaceChildren();
      UI.avisoError(err);
      return false;
    }
  }

  // ---------- Cambio de estado ----------
  async function cambiarEstado(alerta, nuevo, control) {
    control.disabled = true;
    try {
      const actualizada = await AlertasApi.patch(`/api/alertas/${alerta.id}/estado`, { estado: nuevo });
      UI.aviso(`Alerta #${alerta.id} (${AB.producto(alerta.producto_id).nombre}): ${AB.textoDe(AB.ESTADOS_ALERTA, actualizada.estado)}.`, "exito");
      AB.pintarCampana();
      if (estado.estado && actualizada.estado !== estado.estado) {
        await cargar(); // ya no cumple el filtro: sale de la lista
      } else {
        Object.assign(alerta, actualizada);
        pintar();
      }
    } catch (err) {
      control.value = alerta.estado;
      control.disabled = false;
      UI.avisoError(err);
    }
  }

  // ---------- Tabla ----------
  function usuario(id) {
    if (id === null || id === undefined) return "—";
    return estado.yo && id === estado.yo.id ? "Tú" : `Usuario #${id}`;
  }

  function celdaEstado(a) {
    if (!AB.puedeEscribir()) return AB.celda(AB.etiqueta(AB.ESTADOS_ALERTA, a.estado));
    const control = UI.selector(
      "estado",
      Object.entries(AB.ESTADOS_ALERTA).map(([valor, e]) => ({ valor, texto: e.texto })),
      a.estado
    );
    control.className = "rounded-control border border-rose-border bg-surface-card pl-2.5 pr-8 py-1 text-body-sm text-plum-ink focus:border-rose-primary focus:ring-2 focus:ring-cotton-pink focus:outline-none";
    control.setAttribute("aria-label", `Estado de la alerta #${a.id}`);
    control.addEventListener("change", () => cambiarEstado(a, control.value, control));
    return AB.celda(control);
  }

  function pintar() {
    const buscado = $("buscador").value.trim().toLowerCase();
    const lista = estado.items.filter((a) => AB.coincide(a.producto_id, buscado));
    const filas = lista.map((a) =>
      AB.fila(
        AB.celda(AB.texto(`#${a.id}`, "font-mono text-mono-sm text-mauve-muted")),
        AB.celdaProducto(a.producto_id),
        AB.celda(AB.etiqueta(AB.TIPOS_ALERTA, a.tipo)),
        AB.celdaNumero(UI.numero(a.stock_actual), true),
        AB.celda(
          h(
            "div",
            { class: "flex flex-col items-end gap-0.5" },
            AB.texto(UI.numero(a.umbral_aplicado), "font-body text-body-sm text-plum-ink tabular-nums"),
            Number(a.multiplicador_aplicado) > 1 ? AB.texto("Temporada " + AB.multiplicador(a.multiplicador_aplicado), "font-label text-label-sm text-primary-deep") : null
          ),
          "text-right whitespace-nowrap"
        ),
        AB.celda(AB.texto(UI.fecha(a.fecha_generacion))),
        celdaEstado(a),
        AB.celda(
          h(
            "div",
            { class: "flex flex-col gap-0.5" },
            AB.texto(usuario(a.usuario_atencion_id), "font-body text-body-sm text-plum-ink"),
            a.fecha_atencion ? AB.texto(UI.fecha(a.fecha_atencion)) : null
          )
        ),
        AB.celda(a.tipo === "sin_movimiento" || ["atendida", "descartada"].includes(a.estado) ? AB.texto("—") : AB.enlaceGenerarOrden(), "text-right whitespace-nowrap")
      )
    );
    $("tabla").replaceChildren(
      AB.tabla(
        [["#"], ["Producto"], ["Tipo"], ["Stock", "der"], ["Umbral aplicado", "der"], ["Generada"], ["Estado"], ["Atención"], ["Orden", "der"]],
        filas,
        buscado ? "Ninguna alerta de esta página coincide con la búsqueda." : "No hay alertas con estos filtros."
      )
    );
    const filtro = [estado.estado && AB.textoDe(AB.ESTADOS_ALERTA, estado.estado), $("filtro-tipo").value && AB.textoDe(AB.TIPOS_ALERTA, $("filtro-tipo").value)]
      .filter(Boolean)
      .join(" · ");
    $("subtitulo").textContent = (filtro ? `Filtro: ${filtro} · ` : "") + "De la más reciente a la más antigua";
    pintarPie();
  }

  function pintarPie() {
    const paginas = Math.max(1, Math.ceil(estado.total / LIMITE));
    const desde = estado.total ? (estado.pagina - 1) * LIMITE + 1 : 0;
    const hasta = Math.min(estado.total, estado.pagina * LIMITE);
    const anterior = UI.boton("Anterior", { estilo: "miniContorno", icono: "chevron_left", onclick: () => irA(estado.pagina - 1) });
    const siguiente = UI.boton("Siguiente", { estilo: "miniContorno", icono: "chevron_right", onclick: () => irA(estado.pagina + 1) });
    anterior.disabled = estado.pagina <= 1;
    siguiente.disabled = estado.pagina >= paginas;
    $("pie").replaceChildren(
      AB.texto(`Mostrando ${UI.numero(desde)}–${UI.numero(hasta)} de ${UI.numero(estado.total)} alertas · Página ${estado.pagina} de ${paginas}`),
      h("div", { class: "flex items-center gap-2" }, anterior, siguiente)
    );
  }

  function irA(pagina) {
    estado.pagina = pagina;
    cargar();
  }

  // ---------- Inicio ----------
  $("filtro-tipo").addEventListener("change", () => {
    estado.pagina = 1;
    cargar();
  });
  $("buscador").addEventListener("input", pintar);
  pintarFiltros();

  AB.iniciar(async (yo) => {
    estado.yo = yo;
    const evaluar = AB.botonEvaluar(async () => {
      estado.pagina = 1;
      await cargar();
    });
    $("acciones").replaceChildren(...(evaluar ? [evaluar] : []));
    // La tabla se pinta apenas llegan las alertas y se repinta con los nombres del catálogo.
    const [, ok] = await Promise.all([AB.cargarProductos(), cargar()]);
    if (ok) pintar();
  });
})();
