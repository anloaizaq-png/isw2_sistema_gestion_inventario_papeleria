/*
 * Cliente del API Gateway para las pantallas de Alertas y Analítica.
 *
 * Se apoya en lo que ya expone web/comun/api.js (window.CCP), sin modificarlo:
 *   - CCP.gatewayUrl()  → URL del Gateway (?gateway=, guardada o <host>:30080).
 *   - CCP.uuid()        → X-Request-Id de cada petición.
 *   - CCP.ApiError      → mismo tipo de error que usan UI.avisoError y UI.marcarErrores.
 *   - CCP.api.get(...)  → se usa para renovar la sesión ante un 401 con la lógica compartida
 *                         (refreshToken, una sola renovación y modal de login si falla).
 *   - Sesión en localStorage "ccp_sesion" (clave documentada en web/README.md).
 *
 * Lo que agrega:
 *   - Métodos put, patch y delete (api.js solo trae get y post).
 *   - Lectura del formato de error del servicio: {"codigo": 400, "mensaje": "..."}
 *     (docs/api/alertas-analitica.md). También entiende {message} del Gateway y {detail}.
 *
 * Uso:
 *   const panel = await AlertasApi.get("/api/alertas/panel");
 *   await AlertasApi.patch(`/api/alertas/${id}/estado`, { estado: "en_gestion" });
 */
(function () {
  "use strict";

  const CLAVE_SESION = "ccp_sesion";

  function tokenActual() {
    try {
      return (JSON.parse(localStorage.getItem(CLAVE_SESION)) || {}).accessToken || null;
    } catch (_) {
      return null;
    }
  }

  const MENSAJES_HTTP = {
    401: "Tu sesión expiró. Vuelve a iniciar sesión.",
    403: "No tienes permiso para esta acción.",
    502: "El servicio no respondió correctamente.",
    503: "El servicio no está disponible en este momento.",
    504: "El servicio tardó demasiado en responder.",
  };

  // Servicio de Alertas: {codigo, mensaje}. Gateway: {message}. Otros servicios: {detail}.
  // Los mensajes 400 del servicio empiezan con el nombre del campo ("stock_minimo es obligatorio..."),
  // así que se devuelve también {campo: mensaje} para marcarlo en el formulario.
  function extraerError(status, cuerpo) {
    let mensaje = "";
    if (cuerpo && typeof cuerpo === "object") {
      if (typeof cuerpo.mensaje === "string") mensaje = cuerpo.mensaje;
      else if (typeof cuerpo.message === "string") mensaje = cuerpo.message;
      else if (typeof cuerpo.detail === "string") mensaje = cuerpo.detail;
    } else if (typeof cuerpo === "string" && cuerpo && cuerpo.length < 300) {
      mensaje = cuerpo;
    }
    if (!mensaje) mensaje = MENSAJES_HTTP[status] || `Error inesperado (HTTP ${status}).`;
    const campos = {};
    const campo = status === 400 && /^([a-z_]+) /.exec(mensaje);
    if (campo) campos[campo[1]] = mensaje;
    return { mensaje, campos };
  }

  async function pedir(metodo, ruta, cuerpo, reintento) {
    const requestId = CCP.uuid();
    const token = tokenActual();
    const cabeceras = { "X-Request-Id": requestId };
    if (cuerpo !== undefined) cabeceras["Content-Type"] = "application/json";
    if (token) cabeceras["Authorization"] = "Bearer " + token;

    let respuesta;
    try {
      respuesta = await fetch(CCP.gatewayUrl() + ruta, {
        method: metodo,
        headers: cabeceras,
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
    } catch (_) {
      throw new CCP.ApiError(0, `No se pudo conectar con el Gateway (${CCP.gatewayUrl()}).`, requestId);
    }

    // Token vencido: una petición cualquiera con el cliente compartido dispara su renovación
    // (o el modal de inicio de sesión si el refreshToken ya no sirve). Si hay token nuevo, se repite.
    if (respuesta.status === 401 && !reintento && token) {
      try {
        await CCP.api.get("/api/auth/me");
      } catch (_) {
        /* el cliente compartido ya pidió iniciar sesión */
      }
      const nuevo = tokenActual();
      if (nuevo && nuevo !== token) return pedir(metodo, ruta, cuerpo, true);
    }

    if (respuesta.status === 204) return null;
    const texto = await respuesta.text();
    let datos = texto;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch (_) {
      /* respuesta sin JSON */
    }
    if (!respuesta.ok) {
      const { mensaje, campos } = extraerError(respuesta.status, datos);
      throw new CCP.ApiError(respuesta.status, mensaje, requestId, campos);
    }
    return datos;
  }

  window.AlertasApi = {
    get: (ruta) => pedir("GET", ruta),
    post: (ruta, cuerpo) => pedir("POST", ruta, cuerpo),
    put: (ruta, cuerpo) => pedir("PUT", ruta, cuerpo),
    patch: (ruta, cuerpo) => pedir("PATCH", ruta, cuerpo),
    delete: (ruta) => pedir("DELETE", ruta),
  };
})();
