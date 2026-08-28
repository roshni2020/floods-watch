"""Runtime configuration, read once from the environment."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"), env_file_encoding="utf-8", extra="ignore"
    )

    database_url: str = "postgresql://silentflood:silentflood@localhost:5432/silentflood"

    # Detector thresholds. These are written into the detector_config table by
    # `init-db`; the database is the authority at runtime, not this file.
    rise_threshold_m_per_hr: float = 0.5
    dry_rain_mm_6h: float = 2.0
    lookback_minutes: int = 15
    cooldown_minutes: int = 20
    wave_speed_kmh: float = 12.0

    # ClickHouse — the archive. Point these at ClickHouse Cloud by changing the
    # host, setting port 8443 and secure=true; nothing else in the code moves.
    clickhouse_host: str = "localhost"
    clickhouse_port: int = 8124
    clickhouse_user: str = "silentflood"
    clickhouse_password: str = "silentflood"
    clickhouse_database: str = "silentflood"
    clickhouse_secure: bool = False

    cors_origins: str = "*"


@lru_cache(maxsize=1)
def settings() -> Settings:
    return Settings()
