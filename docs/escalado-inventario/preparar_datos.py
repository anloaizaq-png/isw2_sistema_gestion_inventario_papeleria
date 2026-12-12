"""
Prepara los datos de la demostración de escalado de Inventario (RNF05).

Todo pasa por el API Gateway (único punto de entrada, puerto 30080), con el usuario
administrador de desarrollo. Es idempotente: se puede ejecutar varias veces sin duplicar nada.

  - Crea N productos de demostración en Productos (código DEMO-ESC-001 ... si no existen).
  - Crea 2 bodegas de demostración en Inventario (si no existen).
  - Registra una ENTRADA de stock por producto y bodega (operacion_id fijo => idempotente).

Uso:
  python3 -I preparar_datos.py --gateway http://<ip-minikube>:30080 [--productos 20]

Solo usa la biblioteca estándar de Python.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

ADMIN_CORREO = os.getenv("ADMIN_EMAIL", "admin@cottoncloud.com")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "Admin1234*")  # valor de desarrollo de docker-compose.yml
BODEGAS_DEMO = [
    ("Bodega Demo Norte", "Escalado RNF05 - Norte"),
    ("Bodega Demo Sur", "Escalado RNF05 - Sur"),
]


def pedir(gateway, metodo, ruta, token=None, cuerpo=None):
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    req = urllib.request.Request(gateway.rstrip("/") + ruta, data=datos, method=metodo)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as err:
        cuerpo_err = err.read().decode(errors="replace")
        return err.code, cuerpo_err


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--gateway", default=os.getenv("GATEWAY_URL"), required=os.getenv("GATEWAY_URL") is None)
    parser.add_argument("--productos", type=int, default=20)
    parser.add_argument("--cantidad", type=int, default=500, help="unidades iniciales por producto y bodega")
    args = parser.parse_args()

    estado, resp = pedir(args.gateway, "POST", "/api/auth/login",
                         cuerpo={"correo": ADMIN_CORREO, "password": ADMIN_PASSWORD})
    if estado != 200:
        sys.exit(f"No se pudo iniciar sesión en el Gateway ({estado}): {resp}")
    token = resp["data"]["accessToken"]

    # 1. Productos de demostración
    existentes = {}
    pagina = 1
    while True:
        estado, resp = pedir(args.gateway, "GET", f"/api/productos?page={pagina}&limit=100", token)
        if estado != 200:
            sys.exit(f"Error listando productos ({estado}): {resp}")
        for p in resp["data"]:
            existentes[p["codigo"]] = p["id"]
        if pagina * resp["limit"] >= resp["total"]:
            break
        pagina += 1

    producto_ids = []
    for i in range(1, args.productos + 1):
        codigo = f"DEMO-ESC-{i:03d}"
        if codigo not in existentes:
            estado, resp = pedir(args.gateway, "POST", "/api/productos", token, {
                "codigo": codigo,
                "nombre": f"Producto demo escalado {i:03d}",
                "precio_venta": "1000.00",
                "estado": "activo",
            })
            if estado != 201:
                sys.exit(f"Error creando {codigo} ({estado}): {resp}")
            existentes[codigo] = resp["id"]
        producto_ids.append(existentes[codigo])
    print(f"Productos demo: {len(producto_ids)} (ids {producto_ids[0]}..{producto_ids[-1]})")

    # 2. Bodegas de demostración
    estado, bodegas = pedir(args.gateway, "GET", "/api/inventario/bodegas", token)
    if estado != 200:
        sys.exit(f"Error listando bodegas ({estado}): {bodegas}")
    por_nombre = {b["nombre"]: b["id"] for b in bodegas}
    bodega_ids = []
    for nombre, ubicacion in BODEGAS_DEMO:
        if nombre not in por_nombre:
            estado, resp = pedir(args.gateway, "POST", "/api/inventario/bodegas", token,
                                 {"nombre": nombre, "ubicacion": ubicacion, "activa": True})
            if estado != 201:
                sys.exit(f"Error creando bodega {nombre} ({estado}): {resp}")
            por_nombre[nombre] = resp["id"]
        bodega_ids.append(por_nombre[nombre])
    print(f"Bodegas demo: {bodega_ids}")

    # 3. Stock inicial (idempotente por operacion_id)
    for pid in producto_ids:
        for bid in bodega_ids:
            estado, resp = pedir(args.gateway, "POST", "/api/inventario/movimientos", token, {
                "operacion_id": f"demo-escalado-entrada-p{pid}-b{bid}",
                "producto_id": pid,
                "bodega_id": bid,
                "tipo": "ENTRADA",
                "cantidad": args.cantidad,
            })
            if estado != 201:
                sys.exit(f"Error registrando entrada p{pid}/b{bid} ({estado}): {resp}")
    print(f"Existencias listas: {len(producto_ids) * len(bodega_ids)} registros")

    # Archivo que lee locustfile_escalado.py para consultar IDs reales
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "datos_demo.json"), "w") as f:
        json.dump({"producto_ids": producto_ids, "bodega_ids": bodega_ids}, f)


if __name__ == "__main__":
    main()
