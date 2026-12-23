import hashlib
import socket
import time

import httpx
import pytest

import bridge
from app.config import Settings
from app.main import create_app
from check_comfy import inspect_workflows
from conftest import ROOT


def test_setup_reuses_secret_and_chooses_free_port(tmp_path, monkeypatch):
    path = tmp_path / ".env"
    monkeypatch.setattr(bridge, "ENV", path)
    monkeypatch.setattr(bridge, "discover_comfy", lambda port: "http://127.0.0.1:8000")
    bridge.configure(False, None)
    first = path.read_text()
    bridge.configure(False, None)
    assert path.read_text() == first
    assert "SERVER_HOST=127.0.0.1" in first and "COMFYUI_URL=http://127.0.0.1:8000" in first
    assert len(first.split("API_TOKEN=")[1].splitlines()[0]) > 32
    for kind in (socket.SOCK_DGRAM, socket.SOCK_STREAM):
        with socket.socket(socket.AF_INET, kind) as busy:
            busy.bind(("0.0.0.0", 0))
            port = busy.getsockname()[1]
            assert bridge.choose_port("0.0.0.0", port, kind) != port


def test_missing_secret_is_rejected():
    with pytest.raises(RuntimeError, match="API_TOKEN"):
        create_app(Settings(api_token=""))


def test_pairing_is_single_use(lab):
    data = lab.db.parent
    code = bridge.pair(data)
    assert code not in (data / ".pair").read_text()
    with httpx.Client(base_url=lab.url, trust_env=False) as session:
        assert session.post("/api/pair", json={"code": "invalid"}).status_code == 401
        response = session.post("/api/pair", json={"code": code})
        assert response.is_success and "HttpOnly" in response.headers["set-cookie"]
        assert session.post("/api/pair", json={"code": code}).status_code == 401
        assert session.get("/api/jobs").is_success
        assert session.get("/api/jobs", headers={"Origin": "https://other.invalid"}).status_code == 401
        digest = hashlib.sha256(code.encode()).hexdigest()
        (data / ".pair").write_text(f"{time.time()-1} {digest}")
        assert session.post("/api/pair", json={"code": code}).status_code == 401


def test_h3_missing_models_and_nodes(lab):
    cfg = Settings(comfyui_url=lab.comfy, workflows_config=ROOT / "config/h3.yaml")
    report = inspect_workflows(cfg)
    assert not report["ready"]
    assert report["nodes"] == 23 and len(report["missing_models"]) == 5
    assert {"MiniMaxH3AddGuide", "BasicScheduler", "BlockSparseAttention"} <= set(report["missing_nodes"])
    extra = inspect_workflows(cfg, motion=True, anyflow={"unet": "h3.safetensors", "anyflow_lora": "af.pt"})
    assert {"MiniMaxH3SigmaShift", "AnyFlow2LoraLoader", "AnyFlow2Sigmas"} <= set(extra["missing_nodes"])
    assert extra["models"] == report["models"] + 3
    assert any("h3_motion_lora.safetensors" in name for name in extra["missing_models"])
    assert bridge.discover_comfy(int(lab.comfy.rsplit(":", 1)[1])) == lab.comfy


def test_manifest_matches_graph_and_verified_download(tmp_path, monkeypatch):
    import io
    import json
    import models

    manifest = json.loads(models.MANIFEST.read_text())
    graph = (ROOT / "backend/workflows/h3_t2v.json").read_text()
    assert len(manifest["files"]) == 5
    for item in manifest["files"]:
        assert item["path"].split("/")[-1] in graph
        assert len(item["sha256"]) == 64
    target = tmp_path / "tiny.safetensors"
    spec = {"size": 6, "sha256": hashlib.sha256(b"abcdef").hexdigest()}
    target.with_suffix(".safetensors.part").write_bytes(b"abc")
    stream = io.BytesIO(b"def")
    stream.status = 206
    stream.headers = {"Content-Range": "bytes 3-5/6"}
    monkeypatch.setattr(models.urllib.request, "urlopen", lambda req, timeout: stream)
    models.fetch("https://example.invalid/model", target, spec)
    assert target.read_bytes() == b"abcdef"
