# Consistencia de datos: ronda `despues`

| Comprobación | Resultado | Detalle |
| :--- | :---: | :--- |
| Sin stock negativo | OK | 0 existencias negativas |
| Conservación del stock (movimientos y traslados) | OK | 40 existencias revisadas, 0 descuadradas |
| P3-07 sin descuentos duplicados | OK | 5337 descuentos, 5337 operacion_id distintos, 5337 unidades; 14/14 del pool aplicados una vez |
| P3-06 producto escaso sin sobreventa | OK | inicial 150, descontado neto 150, final 0 |
| P3-12 producto escaso sin sobreventa | OK | inicial 150, descontado neto 150, final 0 |
| Ninguna devolución supera lo vendido | OK | 0 detalles excedidos; venta P3-14: 40/40 unidades devueltas |
| Ventas y stock descontado coinciden | OK | 18 pares producto/bodega, 6335 unidades netas vendidas |
