"""
Compara las dos fases de la demostración de escalado (antes = 1 réplica fija, después = HPA).

Lee los *_stats.csv de Locust y los muestreos de réplicas, y escribe resultados/comparacion.md.

Uso: python3 -I comparar.py <carpeta_resultados>
"""

import csv
import os
import sys


def agregado(ruta):
    with open(ruta, newline="") as f:
        for fila in csv.DictReader(f):
            if fila["Name"] == "Aggregated":
                return fila
    raise SystemExit(f"No hay fila 'Aggregated' en {ruta}")


def max_replicas(ruta):
    """Lee el muestreo 'hora,listas,deseadas,cpu' y devuelve el máximo de réplicas listas."""
    if not os.path.exists(ruta):
        return "-"
    maximo = 0
    with open(ruta) as f:
        for linea in f:
            partes = linea.strip().split(",")
            if len(partes) >= 2 and partes[1].isdigit():
                maximo = max(maximo, int(partes[1]))
    return maximo


def main():
    carpeta = sys.argv[1] if len(sys.argv) > 1 else "resultados"
    fases = {}
    for fase in ("antes", "despues"):
        fila = agregado(os.path.join(carpeta, f"{fase}_stats.csv"))
        total = int(fila["Request Count"])
        fallos = int(fila["Failure Count"])
        fases[fase] = {
            "Peticiones": total,
            "RPS": float(fila["Requests/s"]),
            "Promedio (ms)": float(fila["Average Response Time"]),
            "p50 (ms)": float(fila["50%"]),
            "p95 (ms)": float(fila["95%"]),
            "p99 (ms)": float(fila["99%"]),
            "Máximo (ms)": float(fila["Max Response Time"]),
            "Tasa de error (%)": 100.0 * fallos / total if total else 0.0,
            "Réplicas máximas": max_replicas(os.path.join(carpeta, f"{fase}_replicas.csv")),
        }

    def fmt(v):
        return f"{v:,.2f}" if isinstance(v, float) else str(v)

    def cambio(clave):
        a, d = fases["antes"][clave], fases["despues"][clave]
        if not isinstance(a, (int, float)) or not isinstance(d, (int, float)) or a == 0:
            return "-"
        return f"{100.0 * (d - a) / a:+.1f} %"

    lineas = [
        "| Métrica | Antes (1 réplica fija) | Después (HPA 2-6) | Cambio |",
        "| :--- | ---: | ---: | ---: |",
    ]
    for clave in fases["antes"]:
        lineas.append(f"| {clave} | {fmt(fases['antes'][clave])} | {fmt(fases['despues'][clave])} | {cambio(clave)} |")
    tabla = "\n".join(lineas)
    print(tabla)
    with open(os.path.join(carpeta, "comparacion.md"), "w") as f:
        f.write("# Comparación de la demostración de escalado de Inventario\n\n" + tabla + "\n")


if __name__ == "__main__":
    main()
