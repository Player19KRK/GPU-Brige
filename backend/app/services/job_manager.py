import asyncio
import logging
import secrets
import shutil
from contextlib import suppress
from uuid import uuid4

import httpx
from fastapi import HTTPException

from ..database import now
from . import media_utils as media
from .asset_service import safe
from .workflow_mapper import REQUIRED, SLOTS

log = logging.getLogger(__name__)


class Jobs:
    def __init__(self, state):
        self.s = state
        self.queue = asyncio.Queue()
        for job_id in state.db.recover():
            self.queue.put_nowait(job_id)
        self.lock = asyncio.Lock()
        self.frame_lock = asyncio.Lock()
        self.active = None
        self.worker = asyncio.create_task(self.work())

    def create(self, req):
        s = self.s
        flow = s.mapper.select(req.mode, req.workflow_id)
        params = req.model_dump()
        guides = flow.get("supports_image_guides", False)
        if guides and not any((req.reference_image_path, req.start_frame_path, req.end_frame_path)):
            raise HTTPException(422, "请添加参考图、首帧或尾帧")
        if req.reference_image_path and not guides:
            raise HTTPException(422, "当前工作流不支持外观参考图")
        for key, slot in SLOTS.items():
            value = params[slot]
            if not value:
                if not guides and key in REQUIRED[req.mode]:
                    raise HTTPException(422, f"缺少 {slot}")
                continue
            path = s.assets.path(value)
            typ = "video" if key == "reference_video" else "image"
            if not path.is_file() or media.TYPES.get(path.suffix.lower()) != typ:
                raise HTTPException(422, f"素材不存在或类型错误 {slot}")
            params[slot] = s.assets.rel(path)
        width, height, frames = s.mapper.dimensions(flow, req)
        created = now()
        job = dict(params, id="job_" + created[:10].replace("-", "") + "_" + uuid4().hex[:16],
                   workflow_id=flow["id"], seed=req.seed if req.seed is not None else secrets.randbits(32),
                   width=width, height=height, frames=frames, fps=flow["fps"], status="queued",
                   progress=0, stage_text="等待算力空闲...", current_batch=0, outputs=[], error=None,
                   created_at=created, started_at=None, completed_at=None)
        s.db.insert(job)
        self.queue.put_nowait(job["id"])
        s.hub.emit("job_created", job)
        s.monitor.wake.set()
        return job

    async def work(self):
        s = self.s
        while True:
            job_id = await self.queue.get()
            async with self.lock:
                row = s.db.conn.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
                if not row or row[0] != "queued":
                    continue
                started = now()
                s.db.update(job_id, status="running", started_at=started)
                s.hub.emit("job_started", {"job_id": job_id, "started_at": started})
                s.monitor.wake.set()
                task = asyncio.create_task(self.run(s.db.get(job_id)))
                self.active = (job_id, task)
                s.comfy.prompt_id = None
            # wait() keeps worker shutdown distinct from cancellation of one job.
            await asyncio.wait({task})
            async with self.lock:
                self.active = None
                s.comfy.prompt_id = None
                s.monitor.wake.set()
                row = s.db.conn.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
                if not row or row[0] != "running":
                    continue
                if not task.cancelled() and (error := task.exception()) is not None:
                    log.error("Job %s failed: %s", job_id, error)
                    message = str(error) or type(error).__name__
                    s.db.update(job_id, status="failed", error=message, stage_text="生成失败", completed_at=now())
                    s.hub.emit("job_failed", {"job_id": job_id, "error": message})

    async def run(self, job):
        s = self.s
        jid = job["id"]
        flow = s.mapper.flows[job["workflow_id"]]
        directory = safe(s.cfg.output_root, jid)
        directory.mkdir(exist_ok=True)
        values = await s.mapper.values(job, s.assets, s.comfy)
        outputs = []
        last = 0
        for i in range(job["count"]):
            seed = job["seed"] + i

            def report(pct, text):
                nonlocal last
                last = max(last, min(99, (i * 100 + pct) // job["count"]))
                changes = dict(status="running", progress=last, current_batch=i + 1,
                               stage_text=f"{text} · 第 {i+1}/{job['count']} 条")
                s.db.update(jid, **changes)
                s.hub.emit("job_progress", dict(changes, job_id=jid, total_batch=job["count"]))

            report(0, "准备提交工作流")
            graph = s.mapper.graph(flow, values, seed)
            filename = f"{jid}_{i}.mp4"
            dest = directory / filename
            temp = directory / (filename + ".tmp")
            try:
                await asyncio.wait_for(s.comfy.render(graph, temp, report), s.cfg.job_timeout_sec)
                temp.replace(dest)
            except asyncio.TimeoutError:
                await s.comfy.abort()
                raise ValueError("等待 ComfyUI 输出超时")
            finally:
                temp.unlink(missing_ok=True)
            thumb = directory / f"{dest.stem}_thumb.jpg"
            def metadata():
                media.thumbnail(s.cfg, dest, thumb)
                return media.probe(s.cfg, dest)
            # Let the file handles close before an overlapping delete can remove the folder.
            probe_task = asyncio.create_task(asyncio.to_thread(metadata))
            try:
                width, height, duration = await asyncio.shield(probe_task)
            finally:
                await probe_task
            url = f"/api/outputs/{jid}/"
            outputs.append(dict(index=i, filename=filename, url=url + filename,
                                download_url=url + filename + "?download=1", thumbnail_url=url + thumb.name,
                                width=width, height=height, duration_sec=duration, size_bytes=dest.stat().st_size, seed=seed))
            s.db.update(jid, outputs=outputs)
        s.db.update(jid, status="completed", progress=100, stage_text="视频生成完成", completed_at=now())
        s.hub.emit("job_completed", s.db.get(jid))

    async def cancel_locked(self, jid):
        s = self.s
        job = s.db.get(jid)
        if job["status"] not in ("running", "queued"):
            return job
        if self.active and self.active[0] == jid:
            task = self.active[1]
            # Finish any in-flight POST /prompt before capturing its id. Prevent the next batch
            # from submitting while the local task is being stopped.
            async with s.comfy.submit_lock:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                if s.db.get(jid)["status"] == "completed":
                    return s.db.get(jid)
                try:
                    await s.comfy.abort()
                except httpx.HTTPError as exc:
                    message = f"本地调度已停止，无法确认 ComfyUI 是否中断：{exc}"
                    s.db.update(jid, status="failed", error=message, stage_text="中断未确认", completed_at=now())
                    s.hub.emit("job_failed", {"job_id": jid, "error": message})
                    s.monitor.wake.set()
                    raise HTTPException(502, message) from exc
        s.db.update(jid, status="cancelled", stage_text="已取消", completed_at=now())
        s.hub.emit("job_cancelled", {"job_id": jid})
        s.monitor.wake.set()
        return s.db.get(jid)

    async def cancel(self, jid):
        async with self.lock:
            return await self.cancel_locked(jid)

    async def delete(self, jid):
        async with self.lock:
            await self.cancel_locked(jid)
            directory = safe(self.s.cfg.output_root, jid)
            if directory.exists():
                await asyncio.to_thread(shutil.rmtree, directory)
            self.s.db.delete(jid)
        return {"deleted": jid}

    async def close(self):
        self.worker.cancel()
        with suppress(asyncio.CancelledError):
            await self.worker
        if self.active:
            jid, task = self.active
            try:
                await self.cancel(jid)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
