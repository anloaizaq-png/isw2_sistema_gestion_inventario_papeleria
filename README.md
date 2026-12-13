# Sistema de Gestión de Inventarios - Cotton Cloud Paper

Sistema distribuido basado en microservicios contenerizados para la gestión integral de inventarios, compras, ventas, alertas y analítica de la papelería **Cotton Cloud Paper**.

Proyecto final de Ingeniería de Software II, Universidad Nacional de Colombia, sede Manizales.

---

## Arquitectura de Microservicios

| Componente | Carpeta | Service en Kubernetes | Responsable |
| :--- | :--- | :--- | :--- |
| API Gateway y Usuarios | `api-gateway/` | `gateway-service` (único acceso externo) | Wendy Vanessa Forero Sarmiento |
| Productos | `productos/` | `productos-service` | Angie Vanessa Loaiza Quintero |
| Inventario | `inventario/` | `inventario-service` | Ana María Gonzales Cañón |
| Ventas y Pedidos | `ventas-pedidos/` | `ventas-service` | Ana María Gonzales Cañón |
| Proveedores y Compras | `proveedores-compras/` | `compras-service` | Angie Vanessa Loaiza Quintero |
| Alertas y Analítica | `alertas-analitica/` | `analitica-service` | Salomé Arroyave Urrea |

1. **API Gateway y Servicio de Identidad (`api-gateway`):** único punto de entrada; autenticación JWT, renovación con rotación obligatoria, control de acceso por roles y permisos, rate limiting contra fuerza bruta y reverse proxy en Node.js. Base de datos `identidad`.
2. **Productos (`productos`):** catálogo de artículos, categorías y precios. Base `productos`.
3. **Inventario (`inventario`):** existencias, bodegas y movimientos. Base `inventario`.
4. **Ventas y Pedidos (`ventas-pedidos`):** pedidos, ventas y devoluciones de clientes. Base `ventas`.
5. **Proveedores y Compras (`proveedores-compras`):** proveedores, órdenes de compra, recepciones y devoluciones a proveedores. Base `compras`.
6. **Alertas y Analítica (`alertas-analitica`):** indicadores, analítica, reportes y alertas de stock. Base `analitica`.

Cada microservicio tiene su propia base de datos MySQL 8 (RNF02) y se comunica con los demás por REST. Toda petición externa pasa por el Gateway (RNF09).

---

## Despliegue en Kubernetes (Minikube)

Es la forma oficial de despliegue (RNF04):

```bash
minikube start --cpus=4 --memory=4608
./k8s/desplegar.sh
```

Acceso: `http://$(minikube ip):30080` (NodePort del Gateway). Paso a paso, verificación y problemas frecuentes: [docs/MANUAL_KUBERNETES.md](docs/MANUAL_KUBERNETES.md). Convenciones de los manifiestos: [k8s/README.md](k8s/README.md).

---

## Despliegue con Docker Compose

Útil para desarrollo local.

### 1. Variables de entorno
```bash
cp .env.example .env
```

### 2. Levantar el ecosistema completo
```bash
docker compose up --build
```

### 3. Levantar únicamente el Gateway y su Base de Datos
```bash
docker compose up --build gateway-service db-identidad
```

### 4. Verificar salud del servicio
```bash
curl http://localhost:8080/health
```

---

## Uso rápido de la API

```bash
GW=http://$(minikube ip):30080        # con Docker Compose: http://localhost:8080
curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
  -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}'
# Con el accessToken de la respuesta:
curl -s -H "Authorization: Bearer <accessToken>" "$GW/api/productos?limit=5"
```

Las credenciales del administrador son las de desarrollo de `.env.example`.

---

## Estructura del repositorio

```
api-gateway/  productos/  inventario/  ventas-pedidos/  proveedores-compras/  alertas-analitica/
k8s/                      manifiestos de Kubernetes y desplegar.sh
web/                      aplicación web (HTML, Tailwind y JavaScript), solo habla con el Gateway
docs/api/                 documentación de API por servicio (RNF08)
docs/openapi/             contratos OpenAPI generados por los servicios
docs/arquitectura/        documento de arquitectura final, una sección por componente
docs/pruebas-rendimiento/ scripts de Locust, resultados y análisis (RNF06, RNF11)
docs/er-diagrams/         modelos entidad-relación
```

## Documentación

| Tema | Documento |
| :--- | :--- |
| Despliegue en Kubernetes | [docs/MANUAL_KUBERNETES.md](docs/MANUAL_KUBERNETES.md) |
| Integración entre servicios (cabeceras `X-User-*`, bases de datos) | [docs/GUIA_INTEGRACION.md](docs/GUIA_INTEGRACION.md) |
| API de cada servicio | [docs/api/](docs/api/) |
| Contratos OpenAPI | [docs/openapi/](docs/openapi/) |
| Arquitectura final por componente | [docs/arquitectura/](docs/arquitectura/) |
| Pruebas de rendimiento | [docs/pruebas-rendimiento/](docs/pruebas-rendimiento/) |
| Entregas anteriores (PDF) | [docs/](docs/) |

## Flujo de trabajo

Ramas `main` (versión entregada), `develop` (integración) y `feature/<servicio>-<tarea>`; cada cambio entra a `develop` por Pull Request y al cierre de cada entrega `develop` se integra en `main`. Commits con Conventional Commits: `tipo(ámbito): mensaje`.
