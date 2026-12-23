import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException
import pytest
import yaml
from app.config import Settings, BASE
from app.database import Database
from app.schemas import CreateJob, UpscaleRequest
from app.services.job_manager import Jobs
from app.services.workflow_mapper import Mapper
from app.services.vsr_graph import graph


def test_enhancement_and_history(tmp_path):
    async def check():
        config = Settings(workflows_config=BASE.parent / "config/h3.yaml").workflows()
        config["video_upscale"] = dict(root=str(tmp_path), default="relayvsr", models=["relayvsr", "seedvr2"])
        path = tmp_path / "upscale.yaml"
        path.write_text(yaml.safe_dump(config), encoding="utf8")
        cfg = Settings(workflows_config=path,
                       data_dir=tmp_path, output_root=tmp_path)
        s = SimpleNamespace(cfg=cfg, db=Database(tmp_path / "test.db"), mapper=Mapper(cfg), hub=Mock(),
                            monitor=Mock(), assets=Mock(), comfy=Mock())
        jobs = Jobs(s)
        req = CreateJob(mode="t2v", prompt="test", count=1, duration_sec=15, quality="1080p", aspect_ratio="9:16")
        hd = jobs.create(req)
        assert hd["upscale_model"] == s.mapper.flows["h3_t2v"]["default_upscale"]
        assert not hd["direct_1080"] and hd["width"] == 1080 and hd["height"] == 1920
        jobs.queue.get_nowait()
        native = jobs.create(req.model_copy(update={"quality": "720p"}))
        jobs.queue.get_nowait()
        assert not native["upscale_model"]
        with pytest.raises(HTTPException):
            jobs.create(req.model_copy(update={"quality": "480p", "upscale_model": "relayvsr"}))
        with pytest.raises(HTTPException):
            jobs.create(req.model_copy(update={"direct_1080": True}))
        calls = []
        async def render(g, file, report):
            calls.append(g)
            assert g["h_ref"]["inputs"]["width"] == 768 and g["h_ref"]["inputs"]["height"] == 1344
            file.write_bytes(b"raw")
        async def enlarge(state, job, source, target, report):
            assert source.read_bytes() == b"raw"
            target.write_bytes(b"up")
        s.comfy.render = render
        with patch("app.services.job_manager.upscale", enlarge), patch("app.services.media_utils.thumbnail"), \
             patch("app.services.media_utils.h3_output",return_value={"frames":360}):
            await jobs.run(hd)
            out = s.db.get(hd["id"])["outputs"][0]
            assert out["native_url"].endswith("_720p.mp4")
            await jobs.run(native)
            with pytest.raises(HTTPException):
                jobs.enlarge(UpscaleRequest(source_job_id=native["id"], output_index=1))
            child = jobs.enlarge(UpscaleRequest(source_job_id=native["id"], upscale_model="seedvr2"))
            jobs.queue.get_nowait()
            with pytest.raises(HTTPException):
                await jobs.delete(native["id"])
            await jobs.run(child)
            assert len(calls) == 2 and s.db.get(child["id"])["status"] == "completed"
            assert s.db.get(child["id"])["upscale_model"] == "seedvr2"
            assert s.db.get(native["id"])["quality"] == "720p"
            rerun = jobs.enlarge(UpscaleRequest(source_job_id=hd["id"], upscale_model="seedvr2"))
            jobs.queue.get_nowait()
            await jobs.run(rerun)
            again = jobs.enlarge(UpscaleRequest(source_job_id=rerun["id"], upscale_model="relayvsr"))
            jobs.queue.get_nowait()
            assert again["source_job_id"] == hd["id"]
            await jobs.run(again)
            assert len(calls) == 2
            assert s.db.get(again["id"])["status"] == "completed"
            await jobs.delete(child["id"])
            assert (tmp_path / native["id"] / (native["id"] + "_0.mp4")).read_bytes() == b"raw"
        await jobs.close()
        s.db.conn.close()
    asyncio.run(check())


def test_all_vsr_graphs():
    for model in ("relayvsr", "recavsr", "flashvsr", "seedvr2"):
        for width,height,source in [(1080,1920,756),(1920,1080,1344),(1920,1080,832),(1440,1080,1024)]:
            g = graph(model, "clip.mp4", width, height, source, "test")
            assert g["source"]["class_type"] == "LoadVideo"
            assert g["save"]["inputs"]["format"] == "mp4"
            if model == "recavsr":
                assert round(g["up"]["inputs"]["scale"]*source) == width
            elif model == "flashvsr":
                assert g["up"]["inputs"]["width"] == width
            else:
                assert g["output" if model == "relayvsr" else "target"]["inputs"]["height"] == height


def test_save_beats_input_preview():
    from app.services.comfy_client import ComfyClient
    import httpx
    async def check():
        client = ComfyClient(Settings())
        async def handle(request):
            return httpx.Response(200, json={"p": {"outputs": {
                "source": {"videos": [{"filename":"original.mp4","type":"input"}]},
                "save": {"images": [{"filename":"result.mp4","type":"output"}]}
            }}})
        await client.http.aclose()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle),base_url=client.url) as http:
            client.http = http
            assert (await client.history("p"))["filename"] == "result.mp4"
    asyncio.run(check())
