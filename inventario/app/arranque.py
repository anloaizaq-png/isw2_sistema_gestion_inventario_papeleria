"""
Tareas de arranque de inventario-service.

1. Crear las tablas con reintentos. Con varias réplicas arrancando a la vez (el HPA mantiene
   al menos 2), dos procesos pueden intentar crear la misma tabla y uno recibe un error de
   MySQL ("table already exists" o un interbloqueo de metadatos). También puede pasar que
   MySQL todavía no acepte conexiones. En ambos casos basta con reintentar: create_all solo
   crea lo que falta.

2. Completar el movimiento de entrada de los traslados antiguos. Desde esta versión cada
   traslado registra dos movimientos: TRASLADO (salida en origen) y TRASLADO_ENTRADA (entrada
   en destino). Los traslados hechos antes solo tenían el de origen; aquí se agrega el de
   destino que falta, con la fecha original. Es idempotente: el operacion_id del movimiento
   de entrada es "traslado-<id>-entrada" y es único, así que dos réplicas no lo duplican.
"""
import logging
import time

from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError
from sqlalchemy.orm import Session

from app import models
from app.database import Base, SessionLocal, engine

logger = logging.getLogger("inventario-service")

TIPO_ENTRADA_TRASLADO = "TRASLADO_ENTRADA"


def operacion_entrada_traslado(traslado_id: int) -> str:
    return f"traslado-{traslado_id}-entrada"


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


def completar_entradas_de_traslados(lote: int = 500) -> int:
    """Agrega el movimiento TRASLADO_ENTRADA a los traslados que no lo tienen. Devuelve cuántos agregó."""
    db: Session = SessionLocal()
    try:
        con_entrada = {
            op for (op,) in db.query(models.Movimiento.operacion_id).filter(models.Movimiento.tipo == TIPO_ENTRADA_TRASLADO)
        }
        pendientes = [t for t in db.query(models.Traslado).order_by(models.Traslado.id) if operacion_entrada_traslado(t.id) not in con_entrada]
        if not pendientes:
            return 0
        usuario_por_traslado = dict(
            db.query(models.Movimiento.traslado_id, models.Movimiento.usuario_id).filter(
                models.Movimiento.tipo == "TRASLADO", models.Movimiento.traslado_id.isnot(None)
            )
        )
        existencia_por_clave = {
            (e.producto_id, e.bodega_id): e.id for e in db.query(models.Existencia.id, models.Existencia.producto_id, models.Existencia.bodega_id)
        }

        def nuevo(t):
            return models.Movimiento(
                existencia_id=existencia_por_clave[(t.producto_id, t.destino_id)],
                bodega_id=t.destino_id,
                traslado_id=t.id,
                operacion_id=operacion_entrada_traslado(t.id),
                tipo=TIPO_ENTRADA_TRASLADO,
                cantidad=t.cantidad,
                usuario_id=usuario_por_traslado.get(t.id),
                fecha=t.fecha,
            )

        validos = [t for t in pendientes if (t.producto_id, t.destino_id) in existencia_por_clave]
        agregados = 0
        for inicio in range(0, len(validos), lote):
            grupo = validos[inicio : inicio + lote]
            try:
                db.add_all([nuevo(t) for t in grupo])
                db.commit()
                agregados += len(grupo)
            except IntegrityError:
                # Otra réplica completó parte del grupo al mismo tiempo: se sigue uno por uno.
                db.rollback()
                for t in grupo:
                    try:
                        db.add(nuevo(t))
                        db.commit()
                        agregados += 1
                    except IntegrityError:
                        db.rollback()
        logger.info("Se completaron %s movimientos de entrada de traslados antiguos.", agregados)
        return agregados
    finally:
        db.close()


def inicializar() -> None:
    crear_tablas()
    try:
        completar_entradas_de_traslados()
    except Exception as exc:  # no impide que el servicio arranque
        logger.warning("No se pudieron completar las entradas de traslados antiguos: %s", exc)
