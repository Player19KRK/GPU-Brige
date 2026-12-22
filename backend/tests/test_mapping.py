import asyncio
import time

import httpx

from fastapi.testclient import TestClient

from app.config import Settings
from app.database import Database
from app.main import create_app
from app.schemas import CreateJob
from app.services.comfy_client import ComfyClient
from app.services.workflow_mapper import Mapper


def test_resolution_frames_and_graph(lab):
    mapper = Mapper(Settings())
    expected = {"480p":[(832,480),(480,832),(640,640),(640,480)],
                "720p":[(1280,720),(720,1280),(960,960),(960,720)],
                "1080p":[(1920,1088),(1088,1920),(1280,1280),(1440,1088)]}
    for mode in ("i2v", "flf2v", "v2v", "t2v"):
        flow = mapper.select(mode, None)
        for quality, sizes in expected.items():
            for ratio, size in zip(("16:9","9:16","1:1","4:3"), sizes):
                req = CreateJob(mode=mode, prompt="angle", count=1, duration_sec=3, aspect_ratio=ratio, quality=quality)
                assert mapper.dimensions(flow, req) == (*size, 49)
        for strength in (1, 10):
            values = dict(prompt="positive", negative_prompt="negative", width=720, height=1280,
                          frames=81, start_image="a", end_image="b", reference_video="c", motion_strength=strength)
            graph = mapper.graph(flow, values, 987)
            assert graph["3"]["inputs"]["seed"] == 987 and graph["7"]["inputs"]["text"] == "negative"
            if mode == "i2v":
                assert graph["3"]["inputs"]["cfg"] == (2.5 if strength == 1 else 6.5)
            if mode == "v2v":
                assert graph["3"]["inputs"]["denoise"] == (.35 if strength == 1 else .85)
        params = req.model_dump()
        params["workflow_id"] = "missing"
        assert lab.api.post("/api/jobs", json=params).status_code == 422
        if mode != "t2v":
            params.pop("workflow_id")
            assert lab.api.post("/api/jobs", json=params).status_code == 422


def test_external_asset_root(lab, tmp_path, png):
    assets = tmp_path / "external" / "studio_assets"
    assets.mkdir(parents=True)
    file = assets / "产品.png"
    file.write_bytes(png)
    async def run():
        for input_dir in (tmp_path / "input", None):
            cfg = Settings(_env_file=None, asset_root=assets, comfyui_input_dir=input_dir,
                           comfyui_url=lab.comfy, comfyui_input_subdir="studio_assets")
            client = ComfyClient(cfg)
            try:
                path = await Mapper(cfg).input_name(file, client)
                assert path.startswith("studio_bridge/")
                if input_dir:
                    assert (input_dir / path).read_bytes() == png
                else:
                    assert httpx.get(lab.comfy + "/seen").json()["uploads"][-1]["size"] == len(png)
            finally:
                await client.http.aclose()
    asyncio.run(run())


def test_restart_recovers_queue(tmp_path, lab):
    cfg = Settings(_env_file=None, asset_root=tmp_path / "input", output_root=tmp_path / "outputs",
                   data_dir=tmp_path / "data", comfyui_url=lab.comfy, api_token="test-studio")
    cfg.data_dir.mkdir()
    db = Database(cfg.data_dir / "studio.db")
    job = dict(id="running", mode="t2v", workflow_id="t2v_default", prompt="restart", negative_prompt="",
               duration_sec=3, aspect_ratio="16:9", quality="480p", width=832, height=480, fps=16, frames=49,
               count=1, motion_strength=5, seed=0, status="running", outputs=[], created_at="2026-01-01")
    db.insert(job)
    db.insert(job | {"id":"queued", "status":"queued"})
    db.conn.close()
    with TestClient(create_app(cfg), headers={"Authorization": "Bearer test-studio"}) as api:
        assert api.get("/api/jobs/running").json()["status"] == "failed"
        for _ in range(100):
            result = api.get("/api/jobs/queued").json()
            if result["status"] == "completed":
                break
            time.sleep(.05)
        assert result["status"] == "completed", result



def test_h3_reference_and_optional_anchors():
    from app.config import BASE
    mapper = Mapper(Settings(workflows_config=BASE.parent / "config/h3.yaml"))
    flow = mapper.select("i2v", None)
    for duration in range(4, 16):
        for mask in range(1, 8):
            slots = [k for i, k in enumerate(("reference_image", "start_image", "end_image")) if mask & (1 << i)]
            values = dict(prompt="orbit", width=832, height=480, frames=duration * 24 + 1, output_frames=duration * 24)
            graph = mapper.graph(flow, dict(values, **{k: k + ".png" for k in slots}), 42)
            assert graph["h_ref"]["inputs"]["prompt"] == "orbit"
            assert graph["h_ref"]["inputs"]["length"] == duration * 24 + (5-duration*24) % 17
            assert graph["trim"]["inputs"]["length"] == duration * 24
            assert graph["audio_trim"]["inputs"]["duration"] == duration
            assert ("ref_images.ref_image_0" in graph["h_ref"]["inputs"]) == ("reference_image" in slots)
            source = ["h_ref", 0]
            for slot, frame in (("start_image", 0), ("end_image", duration * 24 - 1)):
                if slot in slots:
                    guide = graph[slot + "_guide"]["inputs"]
                    assert guide["frame_idx"] == frame and guide["positive"] == source
                    source = [slot + "_guide", 0]
                else:
                    assert slot + "_guide" not in graph
            assert graph["h_guide"]["inputs"]["conditioning"] == source


def test_h3_sampling_grid_and_output_size():
    from app.config import BASE
    mapper = Mapper(Settings(workflows_config=BASE.parent / "config/h3.yaml"))
    assert mapper.matrix["1080p"]["16:9"] == [1920, 1080]
    assert mapper.matrix["1080p"]["9:16"] == [1080, 1920]
    for ratios in mapper.matrix.values():
        for width, height in ratios.values():
            for mode in ("t2v", "i2v"):
                flow = mapper.select(mode, None)
                values = dict(prompt="test", width=width, height=height, frames=121, output_frames=120)
                if mode == "i2v":
                    values.update(start_image="a.png", end_image="b.png")
                graph = mapper.graph(flow, values, 42)
                assert graph["audio_decode"]["inputs"] == {"samples": ["film", 0], "vae": ["h_audio_vae", 0]}
                assert graph["audio_trim"]["inputs"] == {"audio": ["audio_decode", 0], "start_index": 0, "duration": 5}
                assert graph["video"]["inputs"]["audio"] == ["audio_trim", 0]
                ref = graph["h_ref"]["inputs"]
                assert ref["length"] == 124
                assert ref["width"] % 32 == ref["height"] % 32 == 0
                if width % 32 or height % 32:
                    crop = graph["output_crop"]["inputs"]
                    assert (crop["width"], crop["height"]) == (width, height)
                    assert ref["width"] == width + 2 * crop["x"]
                    assert ref["height"] == height + 2 * crop["y"]
                    assert graph["video"]["inputs"]["images"] == ["output_crop", 0]
                    if mode == "i2v":
                        for slot in ("start_image", "end_image"):
                            assert graph[slot + "_guide"]["inputs"]["image"] == [slot + "_pad", 0]
                            pad = graph[slot + "_pad"]["inputs"]
                            assert (pad["padding_type.left"], pad["padding_type.top"]) == (crop["x"], crop["y"])
                else:
                    assert "output_crop" not in graph
                if mode == "i2v":
                    assert "start_image_fit" not in graph
                    values["start_image_size"] = (832, 480)
                    values["end_image_size"] = (480, 832)
                    graph = mapper.graph(flow, values, 42)
                    for slot, (sw, sh) in [("start_image",(832,480)), ("end_image",(480,832))]:
                        fit = graph.get(slot+"_fit", {}).get("inputs", {"width":sw,"height":sh})
                        pad = graph[slot+"_pad"]["inputs"]
                        assert pad["padding_style"] == "mirror image"
                        assert fit["width"] + pad["padding_type.left"] + pad["padding_type.right"] == ref["width"]
                        assert fit["height"] + pad["padding_type.top"] + pad["padding_type.bottom"] == ref["height"]
                        assert abs(fit["width"] * sh - fit["height"] * sw) <= max(sw, sh)


def test_h3_log(tmp_path):
    import json
    from app.services.job_manager import record_h3
    record_h3(tmp_path, "test", 0, "sampling", {"sample_frames": 124})
    record_h3(tmp_path, "test", 0, "output", {"frames": 120})
    sample, output = [json.loads(line) for line in (tmp_path / "h3.jsonl").read_text().splitlines()]
    assert sample["sample_frames"] == 124 and output["frames"] == 120
    assert sample["job_id"] == output["job_id"] == "test"


def test_h3_structure():
    from app.schemas import EnhancePrompt
    from app.services.prompt_enhancer import structure_h3
    line = "[Shot 1] A cup. [Shot 2] At 00:03.500, (S1) says: <d>[Chinese] 茶泡好了。</d>"
    req = EnhancePrompt(prompt=line, mode="i2v", h3_duration=8, first_frame=True, last_frame=True)
    base = structure_h3(req)
    assert "Shot 2" in base.splitlines()[0] and "8.00-second" in base and line in base
    req.references = 2
    result = structure_h3(req)
    assert "<Picture 2>" in result and line in result
    sections = ["subject_definitions", "summary", "retention_analysis", "detailed_description",
                "overall_soundscape", "non_diegetic_music"]
    assert [part.split(":")[0] for part in result.split("\n\n")] == sections
    req.prompt = result
    assert structure_h3(req) == result


def test_native_h3_plan(tmp_path):
    import pytest
    from fastapi import HTTPException
    from app.config import BASE
    mapper = Mapper(Settings(workflows_config=BASE.parent / "config" / "h3.yaml"))
    flow = mapper.select("t2v", None)
    req = CreateJob(prompt="tea", mode="t2v", count=1, quality="720p", duration_sec=5, aspect_ratio="16:9")
    for seconds, frames in [(4,107),(5,124),(8,192),(10,243),(15,362)]:
        req.duration_sec = seconds
        assert mapper.dimensions(flow, req) == (1344,756,frames)
    req.duration_sec = 3
    with pytest.raises(HTTPException):
        mapper.dimensions(flow, req)
    assert mapper.dimensions(flow, req, retry=True)[2] == 73
    assert req.generation_profile == "balanced"
    req.quality, req.duration_sec = "1080p", 15
    with pytest.raises(HTTPException):
        mapper.dimensions(flow, req)
    req.duration_sec = 5
    assert mapper.dimensions(flow, req) == (1920, 1080, 124)
    job = req.model_dump() | dict(workflow_id=flow["id"], fps=24, width=1920, height=1080, frames=124)
    values = asyncio.run(mapper.values(job, None, None))
    graph = mapper.graph(flow, values, 123)
    assert graph["h_ref"]["inputs"]["height"] == 1088
    assert "output_scale" not in graph
    assert graph["video"]["inputs"]["codec"] == "none"
    assert graph["video"]["inputs"]["images"] == ["output_crop",0]
    assert graph["output_crop"]["inputs"]["image"] == ["trim",0]
    values.update(reference_image="tea.png", extra_images=["cup.png"], ref_image_size="max")
    graph = mapper.graph(mapper.select("i2v", None), values, 123)
    inputs = graph["h_ref"]["inputs"]
    assert inputs["ref_image_size"] == "max"
    assert inputs["ref_images.ref_image_1"] == ["reference_image_1",0]
    assert graph["reference_image_1"]["inputs"]["image"] == "cup.png"
    assert graph["h_guide"]["class_type"] == "BasicGuider"
    assert "negative_prompt" not in inputs
    assert "sparse" not in graph
    high = mapper.graph(flow, values | {"generation_profile": "quality"}, 123)
    assert "h_pika" not in high
    assert high["h_pick"]["inputs"]["sampler_name"] == "res_multistep"
    assert high["h_sigmas"]["inputs"]["steps"] == 20
    assert high["sparse"]["inputs"]["model"] == ["h_unet", 0]
    fast = mapper.graph(flow, values | {"generation_profile": "fast"}, 123)
    assert fast["h_guide"]["inputs"]["model"] == ["sparse", 0]
    assert fast["sparse"]["inputs"]["model"] == ["h_pika", 0]
    assert fast["sparse"]["inputs"]["sink_conditioning"] == "exact_kv_and_rows"
    db = Database(tmp_path / "test.db")
    db.insert(job | dict(generation_profile="quality", id="new", outputs=[], status="queued", created_at="today", seed=4,
                         extra_reference_paths=["cup.png"], ref_image_size="max"))
    saved = CreateJob.model_validate(db.get("new"))
    assert saved.generation_profile == "quality"
    assert saved.extra_reference_paths == ["cup.png"] and saved.ref_image_size == "max"
    db.conn.close()
