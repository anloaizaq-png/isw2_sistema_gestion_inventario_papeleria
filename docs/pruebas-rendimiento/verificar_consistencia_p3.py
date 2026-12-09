"""
Verificación de consistencia después de una ronda P3-01 a P3-15 (RNF06, RNF11).

Lee directamente las bases db-inventario y db-ventas del clúster (kubectl exec, solo lectura)
y comprueba lo que las pruebas de carga no pueden ver desde fuera:

  1. Ninguna existencia negativa.
  2. Conservación: el stock de cada existencia de la ronda = entradas + devoluciones
     - descuentos - traslados salientes + traslados entrantes.
  3. P3-07: cada operacion_id descontó una sola vez (sin duplicados).
  4. Producto escaso (P3-06 y P3-12): stock final >= 0 y = inicial - descuentos.
  5. Ninguna devolución supera lo vendido (P3-13 y P3-14).
  6. Ventas <-> Inventario: unidades netas de ventas confirmadas (menos devoluciones) =
     descuentos netos registrados en Inventario, por producto y bodega.

Uso: python3 -I verificar_consistencia_p3.py [--salida archivo.md]
"""

import argparse
import json
import os
import subprocess
import sys
from collections import defaultdict

NS = "cotton-cloud-paper"
DIR = os.path.dirname(os.path.abspath(__file__))


def sql(deploy, base, consulta):
    cmd = ["kubectl", "exec", "-n", NS, f"deploy/{deploy}", "--", "sh", "-c",
           f'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B {base} -e "$0"', consulta]
    salida = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    return [linea.split("\t") for linea in salida.strip().splitlines() if linea.strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--salida")
    args = ap.parse_args()
    d = json.load(open(os.path.join(DIR, "datos_p3.json")))
    ronda, ba, bb, escaso = d["ronda"], d["bodega_a"], d["bodega_b"], d["producto_escaso"]
    bodegas = f"{ba},{bb}"
    resultados = []

    def comprobar(nombre, ok, detalle):
        resultados.append((nombre, ok, detalle))
        print(f"[{'OK ' if ok else 'FALLO'}] {nombre}: {detalle}")

    # 1. Existencias negativas (en toda la base)
    n = int(sql("db-inventario", "inventario",
                "SELECT COUNT(*) FROM existencia WHERE cantidad < 0 OR cantidad_reservada < 0")[0][0])
    comprobar("Sin stock negativo", n == 0, f"{n} existencias negativas")

    # 2. Conservación del stock
    filas = sql("db-inventario", "inventario", f"""
        SELECT e.id, e.producto_id, e.bodega_id, e.cantidad,
          COALESCE((SELECT SUM(CASE WHEN m.tipo IN ('ENTRADA','DEVOLUCION','AJUSTE') THEN m.cantidad
                                    WHEN m.tipo IN ('DESCUENTO','TRASLADO','SALIDA') THEN -m.cantidad ELSE 0 END)
                    FROM movimiento m WHERE m.existencia_id = e.id), 0)
          + COALESCE((SELECT SUM(t.cantidad) FROM traslado t
                      WHERE t.destino_id = e.bodega_id AND t.producto_id = e.producto_id), 0)
        FROM existencia e WHERE e.bodega_id IN ({bodegas})""")
    malas = [f for f in filas if int(f[3]) != int(f[4])]
    comprobar("Conservación del stock (movimientos y traslados)", not malas,
              f"{len(filas)} existencias revisadas, {len(malas)} descuadradas" + (f": {malas[:3]}" if malas else ""))

    # 3. Idempotencia de P3-07
    total, distintos, unidades = sql("db-inventario", "inventario",
        f"SELECT COUNT(*), COUNT(DISTINCT operacion_id), COALESCE(SUM(cantidad),0) FROM movimiento "
        f"WHERE operacion_id LIKE 'p3-07-{ronda}-%'")[0]
    pool = int(sql("db-inventario", "inventario",
        f"SELECT COUNT(*) FROM movimiento WHERE operacion_id LIKE 'p3-07-{ronda}-pool-%'")[0][0])
    comprobar("P3-07 sin descuentos duplicados", total == distintos == unidades and pool <= 14,
              f"{total} descuentos, {distintos} operacion_id distintos, {unidades} unidades; {pool}/14 del pool aplicados una vez")

    # 4. Producto escaso
    for bodega, prueba in ((ba, "P3-06"), (bb, "P3-12")):
        stock, descontado = sql("db-inventario", "inventario", f"""
            SELECT e.cantidad, COALESCE(SUM(CASE WHEN m.tipo='DESCUENTO' THEN m.cantidad
                                                 WHEN m.tipo='DEVOLUCION' THEN -m.cantidad ELSE 0 END),0)
            FROM existencia e LEFT JOIN movimiento m ON m.existencia_id = e.id
            WHERE e.producto_id = {escaso} AND e.bodega_id = {bodega} GROUP BY e.id""")[0]
        ok = int(stock) >= 0 and int(stock) == d["stock_escaso_inicial"] - int(descontado)
        comprobar(f"{prueba} producto escaso sin sobreventa", ok,
                  f"inicial {d['stock_escaso_inicial']}, descontado neto {descontado}, final {stock}")

    # 5. Devoluciones que superan lo vendido
    exceso = sql("db-ventas", "ventas", """
        SELECT dv.id, dv.cantidad, x.s FROM detalle_venta dv
        JOIN (SELECT detalle_venta_id, SUM(cantidad) s FROM detalle_devolucion GROUP BY detalle_venta_id) x
          ON x.detalle_venta_id = dv.id WHERE x.s > dv.cantidad""")
    v14 = d["venta_p3_14"]
    devuelto14 = int(sql("db-ventas", "ventas",
        f"SELECT COALESCE(SUM(cantidad),0) FROM detalle_devolucion WHERE detalle_venta_id = {v14['detalle_venta_id']}")[0][0])
    comprobar("Ninguna devolución supera lo vendido", not exceso and devuelto14 <= v14["cantidad_vendida"],
              f"{len(exceso)} detalles excedidos; venta P3-14: {devuelto14}/{v14['cantidad_vendida']} unidades devueltas")

    # 6. Coherencia Ventas <-> Inventario
    ventas = defaultdict(int)
    for p, b, n in sql("db-ventas", "ventas", f"""
            SELECT dv.producto_id, v.bodega_id, SUM(dv.cantidad) FROM venta v JOIN detalle_venta dv ON dv.venta_id = v.id
            WHERE v.estado = 'confirmada' AND v.bodega_id IN ({bodegas}) GROUP BY 1, 2"""):
        ventas[(int(p), int(b))] += int(n)
    for p, b, n in sql("db-ventas", "ventas", f"""
            SELECT dv.producto_id, v.bodega_id, SUM(dd.cantidad) FROM detalle_devolucion dd
            JOIN detalle_venta dv ON dv.id = dd.detalle_venta_id JOIN venta v ON v.id = dv.venta_id
            WHERE v.bodega_id IN ({bodegas}) GROUP BY 1, 2"""):
        ventas[(int(p), int(b))] -= int(n)
    inventario = defaultdict(int)
    for p, b, n in sql("db-inventario", "inventario", f"""
            SELECT e.producto_id, e.bodega_id,
              SUM(CASE WHEN m.tipo = 'DESCUENTO' THEN m.cantidad ELSE -m.cantidad END)
            FROM movimiento m JOIN existencia e ON e.id = m.existencia_id
            WHERE e.bodega_id IN ({bodegas}) AND m.operacion_id LIKE '%-item-%'
              AND m.tipo IN ('DESCUENTO', 'DEVOLUCION') GROUP BY 1, 2"""):
        inventario[(int(p), int(b))] += int(n)
    claves = set(ventas) | set(inventario)
    difs = {k: (ventas.get(k, 0), inventario.get(k, 0)) for k in claves if ventas.get(k, 0) != inventario.get(k, 0)}
    comprobar("Ventas y stock descontado coinciden", not difs,
              f"{len(claves)} pares producto/bodega, {sum(ventas.values())} unidades netas vendidas"
              + (f"; diferencias (ventas, inventario): {dict(list(difs.items())[:5])}" if difs else ""))

    pendientes = int(sql("db-ventas", "ventas",
        f"SELECT COUNT(*) FROM venta WHERE estado='pendiente' AND bodega_id IN ({bodegas})")[0][0])
    print(f"(informativo) ventas pendientes en la ronda: {pendientes}")

    if args.salida:
        with open(args.salida, "w") as f:
            f.write(f"# Consistencia de datos: ronda `{ronda}`\n\n| Comprobación | Resultado | Detalle |\n| :--- | :---: | :--- |\n")
            for nombre, ok, detalle in resultados:
                f.write(f"| {nombre} | {'OK' if ok else 'FALLO'} | {detalle} |\n")
    sys.exit(0 if all(ok for _, ok, _ in resultados) else 1)


if __name__ == "__main__":
    main()
