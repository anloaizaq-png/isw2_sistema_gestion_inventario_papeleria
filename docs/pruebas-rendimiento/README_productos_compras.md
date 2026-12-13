# Pruebas de rendimiento: Productos y Proveedores/Compras (`PC-01` a `PC-15`)

Los 15 escenarios corresponden a la Tabla 21 del documento de la Entrega 2, ejecutados con Locust.
Script: `locustfile_productos_compras.py`. Ejecución completa: `ejecutar_pc.sh`.

En la Entrega 4 las pruebas se ejecutan en Minikube **a través del API Gateway** (como entra un usuario real),
con el token JWT del Gateway, y se comparan dos fases sobre los mismos datos:

| Fase | Imágenes | Productos | Qué cambia |
| :--- | :--- | :--- | :--- |
| `antes` | `cotton-productos:1.0`, `cotton-compras:1.0` (código del tag `entrega-3`) | 1 réplica, sin HPA | Listados de proveedores y categorías sin paginar |
| `despues` | `cotton-productos:1.1`, `cotton-compras:1.1` | HPA de 2 a 5 réplicas (CPU 60 %) | Paginación, logs con `X-Request-Id`, escalado |

## 1. Escenarios y tipo de prueba

Cada tipo de prueba sigue su definición habitual: la carga mide el comportamiento con el volumen esperado,
el estrés sube la carga por escalones hasta encontrar el límite, el pico aplica un salto brusco y mide la
recuperación, y la resistencia mantiene una carga moderada durante un tiempo largo para detectar degradación
o consumo creciente de memoria.

| Código | Endpoint | Tipo | Usuarios | Arranque (u/s) | Duración | Qué se verifica |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| PC-01 | `GET /api/productos` | Humo | 1 | 1 | 30 s | 200, JSON válido con productos |
| PC-02 | `GET /api/productos/{id}` | Carga | 100 | 4 (rampa de 25 s) | 5 min | 200 existentes, 404 inexistentes, sin 500 |
| PC-03 | `POST /api/productos` | Concurrencia | 20 | 5 | 1 min | 201 con códigos únicos, 409 duplicados |
| PC-04 | `GET /api/productos/buscar` | Capacidad | 50 | 5 | 2 min | Cada filtro devuelve solo lo que cumple |
| PC-05 | `PUT /api/productos/{id}` | Concurrencia | 20 | 5 | 1 min | Registro consistente, sin 500 |
| PC-06 | `DELETE /api/productos/{id}` | Funcional bajo carga | 10 | 2 | 1 min | Queda `inactivo` y sigue consultable |
| PC-07 | `GET /api/productos/categorias` | Carga | 50 | 5 | 5 min | 200 en todas las respuestas |
| PC-08 | `POST /api/productos/categorias` | Integridad | 20 | 5 | 1 min | 201 y subcategoría ligada a su padre |
| PC-09 | `GET /api/productos` | Estrés por escalones | 10, 25, 50, 75, 100, 150, 200, 300 y luego 10 | 10 | 2 min por escalón | Punto de quiebre (RNF06) y recuperación |
| PC-10 | `GET /api/compras/proveedores` | Carga | 50 | 5 | 5 min | 200; filtros por estado y nombre correctos |
| PC-11 | `GET /api/compras/proveedores/{id}` | Resistencia | 20 | 5 | 30 min | Sin degradación del tiempo ni crecimiento de memoria |
| PC-12 | `POST /api/compras/proveedores` | Concurrencia | 20 | 5 | 1 min | 201 NIT distinto, 422 NIT repetido |
| PC-13 | `POST /api/compras/ordenes-compra` | Consistencia | 20 | 5 | 1 min | 201; total = suma(cantidad × precio) |
| PC-14 | `PUT /api/compras/ordenes-compra/{id}/recibir` | Integración | 10 | 2 | 1 min | Cantidades, estado parcial/total y 409 si cerrada o cancelada |
| PC-15 | Productos y Compras a la vez | Pico y recuperación | 10 → 200 → 10 | 200 | 2 min + 1 min + 3 min | Sin pérdida de datos; vuelve a los tiempos de la base |

**Cambios respecto a la Entrega 3.** Los endpoints, los usuarios y lo que se verifica son los de la Tabla 21 de la
Entrega 2. Se amplían las duraciones de las pruebas de carga (5 min) y de resistencia (30 min en lugar de 10) para que
los promedios sean estables y se note un posible crecimiento de memoria; el estrés agrega los escalones de 150, 200 y
300 usuarios porque en la Entrega 3 no se llegó al límite con errores; y el pico agrega una fase base para poder
comparar la recuperación contra los tiempos normales.

**Por qué estos usuarios.** Cada usuario virtual de Locust espera entre 0,1 y 0,5 s entre peticiones, es decir,
hace entre 2 y 4 peticiones por segundo; un empleado real de la papelería hace una cada varios segundos. Por eso
50 usuarios virtuales equivalen a varios cientos de usuarios reales, muy por encima del uso esperado del sistema
(RNF05). El estrés llega a 300 usuarios virtuales (cerca de 900 peticiones por segundo) para encontrar el límite
y no solo comprobar que el sistema aguanta.

**Criterio de aceptación (RNF06).** Un escenario o escalón cumple si el p95 es de 2 s o menos y los errores son
1 % o menos. Se cuentan como error los 5xx, los 429, las respuestas que tardan más de `TIEMPO_MAXIMO` (10 s) y
las respuestas con contenido incorrecto. El **punto de quiebre** de PC-09 es el último escalón que cumple antes del
primero que no cumple.

**Métricas registradas.** Por escenario: peticiones por segundo, media, p50, p95, p99 y % de errores
(`*_stats.csv` y `.html`). Para PC-09 y PC-15, las mismas métricas por escalón o fase (`PC-09_escalones.csv`,
`PC-15_fases.csv`), descartando los primeros 15 s de cada uno mientras arrancan los usuarios. Durante toda la
ejecución, CPU y memoria de los pods y réplicas del HPA cada 15 s (`recursos.log`).

## 2. Requisitos

1. Sistema desplegado en Minikube (`k8s/desplegar.sh`) con Gateway, Productos, Compras e Inventario
   (PC-14 necesita Inventario para registrar las entradas).
2. Locust: `pip install locust`.
3. Usuario del Gateway con permisos de escritura en Productos y Compras. Por defecto se usa el administrador
   inicial; otro usuario se indica con `TEST_CORREO` y `TEST_PASSWORD`.
4. Antes de empezar, el script crea (si no existen) los datos de prueba con prefijo `PERF` y busca una bodega
   activa (o la crea) para las recepciones.

Variables de entorno: ver el encabezado de `locustfile_productos_compras.py`.

## 3. Ejecución (desde la raíz del repositorio)

Todos los escenarios de una fase:

```bash
./docs/pruebas-rendimiento/ejecutar_pc.sh antes      # o despues
```

Solo algunos escenarios:

```bash
./docs/pruebas-rendimiento/ejecutar_pc.sh despues PC-09 PC-15
```

Un escenario a mano, apuntando al Gateway de Minikube:

```bash
export GATEWAY_URL=http://$(minikube ip):30080
locust -f docs/pruebas-rendimiento/locustfile_productos_compras.py --headless \
  --tags PC-02 --users 100 --spawn-rate 4 --run-time 5m ProductosUser
FORMA=estres locust -f docs/pruebas-rendimiento/locustfile_productos_compras.py --headless --tags PC-09 ProductosUser
FORMA=pico   locust -f docs/pruebas-rendimiento/locustfile_productos_compras.py --headless --tags PC-15 ProductosUser ComprasUser
```

Con `SEG_ESCALON=10` el estrés y el pico duran unos segundos (útil solo para comprobar que el script funciona).

Duración aproximada de una fase completa: 75 minutos (PC-11 dura 30 y PC-09 18).

## 4. Resultados y análisis

Los archivos quedan en `resultados/productos-compras/antes/` y `resultados/productos-compras/despues/`.

### 4.1 Entrega 4: antes y después (Minikube, a través del Gateway, 12/12/2026)

Tablas completas (todos los escenarios, escalones, fases y recursos): [resultados/productos-compras/comparacion.md](resultados/productos-compras/comparacion.md). Archivos de Locust por escenario en `antes/` y `despues/`; reinicios de los pods en `antes/reinicios.txt` y `despues/reinicios.txt`.

| Indicador | Antes (1.0, 1 réplica, sin HPA) | Después (1.1, paginación y HPA 2–5) |
| :--- | :---: | :---: |
| Fallos en los 15 escenarios | 0–0,03 % salvo estrés y pico | 0 % en 13 de 15 |
| PC-04 búsqueda (50 u) | 54 RPS, media 586 ms | **94 RPS, media 206 ms** |
| PC-07 listado de categorías (50 u, 5 min) | 52 RPS, media 642 ms | **103 RPS, media 172 ms** |
| PC-09 último escalón que cumple RNF06 | 75 usuarios | **100 usuarios** |
| PC-09 errores con 150, 200 y 300 usuarios | 94,3 %, 95,4 %, 96,3 % | **0 %, 0 %, 0,11 %** |
| PC-09 recuperación (10 u) | 41,3 % de errores, p95 3.018 ms | **0 %, p95 48 ms** |
| PC-11 resistencia (20 u, 30 min) | media 20 ms, 1 fallo en 111.971 | media 23 ms, 0 fallos en 110.710 |
| PC-15 base (10 u) | p95 1.287 ms | **p95 42 ms** |
| PC-15 pico (200 u) | 26,1 % de errores | 21,7 % de errores |
| PC-15 recuperación (10 u) | 1,84 % de errores (no cumple) | **0,88 % (cumple)** |
| Réplicas máximas de Productos | 1 | 5 |
| Reinicios de Productos durante la fase | **4** (sonda de vida sin respuesta) | **0** |

**Análisis**

- **Paginación.** Los listados dejan de crecer con los datos: la base del pico (que lista proveedores) bajó de 1,3 s a 42 ms de p95 y el listado de categorías duplicó su capacidad.
- **Escalado (RNF05).** Con una sola réplica, Productos se quedaba en su límite de CPU (500m) y, al no responder `/health` a tiempo, Kubernetes lo reiniciaba (código 137, *liveness probe failed*): la sobrecarga se convertía en caída (94–96 % de errores) y la recuperación fallaba. Con el HPA, Productos llegó a 5 réplicas (hasta 1.195m de CPU entre todas), no se reinició y el sistema se degrada de forma gradual y se recupera solo.
- **RNF06.** Con la carga alta que el equipo definió en la Entrega 2 (100 usuarios), las consultas cumplen p95 ≤ 2 s; antes el límite era 75. Por encima de 100 usuarios (estrés) se espera degradación, y ya no hay caídas.
- **Cuello de botella restante: el Gateway.** En casi todos los escenarios el sistema se queda en 90–100 peticiones por segundo en ambas fases, mientras el Gateway (1 réplica) llega a 480–497m, es decir, a su límite de 500m. Las réplicas de Productos solo ayudan hasta ese punto; el siguiente paso sería escalar el Gateway.
- **Proveedores y Compras sin HPA.** En PC-10, PC-11 y PC-15 Compras llega a su límite de CPU (500m) y en el pico de la fase después se reinició una vez. Por eso PC-10 no mejoró y el pico conserva errores. Recomendación: un HPA también para Compras.
- **Pico instantáneo.** El HPA tarda 1–2 minutos en crear réplicas y el pico dura 1 minuto: el salto se atiende con las réplicas mínimas. Para picos conocidos (temporada escolar) se recomienda subir las réplicas mínimas antes.
- **PC-13** (crear órdenes, 20 u) tarda unos 2,1 s en ambas fases porque Compras valida cada producto en Productos una por una. Es una escritura (RNF06 se refiere a consultas); mejora posible: validar todos los productos en una sola consulta.
- **Resistencia.** En 30 minutos no hubo degradación ni crecimiento de memoria en Compras (máximo 184–189 MiB).
- **Limitaciones del entorno.** Todo corre en un portátil de 4 CPU (14 pods, 6 bases MySQL y Locust en la misma máquina); los valores absolutos serían mayores en un clúster real, pero la comparación es válida porque ambas fases usaron el mismo equipo, el mismo Gateway (1.3) y los mismos datos.

### 4.2 Entrega 3 (referencia)

#### Resultados preliminares

Ejecución local (un proceso Uvicorn por servicio, bases MySQL en Docker, Locust en el mismo equipo). Fecha: 22/11/2026.

| Código | Usuarios | RPS | Media (ms) | p95 (ms) | p99 (ms) | % fallos | Criterio | Resultado |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| PC-01 | 1 | 3.03 | 15 | 19 | 27 | 0 | 200 y JSON válido | Cumple |
| PC-02 | 100 | 213.99 | 100 | 250 | 310 | 0 | 200/404, sin 500 | Cumple |
| PC-03 | 20 | 59.19 | 27 | 54 | 80 | 0 | 201 únicos / 409 duplicados | Cumple |
| PC-04 | 50 | 140.15 | 30 | 78 | 160 | 0 | Filtros correctos | Cumple |
| PC-05 | 20 | 59.24 | 29 | 60 | 79 | 0 | Registro consistente | Cumple |
| PC-06 | 10 | 71.44 (3 peticiones por ciclo) | 34 | 55 | 420 | 0 | Queda `inactivo` y consultable | Cumple |
| PC-07 | 50 | 147.23 | 12 | 28 | 62 | 0 | 200 | Cumple |
| PC-08 | 20 | 109.29 | 27 | 54 | 78 | 0 | Subcategoría ligada al padre | Cumple |
| PC-09 | 10 | 30.09 | 24 | 39 | 47 | 0 | Sin 500 | Cumple |
| PC-09 | 25 | 75.80 | 22 | 46 | 61 | 0 | Sin 500 | Cumple |
| PC-09 | 50 | 139.80 | 42 | 150 | 300 | 0 | Sin 500 | Cumple |
| PC-09 | 75 | 147.03 | 180 | 390 | 690 | 0 | Sin 500 | Cumple (degradación) |
| PC-09 | 100 | 152.93 | 292 | 670 | 1200 | 0 | Sin 500 | Cumple (degradación) |
| PC-10 | 50 | 145.88 | 15 | 35 | 100 | 0 | 200; filtros correctos | Cumple |
| PC-11 | 20 | 62.04 | 16 | 30 | 39 | 0 | 200/404, sin degradación (2 min, preliminar) | Cumple |
| PC-12 | 20 | 58.57 | 31 | 110 | 190 | 0 | 201 / 422 | Cumple |
| PC-13 | 20 | 38.25 | 209 | 410 | 550 | 0 | Total = suma(cantidad × precio) | Cumple |
| PC-14 | 10 | 60.62 | 114 | 300 | 910 | 0 | Estado y 409 correctos | Cumple |
| PC-15 pico | 200 | 122.06 | 1223 | 1500 | 18000 | 0 | Sin pérdida de datos | Cumple, con hallazgo |
| PC-15 recuperación | 10 | 21.03 | 92 | 360 | 470 | 0 | Se recupera sin intervención | Cumple |

#### Análisis de la Entrega 3

- **Consultas, creaciones y actualizaciones:** todas respondieron muy por debajo de los 2 s del RNF06, con 0 fallos.
- **Estrés (PC-09):** el servicio se degrada de forma gradual entre 50 y 75 usuarios y se estanca en unas 150 peticiones por segundo. No hubo errores 500 ni pérdida de datos. El límite corresponde a un solo proceso de Uvicorn.
- **Pico (PC-15):** el listado `GET /api/compras/proveedores` no está paginado y, con más de 2.800 proveedores creados por las pruebas, tardó 15,8 s de media con 200 usuarios. El servicio se recuperó al bajar a 10 usuarios (227 ms) sin intervención.
- **Optimizaciones propuestas para la Entrega 4:** paginar los listados de proveedores y categorías, y ejecutar varias réplicas de cada servicio en Kubernetes para escalar la capacidad de lectura (RNF05).
- **PC-11** se ejecutó 2 minutos en esta entrega; la prueba completa de 10 minutos queda para la Entrega 4.
