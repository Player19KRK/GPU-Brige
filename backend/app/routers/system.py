import httpx
from fastapi import APIRouter, Request, HTTPException
from check_comfy import inspect_workflows

from ..schemas import SystemStatus, WorkflowPreset

router = APIRouter(prefix="/api")


@router.get("/system/ping")
async def ping():
    return {"ok": True}


@router.get("/system/status", response_model=SystemStatus)
async def status(request: Request):
    return await request.app.state.monitor.status()


@router.get("/workflows", response_model=dict[str, list[WorkflowPreset]], response_model_exclude_unset=True)
async def workflows(request: Request):
    keys = ("id", "name", "mode", "description", "fps", "is_default", "supports_image_guides", "duration_limits", "resolution_matrix", "generation_profiles", "upscale_models", "default_upscale")
    presets = []
    for flow in request.app.state.mapper.flows.values():
        preset = {k: flow[k] for k in keys if k in flow}
        if "generation_profiles" in flow:
            quality = request.app.state.mapper.sampling_profile(flow, "quality", "720p")
            preset["anyflow_720p"] = bool(quality.get("anyflow_lora"))
        if flow.get("upscale_models"):
            limits = flow["duration_limits"]
            preset["duration_limits"] = dict(limits, **{"1080p": limits["720p"]})
        presets.append(preset)
    return {"workflows": presets}



@router.get("/system/readiness")
def readiness(request: Request):
    return check_ready(request)


def check_ready(request, *, motion=False, anyflow=None):
    try:
        return inspect_workflows(request.app.state.cfg, motion=motion, anyflow=anyflow)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, "请先启动 ComfyUI 并核对本地端口") from exc
