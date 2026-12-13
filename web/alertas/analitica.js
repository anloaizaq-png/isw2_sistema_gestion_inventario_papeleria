/*
 * Analítica (pestañas). Endpoints de docs/api/alertas-analitica.md, sección Analítica:
 *   - Rotación:            GET /api/alertas/analitica/rotacion?desde&hasta[&nivel]
 *                          → [{producto_id, unidades_vendidas, indice_rotacion, nivel}]
 *   - Clasificación ABC:   GET /api/alertas/analitica/clasificacion-abc → [{producto_id, categoria, periodo_calculo}]
 *   - Próximos a agotarse: GET /api/alertas/analitica/proximos-agotarse
 *                          → [{producto_id, stock_actual, stock_minimo (umbral aplicado), dias_sin_movimiento}]
 *   - Sin movimiento:      GET /api/alertas/analitica/sin-movimiento?dias
 *                          → [{producto_id, stock_actual, stock_minimo, dias_sin_movimiento}]
 *   - Demanda temporada:   GET /api/alertas/analitica/demanda-temporada?temporada_id (mismos campos que rotación)
 * La pestaña activa queda en el hash (analitica.html#abc).
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const PESTANAS = [
    { clave: "rotacion", texto: "Rotación" },
    { clave: "abc", texto: "Clasificación ABC" },
    { clave: "proximos", texto: "Próximos a agotarse" },
    { clave: "sin-movimiento", texto: "Sin movimiento" },
    { clave: "demanda", texto: "Demanda por temporada" },
  ];

  const datos = {}; // clave → resultado de la última consulta
  const params = {
    rotacion: { desde: AB.inicioMesISO(), hasta: AB.hoyISO(), nivel: "" },
    abc: { clase: "" },
    "sin-movimiento": { dias: "90" },
    demanda: { temporada_id: "" },
  };
  let temporadas = null;
  let activa = () => "rotacion";

  // ---------- Utilidades de parámetros ----------
  function campoParametro(etiqueta, control) {
    const id = "param-" + control.name;
    control.id = id;
    return h("div", { class: "flex flex-col gap-1.5" }, h("label", { for: id, class: "font-label text-label-md text-mauve-muted" }, etiqueta), control);
  }
  const claseControl = "rounded-control border border-rose-border bg-surface-card px-3 py-1.5 text-body-sm text-plum-ink focus:border-rose-primary focus:ring-2 focus:ring-cotton-pink focus:outline-none";
  const control = (attrs) => h("input", { class: claseControl, ...attrs });
  function lista(nombre, opciones, valor) {
    const s = UI.selector(nombre, opciones, valor);
    s.className = claseControl;
    return s;
  }
  const botonConsultar = (accion) => UI.boton("Consultar", { icono: "search", onclick: accion });

  // ---------- Definición de cada pestaña ----------
  const VISTAS = {
    rotacion: {
      descripcion: "Índice = unidades vendidas ÷ stock actual. Los productos vendidos se dividen en tercios (alta, media, baja); los no vendidos quedan en baja.",
      parametros() {
        const p = params.rotacion;
        const desde = control({ type: "date", name: "desde", value: p.desde });
        const hasta = control({ type: "date", name: "hasta", value: p.hasta });
        const nivel = lista("nivel", [{ valor: "", texto: "Todos" }, ...Object.entries(AB.NIVELES).map(([v, n]) => ({ valor: v, texto: n.texto }))], p.nivel);
        return [
          campoParametro("Desde", desde),
          campoParametro("Hasta", hasta),
          campoParametro("Nivel", nivel),
          botonConsultar(() => {
            Object.assign(p, { desde: desde.value, hasta: hasta.value, nivel: nivel.value });
            consultar("rotacion");
          }),
        ];
      },
      ruta() {
        const p = params.rotacion;
        if (!p.desde || !p.hasta) throw new Error("Elige las fechas desde y hasta.");
        if (p.hasta < p.desde) throw new Error("La fecha hasta no puede ser anterior a desde.");
        const q = new URLSearchParams({ desde: p.desde, hasta: AB.hastaParaConsulta(p.hasta) });
        if (p.nivel) q.set("nivel", p.nivel);
        return "/api/alertas/analitica/rotacion?" + q;
      },
      ordenar: (a, b) => b.indice_rotacion - a.indice_rotacion || b.unidades_vendidas - a.unidades_vendidas,
      columnas: [["Producto"], ["Unidades vendidas", "der"], ["Índice de rotación", "der"], ["Nivel"]],
      fila: (r) => [AB.celdaProducto(r.producto_id), AB.celdaNumero(UI.numero(r.unidades_vendidas), true), AB.celdaNumero(AB.decimal(r.indice_rotacion)), AB.celda(AB.etiqueta(AB.NIVELES, r.nivel))],
      vacio: "No hay productos con ventas ni stock en este período.",
    },
    abc: {
      descripcion: "Clasificación por ingresos del mes en curso: A hasta el 80 % acumulado, B hasta el 95 %, C el resto (y los productos sin ventas).",
      parametros() {
        return [
          h(
            "div",
            { class: "flex flex-wrap items-center gap-2", role: "group", "aria-label": "Filtrar por clase" },
            ...[["", "Todas"], ["A", "Clase A"], ["B", "Clase B"], ["C", "Clase C"]].map(([v, t]) => {
              const cuenta = datos.abc ? datos.abc.filter((r) => !v || r.categoria === v).length : null;
              return AB.pildora(cuenta === null ? t : `${t} (${cuenta})`, params.abc.clase === v, () => {
                params.abc.clase = v;
                pintarParametros();
                pintarContenido();
              });
            })
          ),
          UI.boton("Recalcular", { estilo: "contorno", icono: "refresh", onclick: () => consultar("abc") }),
        ];
      },
      ruta: () => "/api/alertas/analitica/clasificacion-abc",
      filtrar: (r) => !params.abc.clase || r.categoria === params.abc.clase,
      ordenar: (a, b) => a.categoria.localeCompare(b.categoria) || AB.producto(a.producto_id).nombre.localeCompare(AB.producto(b.producto_id).nombre),
      columnas: [["Producto"], ["Clase"], ["Criterio"], ["Período"]],
      fila: (r) => [
        AB.celdaProducto(r.producto_id),
        AB.celda(AB.etiqueta(AB.CLASES_ABC, r.categoria)),
        AB.celda(AB.texto((AB.CLASES_ABC[r.categoria] || {}).detalle || "—")),
        AB.celda(AB.texto(r.periodo_calculo, "font-mono text-mono-sm text-mauve-muted")),
      ],
      vacio: "Aún no hay productos con stock ni ventas para clasificar.",
      alCargar: () => pintarParametros(),
    },
    proximos: {
      descripcion: "Productos con stock por encima del umbral aplicado (stock mínimo × temporada vigente), pero a no más del 25 % de él.",
      parametros: () => [UI.boton("Actualizar", { estilo: "contorno", icono: "refresh", onclick: () => consultar("proximos") })],
      ruta: () => "/api/alertas/analitica/proximos-agotarse",
      ordenar: (a, b) => a.stock_actual / Math.max(1, a.stock_minimo) - b.stock_actual / Math.max(1, b.stock_minimo),
      columnas: [["Producto"], ["Stock actual", "der"], ["Umbral aplicado", "der"], ["Margen sobre el umbral", "der"]],
      fila: (r) => [
        AB.celdaProducto(r.producto_id),
        AB.celdaNumero(`${UI.numero(r.stock_actual)} uds.`, true),
        AB.celdaNumero(`${UI.numero(r.stock_minimo)} uds.`),
        AB.celda(UI.insignia(`+${UI.numero(r.stock_actual - r.stock_minimo)} uds.`, "aviso"), "text-right whitespace-nowrap"),
      ],
      vacio: "Ningún producto está cerca de su umbral.",
    },
    "sin-movimiento": {
      descripcion: "Productos con stock y sin ventas en el período indicado.",
      parametros() {
        const dias = control({ type: "number", name: "dias", min: "1", step: "1", value: params["sin-movimiento"].dias, class: claseControl + " w-28" });
        return [
          campoParametro("Días sin ventas", dias),
          botonConsultar(() => {
            params["sin-movimiento"].dias = dias.value;
            consultar("sin-movimiento");
          }),
        ];
      },
      ruta() {
        const dias = Number(params["sin-movimiento"].dias);
        if (!Number.isInteger(dias) || dias < 1) throw new Error("Los días deben ser un entero mayor o igual a 1.");
        return `/api/alertas/analitica/sin-movimiento?dias=${dias}`;
      },
      ordenar: (a, b) => (b.dias_sin_movimiento ?? Infinity) - (a.dias_sin_movimiento ?? Infinity) || b.stock_actual - a.stock_actual,
      columnas: [["Producto"], ["Stock actual", "der"], ["Stock mínimo", "der"], ["Días sin ventas", "der"]],
      fila: (r) => [
        AB.celdaProducto(r.producto_id),
        AB.celdaNumero(`${UI.numero(r.stock_actual)} uds.`, true),
        AB.celdaNumero(r.stock_minimo === null || r.stock_minimo === undefined ? "Sin umbral" : `${UI.numero(r.stock_minimo)} uds.`),
        AB.celda(
          r.dias_sin_movimiento === null ? UI.insignia("Nunca vendido", "neutro") : AB.texto(`${UI.numero(r.dias_sin_movimiento)} días`, "font-label text-label-md text-plum-ink tabular-nums"),
          "text-right whitespace-nowrap"
        ),
      ],
      vacio: "Todos los productos con stock tuvieron ventas en este período.",
    },
    demanda: {
      descripcion: "Productos vendidos durante la temporada, de mayor a menor unidades vendidas.",
      parametros() {
        if (temporadas === null) return [AB.texto("Cargando temporadas…")];
        if (!temporadas.length) return [AB.texto("No hay temporadas registradas. "), h("a", { href: "temporadas.html", class: "font-label text-label-md text-primary-deep hover:underline" }, "Crear una temporada")];
        const sel = lista(
          "temporada_id",
          temporadas.map((t) => ({ valor: t.id, texto: `${t.nombre} (${AB.dia(t.fecha_inicio)} – ${AB.dia(t.fecha_fin)}, ${AB.multiplicador(t.multiplicador)})` })),
          params.demanda.temporada_id
        );
        return [
          campoParametro("Temporada", sel),
          botonConsultar(() => {
            params.demanda.temporada_id = sel.value;
            consultar("demanda");
          }),
        ];
      },
      ruta() {
        if (!params.demanda.temporada_id) throw new Error("Elige una temporada.");
        return `/api/alertas/analitica/demanda-temporada?temporada_id=${params.demanda.temporada_id}`;
      },
      columnas: [["#", "der"], ["Producto"], ["Unidades vendidas", "der"], ["Índice de rotación", "der"], ["Nivel"]],
      fila: (r, i) => [
        AB.celdaNumero(String(i + 1)),
        AB.celdaProducto(r.producto_id),
        AB.celdaNumero(UI.numero(r.unidades_vendidas), true),
        AB.celdaNumero(AB.decimal(r.indice_rotacion)),
        AB.celda(AB.etiqueta(AB.NIVELES, r.nivel)),
      ],
      vacio: "No hubo ventas durante esta temporada.",
    },
  };

  // ---------- Pintado ----------
  function pintarParametros() {
    const vista = VISTAS[activa()];
    $("parametros").replaceChildren(...vista.parametros());
    $("descripcion").textContent = vista.descripcion;
  }

  function pintarContenido() {
    const clave = activa();
    const vista = VISTAS[clave];
    const resultado = datos[clave];
    if (resultado === undefined) {
      $("contenido").replaceChildren(AB.mensaje(clave === "demanda" ? "Elige una temporada y pulsa Consultar." : "Consultando…"));
      $("pie").replaceChildren();
      return;
    }
    if (resultado instanceof Error) {
      $("contenido").replaceChildren(AB.mensaje(resultado.message, "error"));
      $("pie").replaceChildren();
      return;
    }
    const buscado = $("buscador").value.trim().toLowerCase();
    let filas = resultado.filter((r) => AB.coincide(r.producto_id, buscado));
    if (vista.filtrar) filas = filas.filter(vista.filtrar);
    if (vista.ordenar) filas = [...filas].sort(vista.ordenar);
    $("contenido").replaceChildren(
      AB.tabla(
        vista.columnas,
        filas.map((r, i) => AB.fila(...vista.fila(r, i))),
        buscado ? "Ningún producto coincide con la búsqueda." : vista.vacio
      )
    );
    $("pie").replaceChildren(AB.texto(`Mostrando ${UI.numero(filas.length)} de ${UI.numero(resultado.length)} productos`), h("span"));
  }

  async function consultar(clave) {
    const vista = VISTAS[clave];
    let ruta;
    try {
      ruta = vista.ruta();
    } catch (err) {
      UI.aviso(err.message, "aviso");
      return;
    }
    delete datos[clave];
    if (activa() === clave) pintarContenido();
    try {
      datos[clave] = await AlertasApi.get(ruta);
      if (vista.alCargar && activa() === clave) vista.alCargar();
    } catch (err) {
      datos[clave] = err;
      UI.avisoError(err);
    }
    if (activa() === clave) pintarContenido();
  }

  async function cargarTemporadas() {
    try {
      temporadas = await AlertasApi.get("/api/alertas/temporadas");
      // Por defecto, la temporada vigente o la más reciente.
      const hoy = AB.hoyISO();
      const vigente = temporadas.find((t) => t.fecha_inicio <= hoy && t.fecha_fin >= hoy);
      const elegida = vigente || temporadas[temporadas.length - 1];
      if (elegida && !params.demanda.temporada_id) params.demanda.temporada_id = String(elegida.id);
    } catch (err) {
      temporadas = [];
      UI.avisoError(err);
    }
  }

  function alCambiarPestana(clave) {
    pintarParametros();
    pintarContenido();
    if (datos[clave] === undefined) {
      if (clave === "demanda") {
        if (params.demanda.temporada_id) consultar("demanda");
      } else {
        consultar(clave);
      }
    }
  }

  $("buscador").addEventListener("input", pintarContenido);

  AB.iniciar(async () => {
    activa = AB.pestanas($("pestanas"), PESTANAS, alCambiarPestana);
    pintarParametros();
    pintarContenido();
    await Promise.all([
      AB.cargarProductos(),
      cargarTemporadas().then(() => {
        if (activa() === "demanda") alCambiarPestana("demanda");
      }),
      activa() === "demanda" ? null : consultar(activa()),
    ]);
    pintarContenido(); // repinta con los nombres del catálogo
  });
})();
