import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.arranque import inicializar
from app.observabilidad import configurar_logging, registrar_peticiones
from app.routers.inventario import router as inventario_router

configurar_logging()
logger = logging.getLogger("inventario-service")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Tablas (con reintentos ante el arranque simultáneo de varias réplicas) y entradas de traslados antiguos
    try:
        inicializar()
    except Exception as exc:
        logger.error("No se pudieron crear las tablas en el arranque: %s", exc)
    yield


app = FastAPI(
    title="Cotton Cloud Paper - Microservicio Inventario",
    version="1.0.0",
    description="Microservicio de gestión de inventarios, bodegas, existencias, traslados y movimientos",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

registrar_peticiones(app)
app.include_router(inventario_router)


@app.get("/health", tags=["health"])
async def health_check():
    """
    Asíncrono y sin E/S: se atiende en el bucle de eventos aunque todos los hilos del
    threadpool estén ocupados con peticiones lentas, así las sondas de Kubernetes no
    matan el pod por una saturación pasajera.

    Endpoint para verificación de salud HTTP del servicio.
    """
    return {"status": "ok", "service": "inventario-service"}


@app.get("/", tags=["info"])
def root():
    """
    Información general del servicio.
    """
    return {
        "service": "inventario-service",
        "status": "running",
        "docs_url": "/docs",
    }
