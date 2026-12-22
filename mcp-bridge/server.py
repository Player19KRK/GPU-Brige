import os
import re
import time
from pathlib import Path, PureWindowsPath
from typing import Literal
from urllib.parse import quote
from uuid import uuid4

import httpx
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("GPU-Brige")
Mode = Literal["t2v", "i2v", "flf2v", "v2v"]


def base():
    return os.environ.get("COMFY_STUDIO_URL", "http://127.0.0.1:8765").rstrip("/")


def client():
    token = os.environ.get("COMFY_STUDIO_TOKEN", "")
    return httpx.Client(base_url=base(), trust_env=False, timeout=300, headers={"Authorization": "Bearer " + token} if token else {})


def api(method, path, **kwargs):
    with client() as session:
        res = session.request(method, path, **kwargs)
        if not res.is_success:
            raise ValueError(f"Studio HTTP {res.status_code}: {res.text[:800]}")
        return res.json()


@mcp.tool()
def get_studio_status() -> dict:
    """检查大电脑、ComfyUI、队列与 GPU 显存状态。"""
    return api("GET", "/api/system/status")


@mcp.tool()
def list_remote_assets(folder: str = "", media_type: str = "all", query: str = "") -> dict:
    """列出远端素材目录，支持类型和文件名筛选。"""
    return api("GET", "/api/assets", params={"path": folder, "type": media_type, "q": query})


@mcp.tool()
def upload_local_asset(local_path: str, target_folder: str = "") -> dict:
    """上传本机文件，返回素材信息和远端相对路径。"""
    path = Path(local_path).expanduser()
    with path.open("rb") as file:
        return api("POST", "/api/assets/upload", files={"file": (path.name, file)}, data={"folder": target_folder})


@mcp.tool()
def delete_remote_assets(remote_paths: list[str]) -> dict:
    """删除远端素材或目录，返回每项结果。"""
    return api("DELETE", "/api/assets", json={"paths": remote_paths})


@mcp.tool()
def enhance_video_prompt(raw_prompt: str, mode: Mode = "i2v") -> dict:
    """按指定模式润色视频镜头提示词。"""
    return api("POST", "/api/prompt/enhance", json={"prompt": raw_prompt, "mode": mode})


@mcp.tool()
def get_job_status(job_id: str) -> dict:
    """查询任务状态、进度、错误和输出。"""
    return api("GET", "/api/jobs/" + quote(job_id, safe=""))


def filename(value):
    if (not value or value.startswith(".") or value.endswith((" ", ".")) or PureWindowsPath(value).is_reserved()
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', value)):
        raise ValueError("非法的下载文件名")
    return value


def download(job, output_dir):
    dest = Path(output_dir or os.environ.get("COMFY_STUDIO_DEFAULT_DOWNLOAD_DIR") or "./studio_outputs").expanduser().resolve()
    dest.mkdir(parents=True, exist_ok=True)
    paths = []
    with client() as session:
        for item in job["outputs"]:
            name = filename(item["filename"])
            path = dest / name
            tmp = dest / ("." + uuid4().hex + ".part")
            route = "/api/outputs/" + quote(job["id"], safe="") + "/" + quote(name, safe="")
            try:
                with session.stream("GET", route, params={"download": 1}) as stream:
                    stream.raise_for_status()
                    with tmp.open("xb") as out:
                        for chunk in stream.iter_bytes(1024 * 1024):
                            out.write(chunk)
                if tmp.stat().st_size != item["size_bytes"]:
                    raise ValueError(f"下载大小不符 {name}")
                tmp.replace(path)
                paths.append(str(path))
            finally:
                tmp.unlink(missing_ok=True)
    return paths


@mcp.tool()
def download_job_outputs(job_id: str, output_dir: str = os.environ.get("COMFY_STUDIO_DEFAULT_DOWNLOAD_DIR", "./studio_outputs")) -> dict:
    """把已完成任务的全部 MP4 下载至本机，默认使用配置的下载目录。"""
    job = get_job_status(job_id)
    if job["status"] != "completed":
        raise ValueError("任务尚未完成")
    return {"job_id": job_id, "local_paths": download(job, output_dir)}


def remote_path(value):
    if value and Path(value).expanduser().is_file():
        return upload_local_asset(value)["path"]
    return value


@mcp.tool()
def generate_video(prompt: str, mode: Mode = "t2v", duration_sec: Literal[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] = 5,
                   aspect_ratio: Literal["16:9", "9:16", "1:1", "4:3"] = "16:9",
                   quality: Literal["480p", "720p", "1080p"] = "720p", count: Literal[1, 2, 4] = 1,
                   start_frame: str | None = None, end_frame: str | None = None, reference_video: str | None = None,
                   motion_strength: int = 5, seed: int | None = None, workflow_id: str | None = None,
                   wait_for_completion: bool = True, download_dir: str | None = None, reference_image: str | None = None,
                   extra_references: list[str] | None = None, ref_image_size: Literal["match", "max"] = "match",
                   direct_1080: bool = False, sol_attention: bool = False,
                   generation_profile: Literal["fast", "balanced", "quality"] = "balanced") -> dict:
    """提交视频任务，自动上传本机输入。默认等待并下载 MP4，多分钟任务可选异步提交。"""
    job = api("POST", "/api/jobs", json=dict(prompt=prompt, mode=mode, duration_sec=duration_sec,
              aspect_ratio=aspect_ratio, quality=quality, count=count, start_frame_path=remote_path(start_frame),
              end_frame_path=remote_path(end_frame), reference_video_path=remote_path(reference_video), reference_image_path=remote_path(reference_image),
              extra_reference_paths=[remote_path(p) for p in extra_references or []],
              generation_profile="fast" if sol_attention and generation_profile == "balanced" else generation_profile,
              ref_image_size=ref_image_size, direct_1080=direct_1080, sol_attention=sol_attention,
              motion_strength=motion_strength, seed=seed, workflow_id=workflow_id,
              source=os.environ.get("COMFY_STUDIO_SOURCE", "codex")))
    jid = job["id"]
    while wait_for_completion and job["status"] in ("queued", "running"):
        time.sleep(1)
        job = get_job_status(jid)
    local = download(job, download_dir) if wait_for_completion and job["status"] == "completed" else []
    return dict(job_id=jid, status=job["status"], web_url=base() + "/", error=job["error"],
                download_urls=[base() + output["download_url"] for output in job["outputs"]], local_paths=local)


@mcp.tool()
def extract_last_frame(job_id: str, output_index: int = 0, target_folder: str = "") -> dict:
    """将成品最后一帧写入远端素材库，返回可用于下一个镜头的素材路径。"""
    return api("POST", "/api/jobs/" + quote(job_id, safe="") + "/extract-last-frame",
               json={"output_index": output_index, "target_folder": target_folder})


if __name__ == "__main__":
    mcp.run(transport="stdio")
