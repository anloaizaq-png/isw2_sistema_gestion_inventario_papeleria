"""Cliente REST del servicio de Proveedores y Compras.

Se llama directamente por la dirección interna COMPRAS_URL
(Entrega 2, sección 1.2). Ruta usada:

GET /api/compras/ordenes-compra   Lista de órdenes de compra (filtros: estado, proveedor_id):
    [{"id", "proveedor_id", "fecha_creacion", "estado", "total", ...}]

El servicio de Compras no filtra por fecha, así que el filtro por
período se aplica aquí con el campo fecha_creacion.
Se usa en el reporte de compras (RF11).
"""

from datetime import date

import requests
from flask import abort

from config import Config

TIMEOUT = 5  # segundos


def obtener_ordenes():
    """Devuelve la lista de órdenes de compra de Proveedores y Compras.

    Responde 503 si Compras no está disponible y 502 si su respuesta
    no tiene el formato esperado.
    """
    try:
        respuesta = requests.get(
            f"{Config.COMPRAS_URL}/api/compras/ordenes-compra",
            timeout=TIMEOUT,
        )
    except requests.RequestException:
        abort(503, "Proveedores y Compras no disponible")

    if respuesta.status_code != 200:
        abort(502, "Respuesta inesperada del servicio de Proveedores y Compras")
    try:
        ordenes = respuesta.json()
    except ValueError:
        abort(502, "Respuesta inesperada del servicio de Proveedores y Compras")
    if not isinstance(ordenes, list):
        abort(502, "Respuesta inesperada del servicio de Proveedores y Compras")
    return ordenes


def _fecha_de(orden):
    """Toma la fecha (sin hora) de fecha_creacion; None si no se puede leer."""
    valor = orden.get("fecha_creacion")
    if not isinstance(valor, str) or len(valor) < 10:
        return None
    try:
        return date.fromisoformat(valor[:10])
    except ValueError:
        return None


def ordenes_en_periodo(desde, hasta):
    """Órdenes de compra creadas entre desde y hasta (fechas incluidas)."""
    resultado = []
    for orden in obtener_ordenes():
        fecha = _fecha_de(orden)
        if fecha is not None and desde <= fecha <= hasta:
            resultado.append(orden)
    return resultado