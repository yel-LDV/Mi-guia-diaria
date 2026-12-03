import os
from pathlib import Path

from dotenv import load_dotenv
import uvicorn

def main() -> None:
    load_dotenv(Path(__file__).with_name(".env"))
    from app import create_app
    token = os.getenv("API_TOKEN", "")
    if len(token) < 32 or token.startswith("REPLACE_ME"):
        raise SystemExit("Configura API_TOKEN con al menos 32 caracteres en backend/.env")

    host = os.getenv("SERVER_HOST", "0.0.0.0")
    port = int(os.getenv("SERVER_PORT", "8000"))
    database_path = os.getenv(
        "DATABASE_PATH", str(Path(__file__).with_name("telemetry.sqlite3"))
    )
    uvicorn.run(create_app(database_path=database_path, api_token=token), host=host, port=port)


if __name__ == "__main__":
    main()