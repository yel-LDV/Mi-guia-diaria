from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
import hmac
import os
from pathlib import Path
import sqlite3

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from fastapi.staticfiles import StaticFiles


class TelemetryPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    heart_rate_bpm: int | None = Field(default=None, ge=25, le=240)
    spo2_percent: int | None = Field(default=None, ge=50, le=100)
    force_raw: int = Field(ge=0, le=4095)
    infrared_raw: int = Field(ge=0, le=2**32 - 1)
    red_raw: int = Field(ge=0, le=2**32 - 1)


@contextmanager
def database_connection(database_path: Path):
    connection = sqlite3.connect(database_path, timeout=5)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_database(database_path: Path) -> None:
    database_path.parent.mkdir(parents=True, exist_ok=True)
    with database_connection(database_path) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL,
                heart_rate_bpm INTEGER,
                spo2_percent INTEGER,
                force_raw INTEGER NOT NULL,
                infrared_raw INTEGER NOT NULL,
                red_raw INTEGER NOT NULL,
                recorded_at TEXT NOT NULL
            )
            """
        )


def create_app(
    database_path: str | Path | None = None,
    api_token: str | None = None,
) -> FastAPI:
    db_path = Path(
        database_path
        or os.getenv("DATABASE_PATH", str(Path(__file__).with_name("telemetry.sqlite3")))
    )
    expected_token = api_token if api_token is not None else os.getenv("API_TOKEN", "")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        initialize_database(db_path)
        yield

    app = FastAPI(title="Telemetría Cuida", version="1.0.0", lifespan=lifespan)

    def require_token(authorization: str | None = Header(default=None)) -> None:
        if len(expected_token) < 32 or expected_token.startswith("REPLACE_ME"):
            raise HTTPException(status_code=503, detail="API_TOKEN no está configurado")
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Token requerido")
        supplied_token = authorization.removeprefix("Bearer ")
        if not hmac.compare_digest(supplied_token, expected_token):
            raise HTTPException(status_code=401, detail="Token inválido")

    @app.get("/health")
    def health() -> dict[str, str]:
        try:
            with database_connection(db_path) as connection:
                connection.execute("SELECT 1")
        except sqlite3.Error as error:
            raise HTTPException(status_code=503, detail="Base de datos no disponible") from error
        return {"status": "ok"}

    @app.post("/api/v1/telemetry", status_code=201, dependencies=[Depends(require_token)])
    def receive_telemetry(payload: TelemetryPayload) -> dict[str, object]:
        recorded_at = datetime.now(timezone.utc).isoformat()
        with database_connection(db_path) as connection:
            cursor = connection.execute(
                """
                INSERT INTO telemetry (
                    device_id, heart_rate_bpm, spo2_percent, force_raw,
                    infrared_raw, red_raw, recorded_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.device_id,
                    payload.heart_rate_bpm,
                    payload.spo2_percent,
                    payload.force_raw,
                    payload.infrared_raw,
                    payload.red_raw,
                    recorded_at,
                ),
            )
            telemetry_id = cursor.lastrowid
        return {"id": telemetry_id, **payload.model_dump(), "recorded_at": recorded_at}

    @app.get("/api/v1/telemetry/latest", dependencies=[Depends(require_token)])
    def latest_telemetry() -> dict[str, object]:
        with database_connection(db_path) as connection:
            row = connection.execute(
                "SELECT * FROM telemetry ORDER BY id DESC LIMIT 1"
            ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Aún no hay telemetría")
        return dict(row)

    @app.get("/api/v1/telemetry/history", dependencies=[Depends(require_token)])
    def telemetry_history(limit: int = Query(default=100, ge=1, le=500)) -> list[dict[str, object]]:
        with database_connection(db_path) as connection:
            rows = connection.execute(
                "SELECT * FROM telemetry ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        return [dict(row) for row in rows]

    web_directory = Path(__file__).resolve().parent.parent / "web"
    app.mount("/", StaticFiles(directory=web_directory, html=True), name="web")

    return app


app = create_app()