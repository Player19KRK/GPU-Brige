import io
import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image

os.environ.update(API_TOKEN="test-studio", WORKFLOWS_CONFIG="../config/test-only.yaml")
BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(BACKEND))


@contextmanager
def server(module, cwd, env, check, log):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    with log.open("w", encoding="utf-8") as stream:
        proc = subprocess.Popen([sys.executable, "-m", "uvicorn", module, "--host", "127.0.0.1",
                                 "--port", str(port), "--no-access-log"], cwd=cwd, env=env,
                                stdout=stream, stderr=subprocess.STDOUT)
        try:
            with httpx.Client(timeout=1, trust_env=False) as http:
                for _ in range(150):
                    if proc.poll() is not None:
                        pytest.fail(log.read_text(encoding="utf-8", errors="replace"))
                    try:
                        if http.get(url + check).is_success:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(.05)
                else:
                    pytest.fail("Server startup timed out: " + str(log))
            yield url
        finally:
            proc.terminate()
            proc.wait(timeout=10)


@pytest.fixture(scope="session")
def lab(tmp_path_factory):
    root = tmp_path_factory.mktemp("studio")
    video = root / "sample.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=96x64:r=8:d=0.75",
                    "-f", "lavfi", "-i", "color=blue:s=96x64:r=8:d=0.25", "-filter_complex",
                    "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(video)], check=True)
    env = dict(os.environ, PYTHONUTF8="1", MOCK_VIDEO=str(video), API_TOKEN="test-studio",
               DATA_DIR=str(root / "data"), ASSET_ROOT=str(root / "input/studio_assets"),
               OUTPUT_ROOT=str(root / "outputs"), LLM_API_BASE="", LLM_API_KEY="", LLM_MODEL="",
               COMFYUI_INPUT_DIR=str(root / "input"), COMFYUI_INPUT_SUBDIR="studio_assets")
    with server("fake_comfy:app", BACKEND / "tests", env, "/queue", root / "comfy.log") as comfy:
        env["COMFYUI_URL"] = comfy
        with server("app.main:app", BACKEND, env, "/api/system/ping", root / "backend.log") as url:
            with httpx.Client(base_url=url, headers={"Authorization": "Bearer test-studio"},
                              trust_env=False, timeout=20) as api:
                yield SimpleNamespace(root=root, env=env, video=video, comfy=comfy, url=url, api=api,
                                      assets=Path(env["ASSET_ROOT"]), db=Path(env["DATA_DIR"]) / "studio.db",
                                      ws=url.replace("http", "ws") + "/ws/events")


@pytest.fixture
def png():
    data = io.BytesIO()
    Image.new("RGB", (700, 500), "green").save(data, format="PNG")
    return data.getvalue()
