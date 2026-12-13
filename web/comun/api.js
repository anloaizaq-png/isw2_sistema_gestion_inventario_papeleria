/*
 * Cliente del API Gateway para la aplicación web de Cotton Cloud Paper (RNF17).
 *
 * Cualquier pantalla puede usarlo:
 *   <script src="../comun/api.js"></script>
 *   const ventas = await CCP.api.get("/api/ventas?limit=20");
 *
 * Reglas del contrato web–Gateway (ver docs/arquitectura/seccion-inventario-ventas.md, sección 4):
 *   - Todas las peticiones van al Gateway; la web nunca llama a un servicio interno.
 *   - Sesión con accessToken (15 min) y refreshToken (7 días). Ante un 401 se renueva una vez y se reintenta.
 *   - Cada petición lleva un X-Request-Id propio, que se muestra en los errores para buscarlo en los logs.
 *   - Las acciones se ocultan según los permisos de GET /api/auth/me; el Gateway igual las bloquea (403).
 */
(function () {
  "use strict";

  const CLAVE_SESION = "ccp_sesion";
  const CLAVE_GATEWAY = "ccp_gateway";

  // ---------- URL del Gateway ----------
  // Prioridad: ?gateway=<url> en la dirección (se recuerda), luego lo guardado, luego <host>:30080 (NodePort).
  function gatewayUrl() {
    const desdeUrl = new URLSearchParams(location.search).get("gateway");
    if (desdeUrl) localStorage.setItem(CLAVE_GATEWAY, desdeUrl.replace(/\/+$/, ""));
    const guardado = localStorage.getItem(CLAVE_GATEWAY);
    if (guardado) return guardado;
    const host = location.hostname || "localhost";
    return `http://${host}:30080`;
  }

  // ---------- Sesión ----------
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

  function cerrarSesionLocal() {
    localStorage.removeItem(CLAVE_SESION);
    perfilCache = null;
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  // ---------- Errores ----------
  class ApiError extends Error {
    constructor(status, mensaje, requestId, campos) {
      super(mensaje);
      this.status = status;
      this.requestId = requestId;
      this.campos = campos || {}; // { nombreCampo: "motivo" } en errores 422
    }
  }

  // Gateway: {message}. Servicios FastAPI: {detail: "texto"} o, en 422, {detail: [{loc, msg}]}.
  function extraerError(status, cuerpo) {
    const campos = {};
    let mensaje = "";
    if (cuerpo && typeof cuerpo === "object") {
      if (Array.isArray(cuerpo.detail)) {
        const partes = cuerpo.detail.map((e) => {
          const campo = (e.loc || []).filter((p) => p !== "body" && p !== "query").join(".");
          if (campo) campos[campo] = e.msg;
          return campo ? `${campo}: ${e.msg}` : e.msg;
        });
        mensaje = "Revisa los datos: " + partes.join("; ");
      } else if (typeof cuerpo.detail === "string") {
        mensaje = cuerpo.detail;
      } else if (cuerpo.message) {
        mensaje = cuerpo.message;
      }
    } else if (typeof cuerpo === "string" && cuerpo) {
      mensaje = cuerpo;
    }
    if (!mensaje) {
      mensaje = {
        401: "Tu sesión expiró. Vuelve a iniciar sesión.",
        403: "No tienes permiso para esta acción.",
        502: "El servicio no respondió correctamente.",
        503: "El servicio no está disponible en este momento.",
        504: "El servicio tardó demasiado en responder.",
      }[status] || `Error inesperado (HTTP ${status}).`;
    }
    return { mensaje, campos };
  }

  // ---------- Peticiones ----------
  let renovando = null; // una sola renovación aunque fallen varias peticiones a la vez
  let alPerderSesion = null; // lo define la pantalla para pedir login

  async function renovarToken() {
    const sesion = leerSesion();
    if (!sesion || !sesion.refreshToken) return false;
    if (!renovando) {
      renovando = fetch(gatewayUrl() + "/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Request-Id": uuid() },
        body: JSON.stringify({ refreshToken: sesion.refreshToken }),
      })
        .then(async (r) => {
          if (!r.ok) return false;
          const json = await r.json();
          guardarSesion(json.data);
          return true;
        })
        .catch(() => false)
        .finally(() => {
          setTimeout(() => (renovando = null), 0);
        });
    }
    return renovando;
  }

  async function pedir(metodo, ruta, cuerpo, reintento) {
    const requestId = uuid();
    const sesion = leerSesion();
    const cabeceras = { "X-Request-Id": requestId };
    if (cuerpo !== undefined) cabeceras["Content-Type"] = "application/json";
    if (sesion && sesion.accessToken) cabeceras["Authorization"] = "Bearer " + sesion.accessToken;

    let respuesta;
    try {
      respuesta = await fetch(gatewayUrl() + ruta, {
        method: metodo,
        headers: cabeceras,
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
    } catch (_) {
      throw new ApiError(0, `No se pudo conectar con el Gateway (${gatewayUrl()}).`, requestId);
    }

    if (respuesta.status === 401 && !reintento && ruta !== "/api/auth/login") {
      if (await renovarToken()) return pedir(metodo, ruta, cuerpo, true);
      cerrarSesionLocal();
      if (alPerderSesion) alPerderSesion();
    }

    const texto = await respuesta.text();
    let datos = texto;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch (_) {
      /* respuesta sin JSON */
    }
    if (!respuesta.ok) {
      const { mensaje, campos } = extraerError(respuesta.status, datos);
      throw new ApiError(respuesta.status, mensaje, requestId, campos);
    }
    return datos;
  }

  // ---------- Autenticación y permisos ----------
  let perfilCache = null;

  async function iniciarSesion(correo, password) {
    const r = await pedir("POST", "/api/auth/login", { correo, password });
    guardarSesion(r.data);
    perfilCache = null;
    return r.data;
  }

  async function cerrarSesion() {
    try {
      await pedir("POST", "/api/auth/logout", {}, true);
    } catch (_) {
      /* aunque falle en el servidor, la sesión local se cierra */
    }
    cerrarSesionLocal();
  }

  async function perfil() {
    if (!perfilCache) perfilCache = (await pedir("GET", "/api/auth/me")).data;
    return perfilCache;
  }

  function tiene(permiso) {
    return !!(perfilCache && (perfilCache.permissions || []).includes(permiso));
  }

  window.CCP = {
    gatewayUrl,
    uuid,
    ApiError,
    haySesion: () => !!(leerSesion() || {}).accessToken,
    iniciarSesion,
    cerrarSesion,
    perfil,
    tiene,
    alPerderSesion: (fn) => (alPerderSesion = fn),
    api: {
      get: (ruta) => pedir("GET", ruta),
      post: (ruta, cuerpo) => pedir("POST", ruta, cuerpo === undefined ? {} : cuerpo),
    },
  };
})();
