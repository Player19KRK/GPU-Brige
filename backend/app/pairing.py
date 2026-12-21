"""Single-use pairing. Browser sessions expire after 12 hours or a server restart."""
import hashlib
import hmac
import secrets
import time

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field


class Pair(BaseModel):
    code: str = Field(min_length=1, max_length=128)


class Sessions:
    def __init__(self, data_dir):
        self.file = data_dir / ".pair"
        self.live = {}

    def valid(self, conn):
        session = conn.cookies.get("brige_session")
        return self.live.get(session, 0) > time.monotonic()

    async def pair(self, request: Request, body: Pair):
        digest = hashlib.sha256(body.code.strip().encode()).hexdigest()
        try:
            saved = self.file.read_text(encoding="ascii").split()
        except FileNotFoundError:
            raise HTTPException(401, "请在 GPU 上生成新配对码")
        if len(saved) != 2 or time.time() > float(saved[0]) or not hmac.compare_digest(digest, saved[1]):
            raise HTTPException(401, "配对码错误或已过期")
        self.file.unlink()
        now = time.monotonic()
        self.live = {k: v for k, v in self.live.items() if v > now}
        sid = secrets.token_urlsafe(32)
        self.live[sid] = now + 43200
        response = JSONResponse({"paired": True}, headers={"Cache-Control": "no-store"})
        response.set_cookie("brige_session", sid, httponly=True, samesite="strict",
                            secure=request.url.scheme == "https", max_age=43200)
        return response
