"""
Resumen y comparación de las pruebas PC-01 a PC-15 (fases antes y despues).

Uso, desde la raíz del repositorio:
    python3 docs/pruebas-rendimiento/resumir_pc.py

Lee docs/pruebas-rendimiento/resultados/productos-compras/{antes,despues}/ y escribe
comparacion.md en esa misma carpeta, con:
  1. Una tabla por escenario: RPS, media, p95, p99, % de errores y si cumple RNF06.
  2. Los escalones de estrés (PC-09) y las fases del pico (PC-15).
  3. Los recursos por escenario: CPU y memoria máximas de Productos, Compras y Gateway,
     y réplicas máximas de Productos (de recursos.log).
Criterio RNF06: p95 <= 2000 ms y errores <= 1 %.
"""
import csv
import re
from pathlib import Path

BASE = Path("docs/pruebas-rendimiento/resultados/productos-compras")
FASES = ["antes", "despues"]
ESCENARIOS = [f"PC-{i:02d}" for i in range(1, 16)]
COMPONENTES = ["productos-service", "compras-service", "gateway-service"]


def _num(valor):
    try:
        return float(valor)
    except (TypeError, ValueError):
        return 0.0


def total_escenario(fase, esc):
    """Fila Aggregated del *_stats.csv del escenario (o None si no se ejecutó)."""
    archivos = sorted((BASE / fase).glob(f"{esc}*_stats.csv"))
    if not archivos:
        return None
    with open(archivos[0], encoding="utf-8") as f:
        for fila in csv.DictReader(f):
            if fila["Name"] == "Aggregated":
                n = _num(fila["Request Count"])
                errores = 100 * _num(fila["Failure Count"]) / n if n else 0.0
                p95 = _num(fila["95%"])
                return {
                    "peticiones": int(n),
                    "rps": round(_num(fila["Requests/s"]), 1),
                    "media": round(_num(fila["Average Response Time"])),
                    "p95": round(p95),
                    "p99": round(_num(fila["99%"])),
                    "errores": round(errores, 2),
                    "cumple": "sí" if n and p95 <= 2000 and errores <= 1 else "no",
                }
    return None


def leer_csv(ruta):
    if not ruta.exists():
        return []
    with open(ruta, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _cpu(valor):
    return int(valor[:-1]) if valor.endswith("m") else int(float(valor) * 1000)


def _mem(valor):
    m = re.match(r"(\d+)(Mi|Gi|Ki)", valor)
    if not m:
        return 0
    n, u = int(m.group(1)), m.group(2)
    return n * 1024 if u == "Gi" else (n // 1024 if u == "Ki" else n)


def recursos(fase):
    """Por escenario: CPU (m) y memoria (Mi) máximas de cada componente (suma de sus pods
    en cada muestra) y réplicas máximas de Productos. También la memoria de Compras en la
    primera y la última muestra de cada escenario (para PC-11, resistencia)."""
    ruta = BASE / fase / "recursos.log"
    if not ruta.exists():
        return {}
    datos, esc, muestra = {}, None, None

    def cerrar_muestra():
        if esc is None or muestra is None:
            return
        d = datos.setdefault(esc, {"cpu": {}, "mem": {}, "replicas": 0, "mem_compras": []})
        for comp in COMPONENTES:
            d["cpu"][comp] = max(d["cpu"].get(comp, 0), muestra["cpu"].get(comp, 0))
            d["mem"][comp] = max(d["mem"].get(comp, 0), muestra["mem"].get(comp, 0))
        d["replicas"] = max(d["replicas"], muestra["replicas"])
        if "compras-service" in muestra["mem"]:
            d["mem_compras"].append(muestra["mem"]["compras-service"])

    for linea in ruta.read_text(encoding="utf-8").splitlines():
        if linea.startswith("### "):
            # la marca puede quedar en medio de una muestra: lo que sigue cuenta para el escenario nuevo
            cerrar_muestra()
            esc, muestra = linea.split()[1], {"cpu": {}, "mem": {}, "replicas": 0}
        elif linea.startswith("=== "):
            cerrar_muestra()
            muestra = {"cpu": {}, "mem": {}, "replicas": 0}
        elif muestra is not None and linea.strip():
            partes = linea.split()
            if partes[0] == "productos-service" and len(partes) >= 5:  # fila del HPA
                muestra["replicas"] = int(partes[-2]) if partes[-2].isdigit() else 0
            elif len(partes) == 3 and partes[1].endswith("m"):  # fila de kubectl top
                comp = next((c for c in COMPONENTES if partes[0].startswith(c + "-")), None)
                if comp:
                    muestra["cpu"][comp] = muestra["cpu"].get(comp, 0) + _cpu(partes[1])
                    muestra["mem"][comp] = muestra["mem"].get(comp, 0) + _mem(partes[2])
    cerrar_muestra()
    return datos


def replicas_productos(fase, esc, rec):
    r = rec.get(fase, {}).get(esc, {}).get("replicas", 0)
    return str(r) if r else "1 (sin HPA)"


def main():
    lineas = ["# Comparación antes / después - Productos y Proveedores y Compras", ""]
    lineas += [
        "Generado con `resumir_pc.py`. Criterio RNF06: p95 <= 2000 ms y errores <= 1 %.",
        "",
        "## 1. Resultados por escenario",
        "",
        "| Escenario | Fase | Peticiones | RPS | Media (ms) | p95 (ms) | p99 (ms) | % errores | Cumple RNF06 |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |",
    ]
    for esc in ESCENARIOS:
        for fase in FASES:
            t = total_escenario(fase, esc)
            if t:
                lineas.append(
                    f"| {esc} | {fase} | {t['peticiones']} | {t['rps']} | {t['media']} | {t['p95']} "
                    f"| {t['p99']} | {t['errores']} | {t['cumple']} |"
                )

    for esc, archivo, titulo in [
        ("PC-09", "PC-09_escalones.csv", "## 2. Estrés por escalones (PC-09)"),
        ("PC-15", "PC-15_fases.csv", "## 3. Pico y recuperación (PC-15)"),
    ]:
        lineas += ["", titulo, "",
                   "| Escalón o fase | Fase | RPS | Media (ms) | p95 (ms) | p99 (ms) | % errores | Cumple RNF06 |",
                   "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |"]
        filas = {fase: leer_csv(BASE / fase / archivo) for fase in FASES}
        for i in range(max(len(v) for v in filas.values()) if any(filas.values()) else 0):
            for fase in FASES:
                if i < len(filas[fase]):
                    f = filas[fase][i]
                    lineas.append(
                        f"| {f['fase']} | {fase} | {f['rps']} | {f['media_ms']} | {f['p95_ms']} "
                        f"| {f['p99_ms']} | {f['errores_pct']} | {f['cumple_rnf06']} |"
                    )
        if esc == "PC-09":
            for fase in FASES:
                ultimo = None
                for f in filas[fase][:-1]:
                    if f["cumple_rnf06"] != "si":
                        break
                    ultimo = f["usuarios"]
                lineas.append(f"\nPunto de quiebre ({fase}): último escalón que cumple RNF06 = "
                              f"{ultimo + ' usuarios' if ultimo else 'ninguno'}.")

    rec = {fase: recursos(fase) for fase in FASES}
    lineas += ["", "## 4. Recursos máximos por escenario (kubectl top, cada 15 s)", "",
               "CPU en milinúcleos (m) y memoria en MiB, sumando las réplicas de cada componente.", "",
               "| Escenario | Fase | CPU Productos | CPU Compras | CPU Gateway | Mem. Productos | Mem. Compras | Mem. Gateway | Réplicas Productos |",
               "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for esc in ESCENARIOS:
        for fase in FASES:
            d = rec[fase].get(esc)
            if d:
                c, m = d["cpu"], d["mem"]
                lineas.append(
                    f"| {esc} | {fase} | {c.get('productos-service', 0)} | {c.get('compras-service', 0)} "
                    f"| {c.get('gateway-service', 0)} | {m.get('productos-service', 0)} | {m.get('compras-service', 0)} "
                    f"| {m.get('gateway-service', 0)} | {replicas_productos(fase, esc, rec)} |"
                )

    lineas += ["", "## 5. Memoria de Compras durante la resistencia (PC-11)", ""]
    for fase in FASES:
        serie = rec[fase].get("PC-11", {}).get("mem_compras", [])
        if serie:
            lineas.append(f"- {fase}: inicio {serie[0]} MiB, final {serie[-1]} MiB, máximo {max(serie)} MiB "
                          f"({len(serie)} muestras).")

    salida = BASE / "comparacion.md"
    salida.parent.mkdir(parents=True, exist_ok=True)
    salida.write_text("\n".join(lineas) + "\n", encoding="utf-8")
    print("\n".join(lineas))
    print(f"\nEscrito en {salida}")


if __name__ == "__main__":
    main()
