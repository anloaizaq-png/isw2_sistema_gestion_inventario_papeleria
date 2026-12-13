"""
Pruebas de rendimiento P3-01 a P3-15: Inventario y Ventas (RNF06, RNF11).

Se ejecutan contra el sistema desplegado, siempre a través del API Gateway (NodePort 30080),
con usuarios autenticados por JWT. Los IDs de bodegas, productos y ventas salen de datos_p3.json
(generado por preparar_datos_p3.py), así que cada ronda trabaja con datos propios.

Cada escenario se ejecuta por separado con --tags (ver ejecutar_p3.sh):

  P3-01  GET  /api/inventario/stock (producto y bodega)  Carga normal   10 u  2/s  1m
  P3-02  GET  /api/inventario/stock (todas)              Carga pico     40 u  5/s  1m
  P3-03  GET  /api/inventario/stock (por bodega)         Estrés         80 u 10/s  2m
  P3-04  GET  /api/inventario/disponibilidad             Carga normal   10 u  2/s  1m
  P3-05  GET  /api/inventario/disponibilidad             Carga pico     40 u  5/s  1m
  P3-06  POST /api/inventario/descuentos (stock escaso)  Carga normal    5 u  1/s  1m
  P3-07  POST /api/inventario/descuentos (op repetidas)  Estrés         30 u  5/s  2m
  P3-08  POST /api/inventario/traslados (A<->B)          Carga pico     20 u  4/s  1m
  P3-09  POST /api/ventas                                 Carga normal   10 u  2/s  1m
  P3-10  GET  /api/ventas?estado=                         Carga pico     40 u  5/s  1m
  P3-11  POST /api/ventas/{id}/confirmacion               Carga normal    5 u  1/s  1m
  P3-12  POST /api/ventas/{id}/confirmacion (escaso)      Estrés         30 u  5/s  2m
  P3-13  POST /api/ventas/{id}/devoluciones               Carga normal    5 u  1/s  1m
  P3-14  POST /api/ventas/{id}/devoluciones (op repet.)   Estrés         20 u  4/s  1m
  P3-15  POST /api/ventas/{id}/confirmacion (2 ítems)     Pico integr.   40 u  5/s  1m

Criterio de éxito de cada petición: el código HTTP esperado según las reglas de negocio
(un 409 solo es éxito donde el rechazo es el comportamiento correcto, por ejemplo stock agotado).
La consistencia de los datos se comprueba aparte, en la base de datos (verificar_consistencia_p3.py).
"""

import json
import os
import random
import uuid

from locust import HttpUser, between, tag, task

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "datos_p3.json")) as f:
    D = json.load(f)

RONDA = D["ronda"]
BA, BB = D["bodega_a"], D["bodega_b"]
BODEGAS = [BA, BB]
AMPLIOS = D["productos_amplios"]
ESCASO = D["producto_escaso"]
V14 = D["venta_p3_14"]
POOL_DESCUENTOS = [f"p3-07-{RONDA}-pool-{i}" for i in range(14)]
POOL_DEVOLUCIONES = [f"p3-14-{RONDA}-pool-{i}" for i in range(10)]

CORREO = os.getenv("ADMIN_EMAIL", "admin@cottoncloud.com")
PASSWORD = os.getenv("ADMIN_PASSWORD", "Admin1234*")
# P3-10 paginado: con P3_10_LIMITE (p. ej. 50) cada petición pide una página de las primeras 10.
# Sin la variable se pide el listado completo, como en las rondas antes/despues.
P3_10_LIMITE = int(os.getenv("P3_10_LIMITE", "0"))


def op(prefijo):
    return f"{prefijo}-{RONDA}-{uuid.uuid4().hex[:12]}"


class InventarioVentasUser(HttpUser):
    wait_time = between(0.1, 0.5)

    def on_start(self):
        self._login()

    def _login(self):
        r = self.client.post("/api/auth/login", json={"correo": CORREO, "password": PASSWORD},
                             name="[aux] POST /api/auth/login")
        r.raise_for_status()
        self.client.headers["Authorization"] = "Bearer " + r.json()["data"]["accessToken"]

    def _llamar(self, metodo, url, nombre, esperados, json_body=None):
        """Hace la petición y la marca como fallo si el código no es uno de los esperados."""
        with self.client.request(metodo, url, json=json_body, name=nombre, catch_response=True) as r:
            if r.status_code == 401:
                self._login()
                r.failure("401: token renovado")
            elif r.status_code in esperados:
                r.success()
            else:
                r.failure(f"HTTP {r.status_code} (esperado {esperados}): {r.text[:200]}")
            return r

    def _crear_venta(self, bodega, detalles):
        r = self._llamar("POST", "/api/ventas", "[aux] POST /api/ventas (preparación)", (201,),
                         {"bodega_id": bodega, "detalles": detalles})
        return r.json() if r.status_code == 201 else None

    # ---------------------------------------------------------------- Inventario
    @tag("P3-01")
    @task
    def p3_01(self):
        self._llamar("GET", f"/api/inventario/stock?producto_id={random.choice(AMPLIOS)}&bodega_id={random.choice(BODEGAS)}",
                     "[P3-01] GET /api/inventario/stock?producto_id&bodega_id", (200,))

    @tag("P3-02")
    @task
    def p3_02(self):
        self._llamar("GET", "/api/inventario/stock", "[P3-02] GET /api/inventario/stock", (200,))

    @tag("P3-03")
    @task
    def p3_03(self):
        self._llamar("GET", f"/api/inventario/stock?bodega_id={random.choice(BODEGAS)}",
                     "[P3-03] GET /api/inventario/stock?bodega_id", (200,))

    @tag("P3-04")
    @task
    def p3_04(self):
        self._llamar("GET", f"/api/inventario/disponibilidad?producto_id={random.choice(AMPLIOS)}"
                            f"&bodega_id={random.choice(BODEGAS)}&cantidad={random.randint(1, 5)}",
                     "[P3-04] GET /api/inventario/disponibilidad", (200,))

    @tag("P3-05")
    @task
    def p3_05(self):
        producto = random.choice(AMPLIOS + [ESCASO])
        self._llamar("GET", f"/api/inventario/disponibilidad?producto_id={producto}"
                            f"&bodega_id={random.choice(BODEGAS)}&cantidad={random.randint(5, 20)}",
                     "[P3-05] GET /api/inventario/disponibilidad", (200,))

    @tag("P3-06")
    @task
    def p3_06(self):
        # Compite por 150 unidades del producto escaso: al agotarse, 409 es lo correcto (nunca negativo)
        self._llamar("POST", "/api/inventario/descuentos", "[P3-06] POST /api/inventario/descuentos", (200, 409), {
            "operacion_id": op("p3-06"), "venta_id": random.randint(1, 10_000),
            "producto_id": ESCASO, "bodega_id": BA, "cantidad": random.randint(1, 3)})

    @tag("P3-07")
    @task
    def p3_07(self):
        # La mitad reutiliza 14 operacion_id: cada uno debe descontar una sola vez
        operacion = random.choice(POOL_DESCUENTOS) if random.random() < 0.5 else op("p3-07")
        self._llamar("POST", "/api/inventario/descuentos", "[P3-07] POST /api/inventario/descuentos", (200,), {
            "operacion_id": operacion, "venta_id": 7, "producto_id": AMPLIOS[1], "bodega_id": BA, "cantidad": 1})

    @tag("P3-08")
    @task
    def p3_08(self):
        # Traslados en los dos sentidos a la vez: prueba la prevención de interbloqueos
        origen, destino = random.sample(BODEGAS, 2)
        self._llamar("POST", "/api/inventario/traslados", "[P3-08] POST /api/inventario/traslados", (201,), {
            "producto_id": random.choice(AMPLIOS[2:6]), "bodega_origen_id": origen,
            "bodega_destino_id": destino, "cantidad": 1, "operacion_id": op("p3-08")})

    # ---------------------------------------------------------------- Ventas
    @tag("P3-09")
    @task
    def p3_09(self):
        detalles = [{"producto_id": p, "cantidad": random.randint(1, 4)}
                    for p in random.sample(AMPLIOS, random.randint(1, 3))]
        self._llamar("POST", "/api/ventas", "[P3-09] POST /api/ventas", (201,),
                     {"bodega_id": random.choice(BODEGAS), "detalles": detalles})

    @tag("P3-10")
    @task
    def p3_10(self):
        estado = random.choice(["pendiente", "confirmada", "cancelada"])
        if P3_10_LIMITE:
            offset = random.randrange(10) * P3_10_LIMITE
            self._llamar("GET", f"/api/ventas?estado={estado}&limit={P3_10_LIMITE}&offset={offset}",
                         "[P3-10] GET /api/ventas?estado", (200,))
        else:
            self._llamar("GET", f"/api/ventas?estado={estado}", "[P3-10] GET /api/ventas?estado", (200,))

    @tag("P3-11")
    @task
    def p3_11(self):
        v = self._crear_venta(BA, [{"producto_id": random.choice(AMPLIOS[6:12]), "cantidad": 1}])
        if v:
            self._llamar("POST", f"/api/ventas/{v['id']}/confirmacion", "[P3-11] POST /api/ventas/{id}/confirmacion",
                         (200,), {"operacion_id": op("p3-11")})

    @tag("P3-12")
    @task
    def p3_12(self):
        # Mitad sobre el producto escaso (se agota: 409 correcto), mitad sobre stock amplio (200)
        producto = ESCASO if random.random() < 0.5 else random.choice(AMPLIOS[6:12])
        bodega = BB if producto == ESCASO else BA
        v = self._crear_venta(bodega, [{"producto_id": producto, "cantidad": 1}])
        if v:
            self._llamar("POST", f"/api/ventas/{v['id']}/confirmacion", "[P3-12] POST /api/ventas/{id}/confirmacion",
                         (200, 409), {"operacion_id": op("p3-12")})

    @tag("P3-13")
    @task
    def p3_13(self):
        v = self._crear_venta(BA, [{"producto_id": random.choice(AMPLIOS[12:16]), "cantidad": 2}])
        if not v:
            return
        conf = self._llamar("POST", f"/api/ventas/{v['id']}/confirmacion", "[aux] POST /api/ventas/{id}/confirmacion (preparación)",
                            (200,), {"operacion_id": op("p3-13-conf")})
        if conf.status_code != 200:
            return
        det = v["detalles"][0]["id"]
        self._llamar("POST", f"/api/ventas/{v['id']}/devoluciones", "[P3-13] POST /api/ventas/{id}/devoluciones",
                     (201,), {"operacion_id": op("p3-13-dev"), "detalles": [{"detalle_venta_id": det, "cantidad": 1}]})
        # Devolver 2 más supera lo vendido (1 + 2 > 2): debe rechazarse
        self._llamar("POST", f"/api/ventas/{v['id']}/devoluciones", "[P3-13] POST devoluciones excedente (409 esperado)",
                     (409,), {"operacion_id": op("p3-13-exc"), "detalles": [{"detalle_venta_id": det, "cantidad": 2}]})

    @tag("P3-14")
    @task
    def p3_14(self):
        # 20 usuarios devuelven sobre la misma venta (40 vendidas); la mitad repite operacion_id
        operacion = random.choice(POOL_DEVOLUCIONES) if random.random() < 0.5 else op("p3-14-dev")
        self._llamar("POST", f"/api/ventas/{V14['id']}/devoluciones", "[P3-14] POST /api/ventas/{id}/devoluciones",
                     (201, 409), {"operacion_id": operacion,
                                  "detalles": [{"detalle_venta_id": V14["detalle_venta_id"], "cantidad": 1}]})

    @tag("P3-15")
    @task
    def p3_15(self):
        bodega = random.choice(BODEGAS)
        p1, p2 = random.sample(AMPLIOS[16:19], 2)
        v = self._crear_venta(bodega, [{"producto_id": p1, "cantidad": 1}, {"producto_id": p2, "cantidad": 2}])
        if v:
            self._llamar("POST", f"/api/ventas/{v['id']}/confirmacion", "[P3-15] POST /api/ventas/{id}/confirmacion",
                         (200,), {"operacion_id": op("p3-15")})
