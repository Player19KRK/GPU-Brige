import asyncio
import hmac
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from starlette.requests import HTTPConnection
from starlette.websockets import WebSocket

from .config import Settings
from .pairing import Sessions
from .database import Database
from .routers import assets, jobs, prompt, system, ws
from .services.asset_service import Assets, AssetWatcher, safe
from .services.comfy_client import ComfyClient
from .services.job_manager import Jobs
from .services.system_monitor import Monitor
from .services.workflow_mapper import Mapper
from .services.ws_hub import Hub


class Auth:
    def __init__(self, app, token, sessions):
        self.sessions = sessions
        self.app, self.token = app, token.encode()

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            path = scope["path"]
            if path.startswith(("/api/", "/ws/")) and path not in ("/api/system/ping", "/api/pair"):
                conn = HTTPConnection(scope)
                scheme, _, credential = conn.headers.get("authorization", "").partition(" ")
                bearer = scheme.lower() == "bearer" and hmac.compare_digest(credential.encode(), self.token)
                origin = conn.headers.get("origin")
                same_origin = not origin or origin in {f"{p}://{conn.headers.get('host')}" for p in ("http", "https")}
                if not bearer and not (same_origin and self.sessions.valid(conn)):
                    response = JSONResponse({"detail": "Unauthorized"}, status_code=401)
                    if scope["type"] == "http":
                        await response(scope, receive, send)
                    else:
                        socket = WebSocket(scope, receive, send)
                        if "websocket.http.response" in scope.get("extensions", {}):
                            await socket.send_denial_response(response)
                        else:
                            await socket.close(code=1008)
                    return
        await self.app(scope, receive, send)


def create_app(cfg=None):
    cfg = cfg or Settings()

    @asynccontextmanager
    async def lifespan(app):
        s = app.state
        s.cfg = cfg
        s.mapper = Mapper(cfg)
        s.assets = Assets(cfg)
        s.db = Database(cfg.data_dir / "studio.db")
        s.hub = Hub()
        s.comfy = ComfyClient(cfg)
        s.monitor = Monitor(s)
        s.watcher = AssetWatcher(s.assets, s.hub)
        s.jobs = Jobs(s)
        heartbeat = asyncio.create_task(s.monitor.run())
        try:
            yield
        finally:
            heartbeat.cancel()
            with suppress(asyncio.CancelledError):
                await heartbeat
            try:
                await s.jobs.close()
            finally:
                await s.watcher.close()
                await s.comfy.http.aclose()
                s.db.conn.close()

    app = FastAPI(title="GPU-Brige", lifespan=lifespan)
    if not cfg.api_token.strip():
        raise RuntimeError("缺少 API_TOKEN，请先运行 python bridge.py setup")
    sessions = Sessions(cfg.data_dir)
    app.add_middleware(Auth, token=cfg.api_token, sessions=sessions)
    app.post("/api/pair")(sessions.pair)
    for module in (system, assets, jobs, prompt, ws):
        app.include_router(module.router)

    @app.get("/{path:path}", include_in_schema=False)
    async def frontend(path: str):
        if path.split("/")[0] in {"api", "ws"}:
            raise HTTPException(404, "接口不存在")
        root = cfg.frontend_dist_dir
        file = safe(root, path, True)
        if not file.is_file() and not file.suffix and not path.startswith("assets/"):
            file = root / "index.html"
        if not file.is_file():
            raise HTTPException(404, "找不到静态文件，请先构建 frontend/dist")
        headers = {"Cache-Control": "no-cache"} if file.name == "index.html" else None
        return FileResponse(file, headers=headers)

    return app


app = create_app()
