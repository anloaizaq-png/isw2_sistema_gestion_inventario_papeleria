"""Registro (logs) de cada petición en la salida estándar (RNF10).

Cada línea incluye el X-Request-Id que genera el API Gateway, para seguir una misma
petición en los logs de varios servicios:
    kubectl logs -n cotton-cloud-paper -l app=productos-service | grep <request_id>
"""
import logging
import time
from contextvars import ContextVar

from fastapi import FastAPI, Request

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("productos")

# Request id de la petición en curso (lo usan las llamadas a otros servicios)
request_id_actual: ContextVar[str] = ContextVar("request_id_actual", default="-")


def registrar_logs(app: FastAPI) -> None:
    @app.middleware("http")
    async def registrar_peticion(request: Request, call_next):
        request_id = request.headers.get("x-request-id", "-")
        request_id_actual.set(request_id)
        inicio = time.perf_counter()
        respuesta = await call_next(request)
        if request.url.path != "/health":  # las sondas de Kubernetes llenarían el log
            logger.info(
                "request_id=%s usuario=%s %s %s -> %s %.0f ms",
                request_id,
                request.headers.get("x-user-id", "-"),
                request.method,
                request.url.path,
                respuesta.status_code,
                (time.perf_counter() - inicio) * 1000,
            )
        respuesta.headers["X-Request-Id"] = request_id
        return respuesta