"""Registro (logs) de cada petición en la salida estándar (RNF10).

Mismo formato que los servicios de Productos y de Proveedores y Compras.
Cada línea incluye el X-Request-Id que genera el API Gateway, para seguir una
misma petición en los logs de varios servicios:
    docker compose logs analitica-service | grep <request_id>
    kubectl logs -n cotton-cloud-paper -l app=analitica-service | grep <request_id>
"""

import logging
import time

from flask import g, request

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("alertas")


def registrar_logs(app):
    """Registra una línea por petición (excepto /health) y devuelve el X-Request-Id."""

    @app.before_request
    def iniciar_registro():
        g.request_id = request.headers.get("X-Request-Id", "-")
        g.inicio = time.perf_counter()

    @app.after_request
    def registrar_peticion(respuesta):
        request_id = g.get("request_id", "-")
        if request.path != "/health":  # las sondas de Kubernetes llenarían el log
            inicio = g.get("inicio", time.perf_counter())
            logger.info(
                "request_id=%s usuario=%s %s %s -> %s %.0f ms",
                request_id,
                request.headers.get("X-User-Id", "-"),
                request.method,
                request.path,
                respuesta.status_code,
                (time.perf_counter() - inicio) * 1000,
            )
        respuesta.headers["X-Request-Id"] = request_id
        return respuesta