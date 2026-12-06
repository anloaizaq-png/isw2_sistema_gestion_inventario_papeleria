from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import models  # noqa: F401  (registra las tablas en Base.metadata)
from app.database import Base, engine
from app.logs import registrar_logs
from app.routers import devoluciones_proveedor, ordenes_compra, proveedor_productos, proveedores


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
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