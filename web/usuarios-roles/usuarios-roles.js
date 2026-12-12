/*
 * Usuarios y Roles de Cotton Cloud Paper (módulo de Identidad / API Gateway).
 * Requiere una sesión con el permiso usuarios:administrar.
 *
 * Endpoints del Gateway que usa:
 *   GET   /api/auth/me                 perfil y permisos de quien usa la pantalla
 *   POST  /api/auth/refresh            renovar el access token vencido
 *   POST  /api/auth/logout             cerrar la sesión
 *   GET   /api/usuarios                listado (se recorre completo con limit=100)
 *   POST  /api/usuarios                crear usuario con roles
 *   PATCH /api/usuarios/{id}           editar datos, contraseña, roles o estado
 *   GET   /api/roles                   roles con sus permisos
 *   GET   /api/permisos                catálogo de permisos
 *   PUT   /api/roles/{id}/permisos     reemplazar los permisos de un rol
 *
 * Usa el mismo contrato de sesión que web/inicio-sesion y web/comun/api.js:
 *   localStorage "ccp_sesion"  = { accessToken, refreshToken, usuario }
 *   localStorage "ccp_gateway" = URL del Gateway (?gateway=<url> la cambia y se recuerda)
 *
 * Los textos del servidor se insertan siempre con textContent, nunca como HTML.
 */
(function () {
  "use strict";

  const CLAVE_SESION = "ccp_sesion";
  const CLAVE_GATEWAY = "ccp_gateway";
  const LOGIN = "../inicio-sesion/";
  const PERMISO_ADMIN = "usuarios:administrar";
  const POR_PAGINA = 10;
  const PASSWORD_MIN = 8;
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const NOMBRES_ROL = {
    ADMIN: "Administrador",
    OPERADOR_INVENTARIO: "Operador de inventario",
    VENDEDOR: "Vendedor",
    COMPRADOR: "Comprador",
    ANALISTA: "Analista",
  };
  const NOMBRES_MODULO = {
    usuarios: "Usuarios",
    productos: "Productos",
    inventario: "Inventario",
    ventas: "Ventas",
    compras: "Compras",
    alertas: "Alertas y analítica",
  };

  const $ = (id) => document.getElementById(id);
  const parametros = new URLSearchParams(location.search);

  const estado = {
    yo: null,
    usuarios: [],
    roles: [],
    permisos: [],
    pagina: 1,
    rolAbierto: null, // id del rol desplegado
    permisosPendientes: null, // Set con los códigos marcados del rol desplegado
    dialogo: null, // { modo: "crear" | "editar" | "roles", usuario }
  };

  // ---------- Gateway ----------
  function gatewayUrl() {
    const desdeUrl = parametros.get("gateway");
    if (desdeUrl && /^https?:\/\//i.test(desdeUrl)) {
      localStorage.setItem(CLAVE_GATEWAY, desdeUrl.replace(/\/+$/, ""));
    }
    const guardado = localStorage.getItem(CLAVE_GATEWAY);
    if (guardado) return guardado;
    return `http://${location.hostname || "localhost"}:30080`;
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function leerSesion() {
    try {
      return JSON.parse(localStorage.getItem(CLAVE_SESION)) || null;
    } catch (_) {
      return null;
    }
  }

  function guardarSesion(datos) {
    const actual = leerSesion() || {};
    localStorage.setItem(
      CLAVE_SESION,
      JSON.stringify({
        accessToken: datos.accessToken,
        refreshToken: datos.refreshToken || actual.refreshToken,
        usuario: datos.user || actual.usuario || null,
      })
    );
  }

  function irAlLogin() {
    const volver = location.pathname + location.search;
    location.replace(`${LOGIN}?sesion=expirada&volver=${encodeURIComponent(volver)}`);
  }

  // Petición cruda. Devuelve { status, datos, requestId }; status 0 = sin conexión.
  async function pedir(metodo, ruta, cuerpo, token) {
    const requestId = uuid();
    const cabeceras = { "X-Request-Id": requestId };
    if (cuerpo !== undefined) cabeceras["Content-Type"] = "application/json";
    if (token) cabeceras["Authorization"] = "Bearer " + token;
    try {
      const r = await fetch(gatewayUrl() + ruta, {
        method: metodo,
        headers: cabeceras,
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
      let datos = null;
      try {
        datos = await r.json();
      } catch (_) {
        /* respuesta sin JSON */
      }
      return { status: r.status, datos, requestId: r.headers.get("X-Request-Id") || requestId };
    } catch (_) {
      return { status: 0, datos: null, requestId };
    }
  }

  // Una sola renovación a la vez aunque fallen varias peticiones en paralelo.
  let renovando = null;
  function renovar() {
    if (!renovando) {
      renovando = (async () => {
        const sesion = leerSesion();
        if (!sesion || !sesion.refreshToken) return false;
        const r = await pedir("POST", "/api/auth/refresh", { refreshToken: sesion.refreshToken });
        if (r.status === 200 && r.datos && r.datos.data) {
          guardarSesion(r.datos.data);
          return true;
        }
        return false;
      })().finally(() => {
        renovando = null;
      });
    }
    return renovando;
  }

  // Petición con sesión: renueva el token una vez ante un 401 y, si no se puede, vuelve al login.
  async function api(metodo, ruta, cuerpo) {
    const sesion = leerSesion();
    if (!sesion || !sesion.accessToken) {
      irAlLogin();
      return new Promise(() => {});
    }
    let r = await pedir(metodo, ruta, cuerpo, sesion.accessToken);
    if (r.status === 401) {
      if (await renovar()) {
        r = await pedir(metodo, ruta, cuerpo, leerSesion().accessToken);
      }
      if (r.status === 401) {
        localStorage.removeItem(CLAVE_SESION);
        irAlLogin();
        return new Promise(() => {});
      }
    }
    return r;
  }

  function mensajeDe(r, porDefecto) {
    if (r.status === 0) return `No se pudo conectar con el Gateway (${gatewayUrl()}).`;
    if (r.datos && r.datos.message) return r.datos.message;
    return porDefecto || `El Gateway respondió ${r.status}.`;
  }

  // ---------- Interfaz general ----------
  const ESTILOS_ALERTA = {
    error: { clases: "border-error bg-error-bg text-error", icono: "error" },
    exito: { clases: "border-success bg-success-bg text-success", icono: "check_circle" },
  };
  let temporizadorAlerta = null;

  function alerta(tipo, texto, requestId) {
    const caja = $("alerta");
    const estilo = ESTILOS_ALERTA[tipo] || ESTILOS_ALERTA.error;
    caja.className = "flex items-start gap-2.5 rounded-control border px-4 py-3 " + estilo.clases;
    $("alerta-icono").textContent = estilo.icono;
    $("alerta-texto").textContent = texto;
    $("alerta-ref").textContent = requestId && tipo === "error" ? "Referencia: " + requestId : "";
    clearTimeout(temporizadorAlerta);
    if (tipo === "exito") temporizadorAlerta = setTimeout(ocultarAlerta, 5000);
  }

  function ocultarAlerta() {
    $("alerta").classList.add("hidden");
  }

  function h(etiqueta, clases, texto) {
    const el = document.createElement(etiqueta);
    if (clases) el.className = clases;
    if (texto !== undefined && texto !== null) el.textContent = texto;
    return el;
  }

  function icono(nombre, clases) {
    const el = h("span", "material-symbols-outlined " + (clases || "text-[18px]"), nombre);
    el.setAttribute("aria-hidden", "true");
    return el;
  }

  function insignia(texto, tono) {
    const tonos = {
      rosa: "bg-cotton-pink text-primary-deep",
      exito: "bg-success-bg text-success",
      neutro: "bg-blush-canvas text-mauve-muted border border-rose-border",
    };
    const el = h("span", "inline-flex items-center px-2.5 py-0.5 rounded-full " + (tonos[tono] || tonos.rosa));
    el.append(h("span", "font-label text-label-sm", texto));
    return el;
  }

  function iniciales(nombre) {
    const partes = String(nombre || "").trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return "··";
    return ((partes[0][0] || "") + (partes.length > 1 ? partes[partes.length - 1][0] : "")).toUpperCase();
  }

  function nombreRol(nombre) {
    return NOMBRES_ROL[nombre] || nombre;
  }

  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  function fecha(valor) {
    if (!valor) return "—";
    const texto = String(valor);
    const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(texto) ? texto : texto + "Z");
    if (isNaN(d)) return "—";
    return `${String(d.getDate()).padStart(2, "0")} ${MESES[d.getMonth()]} ${d.getFullYear()}`;
  }

  function normalizar(texto) {
    return String(texto || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();
  }

  // ---------- Perfil ----------
  function pintarPerfil() {
    const yo = estado.yo;
    $("usuario-iniciales").textContent = iniciales(yo.nombre);
    $("usuario-nombre").textContent = yo.nombre;
    $("usuario-rol").textContent = yo.roles && yo.roles.length ? nombreRol(yo.roles[0]) : "Sin rol";
  }

  function mostrarSinPermiso() {
    $("contenido").classList.add("hidden");
    $("sin-permiso").classList.remove("hidden");
    $("btn-nuevo").classList.add("hidden");
    $("buscador").disabled = true;
  }

  // ---------- Usuarios ----------
  async function cargarUsuarios() {
    const todos = [];
    let pagina = 1;
    let totalPaginas = 1;
    do {
      const r = await api("GET", `/api/usuarios?limit=100&page=${pagina}`);
      if (r.status !== 200) return r;
      todos.push(...(r.datos.data || []));
      totalPaginas = (r.datos.pagination && r.datos.pagination.totalPages) || 1;
      pagina += 1;
    } while (pagina <= totalPaginas);
    estado.usuarios = todos;
    return null;
  }

  function usuariosFiltrados() {
    const texto = normalizar($("buscador").value.trim());
    const rol = $("filtro-rol").value;
    const est = $("filtro-estado").value;
    return estado.usuarios.filter((u) => {
      if (texto && !normalizar(u.nombre + " " + u.correo).includes(texto)) return false;
      if (rol && !(u.roles || []).includes(rol)) return false;
      if (est === "activo" && !u.activo) return false;
      if (est === "inactivo" && u.activo) return false;
      return true;
    });
  }

  function botonFila(texto, clases, alPulsar, deshabilitado, ayuda) {
    const b = h("button", "px-2 py-1 rounded-control transition-colors duration-state-change disabled:opacity-40 disabled:cursor-not-allowed " + clases);
    b.type = "button";
    b.append(h("span", "font-label text-label-sm", texto));
    b.disabled = Boolean(deshabilitado);
    if (ayuda) b.title = ayuda;
    b.addEventListener("click", alPulsar);
    return b;
  }

  function filaUsuario(u) {
    const tr = h("tr", "hover:bg-cotton-pink-soft transition-colors duration-state-change");
    tr.dataset.id = u.id;
    const esYo = estado.yo && u.id === estado.yo.id;

    const tdUsuario = h("td", "px-3 py-3.5");
    const caja = h("div", "flex items-center gap-2.5");
    const avatar = h("div", "w-8 h-8 rounded-full bg-cotton-pink text-primary-deep flex items-center justify-center shrink-0");
    avatar.append(h("span", "font-label text-label-sm", iniciales(u.nombre)));
    const textos = h("div", "flex flex-col min-w-0 max-w-[15rem]");
    const nombre = h("span", "font-body text-body-sm text-plum-ink", u.nombre);
    if (esYo) nombre.append(h("span", "text-mauve-muted", " (tú)"));
    const correo = h("span", "font-body text-body-sm text-mauve-muted truncate", u.correo);
    correo.title = u.correo;
    textos.append(nombre, correo);
    caja.append(avatar, textos);
    tdUsuario.append(caja);

    const tdRoles = h("td", "px-2.5 py-3.5");
    const rolesCaja = h("div", "flex flex-wrap gap-1");
    if (u.roles && u.roles.length) u.roles.forEach((r) => rolesCaja.append(insignia(nombreRol(r), "rosa")));
    else rolesCaja.append(insignia("Sin rol", "neutro"));
    tdRoles.append(rolesCaja);

    const tdEstado = h("td", "px-2.5 py-3.5 whitespace-nowrap");
    tdEstado.append(u.activo ? insignia("Activo", "exito") : insignia("Inactivo", "neutro"));

    const tdFecha = h("td", "hidden 2xl:table-cell px-2.5 py-3.5 whitespace-nowrap");
    tdFecha.append(h("span", "font-body text-body-sm text-mauve-muted tabular-nums", fecha(u.creadoEn)));

    const tdAcciones = h("td", "px-2.5 py-3.5 text-right whitespace-nowrap");
    const acciones = h("div", "flex flex-col items-stretch gap-1");
    acciones.append(
      botonFila("Editar usuario", "border border-rose-border bg-surface-card text-plum-ink hover:bg-cotton-pink", () => abrirDialogo("editar", u)),
      botonFila("Asignar roles", "bg-cotton-pink text-primary-deep hover:bg-rose-border", () => abrirDialogo("roles", u)),
      u.activo
        ? botonFila(
            "Desactivar",
            "border border-rose-border bg-surface-card text-mauve-muted hover:text-plum-ink",
            () => confirmarEstado(u),
            esYo,
            esYo ? "No puedes desactivar tu propia cuenta" : ""
          )
        : botonFila("Activar", "border border-rose-border bg-surface-card text-success hover:bg-success-bg", () => confirmarEstado(u))
    );
    tdAcciones.append(acciones);

    tr.append(tdUsuario, tdRoles, tdEstado, tdFecha, tdAcciones);
    return tr;
  }

  function pintarUsuarios() {
    const lista = usuariosFiltrados();
    const totalPaginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
    estado.pagina = Math.min(Math.max(1, estado.pagina), totalPaginas);
    const inicio = (estado.pagina - 1) * POR_PAGINA;
    const visibles = lista.slice(inicio, inicio + POR_PAGINA);

    const cuerpo = $("tabla-usuarios");
    cuerpo.replaceChildren();
    if (visibles.length === 0) {
      const tr = h("tr");
      const td = h("td", "px-3 py-8 text-center font-body text-body-sm text-mauve-muted",
        estado.usuarios.length ? "Ningún usuario coincide con la búsqueda o los filtros." : "Todavía no hay usuarios.");
      td.colSpan = 5;
      tr.append(td);
      cuerpo.append(tr);
    } else {
      visibles.forEach((u) => cuerpo.append(filaUsuario(u)));
    }
    cuerpo.setAttribute("aria-busy", "false");

    $("pie-tabla").textContent = lista.length
      ? `${inicio + 1}–${inicio + visibles.length} de ${lista.length} usuario${lista.length === 1 ? "" : "s"}`
      : "0 usuarios";
    $("pag-anterior").disabled = estado.pagina <= 1;
    $("pag-siguiente").disabled = estado.pagina >= totalPaginas;
  }

  async function recargarUsuarios() {
    const error = await cargarUsuarios();
    if (error) {
      if (error.status === 403) return mostrarSinPermiso();
      alerta("error", mensajeDe(error, "No se pudo cargar la lista de usuarios."), error.requestId);
      return;
    }
    pintarUsuarios();
  }

  // ---------- Activar / desactivar ----------
  function confirmarEstado(u) {
    const desactivar = u.activo;
    $("confirmar-titulo").textContent = desactivar ? "Desactivar usuario" : "Activar usuario";
    $("confirmar-texto").textContent = desactivar
      ? `${u.nombre} no podrá iniciar sesión y sus sesiones abiertas se cerrarán.`
      : `${u.nombre} podrá volver a iniciar sesión con su contraseña.`;
    $("confirmar-si-texto").textContent = desactivar ? "Desactivar" : "Activar";
    const dialogo = $("dialogo-confirmar");
    dialogo.returnValue = "";
    dialogo.onclose = async () => {
      if (dialogo.returnValue !== "si") return;
      const r = await api("PATCH", `/api/usuarios/${u.id}`, { activo: !desactivar });
      if (r.status === 200) {
        alerta("exito", desactivar ? `${u.nombre} quedó inactivo.` : `${u.nombre} quedó activo.`);
        await recargarUsuarios();
      } else if (r.status === 403) {
        mostrarSinPermiso();
      } else {
        alerta("error", mensajeDe(r), r.requestId);
      }
    };
    dialogo.showModal();
  }

  // ---------- Diálogo de usuario ----------
  function errorCampo(id, texto) {
    const span = $(id + "-error");
    span.textContent = texto || "";
    span.classList.toggle("hidden", !texto);
    const campo = $(id);
    if (campo) campo.setAttribute("aria-invalid", texto ? "true" : "false");
  }

  function limpiarErrores() {
    ["campo-nombre", "campo-correo", "campo-password", "campo-roles"].forEach((id) => errorCampo(id, ""));
    $("dialogo-error").classList.add("hidden");
  }

  function pintarCasillasRoles(marcados) {
    const caja = $("campo-roles");
    caja.replaceChildren();
    estado.roles.forEach((rol) => {
      const etiqueta = h("label", "flex items-start gap-2.5 rounded-control border border-rose-border px-3 py-2 hover:bg-cotton-pink-soft");
      const casilla = h("input", "mt-0.5 rounded-sm border-rose-border text-rose-action focus:ring-cotton-pink");
      casilla.type = "checkbox";
      casilla.value = rol.nombre;
      casilla.checked = marcados.includes(rol.nombre);
      const textos = h("span", "flex flex-col");
      textos.append(h("span", "font-label text-label-md text-plum-ink", nombreRol(rol.nombre)));
      if (rol.descripcion) textos.append(h("span", "font-body text-body-sm text-mauve-muted", rol.descripcion));
      etiqueta.append(casilla, textos);
      caja.append(etiqueta);
    });
  }

  function rolesMarcados() {
    return Array.from($("campo-roles").querySelectorAll("input:checked")).map((c) => c.value);
  }

  function abrirDialogo(modo, usuario) {
    estado.dialogo = { modo, usuario: usuario || null };
    limpiarErrores();
    const datos = modo !== "roles";
    $("grupo-datos").classList.toggle("hidden", !datos);
    $("grupo-roles").classList.toggle("hidden", modo === "editar");
    $("grupo-activo").classList.toggle("hidden", modo !== "crear");

    $("campo-nombre").value = usuario ? usuario.nombre : "";
    $("campo-correo").value = usuario ? usuario.correo : "";
    $("campo-password").value = "";
    $("campo-activo").checked = true;
    pintarCasillasRoles(usuario ? usuario.roles || [] : []);

    const textos = {
      crear: ["Nuevo usuario", "Crea la cuenta y asigna sus roles.", "Crear usuario", "Contraseña inicial"],
      editar: ["Editar usuario", usuario && usuario.correo, "Guardar cambios", "Nueva contraseña (opcional)"],
      roles: ["Asignar roles", usuario && usuario.nombre, "Guardar roles", ""],
    }[modo];
    $("dialogo-titulo").textContent = textos[0];
    $("dialogo-sub").textContent = textos[1] || "";
    $("btn-guardar-usuario-texto").textContent = textos[2];
    $("campo-password-etiqueta").textContent = textos[3];
    $("btn-guardar-usuario").disabled = false;

    $("dialogo-usuario").showModal();
    (datos ? $("campo-nombre") : $("campo-roles").querySelector("input") || $("btn-guardar-usuario")).focus();
  }

  function validarFormulario(modo) {
    let ok = true;
    if (modo !== "roles") {
      const nombre = $("campo-nombre").value.trim();
      const correo = $("campo-correo").value.trim();
      const password = $("campo-password").value;
      if (!nombre) {
        errorCampo("campo-nombre", "Escribe el nombre.");
        ok = false;
      }
      if (!EMAIL_REGEX.test(correo)) {
        errorCampo("campo-correo", "Escribe un correo válido.");
        ok = false;
      }
      if (password || modo === "crear") {
        if (password.length < PASSWORD_MIN || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
          errorCampo("campo-password", "Mínimo 8 caracteres, con al menos una letra y un número.");
          ok = false;
        }
      }
    }
    return ok;
  }

  // Solo se envían los campos que cambiaron.
  function cuerpoFormulario(modo, usuario) {
    if (modo === "roles") return { roles: rolesMarcados() };
    const nombre = $("campo-nombre").value.trim();
    const correo = $("campo-correo").value.trim().toLowerCase();
    const password = $("campo-password").value;
    if (modo === "crear") {
      return { nombre, correo, password, activo: $("campo-activo").checked, roles: rolesMarcados() };
    }
    const cuerpo = {};
    if (nombre !== usuario.nombre) cuerpo.nombre = nombre;
    if (correo !== String(usuario.correo).toLowerCase()) cuerpo.correo = correo;
    if (password) cuerpo.password = password;
    return cuerpo;
  }

  function errorServidor(r) {
    const codigo = r.datos && r.datos.error;
    const texto = mensajeDe(r);
    if (codigo === "EmailConflict") return errorCampo("campo-correo", "Ese correo ya está registrado.");
    if (codigo === "WeakPassword") return errorCampo("campo-password", texto);
    if (codigo === "SelfLockout" || codigo === "UnknownRole") return errorCampo("campo-roles", texto);
    const caja = $("dialogo-error");
    caja.textContent = texto + (r.status ? ` (Referencia: ${r.requestId})` : "");
    caja.classList.remove("hidden");
  }

  async function guardarUsuario(evento) {
    evento.preventDefault();
    const { modo, usuario } = estado.dialogo;
    limpiarErrores();
    if (!validarFormulario(modo)) return;

    const cuerpo = cuerpoFormulario(modo, usuario);
    if (modo === "editar" && Object.keys(cuerpo).length === 0) {
      $("dialogo-usuario").close();
      return;
    }

    const boton = $("btn-guardar-usuario");
    boton.disabled = true;
    const r = modo === "crear" ? await api("POST", "/api/usuarios", cuerpo) : await api("PATCH", `/api/usuarios/${usuario.id}`, cuerpo);
    boton.disabled = false;

    if (r.status === 200 || r.status === 201) {
      $("dialogo-usuario").close();
      const nombre = (r.datos && r.datos.data && r.datos.data.nombre) || cuerpo.nombre || usuario.nombre;
      alerta("exito", {
        crear: `Se creó la cuenta de ${nombre}.`,
        editar: `Se guardaron los cambios de ${nombre}.`,
        roles: `Se actualizaron los roles de ${nombre}.`,
      }[modo]);
      if (usuario && usuario.id === estado.yo.id) await recargarPerfil();
      await recargarUsuarios();
      return;
    }
    if (r.status === 403) {
      $("dialogo-usuario").close();
      return mostrarSinPermiso();
    }
    errorServidor(r);
  }

  // ---------- Roles y permisos ----------
  function moduloDe(codigo) {
    return String(codigo).split(":")[0];
  }

  function rolActual() {
    return estado.roles.find((r) => r.id === estado.rolAbierto) || null;
  }

  function hayCambiosRol() {
    const rol = rolActual();
    if (!rol || !estado.permisosPendientes) return false;
    const originales = new Set(rol.permisos.map((p) => p.codigo));
    if (originales.size !== estado.permisosPendientes.size) return true;
    for (const c of estado.permisosPendientes) if (!originales.has(c)) return true;
    return false;
  }

  function actualizarBotonRol() {
    const cambios = hayCambiosRol();
    $("btn-guardar-rol").disabled = !cambios;
    $("roles-pendiente").classList.toggle("hidden", !cambios);
  }

  function chip(texto, abierto) {
    return h(
      "span",
      "font-mono text-mono-sm px-2 py-0.5 rounded-sm text-plum-ink " +
        (abierto ? "bg-surface-card border border-rose-border" : "bg-cotton-pink-soft"),
      texto
    );
  }

  // Casillas del catálogo de permisos, agrupadas por módulo.
  function editorPermisos(rol) {
    const caja = h("div", "flex flex-col gap-3 pt-1");
    const grupos = new Map();
    estado.permisos.forEach((p) => {
      const m = moduloDe(p.codigo);
      if (!grupos.has(m)) grupos.set(m, []);
      grupos.get(m).push(p);
    });
    grupos.forEach((lista, modulo) => {
      const grupo = h("fieldset", "flex flex-col gap-1.5");
      grupo.append(h("legend", "font-label text-label-sm text-mauve-muted mb-1", NOMBRES_MODULO[modulo] || modulo));
      const fila = h("div", "flex flex-wrap gap-1.5");
      lista.forEach((p) => {
        const etiqueta = h("label", "inline-flex items-center gap-1.5 px-2 py-1 rounded-sm bg-surface-card border border-rose-border cursor-pointer");
        if (p.descripcion) etiqueta.title = p.descripcion;
        const casilla = h("input", "rounded-sm border-rose-border text-rose-action focus:ring-cotton-pink");
        casilla.type = "checkbox";
        casilla.value = p.codigo;
        casilla.checked = estado.permisosPendientes.has(p.codigo);
        // El servidor no deja quitarle este permiso a ADMIN: se refleja aquí.
        if (rol.nombre === "ADMIN" && p.codigo === PERMISO_ADMIN) {
          casilla.disabled = true;
          etiqueta.title = "ADMIN siempre conserva este permiso";
          etiqueta.classList.replace("cursor-pointer", "cursor-not-allowed");
        }
        casilla.addEventListener("change", () => {
          if (casilla.checked) estado.permisosPendientes.add(p.codigo);
          else estado.permisosPendientes.delete(p.codigo);
          actualizarBotonRol();
        });
        etiqueta.append(casilla, h("span", "font-mono text-mono-sm text-plum-ink", p.codigo));
        fila.append(etiqueta);
      });
      grupo.append(fila);
      caja.append(grupo);
    });
    return caja;
  }

  function pintarRoles() {
    const caja = $("lista-roles");
    caja.replaceChildren();
    if (estado.roles.length === 0) {
      caja.append(h("p", "font-body text-body-sm text-mauve-muted", "No hay roles registrados."));
      return;
    }
    estado.roles.forEach((rol) => {
      const abierto = rol.id === estado.rolAbierto;
      const tarjeta = h(
        "div",
        "rounded-control border border-rose-border p-3.5 flex flex-col gap-2.5 " + (abierto ? "bg-cotton-pink-soft" : "bg-surface-card")
      );
      tarjeta.dataset.rol = rol.nombre;

      const cabecera = h("button", "flex items-center justify-between gap-2 text-left w-full");
      cabecera.type = "button";
      cabecera.setAttribute("aria-expanded", String(abierto));
      const titulo = h("span", "flex flex-col");
      titulo.append(h("span", "font-label text-label-lg text-plum-ink", nombreRol(rol.nombre)));
      const usan = estado.usuarios.filter((u) => (u.roles || []).includes(rol.nombre)).length;
      titulo.append(
        h("span", "font-body text-body-sm text-mauve-muted", `${rol.permisos.length} permisos · ${usan} usuario${usan === 1 ? "" : "s"}`)
      );
      cabecera.append(titulo, icono(abierto ? "expand_less" : "expand_more", "text-[18px] " + (abierto ? "text-primary-deep" : "text-mauve-muted")));
      cabecera.addEventListener("click", () => {
        if (abierto) {
          estado.rolAbierto = null;
          estado.permisosPendientes = null;
        } else {
          estado.rolAbierto = rol.id;
          estado.permisosPendientes = new Set(rol.permisos.map((p) => p.codigo));
        }
        pintarRoles();
        actualizarBotonRol();
      });
      tarjeta.append(cabecera);

      if (abierto) {
        if (rol.descripcion) tarjeta.append(h("p", "font-body text-body-sm text-mauve-muted", rol.descripcion));
        tarjeta.append(editorPermisos(rol));
      } else {
        const chips = h("div", "flex flex-wrap gap-1.5");
        if (rol.permisos.length === 0) chips.append(h("span", "font-body text-body-sm text-mauve-muted", "Sin permisos"));
        rol.permisos.forEach((p) => chips.append(chip(p.codigo, false)));
        tarjeta.append(chips);
      }
      caja.append(tarjeta);
    });
  }

  function pintarFiltroRoles() {
    const select = $("filtro-rol");
    const valor = select.value;
    select.replaceChildren(new Option("Rol: Todos los roles", ""));
    estado.roles.forEach((rol) => select.append(new Option(nombreRol(rol.nombre), rol.nombre)));
    select.value = estado.roles.some((r) => r.nombre === valor) ? valor : "";
  }

  async function cargarRoles() {
    const [roles, permisos] = await Promise.all([api("GET", "/api/roles"), api("GET", "/api/permisos")]);
    for (const r of [roles, permisos]) {
      if (r.status !== 200) return r;
    }
    estado.roles = roles.datos.data || [];
    estado.permisos = permisos.datos.data || [];
    return null;
  }

  async function guardarRol() {
    const rol = rolActual();
    if (!rol || !hayCambiosRol()) return;
    const boton = $("btn-guardar-rol");
    boton.disabled = true;
    const r = await api("PUT", `/api/roles/${rol.id}/permisos`, { permisos: Array.from(estado.permisosPendientes) });
    if (r.status !== 200) {
      boton.disabled = false;
      if (r.status === 403) return mostrarSinPermiso();
      alerta("error", mensajeDe(r, "No se pudieron guardar los permisos."), r.requestId);
      return;
    }
    alerta("exito", `Se guardaron los permisos de ${nombreRol(rol.nombre)}. Aplican desde la próxima petición de cada usuario.`);
    const error = await cargarRoles();
    if (error) alerta("error", mensajeDe(error), error.requestId);
    const actualizado = rolActual();
    estado.permisosPendientes = actualizado ? new Set(actualizado.permisos.map((p) => p.codigo)) : null;
    pintarRoles();
    actualizarBotonRol();
    // Si el rol era uno de los propios, los permisos de quien usa la pantalla pudieron cambiar.
    if ((estado.yo.roles || []).includes(rol.nombre)) await recargarPerfil();
  }

  // ---------- Sesión ----------
  async function recargarPerfil() {
    const me = await api("GET", "/api/auth/me");
    if (me.status !== 200) return me;
    estado.yo = me.datos.data;
    const sesion = leerSesion();
    if (sesion) guardarSesion({ accessToken: sesion.accessToken, user: estado.yo });
    pintarPerfil();
    if (!(estado.yo.permissions || []).includes(PERMISO_ADMIN)) mostrarSinPermiso();
    return null;
  }

  async function salir() {
    const sesion = leerSesion();
    $("btn-salir").disabled = true;
    if (sesion && sesion.accessToken) {
      await pedir("POST", "/api/auth/logout", { refreshToken: sesion.refreshToken }, sesion.accessToken);
    }
    localStorage.removeItem(CLAVE_SESION);
    location.replace(LOGIN);
  }

  // ---------- Arranque ----------
  function conectarEventos() {
    let espera = null;
    $("buscador").addEventListener("input", () => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        estado.pagina = 1;
        pintarUsuarios();
      }, 150);
    });
    ["filtro-rol", "filtro-estado"].forEach((id) =>
      $(id).addEventListener("change", () => {
        estado.pagina = 1;
        pintarUsuarios();
      })
    );
    $("pag-anterior").addEventListener("click", () => {
      estado.pagina -= 1;
      pintarUsuarios();
    });
    $("pag-siguiente").addEventListener("click", () => {
      estado.pagina += 1;
      pintarUsuarios();
    });
    $("btn-nuevo").addEventListener("click", () => abrirDialogo("crear"));
    $("form-usuario").addEventListener("submit", guardarUsuario);
    document.querySelectorAll("#dialogo-usuario [data-cerrar]").forEach((b) =>
      b.addEventListener("click", () => $("dialogo-usuario").close())
    );
    $("btn-guardar-rol").addEventListener("click", guardarRol);
    $("btn-salir").addEventListener("click", salir);
  }

  async function iniciar() {
    $("pie-gateway").textContent = "Gateway: " + gatewayUrl();
    conectarEventos();

    const sesion = leerSesion();
    if (!sesion || !sesion.accessToken) return irAlLogin();

    const errorPerfil = await recargarPerfil();
    if (errorPerfil) {
      $("tabla-usuarios").replaceChildren();
      alerta("error", mensajeDe(errorPerfil, "No se pudo leer tu sesión."), errorPerfil.requestId);
      return;
    }
    if (!(estado.yo.permissions || []).includes(PERMISO_ADMIN)) return;

    $("btn-nuevo").disabled = false;
    const [errorRoles, errorUsuarios] = await Promise.all([cargarRoles(), cargarUsuarios()]);
    const error = errorRoles || errorUsuarios;
    if (error && error.status === 403) return mostrarSinPermiso();
    if (error) alerta("error", mensajeDe(error, "No se pudieron cargar los datos."), error.requestId);
    pintarFiltroRoles();
    pintarRoles();
    pintarUsuarios();
  }

  iniciar();
})();
