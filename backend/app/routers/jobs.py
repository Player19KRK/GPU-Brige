import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from .system import readiness
from ..schemas import AssetFile, CreateJob, Extract, VideoJob
from ..services.asset_service import safe
from ..services.media_utils import last_frame

router = APIRouter(prefix="/api")


@router.post("/jobs", response_model=VideoJob)
async def create(req: CreateJob, request: Request):
    state = request.app.state
    if any(flow.get("supports_image_guides") for flow in state.mapper.flows.values()):
        report = await asyncio.to_thread(readiness, request)
        if not report["ready"]:
            raise HTTPException(409, "工作流不完整，请打开连接向导检查缺少的模型与节点")
    return state.jobs.create(req)


@router.get("/jobs")
async def listing(request: Request, limit: int = Query(50, ge=1), offset: int = Query(0, ge=0),
                  status: Literal["all", "active", "completed", "failed"] = "all"):
    return request.app.state.db.list(limit, offset, status)


@router.get("/jobs/{jid}", response_model=VideoJob)
async def get(jid: str, request: Request):
    return request.app.state.db.get(jid)


@router.post("/jobs/{jid}/cancel")
async def cancel(jid: str, request: Request):
    return await request.app.state.jobs.cancel(jid)


@router.delete("/jobs/{jid}")
async def delete(jid: str, request: Request):
    return await request.app.state.jobs.delete(jid)


@router.post("/jobs/{jid}/extract-last-frame", response_model=AssetFile)
async def extract(jid: str, req: Extract, request: Request):
    s = request.app.state
    job = s.db.get(jid)
    if req.output_index >= len(job["outputs"]):
        raise HTTPException(404, "找不到指定的视频")
    video = safe(s.cfg.output_root, jid + "/" + job["outputs"][req.output_index]["filename"])
    result = await asyncio.to_thread(s.assets.save, req.target_folder, f"frame_{jid}_{req.output_index}.png",
                                     lambda dest: last_frame(s.cfg, video, dest))
    s.watcher.changed(result["folder"])
    return result


@router.get("/outputs/{jid}/{filename}")
async def output(jid: str, filename: str, request: Request, download: bool = False):
    s = request.app.state
    target = safe(s.cfg.output_root, jid + "/" + filename)
    job = s.db.get(jid)
    if filename not in {url.rsplit("/", 1)[-1] for o in job["outputs"] for url in (o["url"], o["thumbnail_url"])} or not target.is_file():
        raise HTTPException(404, "找不到成品文件")
    return FileResponse(target, filename=filename if download else None)
