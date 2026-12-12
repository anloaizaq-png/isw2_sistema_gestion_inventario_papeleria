"""
Carga de la demostración de escalado de Inventario (RNF05).

Simula usuarios autenticados que consultan stock a través del API Gateway:
  - GET /api/inventario/stock?producto_id&bodega_id   (consulta puntual, la más frecuente)
  - GET /api/inventario/stock?bodega_id               (existencias de una bodega)
  - GET /api/inventario/disponibilidad                 (la que usa Ventas antes de confirmar)

Los IDs salen de datos_demo.json, que genera preparar_datos.py.

Uso (lo ejecuta demo_escalado.sh):
  locust -f locustfile_escalado.py --host http://<ip>:30080 --headless -u 60 -r 10 -t 3m --csv salida
"""

import json
import os
import random

from locust import HttpUser, between, task

RUTA_DATOS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "datos_demo.json")
with open(RUTA_DATOS) as f:
    DATOS = json.load(f)
PRODUCTOS = DATOS["producto_ids"]
BODEGAS = DATOS["bodega_ids"]

ADMIN_CORREO = os.getenv("ADMIN_EMAIL", "admin@cottoncloud.com")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "Admin1234*")


class ConsultaStockUser(HttpUser):
    wait_time = between(0.05, 0.2)

    def on_start(self):
        self._login()

    def _login(self):
        resp = self.client.post(
            "/api/auth/login",
            json={"correo": ADMIN_CORREO, "password": ADMIN_PASSWORD},
            name="[auth] POST /api/auth/login",
        )
        resp.raise_for_status()
        self.client.headers["Authorization"] = "Bearer " + resp.json()["data"]["accessToken"]

    def _get(self, url, nombre):
        with self.client.get(url, name=nombre, catch_response=True) as r:
            if r.status_code == 401:  # el token dura 15 min: se renueva y no cuenta como fallo del servicio
                self._login()
                r.success()
            elif r.status_code != 200:
                r.failure(f"HTTP {r.status_code}: {r.text[:200]}")

    @task(6)
    def stock_puntual(self):
        p, b = random.choice(PRODUCTOS), random.choice(BODEGAS)
        self._get(f"/api/inventario/stock?producto_id={p}&bodega_id={b}", "GET /api/inventario/stock?producto_id&bodega_id")

    @task(2)
    def stock_bodega(self):
        self._get(f"/api/inventario/stock?bodega_id={random.choice(BODEGAS)}", "GET /api/inventario/stock?bodega_id")

    @task(2)
    def disponibilidad(self):
        p, b = random.choice(PRODUCTOS), random.choice(BODEGAS)
        self._get(
            f"/api/inventario/disponibilidad?producto_id={p}&bodega_id={b}&cantidad={random.randint(1, 10)}",
            "GET /api/inventario/disponibilidad",
        )
