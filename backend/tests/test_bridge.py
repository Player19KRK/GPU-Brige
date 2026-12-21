import asyncio
import json
import os
import subprocess
import sys

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from conftest import ROOT


def test_stdio_and_cli(lab, tmp_path, png):
    env = dict(os.environ, PYTHONUTF8="1", COMFY_STUDIO_URL=lab.url, COMFY_STUDIO_TOKEN="test-studio",
               COMFY_STUDIO_SOURCE="workbuddy", COMFY_STUDIO_DEFAULT_DOWNLOAD_DIR=str(tmp_path / "default"))
    script = ROOT / "mcp-bridge/server.py"
    params = StdioServerParameters(command=sys.executable, args=[str(script)], env=env)
    local = tmp_path / "first.png"
    local.write_bytes(png)
    local_end = tmp_path / "last.png"
    local_end.write_bytes(png)

    async def exercise():
        async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
            await session.initialize()
            names = {t.name for t in (await session.list_tools()).tools}
            assert names == {"get_studio_status", "list_remote_assets", "upload_local_asset", "delete_remote_assets",
                             "enhance_video_prompt", "generate_video", "get_job_status", "download_job_outputs", "extract_last_frame"}

            async def call(name, **kwargs):
                result = await session.call_tool(name, kwargs)
                assert not result.isError, result.content
                return json.loads(result.content[0].text)

            assert (await call("get_studio_status"))["comfyui_connected"]
            assert "orbit" in (await call("enhance_video_prompt", raw_prompt="orbit"))["enhanced_prompt"]
            remote = await call("upload_local_asset", local_path=str(local), target_folder="mcp")
            assert (await call("list_remote_assets", folder="mcp"))["files"][0]["path"] == remote["path"]
            for mode, slots in [
                ("i2v", {"start_frame":remote["path"]}),
                ("flf2v", {"start_frame":str(local), "end_frame":str(local_end)}),
                ("v2v", {"reference_video":str(lab.video)})]:
                result = await call("generate_video", prompt="orbit", mode=mode, aspect_ratio="9:16", **slots)
                assert result["status"] == "completed" and result["download_urls"]
                job = await call("get_job_status", job_id=result["job_id"])
                assert job["source"] == "workbuddy" and job["width"] == 720
                assert (tmp_path / "default" / job["outputs"][0]["filename"]).read_bytes() == lab.video.read_bytes()
                graph = httpx.get(lab.comfy + "/seen").json()["graphs"][-1]
                node, key = ("60", "video") if mode == "v2v" else ("52", "image")
                assert graph[node]["inputs"][key].startswith("studio_assets/")
                if mode == "flf2v":
                    assert graph["53"]["inputs"]["image"].endswith("last.png")
                if mode == "i2v":
                    assert graph["52"]["inputs"]["image"] == "studio_assets/" + remote["path"]
                assert len(result["local_paths"]) == 1

            out = await call("download_job_outputs", job_id=job["id"], output_dir=str(tmp_path / "explicit"))
            assert os.path.isfile(out["local_paths"][0])
            tail = await call("extract_last_frame", job_id=job["id"], target_folder="relay")
            assert tail["path"].startswith("relay/")
            follow = await call("generate_video", prompt="next", mode="i2v", start_frame=tail["path"], wait_for_completion=False)
            assert follow["status"] == "queued" and follow["local_paths"] == []
            assert (await call("delete_remote_assets", remote_paths=["mcp"]))["deleted"] == ["mcp"]

    asyncio.run(exercise())
    cli = subprocess.run([sys.executable, str(ROOT / "mcp-bridge/cli.py"), "get_studio_status"],
                         env=env, capture_output=True, encoding="utf-8", timeout=30, check=True)
    assert json.loads(cli.stdout)["comfyui_connected"]
