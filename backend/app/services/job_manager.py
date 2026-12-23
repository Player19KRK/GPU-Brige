import asyncio
import json
import logging
import secrets
import shutil
from contextlib import suppress
from uuid import uuid4

import httpx
from fastapi import HTTPException

from ..database import now
from ..schemas import CreateJob
from .upscale import LABELS, upscale
from . import media_utils as media
from .asset_service import safe
from .workflow_mapper import REQUIRED, SLOTS
from .h3_guidance import CONTROLS

log = logging.getLogger(__name__)


def record_h3(data_dir, jid, index, stage, stats):
    entry = dict(time=now(), job_id=jid, index=index, stage=stage, **stats)
    with (data_dir / "h3.jsonl").open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(entry) + "\n")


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

    def create(self, req, *, retry=False):
        s = self.s
        flow = s.mapper.select(req.mode, req.workflow_id)
        params = req.model_dump()
        guides = flow.get("supports_image_guides", False)
        if guides and not any((req.reference_image_path, req.start_frame_path, req.end_frame_path)):
            raise HTTPException(422, "请添加参考图、首帧或尾帧")
        if flow.get("frame_formula") == "17n_plus_5" and (req.reference_video_path or (not guides and (req.start_frame_path or req.end_frame_path))):
            raise HTTPException(422, "H3 图片请用图生视频模式，当前模板未接入参考视频")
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
        if req.extra_reference_paths and not req.reference_image_path:
            raise HTTPException(422, "多参考图需要先指定第一张参考图")
        for index, value in enumerate(req.extra_reference_paths):
            path = s.assets.path(value)
            if not path.is_file() or media.TYPES.get(path.suffix.lower()) != "image":
                raise HTTPException(422, f"参考图 {index + 2} 不存在或类型错误")
            params["extra_reference_paths"][index] = s.assets.rel(path)
        enhance = req.quality == "1080p" and flow.get("upscale_models") and not req.direct_1080
        if req.upscale_model and not enhance:
            raise HTTPException(422, "当前任务不支持超分")
        if enhance:
            params["upscale_model"] = self.select_upscaler(flow, req.upscale_model)
            native = req.model_copy(update={"quality": "720p"})
            _, _, frames = s.mapper.dimensions(flow, native, retry=retry)
            width, height = s.mapper.matrix["1080p"][req.aspect_ratio]
        else:
            width, height, frames = s.mapper.dimensions(flow, req, retry=retry)
        if "generation_profiles" in flow:
            if req.sol_attention and "generation_profile" not in req.model_fields_set:
                params["generation_profile"] = "fast"
            params["sol_attention"] = s.mapper.sampling_profile(flow, params["generation_profile"], "720p" if enhance else req.quality)["sol"]
            params["direct_1080"] = req.quality == "1080p" and not enhance
        s.mapper.check_tuning(flow, params, "720p" if enhance else req.quality)
        return self.enqueue(params, flow, width, height, frames)

    @staticmethod
    def select_upscaler(flow, model):
        chosen = model or flow.get("default_upscale")
        if chosen not in flow.get("upscale_models", []):
            raise HTTPException(422, "当前工作流未启用该超分模型")
        return chosen

    def upscale_source(self, parent, index):
        if index >= len(parent["outputs"]):
            raise HTTPException(404, "找不到指定的视频")
        out = parent["outputs"][index]
        if parent["quality"] == "1080p":
            if not out.get("native_url"):
                raise HTTPException(409, "此作品没有可供超分的原片")
            filename = out["native_url"].rsplit("/", 1)[-1]
        else:
            filename = out["filename"]
        path = safe(self.s.cfg.output_root, parent["id"] + "/" + filename)
        if not path.is_file():
            raise HTTPException(404, "原片已移除")
        return path

    def enlarge(self, req):
        s = self.s
        parent = s.db.get(req.source_job_id)
        index = req.output_index
        if parent["status"] != "completed":
            raise HTTPException(409, "请选择已完成的作品")
        if parent.get("source_job_id"):
            if index != 0:
                raise HTTPException(404, "找不到指定的视频")
            index = parent["source_index"]
            parent = s.db.get(parent["source_job_id"])
        flow = s.mapper.select(parent["mode"], parent["workflow_id"])
        model = self.select_upscaler(flow, req.upscale_model)
        self.upscale_source(parent, index)
        out = parent["outputs"][index]
        params = CreateJob.model_validate(parent).model_dump()
        params.update(source_job_id=parent["id"], source_index=index, seed=out["seed"], count=1,
                      quality="1080p", direct_1080=False, upscale_model=model, source="web")
        width, height = s.mapper.matrix["1080p"][parent["aspect_ratio"]]
        return self.enqueue(params, flow, width, height, parent["duration_sec"] * parent["fps"])

    def enqueue(self, params, flow, width, height, frames):
        s = self.s
        params.setdefault("source_job_id", None)
        params.setdefault("source_index", None)
        seed = params.pop("seed")
        created = now()
        job = dict(params, id="job_" + created[:10].replace("-", "") + "_" + uuid4().hex[:16],
                   workflow_id=flow["id"], seed=seed if seed is not None else secrets.randbits(32),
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
        model = job.get("upscale_model")
        parent = s.db.get(job["source_job_id"]) if job.get("source_job_id") else None
        if not parent:
            native = job
            if model:
                width, height = s.mapper.matrix["720p"][job["aspect_ratio"]]
                native = dict(job, quality="720p", width=width, height=height)
            values = await s.mapper.values(native, s.assets, s.comfy)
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
            graph = {} if parent else s.mapper.graph(flow, values, seed)
            sample = {}
            if "audio_trim" in graph:
                canvas = graph["h_ref"]["inputs"]
                sample = dict(sample_width=canvas["width"], sample_height=canvas["height"],
                              sample_frames=canvas["length"], sample_duration_sec=canvas["length"] / job["fps"])
                record_h3(s.cfg.data_dir, jid, i, "sampling", dict(
                    sample, generation_profile=values["generation_profile"], sampler=graph["h_pick"]["inputs"]["sampler_name"],
                    schedule=graph["h_sigmas"]["inputs"], vae=graph["h_vae"]["inputs"]["vae_name"],
                    model=graph["h_unet"]["inputs"]["unet_name"],
                    lora=next((graph[k]["inputs"]["lora_name"] for k in ("h_pika", "af") if k in graph), None),
                    lora_strength=(graph["af"]["inputs"]["strength"] if "af" in graph else
                                   graph["h_pika"]["inputs"]["strength_model"] if "h_pika" in graph else None),
                    sol_start=graph["sparse"]["inputs"]["start_percent"] if "sparse" in graph else None,
                    guidance=graph["h_guide"]["class_type"], controls={k: values[k] for k in CONTROLS if k in values},
                    guide_frames=[v["inputs"]["frame_idx"] for v in graph.values() if v["class_type"] == "MiniMaxH3AddGuide"],
                    sol_attention="sparse" in graph, ref_image_size=canvas["ref_image_size"],
                    direct_1080=job["direct_1080"], quality=native["quality"]))
            filename = f"{jid}_{i}.mp4"
            dest = directory / filename
            temp = directory / (filename + ".tmp")
            try:
                if parent:
                    source = self.upscale_source(parent, job["source_index"])
                elif model:
                    source = directory / f"{jid}_{i}_720p.mp4"
                    await asyncio.wait_for(s.comfy.render(graph, temp,
                        lambda pct, text: report(pct * 7 // 10, "720p · " + text)), s.cfg.job_timeout_sec)
                    temp.replace(source)
                    await asyncio.to_thread(media.h3_output, s.cfg, source, native)
                    sample["native_url"] = f"/api/outputs/{jid}/{source.name}"
                    s.comfy.prompt_id = None
                else:
                    await asyncio.wait_for(s.comfy.render(graph, temp, report), s.cfg.job_timeout_sec)
                if model:
                    base = 0 if parent else 70
                    await upscale(s, job, source, temp, lambda pct, text: report(
                        base + pct * (100 - base) // 100, LABELS[model] + " · " + text))
                temp.replace(dest)
            except asyncio.TimeoutError:
                await s.comfy.abort()
                raise ValueError("等待 ComfyUI 输出超时")
            finally:
                temp.unlink(missing_ok=True)
            thumb = directory / f"{dest.stem}_thumb.jpg"
            def metadata():
                media.thumbnail(s.cfg, dest, thumb)
                if sample or model:
                    return media.h3_output(s.cfg, dest, job, allow_silent=bool(parent))
                width, height, duration = media.probe(s.cfg, dest)
                return dict(width=width, height=height, duration_sec=duration)
            # Let the file handles close before an overlapping delete can remove the folder.
            probe_task = asyncio.create_task(asyncio.to_thread(metadata))
            try:
                actual = await asyncio.shield(probe_task)
            finally:
                await probe_task
            url = f"/api/outputs/{jid}/"
            outputs.append(dict(index=i, filename=filename, url=url + filename,
                                download_url=url + filename + "?download=1", thumbnail_url=url + thumb.name,
                                **actual, **sample, size_bytes=dest.stat().st_size, seed=seed))
            if sample or model:
                record_h3(s.cfg.data_dir, jid, i, "output", dict(actual, upscale_model=model, source_job_id=job.get("source_job_id")))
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
            if self.s.db.conn.execute("SELECT 1 FROM jobs WHERE source_job_id=? AND status IN ('queued','running')", (jid,)).fetchone():
                raise HTTPException(409, "原片正在排队或超分，暂时不能删除")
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
