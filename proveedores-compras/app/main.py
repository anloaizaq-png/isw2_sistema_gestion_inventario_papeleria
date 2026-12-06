import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.exc import OperationalError

from app import models  # noqa: F401  (registra las tablas en Base.metadata)
from app.database import Base, engine
from app.logs import registrar_logs
from app.routers import devoluciones_proveedor, ordenes_compra, proveedor_productos, proveedores


def _crear_tablas(intentos: int = 5, espera: float = 2.0) -> None:
    """Crea las tablas si no existen, con reintentos.

    Con varias réplicas sobre una base vacía, todas intentan crear las tablas a la vez y
    MySQL responde "Table already exists" (1050) a las demás. También cubre el caso de
    que MySQL todavía no acepte conexiones. En el siguiente intento la tabla ya existe
    y create_all la omite.
    """
    for intento in range(1, intentos + 1):
        try:
            Base.metadata.create_all(bind=engine)
            return
        except OperationalError as error:
            if intento == intentos:
                raise
            logging.getLogger("compras").warning(
                "No se pudieron crear las tablas (intento %s de %s): %s", intento, intentos, error.orig
            )
            time.sleep(espera)


@asynccontextmanager
async def lifespan(app: FastAPI):
    _crear_tablas()
    yield


app = FastAPI(
    title="Servicio de Proveedores y Compras - Cotton Cloud Paper",
    version="1.1.0",
    description="Proveedores, órdenes de compra, recepciones y devoluciones a proveedores.",
    lifespan=lifespan,
    docs_url="/api/compras/docs",
    openapi_url="/api/compras/openapi.json",
    redoc_url=None,
)
registrar_logs(app)

app.include_router(proveedores.router)
app.include_router(proveedor_productos.router)
app.include_router(ordenes_compra.router)
app.include_router(devoluciones_proveedor.router)


@app.get("/health", tags=["Salud"])
def health():
    return {"status": "ok", "service": "compras-service"}