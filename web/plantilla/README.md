# Plantilla web: Cotton Cloud Paper

Plantilla visual que el equipo usa para la aplicación web (RNF17). Son pantallas estáticas en HTML con Tailwind (CDN), generadas con Google Stitch, con datos de ejemplo y sin conexión a los servicios. Cada responsable toma su pantalla, conserva el diseño y la conecta al API Gateway.

| Pantalla | Carpeta | Módulo |
| :--- | :--- | :--- |
| Inicio de sesión | [`inicio_de_sesi_n_cotton_cloud_paper/`](inicio_de_sesi_n_cotton_cloud_paper/code.html) | Identidad / Gateway |
| Panel principal | [`panel_principal_cotton_cloud_paper/`](panel_principal_cotton_cloud_paper/code.html) | Alertas y Analítica |
| Catálogo e inventario | [`cat_logo_e_inventario_cotton_cloud_paper/`](cat_logo_e_inventario_cotton_cloud_paper/code.html) | Productos |
| Inventario: bodegas y movimientos | [`inventario_bodegas_y_movimientos_cotton_cloud_paper/`](inventario_bodegas_y_movimientos_cotton_cloud_paper/code.html) | Inventario |
| Ventas y pedidos | [`ventas_y_pedidos_cotton_cloud_paper/`](ventas_y_pedidos_cotton_cloud_paper/code.html) | Ventas |
| Proveedores y compras | [`proveedores_y_compras_cotton_cloud_paper/`](proveedores_y_compras_cotton_cloud_paper/code.html) | Proveedores y Compras |
| Usuarios y roles | [`usuarios_y_roles_cotton_cloud_paper/`](usuarios_y_roles_cotton_cloud_paper/code.html) | Identidad / Gateway |

**Ver una pantalla:** abre su `code.html` en el navegador. Necesita internet para cargar Tailwind y las fuentes.

**Guía de diseño:** [`cotton_cloud_paper_design_system.md`](cotton_cloud_paper_design_system.md) define colores, tipografías, espaciado, bordes, movimiento y el tono de los textos. Todas las pantallas comparten la misma configuración de Tailwind (bloque `tailwind-config` en el `<head>`), el menú lateral y la barra superior; conviene no cambiarlos para que la aplicación se vea igual en todos los módulos.

- La guía menciona una carpeta `components/` con hojas de componentes. Esa carpeta **no venía** en la exportación; los componentes se toman directamente de las pantallas (los marcan los atributos `data-component-id`).
- Los archivos de esta carpeta se dejan **sin modificar** como referencia. Cada módulo implementa su pantalla en su propia carpeta de `web/`.

**Integración con los servicios** (contrato acordado en la sección RNF17 del documento de arquitectura):

- La web solo llama al Gateway (`/api/...`, NodePort 30080), nunca a un servicio interno.
- Sesión con `POST /api/auth/login` (`accessToken` y `refreshToken`), y permisos de la persona con `GET /api/auth/me` para ocultar las acciones no permitidas.
