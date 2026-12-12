"""
Registro de cada petición con su X-Request-Id.

El Gateway asigna (o reenvía) un X-Request-Id a cada petición y lo propaga a los servicios.
Este middleware lo escribe en el log junto con el método, la ruta, el código y la duración,
así un error que la web muestra como "Ref. <id>" se puede buscar con:

    kubectl logs -n cotton-cloud-paper -l app=inventario-service | grep <id>

También devuelve el mismo X-Request-Id en la respuesta.
"""
import logging
import time
import uuid

from fastapi import FastAPI, Request

logger = logging.getLogger("inventario-service.peticiones")

# Las sondas de Kubernetes llaman /health cada pocos segundos: no se registran para no llenar el log.
_RUTAS_SIN_LOG = {"/health"}


def configurar_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


def registrar_peticiones(app: FastAPI) -> None:
    @app.middleware("http")
    async def _registrar(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        inicio = time.perf_counter()
        try:
            respuesta = await call_next(request)
        except Exception:
            logger.exception(
                "request_id=%s metodo=%s ruta=%s estado=500 usuario=%s",
                request_id, request.method, request.url.path, request.headers.get("x-user-id", "-"),
            )
            raise
        respuesta.headers["X-Request-Id"] = request_id
        if request.url.path not in _RUTAS_SIN_LOG:
            logger.info(
                "request_id=%s metodo=%s ruta=%s estado=%s duracion_ms=%.0f usuario=%s",
                request_id, request.method, request.url.path, respuesta.status_code,
                (time.perf_counter() - inicio) * 1000, request.headers.get("x-user-id", "-"),
            )
        return respuesta
