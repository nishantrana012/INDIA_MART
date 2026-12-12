import os
from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class AppSettings:
    environment: str
    auth_secret: str
    cors_origins: List[str]
    allow_mock_fallback: bool
    database_url: str
    redis_url: str
    anthropic_model: str
    google_maps_server_key: str
    storage_bucket: str
    sentry_dsn: str


def load_settings() -> AppSettings:
    environment = os.getenv("ENVIRONMENT", "development").strip().lower()
    auth_secret = os.getenv("FLATHUNT_AUTH_SECRET", "").strip()
    if environment == "production":
        if len(auth_secret) < 32:
            raise RuntimeError(
                "FLATHUNT_AUTH_SECRET must be set to at least 32 characters in production."
            )
    elif not auth_secret:
        auth_secret = "dev-only-insecure-secret-do-not-use-in-production-32bytes"

    cors_raw = os.getenv("CORS_ORIGINS", "").strip()
    cors_origins = [origin.strip() for origin in cors_raw.split(",") if origin.strip()]
    if environment == "production":
        if not cors_origins or "*" in cors_origins:
            raise RuntimeError(
                "CORS_ORIGINS must be an explicit non-wildcard list in production."
            )
    elif not cors_origins:
        cors_origins = ["http://localhost:3000", "http://127.0.0.1:3000"]

    allow_mock_raw = os.getenv("ALLOW_MOCK_FALLBACK", "").strip().lower()
    if allow_mock_raw in ("true", "1", "yes"):
        allow_mock_fallback = True
    elif allow_mock_raw in ("false", "0", "no"):
        allow_mock_fallback = False
    else:
        allow_mock_fallback = environment != "production"

    google_key = (
        os.getenv("GOOGLE_MAPS_SERVER_KEY", "").strip()
        or os.getenv("GOOGLE_MAPS_API_KEY", "").strip()
    )

    return AppSettings(
        environment=environment,
        auth_secret=auth_secret,
        cors_origins=cors_origins,
        allow_mock_fallback=allow_mock_fallback,
        database_url=os.getenv("DATABASE_URL", "").strip(),
        redis_url=os.getenv("REDIS_URL", "").strip(),
        anthropic_model=os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-20250514").strip(),
        google_maps_server_key=google_key,
        storage_bucket=os.getenv("STORAGE_BUCKET", "").strip(),
        sentry_dsn=os.getenv("SENTRY_DSN", "").strip(),
    )
