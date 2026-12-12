import os
from pathlib import Path
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

BASE_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = BASE_DIR / "flathunt.db"

raw_db_url = os.getenv("DATABASE_URL") or f"sqlite:///{DEFAULT_DB_PATH}"
if raw_db_url.startswith("postgres://"):
    raw_db_url = raw_db_url.replace("postgres://", "postgresql://", 1)

DATABASE_URL = raw_db_url
IS_SQLITE = DATABASE_URL.startswith("sqlite")

if os.getenv("ENVIRONMENT", "development").strip().lower() == "production" and IS_SQLITE:
    raise RuntimeError("PostgreSQL DATABASE_URL is required when ENVIRONMENT=production.")

engine_kwargs = {"future": True, "pool_pre_ping": True}
if IS_SQLITE:
    engine_kwargs["connect_args"] = {"check_same_thread": False}

engine = create_engine(DATABASE_URL, **engine_kwargs)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
