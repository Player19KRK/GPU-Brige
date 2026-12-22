import httpx
from fastapi import APIRouter, HTTPException, Request

from ..schemas import EnhancePrompt
from ..services.prompt_enhancer import enhance

router = APIRouter()


@router.post("/api/prompt/enhance")
async def prompt(req: EnhancePrompt, request: Request):
    try:
        return {"enhanced_prompt": await enhance(request.app.state.cfg, req)}
    except (httpx.HTTPError, KeyError, ValueError, IndexError) as exc:
        raise HTTPException(502, "提示词服务无法返回有效结果") from exc
