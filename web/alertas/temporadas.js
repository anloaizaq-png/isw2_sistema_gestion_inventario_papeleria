/*
 * Temporadas de demanda.
 *   - Listado: GET /api/alertas/temporadas → [{id, nombre, fecha_inicio, fecha_fin, multiplicador}].
 *   - Crear: POST /api/alertas/temporadas {nombre, fecha_inicio, fecha_fin, multiplicador}.
 *   - Editar: PUT /api/alertas/temporadas/{id} (mismos campos).
 * Reglas del servicio: nombre hasta 100 caracteres, fecha_fin no anterior a fecha_inicio,
 * multiplicador entre 1 y 99.99 (2 decimales). Escritura solo con alertas:escribir.
 */
(function () {
  "use strict";
  const { h } = UI;
  const { $ } = AB;

  const estado = { temporadas: [] };

  function vigencia(t) {
    const hoy = AB.hoyISO();
    if (t.fecha_fin < hoy) return UI.insignia("Finalizada", "neutro");
    if (t.fecha_inicio > hoy) return UI.insignia("Próxima", "aviso");
    return UI.insignia("Vigente", "exito");
  }

  async function cargar() {
    try {
      estado.temporadas = await AlertasApi.get("/api/alertas/temporadas");
      pintar();
    } catch (err) {
      $("tabla").replaceChildren(AB.mensaje("No se pudieron cargar las temporadas: " + err.message, "error"));
      UI.avisoError(err);
    }
  }

  function pintar() {
    const buscado = $("buscador").value.trim().toLowerCase();
    const lista = estado.temporadas.filter((t) => !buscado || t.nombre.toLowerCase().includes(buscado));
    const escribir = AB.puedeEscribir();
    const columnas = [["Nombre"], ["Inicio"], ["Fin"], ["Multiplicador", "der"], ["Vigencia"]];
    if (escribir) columnas.push(["Acciones", "der"]);
    const filas = lista.map((t) =>
      AB.fila(
        AB.celda(AB.texto(t.nombre, "font-body text-body-md text-plum-ink"), ""),
        AB.celda(AB.texto(AB.dia(t.fecha_inicio), "font-body text-body-sm text-plum-ink tabular-nums")),
        AB.celda(AB.texto(AB.dia(t.fecha_fin), "font-body text-body-sm text-plum-ink tabular-nums")),
        AB.celdaNumero(AB.multiplicador(t.multiplicador), true),
        AB.celda(vigencia(t)),
        escribir ? AB.celda(UI.boton("Editar", { estilo: "miniContorno", icono: "edit", onclick: () => abrirFormulario(t) }), "text-right whitespace-nowrap") : null
      )
    );
    $("tabla").replaceChildren(AB.tabla(columnas, filas, buscado ? "Ninguna temporada coincide con la búsqueda." : "Aún no hay temporadas registradas."));
    $("pie").replaceChildren(AB.texto(`Mostrando ${UI.numero(lista.length)} de ${UI.numero(estado.temporadas.length)} temporadas`), h("span"));
  }

  function abrirFormulario(t) {
    const editar = !!t;
    const nombre = AB.entrada({ type: "text", name: "nombre", maxlength: "100", required: true, value: editar ? t.nombre : "" });
    const inicio = AB.entrada({ type: "date", name: "fecha_inicio", required: true, value: editar ? t.fecha_inicio : "" });
    const fin = AB.entrada({ type: "date", name: "fecha_fin", required: true, value: editar ? t.fecha_fin : "" });
    const mult = AB.entrada({ type: "number", name: "multiplicador", min: "1", max: "99.99", step: "0.01", required: true, value: editar ? t.multiplicador : "" });
    UI.modal({
      titulo: editar ? `Editar temporada "${t.nombre}"` : "Nueva temporada",
      subtitulo: "Mientras la temporada esté vigente, los umbrales se multiplican por este valor (redondeado hacia arriba).",
      textoEnviar: editar ? "Guardar cambios" : "Crear temporada",
      contenido: h(
        "div",
        { class: "flex flex-col gap-4" },
        UI.campo("Nombre", nombre),
        h("div", { class: "grid grid-cols-1 sm:grid-cols-2 gap-4" }, UI.campo("Fecha de inicio", inicio), UI.campo("Fecha de fin", fin)),
        UI.campo("Multiplicador", mult, "Entre 1 y 99.99. Por ejemplo, 1.5 sube los umbrales un 50 %.")
      ),
      alEnviar: async (form) => {
        const cuerpo = {
          nombre: nombre.value.trim(),
          fecha_inicio: inicio.value,
          fecha_fin: fin.value,
          multiplicador: mult.value === "" ? null : Number(mult.value),
        };
        const errores = {};
        if (!cuerpo.nombre) errores.nombre = "El nombre es obligatorio.";
        if (!cuerpo.fecha_inicio) errores.fecha_inicio = "Elige la fecha de inicio.";
        if (!cuerpo.fecha_fin) errores.fecha_fin = "Elige la fecha de fin.";
        else if (cuerpo.fecha_inicio && cuerpo.fecha_fin < cuerpo.fecha_inicio) errores.fecha_fin = "No puede ser anterior a la fecha de inicio.";
        if (cuerpo.multiplicador === null || !Number.isFinite(cuerpo.multiplicador) || cuerpo.multiplicador < 1 || cuerpo.multiplicador > 99.99)
          errores.multiplicador = "Ingresa un número entre 1 y 99.99.";
        UI.marcarErrores(form, errores);
        if (Object.keys(errores).length) return false;
        try {
          if (editar) await AlertasApi.put(`/api/alertas/temporadas/${t.id}`, cuerpo);
          else await AlertasApi.post("/api/alertas/temporadas", cuerpo);
          UI.aviso(editar ? "Temporada actualizada." : "Temporada creada.", "exito");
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

  $("buscador").addEventListener("input", pintar);

  AB.iniciar(async () => {
    $("acciones").replaceChildren(...(AB.puedeEscribir() ? [UI.boton("+ Nueva temporada", { onclick: () => abrirFormulario(null) })] : []));
    await cargar();
  });
})();
