"""Corte rápido (circuit breaker) para las llamadas a otros servicios.

Optimización de la Entrega 4, a partir de la prueba A06: con Inventario detenido,
cada petición esperaba a que fallara la conexión (unos 2 s) y, con 2 procesos de
gunicorn, las demás hacían fila hasta que el API Gateway las cortaba a los 10 s (504).

Ahora, cuando una llamada a un servicio falla por conexión, durante los siguientes
TIEMPO_ABIERTO segundos las peticiones que lo necesitan responden 503 de inmediato,
sin volver a intentar conectarse. Pasado ese tiempo se vuelve a intentar: si el
servicio ya responde, todo sigue normal (se recupera solo).

El estado es propio de cada proceso de gunicorn; no se comparte entre réplicas.
"""

import threading
import time

import requests
from flask import abort

TIEMPO_ABIERTO = 10  # segundos sin intentar conectarse tras un fallo
TIMEOUT = (2, 5)  # segundos: (conectar, esperar la respuesta)

_bloqueo = threading.Lock()
_abierto_hasta = {}  # {nombre del servicio: instante hasta el que no se intenta}


def consultar_servicio(nombre, url, params=None):
    """GET a otro servicio con corte rápido.

    Responde 503 "<nombre> no disponible" si el servicio no responde o si falló
    hace menos de TIEMPO_ABIERTO segundos. Devuelve la respuesta en otro caso.
    """
    if _abierto_hasta.get(nombre, 0) > time.monotonic():
        abort(503, f"{nombre} no disponible")

    try:
        respuesta = requests.get(url, params=params, timeout=TIMEOUT)
    except requests.RequestException:
        with _bloqueo:
            _abierto_hasta[nombre] = time.monotonic() + TIEMPO_ABIERTO
        abort(503, f"{nombre} no disponible")

    _abierto_hasta.pop(nombre, None)
    return respuesta