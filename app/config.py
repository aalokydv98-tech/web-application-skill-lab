"""Application configuration loaded from environment variables (and optional .env)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(env_path: Path) -> None:
    """Minimal zero-dependency .env parser that respects existing env vars."""
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        parsed = int(raw)
    except ValueError:
        return default
    return parsed if parsed >= minimum else default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    if raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    return default


@dataclass(frozen=True)
class Config:
    host: str
    port: int
    db_path: Path
    reminder_window_hours: int
    seed_sample_data: bool
    max_body_bytes: int
    app_secret: str
    debug: bool


def load_config(env_file: Path | None = None) -> Config:
    _load_dotenv(env_file or (BASE_DIR / ".env"))

    raw_db = os.environ.get("DB_PATH", "data/student_tasks.db").strip() or "data/student_tasks.db"
    db_path = Path(raw_db)
    if not db_path.is_absolute():
        db_path = (BASE_DIR / db_path).resolve()

    return Config(
        host=os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1",
        port=_env_int("PORT", 8000, minimum=1),
        db_path=db_path,
        reminder_window_hours=_env_int("REMINDER_WINDOW_HOURS", 48, minimum=1),
        seed_sample_data=_env_bool("SEED_SAMPLE_DATA", True),
        max_body_bytes=_env_int("MAX_BODY_BYTES", 262144, minimum=1024),
        app_secret=os.environ.get("APP_SECRET", ""),
        debug=_env_bool("DEBUG", False),
    )
