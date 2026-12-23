import asyncio
from types import SimpleNamespace

import pytest
import yaml
from fastapi import HTTPException
from PIL import Image
from pydantic import ValidationError

from app.config import Settings, BASE
from app.database import Database
from app.schemas import CreateJob, VideoJob
from app.services.asset_service import Assets
from app.services.job_manager import Jobs
from app.services.workflow_mapper import Mapper


@pytest.fixture
def studio(tmp_path):
    config = Settings(workflows_config=BASE.parent / "config/h3.yaml").workflows()
    config["video_upscale"] = dict(root=str(tmp_path), default="relayvsr", models=["relayvsr"])
    config["generation_profiles"]["quality"]["by_resolution"] = {
        "720p": dict(sol=False, unet="h3.safetensors", anyflow_lora="flow.pt", vae="video.safetensors")}
    path = tmp_path / "profiles.yaml"
    path.write_text(yaml.safe_dump(config), encoding="utf8")
    cfg = Settings(workflows_config=path,
                   asset_root=tmp_path, comfyui_input_dir=tmp_path, data_dir=tmp_path)
    Image.new("RGB", (320, 180)).save(tmp_path / "a.png")
    s = SimpleNamespace(mapper=Mapper(cfg), db=Database(tmp_path / "test.db"), assets=Assets(cfg),
                        hub=SimpleNamespace(emit=lambda *_: None), monitor=SimpleNamespace(wake=asyncio.Event()))
    # The test stops at the graph, without starting a worker or sending a GPU job.
    jobs = object.__new__(Jobs)
    jobs.s, jobs.queue = s, asyncio.Queue()
    yield jobs
    s.db.conn.close()


def request(tier, size, **kw):
    return CreateJob(mode="i2v", reference_image_path="a.png", start_frame_path="a.png",
                     prompt="teapot", count=1, duration_sec=5, aspect_ratio="16:9", quality=size,
                     generation_profile=tier, ref_image_size="max", seed=123, **kw)


@pytest.mark.parametrize("size", ["480p", "720p", "1080p"])
@pytest.mark.parametrize("tier", ["fast", "balanced", "quality"])
def test_tuning_roundtrip(studio, size, tier):
    base = tier == "quality" and size == "480p"
    sol = base or tier == "fast"
    params = {}
    if tier == "quality":
        params["h3_steps"] = 24 if base else 5
    if not base:
        params["h3_lora_strength"] = 0.9
    if sol:
        params["h3_sol_start"] = 0.0
    job = studio.create(request(tier, size, **params))
    saved = studio.s.db.get(job["id"])
    assert VideoJob.model_validate(saved).seed == 123
    assert all(CreateJob.model_validate(saved).model_dump()[k] == v for k, v in params.items())
    mapper = studio.s.mapper
    if size == "1080p":
        assert saved["upscale_model"]
        saved.update(quality="720p", width=1344, height=756)
    values = asyncio.run(mapper.values(saved, studio.s.assets, None))
    g = mapper.graph(mapper.select("i2v", None), values, saved["seed"])
    assert g["h_noise"]["inputs"]["noise_seed"] == 123
    assert g["h_ref"]["inputs"]["ref_image_size"] == "max"
    assert g["h_ref"]["inputs"]["prompt"] == "teapot"
    assert g["start_image_guide"]["inputs"]["frame_idx"] == 0
    assert "ref_image_size" not in g["start_image_guide"]["inputs"]
    assert ("sparse" in g) == sol
    if sol:
        assert g["sparse"]["inputs"]["start_percent"] == 0
    if tier == "quality":
        assert g["h_sigmas"]["inputs"]["steps"] == params["h3_steps"]
        if not base:
            assert g["af"]["inputs"]["strength"] == .9
    else:
        assert g["h_pika"]["inputs"]["strength_model"] == .9
        assert len(g["h_sigmas"]["inputs"]["sigmas"].split(",")) == 7


@pytest.mark.parametrize("tier,size,params", [
    ("fast", "720p", {"h3_steps": 5}), ("balanced", "720p", {"h3_sol_start": 0}),
    ("quality", "1080p", {"h3_steps": 20}), ("quality", "480p", {"h3_steps": 4}),
    ("quality", "480p", {"h3_lora_strength": 1}), ("quality", "720p", {"h3_lora_strength": 2}),
])
def test_invalid_control(studio, tier, size, params):
    with pytest.raises((HTTPException, ValidationError)):
        studio.create(request(tier, size, **params))
    assert studio.queue.empty()
