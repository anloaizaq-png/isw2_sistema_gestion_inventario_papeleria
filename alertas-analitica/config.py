import os

from dotenv import load_dotenv

load_dotenv()


def _obligatoria(nombre):
    valor = os.getenv(nombre)
    if valor is None or valor.strip() == "":
        raise RuntimeError(
            f"Falta la variable de entorno {nombre}. "
            "Revise el archivo .env (use .env.example como guía)."
        )
    return valor.strip()


def _con_valor_por_defecto(nombre, por_defecto):
    """Variable opcional: si no está definida (o está vacía) usa el valor por defecto."""
    valor = os.getenv(nombre)
    if valor is None or valor.strip() == "":
        return por_defecto
    return valor.strip()


class Config:
    APP_PORT = int(os.getenv("APP_PORT", "8080"))

    DB_HOST = _obligatoria("DB_HOST")
    DB_PORT = int(os.getenv("DB_PORT", "3306"))
    DB_USER = _obligatoria("DB_USER")
    DB_PASSWORD = os.getenv("DB_PASSWORD", "")
    DB_NAME = _obligatoria("DB_NAME")

    INVENTARIO_URL = _obligatoria("INVENTARIO_URL").rstrip("/")
    VENTAS_URL = _obligatoria("VENTAS_URL").rstrip("/")

    # Productos y Compras se usan en los reportes y el panel (Entrega 4).
    # Por defecto, las direcciones internas de la Tabla 3 de la Entrega 2.
    PRODUCTOS_URL = _con_valor_por_defecto(
        "PRODUCTOS_URL", "http://productos-service:8080"
    ).rstrip("/")
    COMPRAS_URL = _con_valor_por_defecto(
        "COMPRAS_URL", "http://compras-service:8080"
    ).rstrip("/")