import httpx
from fastapi import HTTPException, status
from app.config import settings

# Cliente HTTP compartido (keep-alive) y síncrono: el endpoint que lo usa corre en el threadpool,
# así una espera de bloqueo en MySQL no detiene el bucle de eventos de Uvicorn.
_cliente = httpx.Client(timeout=5.0, limits=httpx.Limits(max_connections=50, max_keepalive_connections=20))


def verificar_producto_activo(producto_id: int) -> dict:
    """
    Consulta GET {PRODUCTOS_URL}/api/productos/{producto_id}
    para verificar que el producto exista y se encuentre activo.
    Si el microservicio de Productos no responde o presenta error,
    retorna un 503 controlado.
    """
    url = f"{settings.PRODUCTOS_URL.rstrip('/')}/api/productos/{producto_id}"
    try:
        response = _cliente.get(url)
    except (httpx.RequestError, httpx.TimeoutException) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Servicio de Productos no disponible o sin respuesta: {str(exc)}",
        )

    if response.status_code == status.HTTP_404_NOT_FOUND:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"El producto con ID {producto_id} no existe en el catálogo",
        )

    if response.status_code != status.HTTP_200_OK:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Error inesperado al consultar servicio de Productos (HTTP {response.status_code})",
        )

    data = response.json()
    is_active = True
    if isinstance(data, dict):
        if "activo" in data:
            is_active = bool(data["activo"])
        elif "estado" in data:
            is_active = str(data["estado"]).lower() in ("activo", "active", "1", "true")

    if not is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"El producto con ID {producto_id} no se encuentra activo",
        )

    return data
