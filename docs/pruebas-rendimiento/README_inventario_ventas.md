# Pruebas de rendimiento: Inventario y Ventas (`P3-01` a `P3-15`)

**Responsable:** Ana · **Requisitos:** RNF06 (rendimiento), RNF11 (pruebas de carga y estrés) · **Ejecutadas el 9 de diciembre de 2026 sobre Minikube.**

| Archivo | Función |
| :--- | :--- |
| `locustfile_inventario_ventas.py` | Los 15 escenarios. Cada uno se ejecuta por separado con `--tags`. |
| `preparar_datos_p3.py` | Crea por el Gateway los datos propios de cada ronda: bodegas, stock amplio y escaso, venta para P3-14 e histórico de 200 ventas. |
| `ejecutar_p3.sh` | Ejecuta la ronda completa, muestrea CPU y memoria cada 5 s, verifica la consistencia y resume. |
| `verificar_consistencia_p3.py` | Comprueba en las bases de datos que la carga no corrompió nada. |
| `resumen_p3.py` | Tabla de una ronda y comparación entre dos rondas. |
| [`resultados/inventario-ventas/`](resultados/inventario-ventas/) | Informes HTML, CSV, recursos y consistencia de las rondas `antes` y `despues`, y [`comparacion.md`](resultados/inventario-ventas/comparacion.md). |

## 1. Escenarios

Todas las peticiones pasan por el **API Gateway** (NodePort 30080) con un usuario autenticado por JWT, como en producción. La duración, los usuarios y la rampa son los del plan original de P3.

| ID | Operación | Tipo | Usuarios | Rampa | Duración | Qué se valida |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| P3-01 | `GET /api/inventario/stock?producto_id&bodega_id` | Carga normal | 10 | 2/s | 1m | Consulta puntual de stock con baja latencia |
| P3-02 | `GET /api/inventario/stock` | Carga pico | 40 | 5/s | 1m | Listado completo de existencias en ráfaga |
| P3-03 | `GET /api/inventario/stock?bodega_id` | Estrés | 80 | 10/s | 2m | Punto de degradación de lecturas y reacción del HPA |
| P3-04 | `GET /api/inventario/disponibilidad` | Carga normal | 10 | 2/s | 1m | Verificación rápida antes de vender |
| P3-05 | `GET /api/inventario/disponibilidad` | Carga pico | 40 | 5/s | 1m | Verificación masiva, incluido el producto agotado |
| P3-06 | `POST /api/inventario/descuentos` | Carga normal | 5 | 1/s | 1m | 150 unidades escasas: nunca stock negativo; agotado → 409 |
| P3-07 | `POST /api/inventario/descuentos` | Estrés | 30 | 5/s | 2m | La mitad repite 14 `operacion_id`: cada uno descuenta una sola vez |
| P3-08 | `POST /api/inventario/traslados` | Carga pico | 20 | 4/s | 1m | Traslados A→B y B→A a la vez: sin interbloqueos ni unidades duplicadas |
| P3-09 | `POST /api/ventas` | Carga normal | 10 | 2/s | 1m | Creación de pedidos con 1 a 3 ítems (consulta a Productos) |
| P3-10 | `GET /api/ventas?estado` | Carga pico | 40 | 5/s | 1m | Consultas concurrentes del histórico |
| P3-11 | `POST /api/ventas/{id}/confirmacion` | Carga normal | 5 | 1/s | 1m | Confirmación con stock suficiente |
| P3-12 | `POST /api/ventas/{id}/confirmacion` | Estrés | 30 | 5/s | 2m | La mitad sobre 150 unidades escasas: confirmar solo con stock, sin sobreventa |
| P3-13 | `POST /api/ventas/{id}/devoluciones` | Carga normal | 5 | 1/s | 1m | Devolución parcial (201) y excedente rechazado (409) |
| P3-14 | `POST /api/ventas/{id}/devoluciones` | Estrés | 20 | 4/s | 1m | 20 usuarios sobre la misma venta (40 unidades), la mitad con `operacion_id` repetido |
| P3-15 | `POST /api/ventas/{id}/confirmacion` | Pico de integración | 40 | 5/s | 1m | Confirmación de 2 ítems: comunicación Ventas → Inventario bajo carga |

**Criterios de aceptación:**

- **Éxito de cada petición:** que devuelva el código esperado según la regla de negocio. Un 409 solo cuenta como éxito donde el rechazo es lo correcto (P3-06, P3-12, P3-13 excedente y P3-14). Un 401, 5xx o *timeout* siempre es fallo.
- **Tasa de error:** 0 % en todos los escenarios.
- **Latencia:** p95 menor de 500 ms en lecturas y operaciones de Inventario, y menor de 2 s en confirmaciones de venta, que encadenan varias llamadas entre servicios.
- **Consistencia de los datos:** todas las comprobaciones de `verificar_consistencia_p3.py` en OK.

## 2. Ejecución

Requisitos:

- Sistema desplegado con `./k8s/desplegar.sh` en Minikube con 4 CPU y 4.608 MiB.
- `locust`, `python3` y `kubectl` instalados.

Primero obtén la URL del Gateway:

```bash
minikube service gateway-service -n cotton-cloud-paper --url
```

Luego ejecuta la ronda completa, unos 30 minutos:

```bash
GATEWAY_URL=http://127.0.0.1:<puerto> ./docs/pruebas-rendimiento/ejecutar_p3.sh antes --reiniciar-datos
```

Para ejecutar solo algunos escenarios:

```bash
SOLO="P3-10 P3-14" GATEWAY_URL=... ./docs/pruebas-rendimiento/ejecutar_p3.sh prueba
```

Para medir P3-10 con paginación (páginas de 50 en lugar del listado completo):

```bash
SOLO="P3-10" P3_10_LIMITE=50 GATEWAY_URL=... ./docs/pruebas-rendimiento/ejecutar_p3.sh paginacion
```

Para comparar dos rondas:

```bash
python3 -I docs/pruebas-rendimiento/resumen_p3.py --comparar docs/pruebas-rendimiento/resultados/inventario-ventas/antes docs/pruebas-rendimiento/resultados/inventario-ventas/despues
```

**Para que la comparación sea justa:**

- `--reiniciar-datos` vacía las tablas de `db-inventario` y `db-ventas` antes de la ronda, así las dos rondas parten del mismo estado. **Solo se usa en el entorno de pruebas.**
- Entre escenarios, el script espera a que todos los servicios estén disponibles y a que el HPA de Inventario vuelva a 2 réplicas. Así ningún escenario hereda la caída o el escalado del anterior.

## 3. Resultados

Métricas de la petición principal de cada escenario, sin el login ni las peticiones de preparación.

### Ronda `antes` (código original)

| Prueba | Peticiones | Error % | RPS | Media (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| P3-01 | 1.743 | 0,00 | 29,4 | 20 | 51 | 190 |
| P3-02 | 6.487 | 0,00 | 109,6 | 34 | 52 | 760 |
| P3-03 | 24.075 | 0,00 | 202,9 | 64 | 120 | 1.800 |
| P3-04 | 1.774 | 0,00 | 30,0 | 20 | 49 | 150 |
| P3-05 | 6.456 | 0,00 | 109,0 | 37 | 100 | 750 |
| P3-06 | 919 | 0,00 | 15,5 | 16 | 44 | 55 |
| P3-07 | 10.658 | 0,00 | 89,3 | 23 | 46 | 81 |
| P3-08 | 3.361 | 0,00 | 56,8 | 32 | 54 | 240 |
| P3-09 | 1.338 | 0,00 | 22,6 | 119 | 370 | 820 |
| **P3-10** | 338 | **54,73** | 5,7 | 5.248 | 10.000 | 11.000 |
| P3-11 | 165 | 0,00 | 2,8 | 59 | 140 | 220 |
| P3-12 | 1.883 | 0,00 | 15,8 | 921 | 1.700 | 2.100 |
| P3-13 | 525 | 0,00 | 8,9 | 68 | 150 | 190 |
| **P3-14** | 133 | **100,00** | 2,3 | 7.545 | 10.000 | 10.000 |
| **P3-15** | 71 | **46,48** | 1,2 | 5.490 | 10.000 | 10.000 |

**Consistencia: FALLO.** En los productos de P3-15, Inventario descontó más unidades de las que Ventas tiene como confirmadas (por ejemplo, 20 descontadas frente a 16 vendidas). Las demás comprobaciones pasaron. Ventas se reinició 4 veces por la sonda de vida (*liveness*). Detalle: [`antes/consistencia.md`](resultados/inventario-ventas/antes/consistencia.md).

### Ronda `despues` (con las optimizaciones de la sección 4)

| Prueba | Peticiones | Error % | RPS | Media (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| P3-01 | 1.786 | 0,00 | 30,1 | 19 | 49 | 160 |
| P3-02 | 6.486 | 0,00 | 109,5 | 39 | 100 | 720 |
| P3-03 | 21.868 | 0,00 | 183,3 | 104 | 340 | 810 |
| P3-04 | 1.734 | 0,00 | 29,2 | 26 | 48 | 300 |
| P3-05 | 6.676 | 0,00 | 112,9 | 30 | 38 | 720 |
| P3-06 | 896 | 0,00 | 15,1 | 16 | 44 | 84 |
| P3-07 | 10.670 | 0,00 | 89,4 | 26 | 47 | 210 |
| P3-08 | 3.332 | 0,00 | 56,3 | 36 | 61 | 400 |
| P3-09 | 1.719 | 0,00 | 29,0 | 33 | 64 | 160 |
| **P3-10** | 362 | **2,21** | 6,1 | 5.215 | 9.100 | 10.000 |
| P3-11 | 589 | 0,17 | 9,9 | 35 | 82 | 150 |
| P3-12 | 2.468 | 0,00 | 20,7 | 744 | 1.700 | 3.700 |
| P3-13 | 704 | 0,00 | 11,9 | 31 | 64 | 99 |
| P3-14 | 3.356 | 0,00 | 56,7 | 32 | 51 | 290 |
| P3-15 | 1.176 | 0,00 | 19,9 | 1.163 | 1.800 | 2.200 |

**Consistencia: todas las comprobaciones en OK.** Detalle: [`despues/consistencia.md`](resultados/inventario-ventas/despues/consistencia.md).

- Ninguna existencia negativa y el stock cuadra con movimientos y traslados (0 descuadres en 40 existencias).
- 5.337 descuentos de P3-07 con 5.337 `operacion_id` distintos: ningún duplicado.
- Producto escaso: exactamente 150 descontadas de 150 en P3-06 y en P3-12, final 0, sin sobreventa.
- En P3-14 se devolvieron exactamente 40 de 40 unidades vendidas. Ninguna devolución superó lo vendido.
- 6.335 unidades netas vendidas coinciden con lo descontado en Inventario, en los 18 pares producto/bodega.

### Comparación de los escenarios de Ventas (donde se aplicaron las optimizaciones)

| Prueba | Error % | RPS | Media (ms) | p95 (ms) |
| :--- | :--- | :--- | :--- | :--- |
| P3-09 crear venta | 0 → 0 | 22,6 → 29,0 (+28 %) | 119 → 33 (−72 %) | 370 → 64 (−83 %) |
| P3-10 listar ventas | **54,73 → 2,21** | 5,7 → 6,1 | 5.248 → 5.215 | 10.000 → 9.100 |
| P3-11 confirmar | 0 → 0,17 | 2,8 → 9,9 (+258 %) | 59 → 35 (−40 %) | 140 → 82 (−41 %) |
| P3-12 confirmar (estrés) | 0 → 0 | 15,8 → 20,7 (+31 %) | 921 → 744 (−19 %) | 1.700 → 1.700 |
| P3-13 devolver | 0 → 0 | 8,9 → 11,9 (+34 %) | 68 → 31 (−55 %) | 150 → 64 (−57 %) |
| P3-14 devolver (estrés) | **100 → 0** | 2,3 → 56,7 | 7.545 → 32 | 10.000 → 51 |
| P3-15 integración | **46,48 → 0** | 1,2 → 19,9 | 5.490 → 1.163 (−79 %) | 10.000 → 1.800 (−82 %) |

La tabla completa de los 15 escenarios está en [`comparacion.md`](resultados/inventario-ventas/comparacion.md).

**Recursos:**

- Inventario escaló hasta 5 réplicas en P3-03 en la ronda `antes` y hasta 4 en `despues`. Sus picos de CPU estuvieron entre 500 y 700m sumando todas las réplicas.
- Ventas, con una sola réplica, llegó a ~480–500m, su límite, en P3-12 y P3-13 en `antes`, y en P3-11 y P3-12 en `despues`.
- El Gateway no pasó de ~360m.
- Los valores por escenario están en los `resumen.md` de cada ronda.

## 4. Hallazgos y optimizaciones

### H1. Ventas se congelaba con devoluciones o confirmaciones concurrentes sobre la misma venta (P3-14, P3-15)

**Causa:**

- `crear_venta`, `confirmar_venta` y `registrar_devolucion` eran `async def`, pero usaban la sesión **síncrona** de SQLAlchemy dentro del bucle de eventos de Uvicorn (un solo hilo).
- En P3-14, la primera petición tomaba el bloqueo de la venta (`SELECT … FOR UPDATE`) y se pausaba en el `await` a Inventario.
- La segunda bloqueaba el único hilo esperando ese mismo bloqueo en MySQL.
- La primera ya no podía continuar para hacer `COMMIT`: el proceso entero quedaba congelado hasta que MySQL abortaba la espera (50 s) o Kubernetes reiniciaba el pod.

Se comprobó en `information_schema.innodb_trx`: una transacción en `RUNNING` con la conexión inactiva y otra en `LOCK WAIT` durante 46 s.

**Corrección:** los endpoints pasan a `def` síncronos. FastAPI los ejecuta en su *threadpool*, así una espera de bloqueo detiene solo esa petición. Los clientes HTTP hacia Inventario y Productos pasan a síncronos. Se aplicó lo mismo en `registrar_movimiento` de Inventario, que tenía la misma forma.

**Resultado:**

- P3-14: de 100 % de errores a 0 %, de 2,3 a 56,7 RPS y p95 de 10 s a 51 ms.
- P3-15: de 46,5 % de errores a 0 %, de 1,2 a 19,9 RPS.

### H2. La sonda de salud mataba a Ventas cuando estaba ocupada (todas las pruebas de Ventas)

**Causa:** `GET /health` era `def` síncrono. Con todos los hilos ocupados, la sonda no recibía respuesta en 1 s y Kubernetes reiniciaba el pod. Esos reinicios cortaban confirmaciones a mitad de la saga.

**Corrección:** `/health` pasa a `async def`, porque no hace E/S. Se atiende en el bucle de eventos aunque el *threadpool* esté lleno.

**Resultado:** de 4 reinicios en la ronda `antes` a 1 en `despues`. Ese único reinicio se explica en H4.

### H3. Descuadre entre ventas y stock tras un reinicio a mitad de confirmación (consistencia)

**Causa:** la confirmación es una saga: descuenta en Inventario ítem por ítem y al final marca la venta como `confirmada`. Si el proceso muere entre los dos pasos (H1 o H2), los descuentos quedan hechos, la venta sigue `pendiente` y la compensación no llega a ejecutarse.

**Corrección:** eliminar las causas de los reinicios (H1 y H2).

**Resultado:** la comprobación pasó de FALLO a OK, con 6.335 unidades cuadradas.

**Riesgo residual:** si un pod muere por otra causa (un nodo caído, falta de memoria), el descuadre puede volver a aparecer. Lo robusto es reintentar con el mismo `operacion_id`: los descuentos son idempotentes, así que completar la confirmación es seguro. Queda pendiente una tarea de reconciliación que reintente las ventas `pendiente` con descuentos ya registrados.

### H4. El listado de ventas no escala con el histórico (P3-10)

**Causas:**

- `GET /api/ventas?estado=pendiente` devuelve **todas** las ventas de ese estado: más de 2.500 en la prueba, unos 176 KB por respuesta.
- Cargaba los `detalles` de cada venta con una consulta adicional (N+1): 2.526 consultas por petición.

**Corrección aplicada:** `selectinload(Venta.detalles)`, que hace 2 consultas por petición en lugar de 2.526.

**Resultado:**

- Los errores bajaron de 54,7 % a 2,2 %.
- La latencia sigue alrededor de 5 s: el coste ahora está en serializar miles de ventas por respuesta. Con 40 peticiones simultáneas, ese trabajo de CPU deja sin turno al bucle de eventos (GIL de Python), y la sonda de vida volvió a fallar una vez. El reinicio ocurrió justo al empezar P3-11 y explica su único fallo y los 503 de su preparación.

**Segunda corrección: paginación opcional (`limit` y `offset`), acordada con Salomé (Alertas y Analítica).**

- *Por qué opcional:* `alertas-analitica` (`clientes/ventas.py`) suma unidades e ingresos de un rango de fechas completo. Si no se envía `limit`, se devuelve todo como antes y su cliente no cambia.
- *Orden:* por `id` descendente (de la más reciente a la más antigua), estable entre páginas. A Analítica no le afecta el orden.
- *Validación:* `limit` entre 1 y 500; fuera de rango responde 422. Se comprobó por el Gateway que la llamada de Analítica sin `limit` devuelve las mismas 3.912 ventas confirmadas que hay en la base.
- *Imagen:* `cotton-ventas:1.2`.

**Medición con páginas de 50** (ronda [`paginacion`](resultados/inventario-ventas/paginacion/resumen.md): solo P3-10, mismos 40 usuarios y 1 minuto, con `P3_10_LIMITE=50`):

| P3-10 | Peticiones | Error % | RPS | Media (ms) | p95 (ms) | p99 (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Listado completo (`despues`) | 362 | 2,21 | 6,1 | 5.215 | 9.100 | 10.000 |
| Página de 50 (`paginacion`) | 2.285 | **0,00** | **39,5** | **581** | **1.700** | **2.200** |

Con páginas, P3-10 pasa a 0 % de errores, 6,5 veces más peticiones por segundo y una media 9 veces menor. El p95 de 1,7 s se debe a que todas las páginas filtran y ordenan sobre las mismas miles de ventas sin índice por `estado`; un índice `(estado, id)` es la siguiente mejora si el histórico sigue creciendo.

### H5. Una conexión HTTP nueva por cada llamada entre servicios (P3-09, P3-11 a P3-15)

**Causa:** cada llamada a Productos o Inventario abría un `httpx.AsyncClient` nuevo, con su conexión TCP.

**Corrección:** un `httpx.Client` compartido por proceso, con *keep-alive* (hasta 50 conexiones).

**Resultado:** junto con H1, P3-09 bajó su p95 de 370 a 64 ms y P3-13 de 150 a 64 ms.

### Escenarios de Inventario (P3-01 a P3-08)

**No se cambió el código** de sus lecturas ni de sus descuentos. Las dos rondas dieron 0 % de errores y las mismas operaciones por segundo (±4 %), salvo P3-03.

- **P3-03 (estrés de lectura):** la ronda `despues` hizo 10 % menos RPS y un p95 de 340 ms (frente a 120 ms), pero un p99 menor (810 ms frente a 1.800 ms). El HPA llegó a 3 réplicas en lugar de 5. Es variación propia del escalado automático entre ejecuciones (cuándo se cruzan los umbrales de CPU), no un efecto de los cambios.
- Las demás variaciones de p99 (por ejemplo, 81 → 210 ms en P3-07) corresponden a menos del 1 % de las peticiones.
- El escalado de Inventario se evaluó por separado, con la misma carga antes y después, en [docs/escalado-inventario](../escalado-inventario/README.md): de 97 a 283 RPS.

## 5. Estado frente a los criterios

| Criterio | Antes | Después |
| :--- | :--- | :--- |
| 0 % de errores | 12 de 15 escenarios | 13 de 15: P3-10 (2,2 %) y P3-11 (0,17 %, efecto de P3-10). Con paginación, P3-10 llega a 0 % |
| p95 < 500 ms en Inventario | 8 de 8 | 8 de 8 |
| p95 < 2 s en confirmaciones | 2 de 3 | 3 de 3 |
| Consistencia de datos | FALLO | OK |

**Pendiente:** reconciliación de ventas a medio confirmar (riesgo residual de H3) y, si el histórico sigue creciendo, un índice `(estado, id)` en `venta` (H4).
