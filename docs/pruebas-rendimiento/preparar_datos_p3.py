"""
Prepara los datos de una ronda de pruebas P3-01 a P3-15 (Inventario y Ventas).

Todo pasa por el API Gateway. Crea en cada ronda dos bodegas nuevas, de modo que las
rondas no se mezclan entre sí, y escribe datos_p3.json, que lee locustfile_inventario_ventas.py.

  - Productos: usa los DEMO-ESC-001..020 (los crea si no existen).
  - Stock "amplio": 1.000.000 unidades de los productos 1..19 en las dos bodegas (consultas,
    traslados y ventas normales no se quedan sin stock).
  - Stock "escaso": 150 unidades del producto 20 en la bodega A (P3-06) y otras 150 en la B (P3-12).
    Se agotan durante la prueba: a partir de ahí lo correcto es 409, nunca stock negativo.
  - Venta confirmada de 40 unidades para P3-14 (devoluciones concurrentes con operacion_id repetido).
  - 200 ventas pendientes iniciales para que P3-10 consulte un histórico realista.

Uso: python3 -I preparar_datos_p3.py --gateway URL --ronda antes
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

CORREO = os.getenv("ADMIN_EMAIL", "admin@cottoncloud.com")
PASSWORD = os.getenv("ADMIN_PASSWORD", "Admin1234*")  # valor de desarrollo de docker-compose.yml
STOCK_AMPLIO = 1_000_000
STOCK_ESCASO = 150
VENTAS_HISTORICO = 200


def pedir(base, metodo, ruta, token=None, cuerpo=None, esperado=(200, 201)):
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    req = urllib.request.Request(base + ruta, data=datos, method=metodo)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            codigo, texto = r.status, r.read()
    except urllib.error.HTTPError as e:
        codigo, texto = e.code, e.read()
    if codigo not in esperado:
        sys.exit(f"{metodo} {ruta} -> {codigo}: {texto[:300]!r}")
    return json.loads(texto or b"null")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gateway", required=True)
    ap.add_argument("--ronda", required=True)
    args = ap.parse_args()
    gw = args.gateway.rstrip("/")

    token = pedir(gw, "POST", "/api/auth/login", cuerpo={"correo": CORREO, "password": PASSWORD})["data"]["accessToken"]

    # Productos
    existentes = {}
    pagina = 1
    while True:
        r = pedir(gw, "GET", f"/api/productos?page={pagina}&limit=100", token)
        existentes.update({p["codigo"]: p["id"] for p in r["data"]})
        if pagina * r["limit"] >= r["total"]:
            break
        pagina += 1
    productos = []
    for i in range(1, 21):
        codigo = f"DEMO-ESC-{i:03d}"
        if codigo not in existentes:
            existentes[codigo] = pedir(gw, "POST", "/api/productos", token, {
                "codigo": codigo, "nombre": f"Producto demo escalado {i:03d}",
                "precio_venta": "1000.00", "estado": "activo"})["id"]
        productos.append(existentes[codigo])
    amplios, escaso = productos[:19], productos[19]

    # Bodegas propias de la ronda
    bodega_a = pedir(gw, "POST", "/api/inventario/bodegas", token,
                     {"nombre": f"P3 {args.ronda} A", "ubicacion": "Pruebas de rendimiento", "activa": True})["id"]
    bodega_b = pedir(gw, "POST", "/api/inventario/bodegas", token,
                     {"nombre": f"P3 {args.ronda} B", "ubicacion": "Pruebas de rendimiento", "activa": True})["id"]

    def entrada(producto, bodega, cantidad):
        pedir(gw, "POST", "/api/inventario/movimientos", token, {
            "operacion_id": f"p3-{args.ronda}-entrada-p{producto}-b{bodega}",
            "producto_id": producto, "bodega_id": bodega, "tipo": "ENTRADA", "cantidad": cantidad})

    for p in amplios:
        entrada(p, bodega_a, STOCK_AMPLIO)
        entrada(p, bodega_b, STOCK_AMPLIO)
    entrada(escaso, bodega_a, STOCK_ESCASO)  # P3-06 (descuentos directos)
    entrada(escaso, bodega_b, STOCK_ESCASO)  # P3-12 (confirmaciones de venta)

    # Venta confirmada para P3-14
    v = pedir(gw, "POST", "/api/ventas", token, {"bodega_id": bodega_a, "detalles": [{"producto_id": amplios[0], "cantidad": 40}]})
    pedir(gw, "POST", f"/api/ventas/{v['id']}/confirmacion", token, {"operacion_id": f"p3-{args.ronda}-prep-conf-{v['id']}"})

    # Histórico de ventas pendientes para P3-10
    for i in range(VENTAS_HISTORICO):
        pedir(gw, "POST", "/api/ventas", token, {"bodega_id": bodega_a,
              "detalles": [{"producto_id": amplios[i % len(amplios)], "cantidad": 1 + i % 3}]})

    datos = {
        "ronda": args.ronda,
        "bodega_a": bodega_a,
        "bodega_b": bodega_b,
        "productos_amplios": amplios,
        "producto_escaso": escaso,
        "stock_escaso_inicial": STOCK_ESCASO,
        "venta_p3_14": {"id": v["id"], "detalle_venta_id": v["detalles"][0]["id"], "cantidad_vendida": 40},
    }
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "datos_p3.json"), "w") as f:
        json.dump(datos, f, indent=2)
    print(f"Ronda '{args.ronda}': bodegas {bodega_a}/{bodega_b}, producto escaso {escaso}, venta P3-14 {v['id']}")


if __name__ == "__main__":
    main()
