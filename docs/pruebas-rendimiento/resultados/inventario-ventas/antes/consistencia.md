# Consistencia de datos: ronda `antes`

| Comprobación | Resultado | Detalle |
| :--- | :---: | :--- |
| Sin stock negativo | OK | 0 existencias negativas |
| Conservación del stock (movimientos y traslados) | OK | 40 existencias revisadas, 0 descuadradas |
| P3-07 sin descuentos duplicados | OK | 5290 descuentos, 5290 operacion_id distintos, 5290 unidades; 14/14 del pool aplicados una vez |
| P3-06 producto escaso sin sobreventa | OK | inicial 150, descontado neto 150, final 0 |
| P3-12 producto escaso sin sobreventa | OK | inicial 150, descontado neto 150, final 0 |
| Ninguna devolución supera lo vendido | OK | 0 detalles excedidos; venta P3-14: 0/40 unidades devueltas |
| Ventas y stock descontado coinciden | FALLO | 18 pares producto/bodega, 1903 unidades netas vendidas; diferencias (ventas, inventario): {(17, 1): (16, 20), (18, 1): (15, 16), (19, 1): (11, 14), (17, 2): (28, 29), (18, 2): (19, 20)} |
