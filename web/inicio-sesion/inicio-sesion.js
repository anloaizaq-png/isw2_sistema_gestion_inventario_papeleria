/*
 * Inicio de sesión de Cotton Cloud Paper (módulo de Identidad / API Gateway).
 *
 * Endpoints del Gateway que usa:
 *   POST /api/auth/login             correo + contraseña -> accessToken (15 min) y refreshToken (7 días)
 *   GET  /api/auth/me                comprobar si ya hay una sesión válida
 *   POST /api/auth/refresh           renovar una sesión guardada cuyo access token expiró
 *   POST /api/auth/password/forgot   solicitar el enlace de recuperación
 *   POST /api/auth/password/reset    guardar la contraseña nueva con el código de recuperación
 *
 * Contrato compartido con las demás pantallas (web/comun/api.js):
 *   localStorage "ccp_sesion"  = { accessToken, refreshToken, usuario }
 *   localStorage "ccp_gateway" = URL del Gateway (?gateway=<url> la cambia y se recuerda)
 *
 * Parámetros de la dirección:
 *   ?volver=<ruta>   pantalla a la que se vuelve tras iniciar sesión (solo rutas del mismo sitio)
 *   ?token=<código>  abre directamente "restablecer contraseña" (enlace de recuperación)
 *   ?gateway=<url>   URL del Gateway
 *
 * Los textos del servidor se insertan siempre con textContent, nunca como HTML.
 */
(function () {
  "use strict";

  const CLAVE_SESION = "ccp_sesion";
  const CLAVE_GATEWAY = "ccp_gateway";
  // Pantalla de inicio: la primera que el usuario puede ver, en el orden del menú lateral.
  // Así un vendedor (sin alertas:leer) no aterriza en un panel que solo le muestra errores 403.
  const PANTALLAS = [
    ["alertas:leer", "../alertas/"],
    ["productos:leer", "../productos/"],
    ["inventario:leer", "../inventario/"],
    ["ventas:leer", "../ventas/"],
    ["compras:leer", "../compras/"],
    ["usuarios:administrar", "../usuarios-roles/"],
  ];
  const DESTINO_POR_DEFECTO = "../alertas/";
  const PASSWORD_MIN = 8;
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const $ = (id) => document.getElementById(id);
  const parametros = new URLSearchParams(location.search);

  // ---------- Gateway ----------
  // Misma prioridad que web/comun/api.js: ?gateway= (se recuerda), lo guardado, <host>:30080.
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

  // Petición al Gateway. Devuelve { status, datos, requestId, retryAfter }; status 0 = sin conexión.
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
      return {
        status: r.status,
        datos,
        requestId: r.headers.get("X-Request-Id") || requestId,
        retryAfter: parseInt(r.headers.get("Retry-After"), 10) || 0,
      };
    } catch (_) {
      return { status: 0, datos: null, requestId, retryAfter: 0 };
    }
  }

  // ---------- Sesión compartida ----------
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

  // ---------- Destino tras iniciar sesión ----------
  // Solo se aceptan rutas del mismo sitio, para que ?volver= no sirva para redirigir a otra página.
  function destino() {
    const volver = parametros.get("volver");
    if (volver) {
      try {
        const url = new URL(volver, location.href);
        if (url.origin === location.origin && url.pathname !== location.pathname) {
          return url.pathname + url.search + url.hash;
        }
      } catch (_) {
        /* valor inválido: se usa el destino por defecto */
      }
    }
    return destinoPorPermisos();
  }

  function destinoPorPermisos() {
    const usuario = (leerSesion() || {}).usuario || {};
    const permisos = usuario.permissions || [];
    const pantalla = PANTALLAS.find(([permiso]) => permisos.includes(permiso));
    return pantalla ? pantalla[1] : DESTINO_POR_DEFECTO;
  }

  function entrar() {
    location.replace(destino());
  }

  // ---------- Interfaz ----------
  const ESTILOS_ALERTA = {
    error: { clases: "border-error bg-error-bg text-error", icono: "error" },
    aviso: { clases: "border-warning bg-warning-bg text-warning", icono: "schedule" },
    exito: { clases: "border-success bg-success-bg text-success", icono: "check_circle" },
    info: { clases: "border-rose-primary bg-cotton-pink text-plum-ink", icono: "info" },
  };
  let temporizador = null;

  function mostrarAlerta(tipo, texto, requestId) {
    const caja = $("alerta");
    const estilo = ESTILOS_ALERTA[tipo] || ESTILOS_ALERTA.info;
    caja.className = "rounded-control border-l-4 px-4 py-3 flex items-start gap-3 " + estilo.clases;
    caja.setAttribute("role", tipo === "error" ? "alert" : "status");
    $("alerta-icono").textContent = estilo.icono;
    $("alerta-texto").textContent = texto;
    const ref = $("alerta-ref");
    ref.hidden = !requestId;
    ref.textContent = requestId ? "Ref. " + requestId : "";
    caja.hidden = false;
  }

  function ocultarAlerta() {
    $("alerta").hidden = true;
  }

  function errorCampo(id, mensaje) {
    const input = $(id);
    const caja = $(id + "-error");
    input.setAttribute("aria-invalid", mensaje ? "true" : "false");
    if (mensaje) input.setAttribute("aria-describedby", id + "-error");
    else input.removeAttribute("aria-describedby");
    caja.textContent = mensaje || "";
    caja.hidden = !mensaje;
    return !mensaje;
  }

  function cargando(boton, activo) {
    boton.disabled = activo;
    boton.querySelector("[data-cargando]").hidden = !activo;
  }

  const VISTAS = {
    login: { form: "vista-login", subtitulo: "Sistema de Gestión de Inventarios para Papelería", foco: "login-email" },
    recuperar: { form: "vista-recuperar", subtitulo: "Recuperar contraseña", foco: "recuperar-email" },
    restablecer: { form: "vista-restablecer", subtitulo: "Restablecer contraseña", foco: "restablecer-password" },
  };

  function mostrarVista(nombre, conservarAlerta) {
    for (const [clave, v] of Object.entries(VISTAS)) $(v.form).hidden = clave !== nombre;
    $("subtitulo").textContent = VISTAS[nombre].subtitulo;
    if (!conservarAlerta) ocultarAlerta();
    const foco = $(VISTAS[nombre].foco);
    if (foco && !foco.closest("[hidden]")) foco.focus();
  }

  function mensajeDe(respuesta, porDefecto) {
    return (respuesta.datos && respuesta.datos.message) || porDefecto;
  }

  function mensajeSinConexion() {
    return `No se pudo conectar con el Gateway (${gatewayUrl()}). Verifica que el sistema esté desplegado.`;
  }

  // Mensaje y botón bloqueados durante el tiempo que indica Retry-After (429).
  function bloquearPorIntentos(boton, segundos, textoBase) {
    clearInterval(temporizador);
    let restantes = segundos;
    boton.disabled = true;
    const pintar = () => {
      const min = Math.floor(restantes / 60);
      const seg = String(restantes % 60).padStart(2, "0");
      mostrarAlerta("aviso", `${textoBase} Podrás intentarlo de nuevo en ${min}:${seg}.`);
    };
    pintar();
    temporizador = setInterval(() => {
      restantes -= 1;
      if (restantes <= 0) {
        clearInterval(temporizador);
        boton.disabled = false;
        ocultarAlerta();
        return;
      }
      pintar();
    }, 1000);
  }

  // Mostrar u ocultar contraseña (botón del ojo de la plantilla)
  document.querySelectorAll("[data-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = $(btn.dataset.toggle);
      const mostrar = input.type === "password";
      input.type = mostrar ? "text" : "password";
      btn.querySelector(".material-symbols-outlined").textContent = mostrar ? "visibility_off" : "visibility";
      btn.setAttribute("aria-label", mostrar ? "Ocultar contraseña" : "Mostrar contraseña");
    });
  });

  // ---------- Vista: iniciar sesión ----------
  $("vista-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const boton = $("btn-login");
    if (boton.disabled) return;
    ocultarAlerta();

    const correo = $("login-email").value.trim().toLowerCase();
    const password = $("login-password").value;
    const correoOk = errorCampo("login-email", !correo ? "Escribe tu correo." : !EMAIL_REGEX.test(correo) ? "El correo no tiene un formato válido." : "");
    const passwordOk = errorCampo("login-password", password ? "" : "Escribe tu contraseña.");
    if (!correoOk || !passwordOk) return;

    cargando(boton, true);
    const r = await pedir("POST", "/api/auth/login", { correo, password });
    cargando(boton, false);

    if (r.status === 200 && r.datos && r.datos.data) {
      guardarSesion(r.datos.data);
      mostrarAlerta("exito", `Bienvenida/o, ${r.datos.data.user.nombre}. Entrando…`);
      entrar();
      return;
    }

    $("login-password").value = "";
    switch (r.status) {
      case 0:
        mostrarAlerta("error", mensajeSinConexion(), r.requestId);
        break;
      case 401:
        mostrarAlerta("error", "Correo o contraseña incorrectos.");
        $("login-password").focus();
        break;
      case 403:
        mostrarAlerta("error", "Tu cuenta está inactiva. Pide a un administrador que la active.");
        break;
      case 429:
        bloquearPorIntentos(boton, r.retryAfter || 60, "Demasiados intentos fallidos con esta cuenta.");
        break;
      default:
        mostrarAlerta("error", mensajeDe(r, `No se pudo iniciar sesión (HTTP ${r.status}).`), r.requestId);
    }
  });

  // ---------- Vista: recuperar contraseña ----------
  $("ir-recuperar").addEventListener("click", (e) => {
    e.preventDefault();
    $("recuperar-email").value = $("login-email").value.trim();
    mostrarVista("recuperar");
  });

  document.querySelectorAll("[data-volver-login]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      history.replaceState(null, "", location.pathname + quitarParametro("token"));
      mostrarVista("login");
    })
  );

  $("vista-recuperar").addEventListener("submit", async (e) => {
    e.preventDefault();
    const boton = $("btn-recuperar");
    if (boton.disabled) return;
    ocultarAlerta();

    const correo = $("recuperar-email").value.trim().toLowerCase();
    if (!errorCampo("recuperar-email", !EMAIL_REGEX.test(correo) ? "Escribe un correo válido." : "")) return;

    cargando(boton, true);
    const r = await pedir("POST", "/api/auth/password/forgot", { correo });
    cargando(boton, false);

    if (r.status === 200) {
      // El Gateway responde lo mismo exista o no el correo, para no revelar qué cuentas existen.
      // Fuera de producción (sin servicio de correo) devuelve el código para poder continuar.
      if (r.datos && r.datos.debugToken) {
        prepararRestablecer(r.datos.debugToken);
        mostrarVista("restablecer", true);
        mostrarAlerta("info", "Modo de desarrollo: no hay envío de correos, así que el código de recuperación ya se completó.");
      } else {
        mostrarAlerta("exito", mensajeDe(r, "Si el correo está registrado, se generó un enlace de recuperación."));
      }
    } else if (r.status === 429) {
      bloquearPorIntentos(boton, r.retryAfter || 60, "Se alcanzó el límite de solicitudes de recuperación.");
    } else if (r.status === 0) {
      mostrarAlerta("error", mensajeSinConexion(), r.requestId);
    } else {
      mostrarAlerta("error", mensajeDe(r, `No se pudo procesar la solicitud (HTTP ${r.status}).`), r.requestId);
    }
  });

  // ---------- Vista: restablecer contraseña ----------
  function prepararRestablecer(token) {
    $("restablecer-token").value = token || "";
    // Si el código llegó en el enlace o desde el Gateway no hace falta mostrar el campo
    $("campo-token").hidden = Boolean(token);
  }

  function quitarParametro(nombre) {
    const p = new URLSearchParams(location.search);
    p.delete(nombre);
    const texto = p.toString();
    return texto ? "?" + texto : "";
  }

  function validarPassword(password) {
    if (password.length < PASSWORD_MIN) return `Usa al menos ${PASSWORD_MIN} caracteres.`;
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Incluye al menos una letra y un número.";
    if (new TextEncoder().encode(password).length > 72) return "La contraseña es demasiado larga.";
    return "";
  }

  $("vista-restablecer").addEventListener("submit", async (e) => {
    e.preventDefault();
    const boton = $("btn-restablecer");
    if (boton.disabled) return;
    ocultarAlerta();

    const token = $("restablecer-token").value.trim();
    const password = $("restablecer-password").value;
    const confirmacion = $("restablecer-confirmacion").value;
    const tokenOk = errorCampo("restablecer-token", token ? "" : "Pega el código de recuperación.");
    const passwordOk = errorCampo("restablecer-password", validarPassword(password));
    const confirmacionOk = errorCampo("restablecer-confirmacion", password === confirmacion ? "" : "Las contraseñas no coinciden.");
    if (!tokenOk) $("campo-token").hidden = false;
    if (!tokenOk || !passwordOk || !confirmacionOk) return;

    cargando(boton, true);
    const r = await pedir("POST", "/api/auth/password/reset", { token, nuevaPassword: password });
    cargando(boton, false);

    if (r.status === 200) {
      localStorage.removeItem(CLAVE_SESION); // el Gateway revocó todas las sesiones
      $("restablecer-password").value = "";
      $("restablecer-confirmacion").value = "";
      history.replaceState(null, "", location.pathname + quitarParametro("token"));
      mostrarVista("login", true);
      mostrarAlerta("exito", "Contraseña actualizada. Inicia sesión con la contraseña nueva.");
    } else if (r.status === 400 && r.datos && r.datos.error === "WeakPassword") {
      errorCampo("restablecer-password", r.datos.message);
    } else if (r.status === 400 && r.datos && r.datos.error === "InvalidToken") {
      prepararRestablecer("");
      mostrarAlerta("error", "El código de recuperación no es válido, ya se usó o expiró. Solicita uno nuevo.");
    } else if (r.status === 0) {
      mostrarAlerta("error", mensajeSinConexion(), r.requestId);
    } else {
      mostrarAlerta("error", mensajeDe(r, `No se pudo restablecer la contraseña (HTTP ${r.status}).`), r.requestId);
    }
  });

  // ---------- Arranque ----------
  // Si ya hay una sesión válida (o renovable) se entra directamente.
  async function sesionVigente() {
    const sesion = leerSesion();
    if (!sesion || !sesion.accessToken) return false;
    const me = await pedir("GET", "/api/auth/me", undefined, sesion.accessToken);
    if (me.status === 200) {
      if (me.datos && me.datos.data) guardarSesion({ accessToken: sesion.accessToken, user: me.datos.data });
      return true;
    }
    if (me.status === 401 && sesion.refreshToken) {
      const r = await pedir("POST", "/api/auth/refresh", { refreshToken: sesion.refreshToken });
      if (r.status === 200 && r.datos && r.datos.data) {
        guardarSesion(r.datos.data);
        return true;
      }
    }
    if (me.status !== 0) localStorage.removeItem(CLAVE_SESION);
    return false;
  }

  async function iniciar() {
    $("gateway-url").textContent = "Gateway: " + gatewayUrl();

    const token = parametros.get("token");
    if (token) {
      prepararRestablecer(token);
      mostrarVista("restablecer");
      return;
    }
    if (location.hash === "#recuperar") {
      mostrarVista("recuperar");
      return;
    }
    mostrarVista("login");
    if (parametros.get("sesion") === "expirada") {
      mostrarAlerta("info", "Tu sesión terminó. Vuelve a iniciar sesión para continuar.");
    }
    if (await sesionVigente()) entrar();
  }

  iniciar();
})();
