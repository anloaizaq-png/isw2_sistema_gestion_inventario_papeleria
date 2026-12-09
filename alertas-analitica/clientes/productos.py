"""Cliente REST del servicio de Productos.

Se llama directamente por la dirección interna PRODUCTOS_URL
(Entrega 2, sección 1.2). Ruta usada:

GET /api/productos?page=&limit=   Listado paginado (máximo 100 por página):
    {"page", "limit", "total", "data": [{"id", "codigo", "nombre",
                                         "precio_venta", "estado", ...}]}

Se usa en los reportes y el panel de indicadores (RF11 y RF14) para
obtener el nombre, el código y el precio de venta de cada producto.
"""

import requests
from flask import abort

from config import Config

TIMEOUT = 5  # segundos
LIMITE_POR_PAGINA = 100  # máximo que acepta Productos
MAXIMO_PAGINAS = 200  # protección para no quedar en un ciclo infinito


def _pedir_pagina(pagina):
    """Pide una página del listado de productos y devuelve el cuerpo JSON."""
    try:
        respuesta = requests.get(
            f"{Config.PRODUCTOS_URL}/api/productos",
            params={"page": pagina, "limit": LIMITE_POR_PAGINA},
            timeout=TIMEOUT,
        )
    except requests.RequestException:
        abort(503, "Productos no disponible")

    if respuesta.status_code != 200:
        abort(502, "Respuesta inesperada del servicio de Productos")
    try:
        cuerpo = respuesta.json()
    except ValueError:
        abort(502, "Respuesta inesperada del servicio de Productos")
    if not isinstance(cuerpo, dict) or not isinstance(cuerpo.get("data"), list):
        abort(502, "Respuesta inesperada del servicio de Productos")
    return cuerpo


def listar_productos():
    """Devuelve todos los productos, recorriendo todas las páginas.

    Responde 503 si Productos no está disponible y 502 si su respuesta
    no tiene el formato esperado.
    """
    productos = []
    pagina = 1
    while pagina <= MAXIMO_PAGINAS:
        cuerpo = _pedir_pagina(pagina)
        datos = cuerpo["data"]
        productos.extend(datos)

        total = cuerpo.get("total")
        sin_mas_paginas = len(datos) < LIMITE_POR_PAGINA
        completo = isinstance(total, int) and len(productos) >= total
        if sin_mas_paginas or completo:
            break
        pagina += 1
    return productos


def productos_por_id():
    """Devuelve {producto_id: producto} para buscar rápido nombre y precio."""
    return {p["id"]: p for p in listar_productos() if "id" in p}