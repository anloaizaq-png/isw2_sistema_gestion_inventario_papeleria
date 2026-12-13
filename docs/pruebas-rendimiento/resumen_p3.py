"""
Resumen de una ronda P3 y comparación entre dos rondas.

  python3 -I resumen_p3.py <carpeta_ronda>                    -> <carpeta>/resumen.md
  python3 -I resumen_p3.py --comparar <ronda_antes> <ronda_despues> [--salida archivo.md]

Las métricas de cada escenario son las de su petición principal (fila "[P3-XX] ..." de Locust),
sin las peticiones auxiliares de preparación ni el login. Recursos: máximo observado durante la prueba.
"""

import csv
import os
import sys
from collections import defaultdict

COMPONENTES = ["gateway-service", "inventario-service", "ventas-service", "db-inventario", "db-ventas"]


def metricas(carpeta, prueba):
    ruta = os.path.join(carpeta, f"{prueba}_stats.csv")
    if not os.path.exists(ruta):
        return None
    filas = [f for f in csv.DictReader(open(ruta)) if f["Name"].startswith(f"[{prueba}]")]
    if not filas:
        return None
    f = filas[0]  # petición principal (P3-13 tiene además la del excedente)
    total, fallos = int(f["Request Count"]), int(f["Failure Count"])
    m = {
        "peticiones": total,
        "error_pct": 100.0 * fallos / total if total else 0.0,
        "rps": float(f["Requests/s"]),
        "media": float(f["Average Response Time"]),
        "p95": float(f["95%"]),
        "p99": float(f["99%"]),
        "otras": [(o["Name"], int(o["Request Count"]), int(o["Failure Count"])) for o in filas[1:]],
    }
    m.update(recursos(carpeta, prueba))
    return m


def recursos(carpeta, prueba):
    ruta = os.path.join(carpeta, f"{prueba}_recursos.csv")
    cpu = defaultdict(int)       # suma por componente en cada instante -> máximo
    replicas = defaultdict(int)
    if os.path.exists(ruta):
        por_hora = defaultdict(lambda: defaultdict(int))
        cuenta = defaultdict(lambda: defaultdict(int))
        for f in csv.DictReader(open(ruta)):
            comp = next((c for c in COMPONENTES if f["pod"].startswith(c)), None)
            if comp and f["cpu_m"].isdigit():
                por_hora[f["hora"]][comp] += int(f["cpu_m"])
                cuenta[f["hora"]][comp] += 1
        for hora, comps in por_hora.items():
            for comp, valor in comps.items():
                cpu[comp] = max(cpu[comp], valor)
                replicas[comp] = max(replicas[comp], cuenta[hora][comp])
    return {"cpu": dict(cpu), "replicas": dict(replicas)}


PRUEBAS = [f"P3-{i:02d}" for i in range(1, 16)]


def resumen(carpeta):
    lineas = [
        f"# Resultados P3: ronda `{os.path.basename(carpeta.rstrip('/'))}`\n",
        "| Prueba | Peticiones | Error % | RPS | Media (ms) | p95 (ms) | p99 (ms) | CPU máx. Inventario (m, réplicas) | CPU máx. Ventas (m) | CPU máx. Gateway (m) |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    extras = []
    for p in PRUEBAS:
        m = metricas(carpeta, p)
        if not m:
            lineas.append(f"| {p} | sin datos | | | | | | | | |")
            continue
        c, r = m["cpu"], m["replicas"]
        lineas.append(
            f"| {p} | {m['peticiones']} | {m['error_pct']:.2f} | {m['rps']:.1f} | {m['media']:.0f} | {m['p95']:.0f} | {m['p99']:.0f} "
            f"| {c.get('inventario-service', 0)} ({r.get('inventario-service', 0)}) | {c.get('ventas-service', 0)} | {c.get('gateway-service', 0)} |")
        for nombre, total, fallos in m["otras"]:
            extras.append(f"- {p}, `{nombre}`: {total} peticiones, {fallos} fallos")
    texto = "\n".join(lineas) + "\n"
    if extras:
        texto += "\nPeticiones secundarias de los escenarios:\n\n" + "\n".join(extras) + "\n"
    with open(os.path.join(carpeta, "resumen.md"), "w") as f:
        f.write(texto)
    print(texto)


def comparar(antes, despues, salida=None):
    def cambio(a, d, menor_mejor=True):
        if not a:
            return "-"
        v = 100.0 * (d - a) / a
        return f"{v:+.0f} %"

    lineas = [
        "| Prueba | RPS antes → después | Media ms antes → después | p95 ms antes → después | p99 ms antes → después | Error % antes → después |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for p in PRUEBAS:
        a, d = metricas(antes, p), metricas(despues, p)
        if not a or not d:
            lineas.append(f"| {p} | sin datos | | | | |")
            continue
        lineas.append(
            f"| {p} | {a['rps']:.1f} → {d['rps']:.1f} ({cambio(a['rps'], d['rps'])}) "
            f"| {a['media']:.0f} → {d['media']:.0f} ({cambio(a['media'], d['media'])}) "
            f"| {a['p95']:.0f} → {d['p95']:.0f} ({cambio(a['p95'], d['p95'])}) "
            f"| {a['p99']:.0f} → {d['p99']:.0f} ({cambio(a['p99'], d['p99'])}) "
            f"| {a['error_pct']:.2f} → {d['error_pct']:.2f} |")
    texto = "\n".join(lineas) + "\n"
    if salida:
        with open(salida, "w") as f:
            f.write(texto)
    print(texto)


if __name__ == "__main__":
    if len(sys.argv) >= 4 and sys.argv[1] == "--comparar":
        salida = sys.argv[5] if len(sys.argv) > 5 and sys.argv[4] == "--salida" else None
        comparar(sys.argv[2], sys.argv[3], salida)
    elif len(sys.argv) == 2:
        resumen(sys.argv[1])
    else:
        sys.exit(__doc__)
