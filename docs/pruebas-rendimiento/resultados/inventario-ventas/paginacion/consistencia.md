# Consistencia de datos: ronda `paginacion`

| Comprobación | Resultado | Detalle |
| :--- | :---: | :--- |
| Sin stock negativo | OK | 0 existencias negativas |
| Conservación del stock (movimientos y traslados) | OK | 40 existencias revisadas, 0 descuadradas |
| P3-07 sin descuentos duplicados | OK | 0 descuentos, 0 operacion_id distintos, 0 unidades; 0/14 del pool aplicados una vez |
| P3-06 producto escaso sin sobreventa | OK | inicial 150, descontado neto 0, final 150 |
| P3-12 producto escaso sin sobreventa | OK | inicial 150, descontado neto 0, final 150 |
| Ninguna devolución supera lo vendido | OK | 0 detalles excedidos; venta P3-14: 0/40 unidades devueltas |
| Ventas y stock descontado coinciden | OK | 1 pares producto/bodega, 40 unidades netas vendidas |
