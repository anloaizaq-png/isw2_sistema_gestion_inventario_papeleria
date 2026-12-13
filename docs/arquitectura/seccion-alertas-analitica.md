# Documento de Arquitectura Final: Alertas y Analítica

**Responsable:** Salomé · **Alcance:** `analitica-service` (alertas, umbrales, temporadas, analítica, sugerencias de reabastecimiento, reportes RF11 y panel de indicadores RF14), su integración con los demás servicios y su despliegue.

Esta sección se integra en el documento de arquitectura del equipo. El servicio funciona con reglas configurables, sin inteligencia artificial (Entrega 1, sección 2.2), y no modifica existencias, ventas ni compras: solo las consulta por API.

## 1. Topología en el namespace `cotton-cloud-paper`

```mermaid
flowchart LR
  web["Aplicación web<br/>(navegador)"] -- "HTTP :30080<br/>Bearer JWT" --> gw

  subgraph ns["Namespace cotton-cloud-paper (Minikube)"]
    gw["gateway-service<br/>NodePort 30080 → 8080<br/>JWT · RBAC · proxy"]
    gw -- "/api/alertas/**" --> ana

    ana["analitica-service<br/>ClusterIP 8080 · 1 réplica"] --> dbana[("db-analitica<br/>MySQL 8 · PVC 1 GiB")]
    ana -- "stock actual" --> inv["inventario-service"]
    ana -- "ventas confirmadas" --> ven["ventas-service"]
    ana -- "código, nombre, precio" --> prod["productos-service"]
    ana -- "órdenes de compra" --> com["compras-service"]
    com -. "sugerencias pendientes<br/>y marcar atendida" .-> ana
  end
```

| Componente | Tipo de Service | Réplicas | Base de datos | Manifiestos |
| :--- | :--- | :--- | :--- | :--- |
| `analitica-service` | ClusterIP 8080 | 1 | `db-analitica` (PVC 1 GiB) | [`k8s/analitica/`](../../k8s/analitica/) |

**Principios aplicados:**

- **Base de datos propia (RNF02).** La única llave foránea es interna (`sugerencia_reabastecimiento` → `alerta`). `producto_id`, `bodega_id`, `proveedor_id`, `orden_compra_id` y `usuario_atencion_id` son referencias lógicas.
- **Un único punto de entrada (RNF09).** El servicio no se alcanza desde fuera del clúster; el Gateway valida el JWT y los permisos `alertas:leer` y `alertas:escribir`.
- **Configuración externa (RNF14).** Base de datos y direcciones de otros servicios salen de ConfigMap y Secret. El mismo código corre en Docker Compose y en Kubernetes.
- **Salud (RNF18).** Las sondas `readiness` y `liveness` consultan `GET /health`, que comprueba el servicio y su base.

## 2. Flujos principales

### 2.1 Evaluación de stock y generación de alertas (RF09, RF16)

```mermaid
sequenceDiagram
  participant W as Web
  participant G as Gateway
  participant A as analitica-service
  participant I as inventario-service
  participant DB as db-analitica
  W->>G: POST /api/alertas/evaluar
  G->>A: (JWT y alertas:escribir validados)
  A->>DB: umbrales activos y temporada vigente
  A->>I: GET /api/inventario/stock
  alt Inventario no responde
    A-->>W: 503 {"codigo": 503, "mensaje": "Inventario no disponible"}
  else stock recibido
    loop cada umbral activo
      A->>A: umbral aplicado = stock_minimo × multiplicador (hacia arriba)
      A->>DB: si stock ≤ umbral y no hay alerta abierta igual:<br/>INSERT alerta + sugerencia
    end
    A-->>W: 200 {productos_evaluados, alertas_generadas}
  end
```

Las alertas y sus sugerencias se insertan en una sola transacción. No se duplica una alerta pendiente o en gestión del mismo producto y tipo.

### 2.2 Reportes y panel (RF11, RF14)

```text
Web ──GET /api/alertas/panel──► Gateway (JWT, alertas:leer, X-Request-Id)
Gateway ──► analitica-service
analitica-service ──► Inventario  (stock)
                  ──► Productos   (precio de venta, estado)
                  ──► Ventas      (ventas confirmadas del período)
                  ──► db-analitica (umbrales, temporada, alertas abiertas)
```

Los reportes consultan los datos en el momento de la petición, así que nunca muestran cifras desactualizadas. Reportes y panel reutilizan las mismas funciones de rotación y de bajo stock que la analítica y la evaluación, para que las cifras coincidan en todo el sistema.

### 2.3 Integración con Proveedores y Compras (RF16)

1. Compras consulta `GET /api/alertas/sugerencias-reabastecimiento?estado=pendiente`.
2. Al crear una orden de compra desde una sugerencia, Compras llama a `PATCH /api/alertas/sugerencias-reabastecimiento/{id}/estado` con `{"estado": "atendida", "orden_compra_id": …}`.
3. Para el reporte de compras (RF11), Alertas consulta `GET /api/compras/ordenes-compra`. Es una lectura nueva respecto a la Entrega 2, que solo tenía la comunicación de Compras hacia Alertas.

Todas estas llamadas van por la dirección interna `http://<servicio>:8080` (Entrega 2, Tabla 3), con un tiempo límite de 5 s.

## 3. Reglas de negocio

| Regla | Cómo funciona |
| :--- | :--- |
| Umbral aplicado | `stock_minimo` × multiplicador de la temporada vigente (1 si no hay; el mayor si hay varias), redondeado hacia arriba |
| Evaluación | Stock ≤ umbral aplicado → alerta `agotado` (stock 0) o `stock_bajo` |
| Sugerencia | 2 × umbral aplicado − stock unidades (mínimo 1) |
| Estado de una alerta | `pendiente` borra usuario y fecha; `en_gestion` guarda el usuario; `atendida` y `descartada` guardan usuario y fecha (RF10) |
| Rotación | Unidades vendidas ÷ stock actual; los vendidos se dividen en tercios (alta, media, baja) y los no vendidos son baja |
| Clasificación ABC | Ingresos del mes: A hasta el 80 % acumulado, B hasta el 95 %, C el resto |
| Próximos a agotarse | Stock por encima del umbral aplicado, a no más del 25 % |
| Sin movimiento | Productos con stock y sin ventas en los últimos 90 días (configurable) |
| Valorización | Stock total × precio de venta de Productos (decisión del equipo) |
| Agotados (panel) | Productos activos con stock total 0 |
| Compras (reporte) | Total y resumen por proveedor sin las órdenes canceladas |

Solo cuentan las ventas confirmadas, y las fechas se manejan en UTC.

## 4. Integración web–Gateway–servicio (RNF17)

La web llama solo al Gateway, con el mismo contrato de sesión, permisos y trazabilidad del resto del sistema. Particularidades de este servicio:

| Aspecto | Decisión |
| :--- | :--- |
| Errores | Este servicio responde `{"codigo": …, "mensaje": "…"}` en 400, 404, 502 y 503 |
| Servicio caído | Si un servicio consultado no responde, el endpoint responde 503 y el resto del servicio sigue funcionando |
| Nombres en reportes | En existencias, ventas, rotación y bajo stock, si Productos no responde, el reporte llega sin código ni nombre y con el campo `advertencia` |
| Trazabilidad | Cada respuesta devuelve el `X-Request-Id` del Gateway |

Pantallas de este alcance y los endpoints que consumen:

| Pantalla | Endpoints |
| :--- | :--- |
| Panel de indicadores | `GET /alertas/panel` |
| Notificación de alertas | `GET /alertas/`, `GET /alertas/{id}`, `PATCH /alertas/{id}/estado`, `POST /alertas/evaluar` |
| Umbrales | `GET` y `POST /alertas/umbrales`, `PUT` y `DELETE /alertas/umbrales/{id}` |
| Temporadas | `GET` y `POST /alertas/temporadas`, `PUT` y `DELETE /alertas/temporadas/{id}` |
| Analítica | `GET /alertas/analitica/rotacion`, `clasificacion-abc`, `proximos-agotarse`, `sin-movimiento`, `demanda-temporada` |
| Reportes | `GET /alertas/reportes/existencias`, `valorizacion`, `ventas`, `compras`, `rotacion`, `bajo-stock` |
| Sugerencias | `GET /alertas/sugerencias-reabastecimiento`, `PATCH /alertas/sugerencias-reabastecimiento/{id}/estado` |

## 5. Observabilidad (RNF10)

Cada petición, excepto `/health`, escribe una línea con el mismo formato que Productos y Proveedores y Compras:

```text
2026-12-09 23:02:18,771 INFO alertas request_id=… usuario=1 GET /api/alertas/panel -> 200 29 ms
```

Se consultan con `kubectl logs -n cotton-cloud-paper -l componente=analitica` (o `docker compose logs analitica-service`), filtrando por el `request_id`.

## 6. Puntos críticos de rendimiento

Hallazgos de las pruebas A01–A15 de la Entrega 3, ya corregidos:

1. **Agotamiento de puertos con muchas peticiones (A02, pico).**
   - *Causa:* cada petición abría una conexión nueva a MySQL; bajo carga se agotaban los puertos locales (`Errno 99`).
   - *Efecto:* 19,3 % de respuestas 503.
   - *Corrección:* cada proceso reutiliza su conexión (`threading.local` con `ping(reconnect=True)`).
   - *Resultado:* 0 % de errores, 607 RPS y 4 ms de mediana.
2. **Condición de carrera al cambiar el estado de una alerta (A04).**
   - *Causa:* dos peticiones simultáneas sobre la misma alerta podían devolver un estado que no era el que guardó cada una.
   - *Efecto:* 29 respuestas con estado incorrecto.
   - *Corrección:* transacción con `SELECT … FOR UPDATE` sobre la alerta.
   - *Resultado:* 0 respuestas incorrectas.

**Pendiente:** los resultados finales A01–A15 sobre el sistema desplegado, por el Gateway con JWT y con comparación antes/después, se documentarán en [`docs/pruebas-rendimiento/README_alertas_analitica.md`](../pruebas-rendimiento/README_alertas_analitica.md).

## 7. Decisiones y *trade-offs*

| Decisión | Alternativa descartada | Motivo | Coste aceptado |
| :--- | :--- | :--- | :--- |
| Reglas configurables | Predicción con IA | Resultados explicables y fuera del alcance definido (Entrega 1) | No anticipa cambios de demanda que no estén en las temporadas |
| Consultar Inventario y Ventas en cada petición | Copia local sincronizada | Los datos nunca quedan desactualizados y no hay que sincronizar | Cada reporte depende de que esos servicios respondan; si no, 503 |
| Valorización con precio de venta | Costo de compra | Está disponible para todos los productos | No es el valor contable a costo |
| Bloqueo pesimista al cambiar el estado de una alerta | Sin bloqueo | Cada respuesta refleja exactamente lo que guardó esa petición (RF10) | Peticiones simultáneas sobre la misma alerta se atienden una tras otra |
| 1 réplica, sin escalado automático | HPA | La Entrega 1 identifica a Productos e Inventario como los servicios a escalar (RNF05) | Sin redundancia ante la caída del pod (Kubernetes lo reinicia) |
| Flask con SQL directo | ORM | Tecnologías del curso (RNF15) y consultas simples | Las consultas se escriben a mano |

## 8. Riesgos y trabajo pendiente

- **Volumen de ventas:** `sin-movimiento` y los reportes de ventas piden a Ventas todas las ventas confirmadas del período. Con un histórico grande la respuesta crece. Si Ventas agrega paginación, debe ser opcional, o este servicio debe pedir todas las páginas (acordado con Ana).
- **Dependencia de otros servicios:** reportes y panel necesitan que Inventario, Ventas y Productos respondan. Fallan de forma controlada (503), pero no muestran datos parciales.
- **Gateway (otro responsable):** en `develop`, `api-gateway/src/services/userService.js:241` tiene un error de sintaxis que impide arrancarlo; la validación de punta a punta por el Gateway depende de esa corrección.