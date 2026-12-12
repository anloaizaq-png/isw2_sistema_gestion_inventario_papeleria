# Comparación de la demostración de escalado de Inventario

| Métrica | Antes (1 réplica fija) | Después (HPA 2-6) | Cambio |
| :--- | ---: | ---: | ---: |
| Peticiones | 17452 | 50546 | +189.6 % |
| RPS | 97.23 | 282.69 | +190.8 % |
| Promedio (ms) | 482.81 | 83.40 | -82.7 % |
| p50 (ms) | 220.00 | 37.00 | -83.2 % |
| p95 (ms) | 560.00 | 230.00 | -58.9 % |
| p99 (ms) | 10,000.00 | 510.00 | -94.9 % |
| Máximo (ms) | 10,064.00 | 8,279.76 | -17.7 % |
| Tasa de error (%) | 2.38 | 0.00 | -100.0 % |
| Réplicas máximas | 1 | 6 | +500.0 % |
