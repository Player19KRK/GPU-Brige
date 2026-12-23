import asyncio
import json
from pathlib import PurePosixPath
from uuid import uuid4

import aiofiles
import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed


class ComfyClient:
    def __init__(self, cfg):
        self.url = cfg.comfyui_url.rstrip("/")
        self.http = httpx.AsyncClient(base_url=self.url, timeout=30, trust_env=False)
        self.submit_lock = asyncio.Lock()
        self.prompt_id = None

    async def queue(self):
        res = await self.http.get("/queue", timeout=2)
        res.raise_for_status()
        return res.json()

    async def upload(self, path):
        # httpx streams the multipart file from its handle.
        with path.open("rb") as file:
            res = await self.http.post("/upload/image", files={"image": (uuid4().hex + path.suffix, file)},
                                       data={"type": "input", "subfolder": "studio_bridge"}, timeout=300)
        res.raise_for_status()
        data = res.json()
        return str(PurePosixPath(data.get("subfolder", "")) / data["name"])

    async def abort(self):
        pid = self.prompt_id
        if pid is None:
            return
        res = await self.http.post("/queue", json={"delete": [pid]})
        res.raise_for_status()
        state = await self.queue()
        if any(row[1] == pid for row in state["queue_running"]):
            res = await self.http.post("/interrupt", json={"prompt_id": pid})
            res.raise_for_status()

    async def history(self, pid):
        response = await self.http.get(f"/history/{pid}")
        response.raise_for_status()
        entry = response.json().get(pid)
        if not entry:
            return None
        status = entry.get("status", {})
        if status.get("status_str") == "error":
            for kind, details in reversed(status.get("messages", [])):
                if kind == "execution_error":
                    reason = details.get("exception_message", "节点执行失败").strip()
                    raise ValueError(f"{details.get('node_type', 'ComfyUI')} · {reason[:320]}")
            raise ValueError("ComfyUI 执行失败，请查看主机日志")
        outputs = entry.get("outputs", {})
        # LoadVideo can publish its input as a preview before SaveVideo finishes.
        for output in ([outputs["save"]] if "save" in outputs else outputs.values()):
            for group in ("videos", "gifs", "images"):
                for item in output.get(group, []):
                    if isinstance(item, dict) and item.get("type") != "input" and item.get("filename", "").lower().endswith(".mp4"):
                        return {k: item[k] for k in ("filename", "subfolder", "type") if k in item}
        if status.get("completed"):
            raise ValueError("工作流完成但未输出 MP4，请检查视频保存节点")
        return None

    async def render(self, graph, dest, report):
        client = uuid4().hex
        wsurl = self.url.replace("http", "ws", 1) + "/ws?clientId=" + client
        async with connect(wsurl, proxy=None, open_timeout=10, max_size=None) as ws:
            async with self.submit_lock:
                res = await self.http.post("/prompt", json={"prompt": graph, "client_id": client})
                if not res.is_success:
                    raise ValueError(f"ComfyUI 拒绝工作流 ({res.status_code}) {res.text[:900]}")
                self.prompt_id = pid = res.json()["prompt_id"]
            item = None
            sampling = False
            upscaling = any(node["class_type"] in {"RelayVSRConditioning", "SeedVR2Conditioning",
                                                   "ReCaVSRUpscale", "FlashVSRPlusUpscaleFrames"}
                            for node in graph.values())
            while item is None:
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=2)
                except asyncio.TimeoutError:
                    item = await self.history(pid)
                    continue
                except ConnectionClosed:
                    while item is None:
                        item = await self.history(pid)
                        if item is None:
                            await asyncio.sleep(1)
                    break
                if isinstance(msg, bytes):
                    continue
                event = json.loads(msg)
                data = event.get("data", {})
                if data.get("prompt_id") != pid:
                    continue
                kind = event["type"]
                if kind in {"execution_error", "execution_interrupted"}:
                    raise ValueError(data.get("exception_message") or "ComfyUI 执行中断")
                if kind == "execution_start":
                    report(5, "正在加载模型与素材...")
                elif kind == "progress" and sampling and data.get("max", 0) > 0:
                    text = "放大中" if upscaling else "正在渲染视频帧"
                    report(10 + int(80 * data["value"] / data["max"]),
                           f"{text} ({data['value']}/{data['max']} 步)")
                elif kind == "executing" and data.get("node") is not None:
                    cls = graph.get(str(data["node"]), {}).get("class_type", "")
                    sampling = (("Sampler" in cls and cls != "KSamplerSelect")
                                or cls in {"ReCaVSRUpscale", "FlashVSRPlusUpscaleFrames"})
                    if sampling:
                        report(10, "放大中" if upscaling else "正在渲染视频画面...")
                    elif cls in {"MiniMaxH3ReferenceToVideo", "VAEEncode", "RelayVSRConditioning"}:
                        report(7, "素材编码中" if cls != "MiniMaxH3ReferenceToVideo" else "提示词与素材编码中")
                    elif cls == "VAEDecodeAudio":
                        report(91, "音频解码中")
                    elif cls in {"VAEDecode", "VAEDecodeTiled", "VSRDecode"}:
                        report(91, "视频解码中")
                    elif "VideoCombine" in cls or "SaveVideo" in cls:
                        report(94, "正在编码合成 MP4...")
                elif kind == "execution_success" or (kind == "executing" and data.get("node") is None):
                    item = await self.history(pid)
        async with self.http.stream("GET", "/view", params=item, timeout=180) as stream:
            stream.raise_for_status()
            async with aiofiles.open(dest, "wb") as out:
                async for chunk in stream.aiter_bytes(1024 * 1024):
                    await out.write(chunk)
