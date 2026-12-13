"""
Tareas de arranque de ventas-service.

1. Crear las tablas con reintentos: si MySQL todavía no acepta conexiones, o si dos réplicas
   arrancan a la vez y chocan al crear la misma tabla, basta con reintentar (create_all solo
   crea lo que falta).

2. Migraciones de columnas nuevas. create_all no modifica tablas que ya existen, así que las
   columnas agregadas después de la primera versión se crean aquí si faltan:
   - venta.motivo_cancelacion: motivo que se envía al cancelar un pedido.
"""
import logging
import time

from sqlalchemy import inspect, text
from sqlalchemy.exc import OperationalError, ProgrammingError

from app.database import Base, engine

logger = logging.getLogger("ventas-service")

# (tabla, columna, definición SQL)
COLUMNAS_NUEVAS = [
    ("venta", "motivo_cancelacion", "VARCHAR(255) NULL"),
]


def crear_tablas(intentos: int = 8, espera_inicial: float = 1.0) -> None:
    espera = espera_inicial
    for intento in range(1, intentos + 1):
        try:
            Base.metadata.create_all(bind=engine)
            logger.info("Tablas verificadas/creadas (intento %s).", intento)
            return
        except (OperationalError, ProgrammingError) as exc:
            if intento == intentos:
                raise
            logger.warning("No se pudieron crear las tablas (intento %s/%s): %s. Reintentando en %.0f s.", intento, intentos, exc, espera)
            time.sleep(espera)
            espera = min(espera * 2, 15)


def agregar_columnas_nuevas() -> None:
    inspector = inspect(engine)
    for tabla, columna, definicion in COLUMNAS_NUEVAS:
        existentes = {c["name"] for c in inspector.get_columns(tabla)}
        if columna in existentes:
            continue
        try:
            with engine.begin() as conexion:
                conexion.execute(text(f"ALTER TABLE `{tabla}` ADD COLUMN `{columna}` {definicion}"))
            logger.info("Columna %s.%s agregada.", tabla, columna)
        except OperationalError as exc:
            # 1060 = la columna ya existe (otra réplica la agregó al mismo tiempo)
            if "1060" not in str(exc.orig):
                raise


def inicializar() -> None:
    crear_tablas()
    agregar_columnas_nuevas()
