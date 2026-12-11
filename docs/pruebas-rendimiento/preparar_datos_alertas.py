"""
Prepara los datos de prueba de Alertas y Analítica (A01 a A15) por el API Gateway.

Crea, usando las APIs de cada servicio (nunca sus bases de datos, RNF02):
  - 5 productos en Productos (códigos PERF-ALE-1 a PERF-ALE-5)
  - 1 bodega en Inventario ("Bodega PERF Alertas") y entradas de stock
  - 4 ventas en Ventas y Pedidos: 3 confirmadas y 1 pendiente

Stock final esperado (umbral de prueba = 5 unidades):
  producto 1: 82  (alto, con ventas)        producto 4: 3  (stock bajo)
  producto 2: 41  (alto, con ventas)        producto 5: 0  (agotado, sin stock)
  producto 3: 6   (próximo a agotarse)

Es casi idempotente: los productos, la bodega y las entradas no se duplican si se
vuelve a ejecutar; las ventas solo se crean si la bodega no tenía ventas todavía.

Uso (desde la raíz del repositorio, con el sistema levantado):
  python docs/pruebas-rendimiento/preparar_datos_alertas.py
  python docs/pruebas-rendimiento/preparar_datos_alertas.py --salida docs/pruebas-rendimiento/resultados/alertas-analitica/datos_alertas.json

Variables de entorno (opcionales): ALERTAS_HOST, ALERTAS_CORREO, ALERTAS_PASSWORD
(las mismas del locustfile). Al final imprime el valor de PRODUCTOS_PERF para las pruebas.
"""
import argparse
import json
import os
import sys

import requests

HOST = os.getenv("ALERTAS_HOST", "http://localhost:8080").rstrip("/")
CORREO = os.getenv("ALERTAS_CORREO", "admin@cottoncloud.com")
PASSWORD = os.getenv("ALERTAS_PASSWORD", "Admin1234*")
TIMEOUT = 15

PRODUCTOS = [
    # código, nombre, precio de venta, unidades de entrada
    ("PERF-ALE-1", "Cuaderno argollado 100 hojas", 2500, 100),
    ("PERF-ALE-2", "Resma de papel carta", 12000, 50),
    ("PERF-ALE-3", "Esfero negro", 1500, 6),
    ("PERF-ALE-4", "Marcador permanente", 800, 3),
    ("PERF-ALE-5", "Carpeta plástica", 3500, 0),
]

# Ventas: (posiciones de producto y cantidades, ¿se confirma?)
VENTAS = [
    ([(0, 10), (1, 5)], True),
    ([(0, 8)], True),
    ([(1, 4)], True),
    ([(0, 2)], False),
]

NOMBRE_BODEGA = "Bodega PERF Alertas"


def fallar(mensaje, respuesta=None):
    detalle = f" -> HTTP {respuesta.status_code}: {respuesta.text[:300]}" if respuesta is not None else ""
    print(f"[ERROR] {mensaje}{detalle}")
    sys.exit(1)


def login():
    r = requests.post(
        f"{HOST}/api/auth/login", json={"correo": CORREO, "password": PASSWORD}, timeout=TIMEOUT
    )
    if r.status_code != 200:
        fallar("No se pudo iniciar sesión en el Gateway", r)
    return {"Authorization": f"Bearer {r.json()['data']['accessToken']}"}


def obtener_o_crear_producto(cab, codigo, nombre, precio):
    r = requests.post(
        f"{HOST}/api/productos",
        json={"codigo": codigo, "nombre": nombre, "precio_venta": precio},
        headers=cab,
        timeout=TIMEOUT,
    )
    if r.status_code == 201:
        return r.json()["id"]
    if r.status_code == 409:  # ya existía: se busca por código
        b = requests.get(
            f"{HOST}/api/productos/buscar", params={"codigo": codigo}, headers=cab, timeout=TIMEOUT
        )
        if b.status_code == 200:
            for p in b.json():
                if p.get("codigo") == codigo:
                    return p["id"]
        fallar(f"El producto {codigo} existe pero no se pudo encontrar", b)
    fallar(f"No se pudo crear el producto {codigo}", r)


def obtener_o_crear_bodega(cab):
    r = requests.get(f"{HOST}/api/inventario/bodegas", headers=cab, timeout=TIMEOUT)
    if r.status_code != 200:
        fallar("No se pudieron listar las bodegas", r)
    for b in r.json():
        if b.get("nombre") == NOMBRE_BODEGA:
            return b["id"], False
    r = requests.post(
        f"{HOST}/api/inventario/bodegas",
        json={"nombre": NOMBRE_BODEGA, "ubicacion": "Pruebas de rendimiento", "activa": True},
        headers=cab,
        timeout=TIMEOUT,
    )
    if r.status_code != 201:
        fallar("No se pudo crear la bodega", r)
    return r.json()["id"], True


def registrar_entrada(cab, producto_id, bodega_id, cantidad):
    r = requests.post(
        f"{HOST}/api/inventario/movimientos",
        json={
            "operacion_id": f"perf-alertas-entrada-{producto_id}-{bodega_id}",
            "producto_id": producto_id,
            "bodega_id": bodega_id,
            "tipo": "ENTRADA",
            "cantidad": cantidad,
        },
        headers=cab,
        timeout=TIMEOUT,
    )
    if r.status_code not in (200, 201):
        fallar(f"No se pudo registrar la entrada del producto {producto_id}", r)


def crear_ventas(cab, ids, bodega_id):
    creadas = []
    for i, (lineas, confirmar) in enumerate(VENTAS, start=1):
        r = requests.post(
            f"{HOST}/api/ventas",
            json={
                "bodega_id": bodega_id,
                "detalles": [{"producto_id": ids[p], "cantidad": c} for p, c in lineas],
            },
            headers=cab,
            timeout=TIMEOUT,
        )
        if r.status_code != 201:
            fallar(f"No se pudo crear la venta {i}", r)
        venta_id = r.json()["id"]
        if confirmar:
            c = requests.post(
                f"{HOST}/api/ventas/{venta_id}/confirmacion",
                json={"operacion_id": f"perf-alertas-conf-{venta_id}"},
                headers=cab,
                timeout=TIMEOUT,
            )
            if c.status_code != 200:
                fallar(f"No se pudo confirmar la venta {venta_id}", c)
        creadas.append({"id": venta_id, "confirmada": confirmar})
    return creadas


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("--salida", help="Archivo JSON donde guardar los datos creados")
    args = parser.parse_args()

    cab = login()
    print(f"[datos] Sesión iniciada en {HOST} como {CORREO}")

    ids = [obtener_o_crear_producto(cab, cod, nom, precio) for cod, nom, precio, _ in PRODUCTOS]
    print(f"[datos] Productos: {ids}")

    bodega_id, bodega_nueva = obtener_o_crear_bodega(cab)
    print(f"[datos] Bodega: {bodega_id} ({'nueva' if bodega_nueva else 'ya existía'})")

    entradas = [(pid, unidades) for pid, (_, _, _, unidades) in zip(ids, PRODUCTOS) if unidades > 0]
    for pid, unidades in entradas:
        registrar_entrada(cab, pid, bodega_id, unidades)
    print(f"[datos] Entradas de stock: {len(entradas)}")

    ventas = crear_ventas(cab, ids, bodega_id) if bodega_nueva else []
    print(f"[datos] Ventas creadas: {len(ventas)}" + ("" if bodega_nueva else " (ya existían)"))

    r = requests.get(
        f"{HOST}/api/inventario/stock", params={"bodega_id": bodega_id}, headers=cab, timeout=TIMEOUT
    )
    stock = {e["producto_id"]: e["cantidad"] for e in r.json()} if r.status_code == 200 else {}
    print(f"[datos] Stock actual: { {pid: stock.get(pid, 0) for pid in ids} }")

    perf = ",".join(str(i) for i in ids)
    print(f"\nPara las pruebas:\n  export PRODUCTOS_PERF={perf}")

    if args.salida:
        os.makedirs(os.path.dirname(args.salida) or ".", exist_ok=True)
        with open(args.salida, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "productos": [
                        {"id": pid, "codigo": cod, "nombre": nom, "precio_venta": precio}
                        for pid, (cod, nom, precio, _) in zip(ids, PRODUCTOS)
                    ],
                    "bodega_id": bodega_id,
                    "ventas": ventas,
                    "stock": {str(pid): stock.get(pid, 0) for pid in ids},
                    "productos_perf": perf,
                },
                f,
                ensure_ascii=False,
                indent=2,
            )
        print(f"[datos] Guardado en {args.salida}")


if __name__ == "__main__":
    main()