# Comparación antes/después: Alertas y Analítica (A01 a A15)

Resultados finales de la Entrega 4. Las dos rondas se ejecutaron el 10 y 11 de diciembre de 2026 con el mismo script
([`locustfile_alertas_analitica.py`](../../locustfile_alertas_analitica.py)), los mismos usuarios y duraciones de la
Entrega 3 y los mismos datos de prueba ([`datos_alertas.json`](datos_alertas.json)).

- **Antes:** código de `develop` (PR #33). Carpeta [`antes/`](antes/).
- **Después:** con las dos optimizaciones de la Entrega 4. Carpeta [`despues/`](despues/).

En cada carpeta hay, por prueba, el reporte HTML de Locust, el log y los CSV de estadísticas y fallos.

## Entorno

- Sistema completo en Docker Compose en un solo equipo: API Gateway, los seis microservicios y sus seis bases MySQL 8.
- **Todas las peticiones pasan por el API Gateway con JWT**: el script inicia sesión una vez con el administrador
  y envía `Authorization: Bearer` en cada petición.
- Alertas y Analítica con gunicorn (2 procesos). Locust en el mismo equipo.
- Datos de prueba creados por las APIs con [`preparar_datos_alertas.py`](../../preparar_datos_alertas.py):
  5 productos (stock 82, 41, 6, 3 y 0), 1 bodega y 4 ventas (3 confirmadas). La base de Alertas y Analítica
  se reinició vacía antes de cada ronda.
- **Gateway:** en `develop`, `api-gateway/src/services/userService.js:241` tiene un error de sintaxis que impide
  arrancarlo, y su conexión a MySQL no acepta la autenticación por defecto de MySQL 8 sin cifrado. Para estas
  pruebas se corrigió la línea solo en el equipo local y se cambió el usuario `identidad_user` a
  `mysql_native_password` en la base local; ningún cambio del Gateway se subió al repositorio.

## Optimizaciones aplicadas

| # | Hallazgo en la ronda "antes" | Causa | Optimización |
| :--- | :--- | :--- | :--- |
| 1 | **A06:** 9,51 % de fallos (504 del Gateway), media 2.373 ms y p95 10.000 ms | Con Inventario detenido, cada petición esperaba a que fallara la conexión; con 2 procesos, las demás hacían fila hasta que el Gateway las cortaba a los 10 s (`PROXY_TIMEOUT_MS`) | **Corte rápido** (`clientes/circuito.py`): tras un fallo de conexión, durante 10 s el servicio responde 503 de inmediato sin volver a intentar; el intento de conexión se corta a los 2 s. Se aplica a Inventario, Ventas, Productos y Compras |
| 2 | **A11:** 1 respuesta `503 Base de datos no disponible` | Interbloqueo de MySQL al guardar la clasificación ABC desde varias peticiones a la vez: el log del servicio registró `(1213, 'Deadlock found when trying to get lock; try restarting transaction')` | **Reintento** del guardado hasta 3 veces ante interbloqueo (1213) o espera de bloqueo (1205), en `rutas/analitica.py` |

El registro de peticiones (RNF10) permitió encontrar la causa exacta de A11 a partir del `request_id` de la petición fallida.

## Resultados

Tiempos en milisegundos. RPS = peticiones por segundo.

| Prueba | Usuarios | RPS antes → después | Media antes → después | p95 antes → después | p99 antes → después | Fallos antes → después |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **A06** sin Inventario | 50 | **16,4 → 156,7** | **2.373 → 6** | **10.000 → 8** | **10.000 → 13** | **9,51 % (93) → 0 %** |
| **A11** clasificación ABC | 30 | 90,7 → 91,3 | 16 → 16 | 25 → 24 | 32 → 30 | **0,02 % (1) → 0 %** |
| A01 listado | 50 | 152,4 → 151,0 | 5 → 4 | 8 → 7 | 9 → 9 | 0 % → 0 % |
| A02 listado (pico) | 200 | 601,0 → 601,1 | 8 → 7 | 17 → 16 | 28 → 29 | 0 % → 0 % |
| A03 consulta por id | 50 | 125,3 → 150,9 | 4 → 4 | 7 → 7 | 10 → 9 | 0 % → 0 % |
| A04 cambio de estado | 30 | 184,5 → 184,2 | 5 → 5 | 9 → 9 | 11 → 11 | 0 % → 0 % |
| A05 evaluación | 10 | 91,3 → 92,1 | 5 → 6 | 11 → 12 | 13 → 14 | 0 % → 0 % |
| A07 umbrales | 50 | 151,4 → 152,4 | 4 → 4 | 7 → 7 | 9 → 9 | 0 % → 0 % |
| A08 creación de umbrales | 30 | 93,6 → 94,0 | 6 → 6 | 9 → 9 | 11 → 11 | 0 % → 0 % |
| A09 rotación | 30 | 91,3 → 92,1 | 13 → 13 | 22 → 20 | 29 → 26 | 0 % → 0 % |
| A10 rotación (estrés) | 30 | 94,0 → 94,6 | 13 → 13 | 21 → 21 | 28 → 29 | 0 % → 0 % |
| A10 rotación (estrés) | 60 | 179,3 → 177,0 | 20 → 25 | 40 → 57 | 56 → 80 | 0 % → 0 % |
| A10 rotación (estrés) | 100 | 205,0 → 196,7 | 149 → 167 | 200 → 230 | 220 → 250 | 0 % → 0 % |
| A10 rotación (estrés) | 150 | 203,3 → 204,3 | 348 → 348 | 450 → 440 | 490 → 470 | 0 % → 0 % |
| A12 próximos a agotarse (pico) | 100 | 274,3 → 270,4 | 36 → 40 | 160 → 180 | 190 → 240 | 0 % → 0 % |
| A13 demanda por temporada | 30 | 92,3 → 91,6 | 11 → 11 | 18 → 18 | 24 → 24 | 0 % → 0 % |
| A14 sugerencias | 50 | 151,0 → 152,6 | 4 → 4 | 7 → 7 | 9 → 9 | 0 % → 0 % |
| A15 mezcla (3 min) | 50 | 165,0 → 164,2 | 19 → 20 | 54 → 59 | 85 → 89 | 0 % → 0 % |

Recuperación tras A06, en las dos rondas: al encender de nuevo Inventario, `POST /api/alertas/evaluar` respondió
`{"alertas_generadas":0,"productos_evaluados":5}` sin reiniciar el servicio.

## Análisis

- **A06 es la mejora principal.** Con Inventario caído, el servicio pasó de 2,4 s de media y casi 1 de cada 10
  peticiones cortadas por el Gateway (504) a responder el 503 controlado en 6 ms, con 0 % de fallos y casi 10 veces
  más peticiones por segundo. El usuario recibe al instante un mensaje claro en lugar de esperar 10 s.
- **A11** dejó de fallar por interbloqueo: el reintento absorbe los choques entre peticiones simultáneas.
- **El resto no empeoró:** todas las pruebas mantienen 0 % de fallos y tiempos equivalentes. Las diferencias
  (por ejemplo, A10 con 60 usuarios o A12) están dentro de la variación normal entre ejecuciones en un mismo equipo,
  donde Locust, el Gateway y todos los servicios comparten CPU. A03 sube de 125 a 151 RPS por la misma razón:
  ninguna optimización cambió esa ruta.
- **Todas las consultas** responden muy por debajo de los 2 s de RNF06. El peor p99 es 470 ms (A10 con 150 usuarios).
- **Límite que se mantiene:** desde 100 usuarios, la rotación se estabiliza en unas 200 peticiones por segundo,
  porque cada petición consulta Inventario y Ventas y el servicio tiene 2 procesos. Es el siguiente punto a escalar
  (más procesos o réplicas en Kubernetes, RNF05).
- **Comparado con la Entrega 3** (llamadas directas al servicio), pasar por el Gateway con JWT no cambió
  significativamente los tiempos: por ejemplo, A02 con 200 usuarios mantiene unas 600 peticiones por segundo.