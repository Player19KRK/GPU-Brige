import asyncio
from typing import Literal
from pydantic import BaseModel, Field

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from .system import check_ready
from ..schemas import AssetFile, CreateJob, Extract, UpscaleRequest, VideoJob
from ..services.asset_service import safe
from ..services.media_utils import last_frame, run, TYPES

router = APIRouter(prefix="/api")


@router.post("/jobs", response_model=VideoJob)
async def create(req: UpscaleRequest | CreateJob, request: Request):
    if isinstance(req, UpscaleRequest):
        return request.app.state.jobs.enlarge(req)
    return await submit(req, request, retry=False)


async def submit(req, request, *, retry):
    state = request.app.state
    if any(flow.get("supports_image_guides") for flow in state.mapper.flows.values()):
        flow = state.mapper.select(req.mode, req.workflow_id)
        enhanced = req.quality == "1080p" and flow.get("upscale_models") and not req.direct_1080
        anyflow = None
        if req.generation_profile == "quality" and "generation_profiles" in flow:
            profile = state.mapper.sampling_profile(flow, "quality", "720p" if enhanced else req.quality)
            if profile.get("anyflow_lora"):
                anyflow = profile
        report = await asyncio.to_thread(check_ready, request, motion=bool(req.h3_motion), anyflow=anyflow)
        if not report["ready"]:
            missing = report["missing_nodes"] + report["missing_models"]
            raise HTTPException(409, "工作流缺少节点或模型：" + "、".join(missing))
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


class FrameRequest(BaseModel):
    source: str
    time: float = Field(ge=0, le=86400, allow_inf_nan=False)
    target_folder: str = ""


def output_file(s, jid, filename):
    target = safe(s.cfg.output_root, jid + "/" + filename)
    job = s.db.get(jid)
    if filename not in {url.rsplit("/", 1)[-1] for o in job["outputs"] for url in (o["url"], o["thumbnail_url"], o.get("native_url")) if url} or not target.is_file():
        raise HTTPException(404, "找不到成品文件")
    return target


@router.post("/assets/frame", response_model=AssetFile)
async def frame(req: FrameRequest, request: Request):
    s = request.app.state
    if req.source.startswith("/api/outputs/"):
        jid, _, name = req.source.removeprefix("/api/outputs/").partition("/")
        src = output_file(s, jid, name)
    else:
        src = s.assets.path(req.source)
    if not src.is_file() or TYPES.get(src.suffix.lower()) != "video":
        raise HTTPException(400, "请选择有效视频")
    name = f"frame_{src.stem[:64]}_{req.time:.3f}s.png"

    def write(dest):
        run([s.cfg.ffmpeg_bin, "-nostdin", "-v", "error", "-ss", str(req.time),
             "-threads", "2", "-i", str(src), "-map", "0:v:0", "-frames:v", "1",
             "-c:v", "png", "-f", "image2", "-update", "1", str(dest)])
        if not dest.is_file() or not dest.stat().st_size:
            raise HTTPException(422, "没有可读取的视频帧，请稍往前定位")

    result = await asyncio.to_thread(s.assets.save, req.target_folder, name, write)
    s.watcher.changed(result["folder"])
    return result


# 仅鼠标悬停请求小预览，按需生成一份。与原片同目录，删除作品时一并清除。
_preview_lock = asyncio.Lock()


@router.get("/outputs/{jid}/{filename}")
async def output(jid: str, filename: str, request: Request, download: bool = False, preview: bool = False):
    s = request.app.state
    target = output_file(s, jid, filename)
    if preview and not download and target.suffix.lower() == ".mp4":
        small = target.with_suffix(".preview.mp4")
        async with _preview_lock:
            if not small.exists():
                temp = small.with_suffix(".tmp")
                try:
                    await asyncio.to_thread(run, [s.cfg.ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
                        "-threads", "2", "-i", str(target), "-an", "-vf",
                        "scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2",
                        "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "26",
                        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-f", "mp4", str(temp)])
                    temp.replace(small)
                finally:
                    temp.unlink(missing_ok=True)
        return FileResponse(small)
    return FileResponse(target, filename=filename if download else None)
