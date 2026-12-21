import uvicorn

from app.config import Settings


if __name__ == "__main__":
    settings = Settings()
    uvicorn.run("app.main:app", host=settings.server_host, port=settings.server_port, access_log=False)
