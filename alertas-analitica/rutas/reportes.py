"""Reportes (RF11) y panel de indicadores (RF14) de Alertas y Analítica.

GET /api/alertas/reportes/existencias                  Stock por producto y bodega
GET /api/alertas/reportes/valorizacion                 Valor del inventario (stock x precio de venta)
GET /api/alertas/reportes/ventas?desde=&hasta=         Unidades e ingresos vendidos por producto
GET /api/alertas/reportes/compras?desde=&hasta=        Órdenes de compra por estado y proveedor
GET /api/alertas/reportes/rotacion?desde=&hasta=&orden=mayor|menor&limite=10
                                                       Productos con mayor o menor rotación
GET /api/alertas/reportes/bajo-stock                   Productos con stock igual o inferior al umbral
GET /api/alertas/panel?desde=&hasta=                   Panel de indicadores (por defecto, mes en curso)

Datos que usa (por API, sin acceder a otras bases de datos, RNF02):
  - Inventario: stock actual.
  - Ventas y Pedidos: ventas confirmadas.
  - Productos: código, nombre, estado y precio de venta.
  - Proveedores y Compras: órdenes de compra.

Reglas:
  - La valorización usa el precio de venta de Productos (decisión del equipo).
  - Bajo stock usa la misma regla que POST /api/alertas/evaluar: umbral activo
    x multiplicador de la temporada vigente, redondeado hacia arriba;
    stock 0 = "agotado", stock <= umbral = "stock_bajo".
  - La rotación usa el mismo cálculo que GET /api/alertas/analitica/rotacion.
  - Productos agotados (panel): productos activos con stock total 0.
  - En existencias y bajo stock el nombre del producto es informativo: si
    Productos no responde, el reporte se entrega sin nombres y con una advertencia.
"""

import math
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from flask import Blueprint, abort, jsonify, request
from werkzeug.exceptions import HTTPException

from clientes.compras import ordenes_en_periodo
from clientes.inventario import stock_agrupado
from clientes.productos import productos_por_id
from clientes.ventas import resumen_por_producto
from database import consultar, consultar_uno
from rutas.analitica import NIVELES, _calcular_rotacion, _hoy, _leer_fecha, _multiplicador_vigente

bp = Blueprint("reportes", __name__, url_prefix="/api/alertas")

DOS_DECIMALES = Decimal("0.01")
LIMITE_MAXIMO = 100
ORDENES_ROTACION = ("mayor", "menor")
ADVERTENCIA_SIN_NOMBRES = "Productos no disponible: el reporte se entrega sin código ni nombre"


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def _ahora():
    return datetime.now(timezone.utc).replace(microsecond=0)


def _decimal(valor):
    """Convierte un número JSON a Decimal (0 si no se puede)."""
    try:
        return Decimal(str(valor))
    except (InvalidOperation, ValueError):
        return Decimal("0")


def _dinero(valor):
    """Redondea a 2 decimales."""
    return valor.quantize(DOS_DECIMALES)


def _periodo(obligatorio=True):
    """Lee desde y hasta de la URL. Si no son obligatorios, por defecto es el mes en curso."""
    desde = _leer_fecha("desde", obligatoria=obligatorio)
    hasta = _leer_fecha("hasta", obligatoria=obligatorio)
    hoy = _hoy()
    if desde is None:
        desde = hoy.replace(day=1)
    if hasta is None:
        hasta = hoy
    if hasta < desde:
        abort(400, "hasta no puede ser anterior a desde")
    return desde, hasta


def _limite():
    valor = request.args.get("limite", "10")
    try:
        limite = int(valor)
    except ValueError:
        abort(400, "limite debe ser un número entero")
    if limite < 1 or limite > LIMITE_MAXIMO:
        abort(400, f"limite debe estar entre 1 y {LIMITE_MAXIMO}")
    return limite


def _productos_opcional():
    """Productos por id; si Productos no responde devuelve None (nombres opcionales)."""
    try:
        return productos_por_id()
    except HTTPException:
        return None


def _datos_producto(productos, producto_id):
    """Código y nombre del producto (None si no se conocen)."""
    producto = (productos or {}).get(producto_id) or {}
    return {"codigo": producto.get("codigo"), "nombre": producto.get("nombre")}


def _filas_bajo_stock(por_producto, por_producto_bodega, multiplicador):
    """Umbrales activos cuyo stock es igual o inferior al umbral aplicado (misma regla que /evaluar)."""
    umbrales = consultar(
        "SELECT producto_id, bodega_id, stock_minimo FROM umbral_stock "
        "WHERE activo = TRUE ORDER BY id"
    )
    filas = []
    for umbral in umbrales:
        producto_id = umbral["producto_id"]
        bodega_id = umbral["bodega_id"]
        if bodega_id is None:
            stock = por_producto.get(producto_id, 0)
        else:
            stock = por_producto_bodega.get((producto_id, bodega_id), 0)

        umbral_aplicado = math.ceil(umbral["stock_minimo"] * multiplicador)
        if stock > umbral_aplicado:
            continue
        filas.append(
            {
                "producto_id": producto_id,
                "bodega_id": bodega_id,
                "stock_actual": stock,
                "umbral_aplicado": umbral_aplicado,
                "tipo": "agotado" if stock <= 0 else "stock_bajo",
            }
        )
    # Primero los agotados y luego los de menor stock
    filas.sort(key=lambda f: (f["tipo"] != "agotado", f["stock_actual"], f["producto_id"]))
    return filas


def _valorizacion(por_producto, productos):
    """Filas de valorización (solo productos con stock) y valor total."""
    filas = []
    total = Decimal("0")
    for producto_id, stock in por_producto.items():
        if stock <= 0:
            continue
        producto = productos.get(producto_id)
        precio = _decimal(producto.get("precio_venta")) if producto else None
        valor = _dinero(precio * stock) if precio is not None else None
        if valor is not None:
            total += valor
        filas.append(
            {
                "producto_id": producto_id,
                **_datos_producto(productos, producto_id),
                "stock_total": stock,
                "precio_venta": _dinero(precio) if precio is not None else None,
                "valor": valor,
            }
        )
    filas.sort(key=lambda f: (-(f["valor"] or 0), f["producto_id"]))
    return filas, _dinero(total)


# ---------------------------------------------------------------------------
# Reportes (RF11)
# ---------------------------------------------------------------------------
@bp.get("/reportes/existencias")
def reporte_existencias():
    por_producto, por_producto_bodega = stock_agrupado()
    productos = _productos_opcional()

    bodegas = {}
    for (producto_id, bodega_id), cantidad in por_producto_bodega.items():
        bodegas.setdefault(producto_id, []).append({"bodega_id": bodega_id, "cantidad": cantidad})

    items = []
    for producto_id in sorted(por_producto):
        items.append(
            {
                "producto_id": producto_id,
                **_datos_producto(productos, producto_id),
                "stock_total": por_producto[producto_id],
                "bodegas": sorted(bodegas.get(producto_id, []), key=lambda b: b["bodega_id"] or 0),
            }
        )

    respuesta = {
        "fecha_generacion": _ahora(),
        "total_productos": len(items),
        "total_unidades": sum(por_producto.values()),
        "items": items,
    }
    if productos is None:
        respuesta["advertencia"] = ADVERTENCIA_SIN_NOMBRES
    return jsonify(respuesta)


@bp.get("/reportes/valorizacion")
def reporte_valorizacion():
    por_producto, _ = stock_agrupado()
    productos = productos_por_id()  # el precio es obligatorio: 503 si Productos no responde
    items, total = _valorizacion(por_producto, productos)
    return jsonify(
        {
            "fecha_generacion": _ahora(),
            "criterio": "precio_venta",
            "valor_total": total,
            "items": items,
        }
    )


@bp.get("/reportes/ventas")
def reporte_ventas():
    desde, hasta = _periodo()
    ventas = resumen_por_producto(desde, hasta)
    productos = _productos_opcional()

    items = []
    total_unidades = 0
    total_ingresos = Decimal("0")
    for producto_id, datos in ventas.items():
        total_unidades += datos["unidades"]
        total_ingresos += datos["ingresos"]
        items.append(
            {
                "producto_id": producto_id,
                **_datos_producto(productos, producto_id),
                "unidades_vendidas": datos["unidades"],
                "ingresos": _dinero(datos["ingresos"]),
            }
        )
    items.sort(key=lambda f: (-f["ingresos"], f["producto_id"]))

    respuesta = {
        "desde": desde,
        "hasta": hasta,
        "total_unidades": total_unidades,
        "total_ingresos": _dinero(total_ingresos),
        "items": items,
    }
    if productos is None:
        respuesta["advertencia"] = ADVERTENCIA_SIN_NOMBRES
    return jsonify(respuesta)


@bp.get("/reportes/compras")
def reporte_compras():
    desde, hasta = _periodo()
    ordenes = ordenes_en_periodo(desde, hasta)

    por_estado = {}
    por_proveedor = {}
    total_comprado = Decimal("0")
    items = []
    for orden in ordenes:
        estado = orden.get("estado")
        total = _decimal(orden.get("total"))
        resumen = por_estado.setdefault(estado, {"ordenes": 0, "total": Decimal("0")})
        resumen["ordenes"] += 1
        resumen["total"] += total

        # Las órdenes canceladas no cuentan como compras realizadas
        if estado != "cancelada":
            total_comprado += total
            proveedor = por_proveedor.setdefault(
                orden.get("proveedor_id"),
                {"proveedor_id": orden.get("proveedor_id"), "ordenes": 0, "total": Decimal("0")},
            )
            proveedor["ordenes"] += 1
            proveedor["total"] += total

        items.append(
            {
                "id": orden.get("id"),
                "proveedor_id": orden.get("proveedor_id"),
                "fecha_creacion": orden.get("fecha_creacion"),
                "estado": estado,
                "total": _dinero(total),
            }
        )

    for resumen in por_estado.values():
        resumen["total"] = _dinero(resumen["total"])
    proveedores = sorted(por_proveedor.values(), key=lambda p: -p["total"])
    for proveedor in proveedores:
        proveedor["total"] = _dinero(proveedor["total"])

    return jsonify(
        {
            "desde": desde,
            "hasta": hasta,
            "numero_ordenes": len(ordenes),
            "total_comprado": _dinero(total_comprado),
            "por_estado": por_estado,
            "por_proveedor": proveedores,
            "items": items,
        }
    )


@bp.get("/reportes/rotacion")
def reporte_rotacion():
    desde, hasta = _periodo()
    orden = request.args.get("orden", "mayor")
    if orden not in ORDENES_ROTACION:
        abort(400, "orden debe ser uno de: " + ", ".join(ORDENES_ROTACION))
    limite = _limite()

    ventas = resumen_por_producto(desde, hasta)
    por_producto, _ = stock_agrupado()
    filas = _calcular_rotacion(ventas, por_producto, set(ventas) | set(por_producto))

    if orden == "menor":
        filas.sort(key=lambda f: (f["indice_rotacion"], f["unidades_vendidas"], f["producto_id"]))
    filas = filas[:limite]

    productos = _productos_opcional()
    for fila in filas:
        fila.update(_datos_producto(productos, fila["producto_id"]))

    respuesta = {"desde": desde, "hasta": hasta, "orden": orden, "items": filas}
    if productos is None:
        respuesta["advertencia"] = ADVERTENCIA_SIN_NOMBRES
    return jsonify(respuesta)


@bp.get("/reportes/bajo-stock")
def reporte_bajo_stock():
    por_producto, por_producto_bodega = stock_agrupado()
    multiplicador = _multiplicador_vigente()
    filas = _filas_bajo_stock(por_producto, por_producto_bodega, multiplicador)

    productos = _productos_opcional()
    for fila in filas:
        fila.update(_datos_producto(productos, fila["producto_id"]))

    respuesta = {
        "fecha_generacion": _ahora(),
        "multiplicador_aplicado": multiplicador,
        "total": len(filas),
        "items": filas,
    }
    if productos is None:
        respuesta["advertencia"] = ADVERTENCIA_SIN_NOMBRES
    return jsonify(respuesta)


# ---------------------------------------------------------------------------
# Panel de indicadores (RF14)
# ---------------------------------------------------------------------------
@bp.get("/panel")
def panel_indicadores():
    desde, hasta = _periodo(obligatorio=False)

    por_producto, por_producto_bodega = stock_agrupado()
    productos = productos_por_id()
    ventas = resumen_por_producto(desde, hasta)

    # Existencias
    productos_con_stock = sum(1 for stock in por_producto.values() if stock > 0)

    # Bajo stock (misma regla que /evaluar), contado por producto
    filas_bajo = _filas_bajo_stock(por_producto, por_producto_bodega, _multiplicador_vigente())
    productos_bajo_stock = len({f["producto_id"] for f in filas_bajo if f["tipo"] == "stock_bajo"})

    # Agotados: productos activos con stock total 0
    productos_agotados = sum(
        1
        for producto_id, producto in productos.items()
        if producto.get("estado") == "activo" and por_producto.get(producto_id, 0) <= 0
    )

    # Valor del inventario (precio de venta)
    _, valor_inventario = _valorizacion(por_producto, productos)

    # Ventas del período
    unidades_vendidas = sum(d["unidades"] for d in ventas.values())
    ingresos = sum((d["ingresos"] for d in ventas.values()), Decimal("0"))

    # Rotación del período
    rotacion = {nivel: 0 for nivel in NIVELES}
    for fila in _calcular_rotacion(ventas, por_producto, set(ventas) | set(por_producto)):
        rotacion[fila["nivel"]] += 1

    # Alertas abiertas
    alertas = consultar_uno(
        "SELECT COUNT(*) AS total FROM alerta WHERE estado IN ('pendiente', 'en_gestion')"
    )

    return jsonify(
        {
            "fecha_generacion": _ahora(),
            "desde": desde,
            "hasta": hasta,
            "existencias": {
                "productos_con_stock": productos_con_stock,
                "total_unidades": sum(por_producto.values()),
            },
            "productos_bajo_stock": productos_bajo_stock,
            "productos_agotados": productos_agotados,
            "valor_inventario": valor_inventario,
            "ventas": {
                "unidades_vendidas": unidades_vendidas,
                "ingresos": _dinero(ingresos),
            },
            "rotacion": rotacion,
            "alertas_abiertas": alertas["total"],
        }
    )