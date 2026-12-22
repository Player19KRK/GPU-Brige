import re

import httpx
from fastapi import HTTPException


def structure_h3(req):
    text = req.prompt.strip()
    if "integrated_multimodal_description:" in text or "subject_definitions:" in text:
        return text
    last = max((int(n) for n in re.findall(r"\[Shot (\d+)\]", text)), default=1)
    shot = text if text.startswith("[Shot 1]") else "[Shot 1] " + text
    timing = f"{req.h3_duration:.2f}"
    if req.references:
        subjects = "\n".join(f"<Subject {i}> is the main subject in <Picture {i}>." for i in range(1, req.references + 1))
        labels = ", ".join(f"<Subject {i}>" for i in range(1, req.references + 1))
        opening = " Start from the supplied opening frame." if req.first_frame else ""
        ending = f" Reach the supplied final composition at {timing} seconds." if req.last_frame else ""
        body = (f"subject_definitions:\n{subjects}\n\n"
                f"summary: Create a {req.h3_duration}-second sequence featuring {labels}.{opening}{ending}\n\n"
                f"retention_analysis: Keep the appearance and proportions of {labels} consistent wherever visible.\n\n"
                f"detailed_description: {shot} Preserve the visual identity of {labels}.")
    else:
        anchor = ""
        if req.first_frame and req.last_frame:
            anchor = ("How the reference pictures align with the target video — Picture 1 (from Shot 1) "
                      f"aligns with the 0.00-second mark of the target video; Picture 2 (from Shot {last}) "
                      f"aligns with the {timing}-second mark of the target video.\n\n")
        elif req.first_frame:
            anchor = "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\n"
        elif req.last_frame:
            anchor = (f"How the reference pictures align with the target video — <Picture 1> (from [Shot {last}]) "
                      f"aligns with the {timing}-second mark of the target video.\n\n")
        body = anchor + "integrated_multimodal_description: " + shot
    return body + "\n\noverall_soundscape: Natural ambience and synchronized sounds of visible actions.\n\nnon_diegetic_music: N/A"


async def enhance(cfg, request):
    if request.h3_duration is not None:
        return structure_h3(request)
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
