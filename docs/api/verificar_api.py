"""
Verificación de la API documentada de Inventario y Ventas a través del API Gateway (RNF08).

Ejecuta el flujo completo y los casos de error de la documentación y comprueba el código HTTP
esperado de cada paso. Sirve para confirmar que docs/api/*.md sigue siendo cierto.

Uso:
  python3 -I docs/api/verificar_api.py --gateway http://<host>:30080 [--salida ejemplos.json]

Requiere que existan productos activos (por ejemplo los DEMO-ESC-* de docs/escalado-inventario).
Solo usa la biblioteca estándar.
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

CORREO = os.getenv("ADMIN_EMAIL", "admin@cottoncloud.com")
PASSWORD = os.getenv("ADMIN_PASSWORD", "Admin1234*")  # valor de desarrollo de docker-compose.yml


class Cliente:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.token = None
        self.registro = []
        self.fallos = 0

    def pedir(self, paso, metodo, ruta, cuerpo=None, esperado=200, auth=True):
        datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
        req = urllib.request.Request(self.base + ruta, data=datos, method=metodo)
        req.add_header("Content-Type", "application/json")
        if auth and self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                codigo, texto = r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            codigo, texto = e.code, e.read().decode()
        try:
            resp = json.loads(texto) if texto else None
        except ValueError:
            resp = texto
        ok = codigo == esperado
        self.fallos += 0 if ok else 1
        print(f"[{'OK ' if ok else 'FALLO'}] {codigo} (esperado {esperado})  {metodo} {ruta}  - {paso}")
        self.registro.append({"paso": paso, "metodo": metodo, "ruta": ruta, "cuerpo": cuerpo,
                              "codigo": codigo, "esperado": esperado, "respuesta": resp})
        return resp

    def comprobar(self, paso, condicion):
        """Comprobación sobre el contenido de respuestas anteriores (no hace petición)."""
        self.fallos += 0 if condicion else 1
        print(f"[{'OK ' if condicion else 'FALLO'}] contenido  - {paso}")
        self.registro.append({"paso": paso, "comprobacion": True, "ok": bool(condicion)})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gateway", default=os.getenv("GATEWAY_URL"), required=os.getenv("GATEWAY_URL") is None)
    ap.add_argument("--salida", default=None, help="archivo JSON con todas las peticiones y respuestas")
    args = ap.parse_args()
    c = Cliente(args.gateway)
    sufijo = str(int(time.time()))

    # Autenticación
    c.pedir("Sin token: el Gateway rechaza", "GET", "/api/inventario/stock", esperado=401, auth=False)
    login = c.pedir("Login", "POST", "/api/auth/login", {"correo": CORREO, "password": PASSWORD}, auth=False)
    c.token = login["data"]["accessToken"]

    productos = c.pedir("Productos activos", "GET", "/api/productos?estado=activo&limit=5")["data"]
    if len(productos) < 2:
        sys.exit("Se necesitan al menos 2 productos activos (ejecute docs/escalado-inventario/preparar_datos.py)")
    p1, p2 = productos[0]["id"], productos[1]["id"]

    # Bodegas
    b1 = c.pedir("Crear bodega", "POST", "/api/inventario/bodegas",
                 {"nombre": f"Bodega Doc A {sufijo}", "ubicacion": "Sede principal", "activa": True}, 201)["id"]
    b2 = c.pedir("Crear bodega", "POST", "/api/inventario/bodegas",
                 {"nombre": f"Bodega Doc B {sufijo}", "ubicacion": "Sede norte", "activa": True}, 201)["id"]
    c.pedir("Validación: bodega sin nombre", "POST", "/api/inventario/bodegas", {"ubicacion": "x"}, 422)
    c.pedir("Listar bodegas", "GET", "/api/inventario/bodegas")

    # Movimientos y existencias
    c.pedir("Entrada de stock", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-entrada-{sufijo}", "producto_id": p1, "bodega_id": b1, "tipo": "ENTRADA", "cantidad": 100}, 201)
    c.pedir("Entrada repetida (idempotente)", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-entrada-{sufijo}", "producto_id": p1, "bodega_id": b1, "tipo": "ENTRADA", "cantidad": 100}, 201)
    c.pedir("Entrada de stock", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-entrada2-{sufijo}", "producto_id": p2, "bodega_id": b1, "tipo": "ENTRADA", "cantidad": 10}, 201)
    c.pedir("Salida mayor al stock", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-salida-{sufijo}", "producto_id": p2, "bodega_id": b1, "tipo": "SALIDA", "cantidad": 999}, 409)
    c.pedir("Producto inexistente", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-noprod-{sufijo}", "producto_id": 999999, "bodega_id": b1, "tipo": "ENTRADA", "cantidad": 1}, 404)
    c.pedir("Bodega inexistente", "POST", "/api/inventario/movimientos",
            {"operacion_id": f"doc-nobod-{sufijo}", "producto_id": p1, "bodega_id": 999999, "tipo": "ENTRADA", "cantidad": 1}, 404)
    c.pedir("Consultar stock", "GET", f"/api/inventario/stock?producto_id={p1}&bodega_id={b1}")
    c.pedir("Disponibilidad suficiente", "GET", f"/api/inventario/disponibilidad?producto_id={p1}&bodega_id={b1}&cantidad=5")
    c.pedir("Disponibilidad insuficiente", "GET", f"/api/inventario/disponibilidad?producto_id={p2}&bodega_id={b1}&cantidad=50")
    c.pedir("Validación: cantidad 0", "GET", f"/api/inventario/disponibilidad?producto_id={p1}&bodega_id={b1}&cantidad=0", esperado=422)

    # Traslados
    c.pedir("Traslado", "POST", "/api/inventario/traslados",
            {"producto_id": p1, "bodega_origen_id": b1, "bodega_destino_id": b2, "cantidad": 30, "operacion_id": f"doc-traslado-{sufijo}"}, 201)
    c.pedir("Traslado repetido (idempotente)", "POST", "/api/inventario/traslados",
            {"producto_id": p1, "bodega_origen_id": b1, "bodega_destino_id": b2, "cantidad": 30, "operacion_id": f"doc-traslado-{sufijo}"}, 201)
    c.pedir("Traslado a la misma bodega", "POST", "/api/inventario/traslados",
            {"producto_id": p1, "bodega_origen_id": b1, "bodega_destino_id": b1, "cantidad": 1}, 400)
    c.pedir("Traslado sin stock suficiente", "POST", "/api/inventario/traslados",
            {"producto_id": p1, "bodega_origen_id": b1, "bodega_destino_id": b2, "cantidad": 10000}, 409)
    c.pedir("Kardex (movimientos del producto)", "GET", f"/api/inventario/movimientos?producto_id={p1}")

    # Ventas
    v1 = c.pedir("Crear venta", "POST", "/api/ventas", {"bodega_id": b1, "detalles": [{"producto_id": p1, "cantidad": 5}]}, 201)
    c.pedir("Validación: venta sin detalles", "POST", "/api/ventas", {"bodega_id": b1, "detalles": []}, 422)
    c.pedir("Consultar venta", "GET", f"/api/ventas/{v1['id']}")
    c.pedir("Venta inexistente", "GET", "/api/ventas/999999", esperado=404)
    c.pedir("Confirmar venta", "POST", f"/api/ventas/{v1['id']}/confirmacion", {"operacion_id": f"doc-conf-{sufijo}"})
    c.pedir("Confirmación repetida (idempotente)", "POST", f"/api/ventas/{v1['id']}/confirmacion", {"operacion_id": f"doc-conf-{sufijo}"})
    c.pedir("Confirmar con otra operación", "POST", f"/api/ventas/{v1['id']}/confirmacion", {"operacion_id": f"doc-conf-otra-{sufijo}"}, 409)
    c.pedir("Stock tras confirmar (descontado)", "GET", f"/api/inventario/stock?producto_id={p1}&bodega_id={b1}")
    c.pedir("Cancelar venta confirmada", "POST", f"/api/ventas/{v1['id']}/cancelacion", {"motivo": "prueba"}, 409)

    # Devoluciones
    det = v1["detalles"][0]["id"]
    c.pedir("Devolución parcial", "POST", f"/api/ventas/{v1['id']}/devoluciones",
            {"operacion_id": f"doc-dev-{sufijo}", "motivo": "Producto defectuoso", "detalles": [{"detalle_venta_id": det, "cantidad": 2}]}, 201)
    c.pedir("Devolución repetida (idempotente)", "POST", f"/api/ventas/{v1['id']}/devoluciones",
            {"operacion_id": f"doc-dev-{sufijo}", "motivo": "Producto defectuoso", "detalles": [{"detalle_venta_id": det, "cantidad": 2}]}, 201)
    c.pedir("Devolución mayor a lo vendido", "POST", f"/api/ventas/{v1['id']}/devoluciones",
            {"operacion_id": f"doc-dev2-{sufijo}", "detalles": [{"detalle_venta_id": det, "cantidad": 10}]}, 409)
    c.pedir("Listar devoluciones", "GET", f"/api/ventas/{v1['id']}/devoluciones")
    c.pedir("Stock tras devolución (reintegrado)", "GET", f"/api/inventario/stock?producto_id={p1}&bodega_id={b1}")

    # Cancelación y stock insuficiente
    v2 = c.pedir("Crear venta", "POST", "/api/ventas", {"bodega_id": b1, "detalles": [{"producto_id": p2, "cantidad": 1}]}, 201)
    c.pedir("Cancelar venta pendiente", "POST", f"/api/ventas/{v2['id']}/cancelacion", {"motivo": "Cliente desiste"})
    c.pedir("Confirmar venta cancelada", "POST", f"/api/ventas/{v2['id']}/confirmacion", {"operacion_id": f"doc-conf-canc-{sufijo}"}, 409)
    c.pedir("Devolución sobre venta no confirmada", "POST", f"/api/ventas/{v2['id']}/devoluciones",
            {"operacion_id": f"doc-dev-canc-{sufijo}", "detalles": [{"detalle_venta_id": v2['detalles'][0]['id'], "cantidad": 1}]}, 409)
    v3 = c.pedir("Crear venta sin stock", "POST", "/api/ventas", {"bodega_id": b1, "detalles": [{"producto_id": p2, "cantidad": 500}]}, 201)
    c.pedir("Confirmar sin stock suficiente", "POST", f"/api/ventas/{v3['id']}/confirmacion", {"operacion_id": f"doc-conf-sin-{sufijo}"}, 409)
    todas = c.pedir("Listar ventas pendientes", "GET", "/api/ventas?estado=pendiente")

    # Paginación opcional: sin limit se devuelve todo (compatibilidad con Analítica)
    pag1 = c.pedir("Listar ventas pendientes, página 1", "GET", "/api/ventas?estado=pendiente&limit=2&offset=0")
    pag2 = c.pedir("Listar ventas pendientes, página 2", "GET", "/api/ventas?estado=pendiente&limit=2&offset=2")
    ids = [v["id"] for v in todas]
    c.comprobar("Sin limit: todas las pendientes, de la más reciente a la más antigua",
                len(ids) >= 2 and ids == sorted(ids, reverse=True) and v3["id"] in ids)
    c.comprobar("Con limit/offset: páginas consecutivas del mismo listado",
                [v["id"] for v in pag1] == ids[0:2] and [v["id"] for v in pag2] == ids[2:4])
    c.pedir("Listar ventas con limit=0", "GET", "/api/ventas?limit=0", esperado=422)
    c.pedir("Listar ventas con limit=501", "GET", "/api/ventas?limit=501", esperado=422)

    if args.salida:
        with open(args.salida, "w") as f:
            json.dump(c.registro, f, ensure_ascii=False, indent=2, default=str)
    print(f"\n{len(c.registro) - c.fallos}/{len(c.registro)} pasos con el código esperado")
    sys.exit(1 if c.fallos else 0)


if __name__ == "__main__":
    main()
