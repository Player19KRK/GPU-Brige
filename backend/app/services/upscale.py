"""Studio GPU queue runs at most one generation or enlargement pass at a time."""
import asyncio
import shutil
from math import gcd, ceil
from uuid import uuid4

import httpx

from . import media_utils as media
from .comfy_client import ComfyClient
from .vsr_graph import graph

LABELS = {"relayvsr": "RelayVSR 2×", "seedvr2": "SeedVR2 7B", "recavsr": "ReCaVSR", "flashvsr": "FlashVSR+"}


def prepare_input(cfg, source, target, width, height):
    w, h, _ = media.probe(cfg, source)
    if w * height == h * width:
        shutil.copyfile(source, target)
        return w
    # Older studio exports have a 32-aligned picture, e.g. 832x480.
    # Pad to an exact even-sized aspect ratio without cropping or stretching.
    unit = gcd(width, height)
    x, y = width // unit, height // unit
    factor = 2 * ceil(max(w / x, h / y) / 2)
    media.run([cfg.ffmpeg_bin, "-nostdin", "-v", "error", "-i", str(source), "-an",
               "-vf", f"pad={x*factor}:{y*factor}:(ow-iw)/2:(oh-ih)/2", "-c:v", "libx264",
               "-preset", "ultrafast", "-crf", "0", str(target)])
    return x * factor


async def release_if_idle(client, *, before_upscale=False):
    if any((await client.queue()).values()):
        raise ValueError("ComfyUI 有其他任务，未释放其模型，请稍后重试")
    if before_upscale:
        stats = (await client.http.get("/system_stats")).raise_for_status().json()
        # Reuse the generation cache if the card already has room for a full pass.
        if stats["devices"][0]["vram_free"] >= 21 * 1024**3:
            return
    response = await client.http.post("/free", json={"unload_models": True, "free_memory": True})
    response.raise_for_status()
    # ComfyUI consumes /free flags asynchronously in the prompt worker.
    await asyncio.sleep(1.2)


async def upscale(state, job, source, destination, report):
    cfg = state.cfg
    root = state.mapper.vsr_root
    client = ComfyClient(cfg.model_copy(update={"comfyui_url": "http://127.0.0.1:8197"}))
    token = uuid4().hex
    input_file = root / "input" / (token + ".mp4")
    silent = destination.with_suffix(".silent.mp4")
    model = job["upscale_model"]
    try:
        report(0, "正在准备 " + LABELS[model])
        try:
            queue = await client.queue()
        except httpx.ConnectError as exc:
            raise ValueError("请先在本机 8197 端口启动独立的超分 ComfyUI") from exc
        if any(queue.values()):
            raise ValueError("超分服务正在处理其他任务")
        await release_if_idle(state.comfy, before_upscale=True)
        width = await asyncio.to_thread(prepare_input, cfg, source, input_file, job["width"], job["height"])
        workflow = graph(model, input_file.name, job["width"], job["height"], width, "studio/" + token)
        try:
            await asyncio.wait_for(client.render(workflow, silent, report), cfg.job_timeout_sec)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            await client.abort()
            raise
        finally:
            if not any((await client.queue()).values()):
                await release_if_idle(client)
        report(97, "保留原始音轨")
        await asyncio.to_thread(media.run, [cfg.ffmpeg_bin, "-nostdin", "-v", "error", "-y", "-i", str(silent),
                                "-i", str(source), "-map", "0:v:0", "-map", "1:a:0?", "-c", "copy",
                                "-movflags", "+faststart", "-f", "mp4", str(destination)])
    finally:
        await client.http.aclose()
        input_file.unlink(missing_ok=True)
        silent.unlink(missing_ok=True)
        for artifact in (root / "output/studio").glob(token + "_*.mp4"):
            artifact.unlink()
