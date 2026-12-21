import httpx
from fastapi import HTTPException


async def enhance(cfg, request):
    if not all((cfg.llm_api_base, cfg.llm_api_key, cfg.llm_model)):
        directions = {"t2v": "Establish the scene with a slow cinematic push-in.",
                      "i2v": "Preserve the first frame's subject and ease into a slow camera move.",
                      "flf2v": "Transition smoothly between the opening and closing compositions.",
                      "v2v": "Follow the reference camera movement and preserve temporal continuity."}
        return f"{request.prompt.strip()} — {directions[request.mode]} Soft directional light, stable detail, natural motion."
    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(cfg.llm_api_base.rstrip("/") + "/chat/completions",
            headers={"Authorization": "Bearer " + cfg.llm_api_key},
            json={"model": cfg.llm_model, "messages": [
                {"role": "system", "content": f"Rewrite as a concise cinematic English {request.mode} video prompt. Return only the prompt."},
                {"role": "user", "content": request.prompt}]})
        if not response.is_success:
            raise HTTPException(502, f"提示词服务返回 {response.status_code}")
        return response.json()["choices"][0]["message"]["content"]
