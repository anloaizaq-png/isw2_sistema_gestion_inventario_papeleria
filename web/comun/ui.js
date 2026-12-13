/*
 * Utilidades de interfaz compartidas, con las clases de la plantilla Cotton Cloud Paper.
 * Los datos siempre se insertan como texto (nunca innerHTML), para que un nombre de
 * producto o un mensaje del servidor no pueda inyectar HTML.
 */
(function () {
  "use strict";

  // h("span", {class: "..."}, "texto", otroNodo) → elemento
  function h(etiqueta, attrs, ...hijos) {
    const el = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const hijo of hijos.flat()) {
      if (hijo === null || hijo === undefined || hijo === false) continue;
      el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
    }
    return el;
  }

  function icono(nombre, clases) {
    return h("span", { class: "material-symbols-outlined " + (clases || "text-[18px]"), "aria-hidden": "true" }, nombre);
  }

  // ---------- Formatos (guía de diseño: tabular-nums, $ con dos decimales, separador de miles) ----------
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

  // Los servicios guardan las fechas en UTC sin zona ("2026-12-09T18:53:14").
  function aFecha(iso) {
    if (!iso) return null;
    return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
  }

  function fecha(iso, conAnio) {
    const d = aFecha(iso);
    if (!d || isNaN(d)) return "—";
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${dd} ${MESES[d.getMonth()]}${conAnio === false ? "" : " " + d.getFullYear()} · ${hh}:${mm}`;
  }

  function numero(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function moneda(n) {
    return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ---------- Insignias de estado ----------
  const TONOS = {
    exito: "bg-success-bg text-success",
    aviso: "bg-warning-bg text-warning",
    error: "bg-error-bg text-error",
    rosa: "bg-rose-coral-bg text-primary-deep border border-rose-border",
    neutro: "bg-cotton-pink text-plum-ink",
  };

  function insignia(texto, tono) {
    return h(
      "span",
      { class: "inline-flex items-center px-2.5 py-0.5 rounded-full shrink-0 " + (TONOS[tono] || TONOS.neutro) },
      h("span", { class: "font-label text-label-sm" }, texto)
    );
  }

  // ---------- Botones ----------
  function boton(texto, opciones) {
    const o = opciones || {};
    const estilos = {
      primario: "bg-rose-action hover:bg-rose-primary-hover text-light-on-primary px-4 py-2.5",
      secundario: "bg-cotton-pink hover:bg-rose-border text-primary-deep px-3.5 py-2.5",
      contorno: "bg-surface-card border border-rose-border hover:bg-cotton-pink text-plum-ink px-3.5 py-2.5",
      mini: "bg-cotton-pink text-primary-deep hover:bg-rose-border px-2 py-1",
      miniContorno: "border border-rose-border bg-surface-card text-mauve-muted hover:text-plum-ink hover:bg-cotton-pink px-2 py-1",
    };
    const mini = o.estilo === "mini" || o.estilo === "miniContorno";
    return h(
      "button",
      {
        type: o.tipo || "button",
        class:
          "inline-flex items-center justify-center gap-1.5 rounded-control transition-colors duration-state-change " +
          "disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 " +
          "focus-visible:ring-primary-deep focus-visible:ring-offset-2 " +
          (estilos[o.estilo || "primario"] || estilos.primario) +
          (o.ancho ? " w-full" : ""),
        onclick: o.onclick,
        "aria-label": o.aria,
      },
      o.icono ? icono(o.icono) : null,
      h("span", { class: "font-label " + (mini ? "text-label-sm" : "text-label-md") }, texto)
    );
  }

  // Desactiva el botón mientras corre la acción, para evitar dobles envíos.
  async function ocupado(btn, accion) {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      return await accion();
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Formularios ----------
  const CLASE_CAMPO =
    "w-full rounded-control border border-rose-border bg-surface-card px-3 py-2 text-body-md text-plum-ink " +
    "focus:border-rose-primary focus:ring-2 focus:ring-cotton-pink focus:outline-none";

  function campo(etiqueta, control, ayuda) {
    const id = control.id || "campo-" + Math.random().toString(36).slice(2, 9);
    control.id = id;
    if (!control.className) control.className = CLASE_CAMPO;
    return h(
      "div",
      { class: "flex flex-col gap-1.5", "data-campo": control.name || "" },
      h("label", { for: id, class: "font-label text-label-md text-mauve-muted" }, etiqueta),
      control,
      ayuda ? h("span", { class: "font-body text-body-sm text-mauve-muted" }, ayuda) : null,
      h("span", { class: "font-body text-body-sm text-error hidden", "data-error": "" })
    );
  }

  function selector(nombre, opciones, valor) {
    const s = h("select", { name: nombre, class: CLASE_CAMPO });
    for (const op of opciones) {
      s.append(h("option", { value: String(op.valor), selected: String(op.valor) === String(valor) }, op.texto));
    }
    return s;
  }

  // Marca los campos con error de un 422 (ApiError.campos) dentro de un formulario.
  function marcarErrores(form, campos) {
    form.querySelectorAll("[data-error]").forEach((e) => {
      e.textContent = "";
      e.classList.add("hidden");
    });
    for (const [nombre, msg] of Object.entries(campos || {})) {
      const caja = form.querySelector(`[data-campo="${CSS.escape(nombre.split(".")[0])}"] [data-error]`);
      if (caja) {
        caja.textContent = msg;
        caja.classList.remove("hidden");
      }
    }
  }

  // ---------- Avisos ----------
  function zonaAvisos() {
    let z = document.getElementById("ccp-avisos");
    if (!z) {
      z = h("div", { id: "ccp-avisos", class: "fixed top-20 right-5 z-50 flex flex-col gap-2.5 max-w-md", "aria-live": "polite" });
      document.body.append(z);
    }
    return z;
  }

  function aviso(texto, tipo, requestId) {
    const tono = tipo === "error" ? "border-error text-error" : tipo === "aviso" ? "border-warning text-warning" : "border-success text-success";
    const nodo = h(
      "div",
      { class: "bg-surface-card border-l-4 " + tono + " rounded-card shadow-sm px-4 py-3 flex items-start gap-3", role: tipo === "error" ? "alert" : "status" },
      icono(tipo === "error" ? "error" : tipo === "aviso" ? "warning" : "check_circle", "text-[20px] mt-0.5"),
      h(
        "div",
        { class: "flex flex-col gap-0.5 min-w-0" },
        h("span", { class: "font-body text-body-md text-plum-ink" }, texto),
        requestId ? h("span", { class: "font-mono text-mono-sm text-mauve-muted break-all" }, "Ref. " + requestId) : null
      ),
      h("button", { type: "button", class: "ml-auto text-mauve-muted hover:text-plum-ink", "aria-label": "Cerrar aviso", onclick: () => nodo.remove() }, icono("close"))
    );
    zonaAvisos().append(nodo);
    setTimeout(() => nodo.remove(), tipo === "error" ? 12000 : 5000);
  }

  function avisoError(err) {
    aviso(err.message || String(err), "error", err.requestId);
  }

  // ---------- Modal ----------
  // modal({titulo, subtitulo, contenido: Node, alEnviar: async (form) => bool, textoEnviar})
  function modal(o) {
    const previo = document.activeElement;
    const form = h("form", { class: "flex flex-col gap-4", novalidate: true });
    const enviar = boton(o.textoEnviar || "Guardar", { tipo: "submit" });
    const cerrar = () => {
      fondo.remove();
      document.removeEventListener("keydown", alTeclear);
      if (previo && previo.focus) previo.focus();
    };
    const alTeclear = (e) => e.key === "Escape" && cerrar();
    form.append(
      o.contenido,
      h(
        "footer",
        { class: "flex justify-end gap-2.5 pt-3 border-t border-rose-border" },
        boton("Cancelar", { estilo: "contorno", onclick: cerrar }),
        o.alEnviar ? enviar : null
      )
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await ocupado(enviar, async () => {
        if (await o.alEnviar(form)) cerrar();
      });
    });
    const tarjeta = h(
      "section",
      { role: "dialog", "aria-modal": "true", "aria-labelledby": "modal-titulo", class: "w-full max-w-lg max-h-[90vh] overflow-y-auto bg-surface-card border border-rose-border rounded-card p-6 shadow-sm flex flex-col gap-4" },
      h(
        "header",
        { class: "flex flex-col gap-0.5" },
        h("h2", { id: "modal-titulo", class: "font-headline text-title-lg text-plum-ink" }, o.titulo),
        o.subtitulo ? h("p", { class: "font-body text-body-sm text-mauve-muted" }, o.subtitulo) : null
      ),
      form
    );
    const fondo = h("div", { class: "fixed inset-0 z-40 bg-plum-ink/30 flex items-center justify-center p-4" }, tarjeta);
    fondo.addEventListener("mousedown", (e) => e.target === fondo && cerrar());
    document.addEventListener("keydown", alTeclear);
    document.body.append(fondo);
    const primero = form.querySelector("input, select, textarea");
    (primero || enviar).focus();
    return { form, cerrar };
  }

  // ---------- Inicio de sesión ----------
  // Todas las pantallas usan la pantalla de inicio de sesión (web/inicio-sesion). Con ?volver= se
  // regresa a la pantalla actual después de entrar.
  const PANTALLA_LOGIN = "../inicio-sesion/";

  function irAlLogin(expirada) {
    const volver = location.pathname + location.search + location.hash;
    const params = new URLSearchParams();
    if (expirada) params.set("sesion", "expirada");
    params.set("volver", volver);
    location.replace(PANTALLA_LOGIN + "?" + params.toString());
  }

  // ---------- Sin permiso de lectura ----------
  // Deja el encabezado de la pantalla y reemplaza el resto por un aviso fijo, en lugar de tablas vacías.
  function mostrarSinPermiso(permiso) {
    const main = document.querySelector("main");
    if (!main) return;
    const encabezado = main.firstElementChild;
    const acciones = document.getElementById("acciones");
    if (acciones) acciones.replaceChildren();
    const buscador = document.querySelector('header input[type="search"]');
    if (buscador) buscador.disabled = true;
    main.replaceChildren(
      ...(encabezado ? [encabezado] : []),
      h(
        "section",
        { class: "bg-surface-card border border-rose-border rounded-card p-8 shadow-sm flex flex-col items-center text-center gap-3" },
        icono("lock", "text-[40px] text-rose-primary"),
        h("h2", { class: "font-headline text-title-lg text-plum-ink" }, "No tienes acceso a esta sección"),
        h(
          "p",
          { class: "font-body text-body-md text-mauve-muted max-w-md" },
          "Esta pantalla requiere el permiso ",
          h("span", { class: "font-mono text-mono-sm" }, permiso),
          ". Pide a un administrador que te lo asigne."
        )
      )
    );
  }

  // ---------- Barra superior ----------
  // Llena la píldora de usuario de la plantilla (#usuario-iniciales, #usuario-nombre, #usuario-rol) y el botón Salir.
  // Con permisoLectura, si el usuario no lo tiene muestra el aviso de acceso y devuelve null.
  async function prepararShell(_alRecargar, permisoLectura) {
    CCP.alPerderSesion(() => irAlLogin(true));
    document.getElementById("btn-salir")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await CCP.cerrarSesion();
      location.replace(PANTALLA_LOGIN);
    });
    if (!CCP.haySesion()) {
      irAlLogin(false);
      return null;
    }
    const yo = await CCP.perfil();
    const iniciales = (yo.nombre || yo.correo || "?")
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase();
    document.getElementById("usuario-iniciales").textContent = iniciales;
    document.getElementById("usuario-nombre").textContent = yo.nombre || yo.correo;
    document.getElementById("usuario-rol").textContent = (yo.roles || []).join(", ") || "Sin rol";
    if (permisoLectura && !CCP.tiene(permisoLectura)) {
      mostrarSinPermiso(permisoLectura);
      return null;
    }
    return yo;
  }

  window.UI = {
    h,
    icono,
    fecha,
    numero,
    moneda,
    insignia,
    boton,
    ocupado,
    campo,
    selector,
    marcarErrores,
    aviso,
    avisoError,
    modal,
    irAlLogin,
    mostrarSinPermiso,
    prepararShell,
    CLASE_CAMPO,
  };
})();
