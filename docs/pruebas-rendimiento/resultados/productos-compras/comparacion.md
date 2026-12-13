# Comparación antes / después - Productos y Proveedores y Compras

Generado con `resumir_pc.py`. Criterio RNF06: p95 <= 2000 ms y errores <= 1 %.

## 1. Resultados por escenario

| Escenario | Fase | Peticiones | RPS | Media (ms) | p95 (ms) | p99 (ms) | % errores | Cumple RNF06 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| PC-01 | antes | 91 | 3.1 | 25 | 32 | 36 | 0.0 | sí |
| PC-01 | despues | 90 | 3.0 | 27 | 40 | 48 | 0.0 | sí |
| PC-02 | antes | 27659 | 92.3 | 736 | 1300 | 1700 | 0.0 | sí |
| PC-02 | despues | 26576 | 88.5 | 776 | 1700 | 2300 | 0.0 | sí |
| PC-03 | antes | 2900 | 48.6 | 96 | 290 | 610 | 0.0 | sí |
| PC-03 | despues | 3334 | 56.0 | 43 | 110 | 160 | 0.0 | sí |
| PC-04 | antes | 6444 | 53.8 | 586 | 1000 | 1300 | 0.0 | sí |
| PC-04 | despues | 11180 | 93.6 | 207 | 430 | 560 | 0.0 | sí |
| PC-05 | antes | 2282 | 38.3 | 197 | 660 | 1500 | 0.0 | sí |
| PC-05 | despues | 3291 | 55.2 | 52 | 140 | 210 | 0.0 | sí |
| PC-06 | antes | 3871 | 64.9 | 47 | 100 | 130 | 0.03 | sí |
| PC-06 | despues | 3879 | 65.6 | 42 | 83 | 280 | 0.0 | sí |
| PC-07 | antes | 15592 | 52.0 | 642 | 1300 | 1500 | 0.0 | sí |
| PC-07 | despues | 31024 | 103.4 | 172 | 360 | 520 | 0.0 | sí |
| PC-08 | antes | 2564 | 42.9 | 297 | 700 | 900 | 0.0 | sí |
| PC-08 | despues | 4685 | 78.7 | 94 | 230 | 370 | 0.0 | sí |
| PC-09 | antes | 50557 | 46.8 | 1857 | 4500 | 10000 | 4.29 | no |
| PC-09 | despues | 81631 | 75.5 | 1046 | 2900 | 4100 | 0.02 | no |
| PC-10 | antes | 15583 | 52.0 | 641 | 1300 | 1500 | 0.01 | sí |
| PC-10 | despues | 15745 | 52.6 | 632 | 1100 | 1400 | 0.0 | sí |
| PC-11 | antes | 111971 | 62.2 | 20 | 45 | 78 | 0.0 | sí |
| PC-11 | despues | 110710 | 61.5 | 23 | 56 | 100 | 0.0 | sí |
| PC-12 | antes | 3270 | 54.8 | 48 | 140 | 380 | 0.0 | sí |
| PC-12 | despues | 3295 | 55.4 | 51 | 120 | 320 | 0.0 | sí |
| PC-13 | antes | 463 | 7.8 | 2113 | 3100 | 3600 | 0.0 | no |
| PC-13 | despues | 460 | 7.7 | 2202 | 3100 | 3500 | 0.0 | no |
| PC-14 | antes | 1207 | 20.3 | 426 | 760 | 830 | 0.0 | sí |
| PC-14 | despues | 1160 | 19.5 | 446 | 790 | 900 | 0.0 | sí |
| PC-15 | antes | 10362 | 28.7 | 1127 | 3200 | 10000 | 2.82 | no |
| PC-15 | despues | 13746 | 38.1 | 776 | 4000 | 10000 | 1.45 | no |

## 2. Estrés por escalones (PC-09)

| Escalón o fase | Fase | RPS | Media (ms) | p95 (ms) | p99 (ms) | % errores | Cumple RNF06 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| 10 usuarios | antes | 30.0 | 35 | 72 | 118 | 0.0 | si |
| 10 usuarios | despues | 29.7 | 37 | 69 | 120 | 0.0 | si |
| 25 usuarios | antes | 54.1 | 162 | 628 | 950 | 0.0 | si |
| 25 usuarios | despues | 68.3 | 62 | 174 | 268 | 0.0 | si |
| 50 usuarios | antes | 55.6 | 597 | 1047 | 1275 | 0.0 | si |
| 50 usuarios | despues | 94.3 | 226 | 444 | 605 | 0.01 | si |
| 75 usuarios | antes | 62.6 | 899 | 1686 | 2320 | 0.0 | si |
| 75 usuarios | despues | 95.7 | 482 | 695 | 872 | 0.04 | si |
| 100 usuarios | antes | 62.4 | 1301 | 2043 | 2726 | 0.0 | no |
| 100 usuarios | despues | 83.7 | 883 | 1569 | 2162 | 0.02 | si |
| 150 usuarios | antes | 37.3 | 3544 | 10003 | 10006 | 94.3 | no |
| 150 usuarios | despues | 87.3 | 1413 | 2617 | 3489 | 0.0 | no |
| 200 usuarios | antes | 52.9 | 3428 | 10003 | 10007 | 95.41 | no |
| 200 usuarios | despues | 98.8 | 1723 | 2167 | 3427 | 0.0 | no |
| 300 usuarios | antes | 69.8 | 3929 | 10003 | 10007 | 96.3 | no |
| 300 usuarios | despues | 92.3 | 2947 | 4511 | 5449 | 0.11 | no |
| recuperacion (10 usuarios) | antes | 7.3 | 1104 | 3018 | 10005 | 41.3 | no |
| recuperacion (10 usuarios) | despues | 30.6 | 27 | 48 | 62 | 0.0 | si |

Punto de quiebre (antes): último escalón que cumple RNF06 = 75 usuarios.

Punto de quiebre (despues): último escalón que cumple RNF06 = 100 usuarios.

## 3. Pico y recuperación (PC-15)

| Escalón o fase | Fase | RPS | Media (ms) | p95 (ms) | p99 (ms) | % errores | Cumple RNF06 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| base (10 usuarios) | antes | 18.9 | 226 | 1287 | 1546 | 0.0 | si |
| base (10 usuarios) | despues | 30.4 | 24 | 42 | 56 | 0.0 | si |
| pico (200 usuarios) | antes | 84.3 | 2139 | 10003 | 10015 | 26.11 | no |
| pico (200 usuarios) | despues | 86.4 | 2135 | 10003 | 10039 | 21.66 | no |
| recuperacion (10 usuarios) | antes | 18.8 | 232 | 1305 | 2749 | 1.84 | no |
| recuperacion (10 usuarios) | despues | 28.9 | 47 | 49 | 257 | 0.88 | si |

## 4. Recursos máximos por escenario (kubectl top, cada 15 s)

CPU en milinúcleos (m) y memoria en MiB, sumando las réplicas de cada componente.

| Escenario | Fase | CPU Productos | CPU Compras | CPU Gateway | Mem. Productos | Mem. Compras | Mem. Gateway | Réplicas Productos |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| PC-01 | antes | 3 | 3 | 1 | 80 | 79 | 33 | 1 (sin HPA) |
| PC-01 | despues | 6 | 3 | 24 | 126 | 83 | 45 | 2 |
| PC-02 | antes | 499 | 4 | 417 | 151 | 79 | 39 | 1 (sin HPA) |
| PC-02 | despues | 1080 | 4 | 485 | 486 | 86 | 34 | 5 |
| PC-03 | antes | 499 | 2 | 411 | 151 | 79 | 39 | 1 (sin HPA) |
| PC-03 | despues | 655 | 3 | 482 | 483 | 86 | 36 | 5 |
| PC-04 | antes | 500 | 2 | 369 | 173 | 79 | 39 | 1 (sin HPA) |
| PC-04 | despues | 867 | 3 | 482 | 483 | 83 | 40 | 5 |
| PC-05 | antes | 500 | 2 | 249 | 180 | 79 | 38 | 1 (sin HPA) |
| PC-05 | despues | 893 | 2 | 459 | 477 | 83 | 41 | 5 |
| PC-06 | antes | 482 | 2 | 246 | 180 | 79 | 38 | 1 (sin HPA) |
| PC-06 | despues | 651 | 3 | 286 | 474 | 83 | 41 | 5 |
| PC-07 | antes | 500 | 2 | 275 | 201 | 79 | 38 | 1 (sin HPA) |
| PC-07 | despues | 847 | 3 | 497 | 478 | 83 | 42 | 5 |
| PC-08 | antes | 500 | 2 | 213 | 203 | 79 | 39 | 1 (sin HPA) |
| PC-08 | despues | 813 | 2 | 487 | 477 | 83 | 42 | 5 |
| PC-09 | antes | 500 | 3 | 428 | 213 | 79 | 47 | 1 (sin HPA) |
| PC-09 | despues | 1195 | 3 | 494 | 641 | 84 | 42 | 5 |
| PC-10 | antes | 158 | 499 | 238 | 121 | 181 | 40 | 1 (sin HPA) |
| PC-10 | despues | 325 | 500 | 250 | 605 | 181 | 40 | 5 |
| PC-11 | antes | 4 | 499 | 329 | 69 | 184 | 40 | 1 (sin HPA) |
| PC-11 | despues | 12 | 500 | 315 | 605 | 189 | 36 | 5 |
| PC-12 | antes | 2 | 328 | 317 | 67 | 152 | 39 | 1 (sin HPA) |
| PC-12 | despues | 4 | 356 | 312 | 244 | 142 | 35 | 2 |
| PC-13 | antes | 10 | 419 | 301 | 68 | 152 | 39 | 1 (sin HPA) |
| PC-13 | despues | 5 | 439 | 265 | 244 | 144 | 35 | 2 |
| PC-14 | antes | 86 | 491 | 256 | 70 | 165 | 38 | 1 (sin HPA) |
| PC-14 | despues | 82 | 483 | 88 | 244 | 171 | 33 | 2 |
| PC-15 | antes | 499 | 501 | 390 | 97 | 257 | 46 | 1 (sin HPA) |
| PC-15 | despues | 564 | 497 | 403 | 443 | 170 | 41 | 5 |

## 5. Memoria de Compras durante la resistencia (PC-11)

- antes: inicio 181 MiB, final 152 MiB, máximo 184 MiB (118 muestras).
- despues: inicio 189 MiB, final 142 MiB, máximo 189 MiB (117 muestras).
