/*
 * Sugerencias de reabastecimiento.
 *   - Listado: GET /api/alertas/sugerencias-reabastecimiento?estado=pendiente|atendida
 *     → [{id, alerta_id, producto_id, proveedor_id, cantidad_sugerida, estado, orden_compra_id}].
 *   - "Generar orden" lleva a Proveedores y Compras, que crea la orden desde la sugerencia y la marca
 *     como atendida (PATCH .../{id}/estado lo llama Compras; esta pantalla no lo usa).
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const FILTROS = [["", "Todas"], ...Object.entries(AB.ESTADOS_SUGERENCIA).map(([v, e]) => [v, e.texto])];
  const estado = { filtro: "pendiente", sugerencias: [] };

  function pintarFiltros() {
    $("filtro-estado").replaceChildren(
      ...FILTROS.map(([valor, texto]) =>
        AB.pildora(texto, estado.filtro === valor, () => {
          if (estado.filtro === valor) return;
          estado.filtro = valor;
          pintarFiltros();
          cargar();
        })
      )
    );
  }

  async function cargar() {
    const ruta = "/api/alertas/sugerencias-reabastecimiento" + (estado.filtro ? `?estado=${estado.filtro}` : "");
    try {
      estado.sugerencias = await AlertasApi.get(ruta);
      pintar();
      return true;
    } catch (err) {
      $("tabla").replaceChildren(AB.mensaje("No se pudieron cargar las sugerencias: " + err.message, "error"));
      $("pie").replaceChildren();
      UI.avisoError(err);
      return false;
    }
  }

  function pintar() {
    const buscado = $("buscador").value.trim().toLowerCase();
    // El servicio las devuelve por id ascendente; se muestran primero las más recientes.
    const lista = estado.sugerencias.filter((s) => AB.coincide(s.producto_id, buscado)).sort((a, b) => b.id - a.id);
    const filas = lista.map((s) =>
      AB.fila(
        AB.celda(AB.texto(`#${s.id}`, "font-mono text-mono-sm text-mauve-muted")),
        AB.celdaProducto(s.producto_id),
        AB.celdaNumero(`${UI.numero(s.cantidad_sugerida)} uds.`, true),
        AB.celda(AB.etiqueta(AB.ESTADOS_SUGERENCIA, s.estado)),
        AB.celda(s.alerta_id ? h("a", { href: "alertas.html", class: "font-mono text-mono-sm text-primary-deep hover:underline", title: "Ver alertas" }, `Alerta #${s.alerta_id}`) : AB.texto("—")),
        AB.celda(AB.texto(s.proveedor_id ? AB.nombreProveedor(s.proveedor_id) : "Sin asignar")),
        AB.celda(AB.texto(s.orden_compra_id ? `OC-${s.orden_compra_id}` : "—", "font-mono text-mono-sm text-plum-ink")),
        AB.celda(s.estado === "pendiente" ? AB.enlaceGenerarOrden() : AB.texto("—"), "text-right whitespace-nowrap")
      )
    );
    $("tabla").replaceChildren(
      AB.tabla(
        [["#"], ["Producto"], ["Cantidad sugerida", "der"], ["Estado"], ["Origen"], ["Proveedor"], ["Orden de compra"], ["Acción", "der"]],
        filas,
        buscado ? "Ninguna sugerencia coincide con la búsqueda." : estado.filtro === "pendiente" ? "No hay sugerencias pendientes." : "No hay sugerencias."
      )
    );
    const total = lista.reduce((s, x) => s + Number(x.cantidad_sugerida || 0), 0);
    $("pie").replaceChildren(
      AB.texto(`${UI.numero(lista.length)} sugerencia(s) · ${UI.numero(total)} uds. en total`),
      h("a", { href: AB.URL_COMPRAS_SUGERENCIAS, class: "inline-flex items-center gap-1.5 font-label text-label-md text-primary-deep hover:underline" }, "Ir a Proveedores y Compras", UI.icono("arrow_forward"))
    );
  }

  $("buscador").addEventListener("input", pintar);
  pintarFiltros();

  AB.iniciar(async () => {
    const [, , ok] = await Promise.all([AB.cargarProductos(), AB.cargarProveedores(), cargar()]);
    if (ok) pintar();
  });
})();
