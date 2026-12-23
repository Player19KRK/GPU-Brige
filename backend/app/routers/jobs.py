import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from .system import readiness
from ..schemas import AssetFile, CreateJob, Extract, UpscaleRequest, VideoJob
from ..services.asset_service import safe
from ..services.media_utils import last_frame

router = APIRouter(prefix="/api")


@router.post("/jobs", response_model=VideoJob)
async def create(req: UpscaleRequest | CreateJob, request: Request):
    if isinstance(req, UpscaleRequest):
        return request.app.state.jobs.enlarge(req)
    return await submit(req, request, retry=False)


async def submit(req, request, *, retry):
    state = request.app.state
    if any(flow.get("supports_image_guides") for flow in state.mapper.flows.values()):
        report = await asyncio.to_thread(readiness, request)
        if not report["ready"]:
            raise HTTPException(409, "工作流不完整，请打开连接向导检查缺少的模型与节点")
    return state.jobs.create(req, retry=retry)


@router.post("/jobs/{jid}/retry", response_model=VideoJob)
async def retry(jid: str, request: Request):
    original = request.app.state.db.get(jid)
    if original["status"] != "failed":
        raise HTTPException(409, "只有失败的任务可以重试")
    if original.get("source_job_id"):
        return request.app.state.jobs.enlarge(UpscaleRequest(source_job_id=original["source_job_id"],
            output_index=original["source_index"], upscale_model=original["upscale_model"]))
    # Reuse the stored request, including the exact seed, without copying runtime state.
    return await submit(CreateJob.model_validate(original), request, retry=True)


@router.get("/jobs")
async def listing(request: Request, limit: int = Query(50, ge=1), offset: int = Query(0, ge=0),
                  status: Literal["all", "active", "completed", "failed"] = "all"):
    return request.app.state.db.list(limit, offset, status)


@router.get("/jobs/{jid}", response_model=VideoJob, response_model_exclude_unset=True)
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
    async with s.jobs.frame_lock:
        key = (jid, req.output_index)
        row = s.db.conn.execute(
            "SELECT path,file_id FROM extracted_frames WHERE job_id=? AND output_index=?", key
        ).fetchone()
        name = f"frame_{jid}_{req.output_index}.png"
        existing = await asyncio.to_thread(s.assets.find_frame, name, row)
        if existing:
            result = existing
        elif row:
            raise HTTPException(410, "该视频的尾帧已存入过素材库，文件已移除，请恢复原图")
        else:
            result = await asyncio.to_thread(s.assets.save, req.target_folder, name,
                                             lambda dest: last_frame(s.cfg, video, dest))
        path = result["path"]
        s.db.conn.execute("INSERT OR REPLACE INTO extracted_frames VALUES (?,?,?,?)",
                          (*key, path, str(s.assets.path(path).stat().st_ino)))
        if existing:
            return result
    s.watcher.changed(result["folder"])
    return result


@router.get("/outputs/{jid}/{filename}")
async def output(jid: str, filename: str, request: Request, download: bool = False):
    s = request.app.state
    target = safe(s.cfg.output_root, jid + "/" + filename)
    job = s.db.get(jid)
    if filename not in {url.rsplit("/", 1)[-1] for o in job["outputs"] for url in (o["url"], o["thumbnail_url"], o.get("native_url")) if url} or not target.is_file():
        raise HTTPException(404, "找不到成品文件")
    return FileResponse(target, filename=filename if download else None)
