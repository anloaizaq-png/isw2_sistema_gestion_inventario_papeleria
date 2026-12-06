from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import models  # noqa: F401  (registra las tablas en Base.metadata)
from app.database import Base, engine
from app.logs import registrar_logs
from app.routers import categorias, productos


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title="Servicio de Productos - Cotton Cloud Paper",
    version="1.1.0",
    description="CRUD de productos, categorías y subcategorías.",
    lifespan=lifespan,
    docs_url="/api/productos/docs",
    openapi_url="/api/productos/openapi.json",
    redoc_url=None,
)
registrar_logs(app)

# Las rutas fijas (/categorias, y luego /buscar) se registran antes que /{producto_id}
app.include_router(categorias.router)
app.include_router(productos.router)


@app.get("/health", tags=["Salud"])
def health():
    return {"status": "ok", "service": "productos-service"}