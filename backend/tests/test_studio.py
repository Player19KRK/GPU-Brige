import io
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sqlite3
import subprocess
import time
from unittest.mock import patch

import httpx
import pytest
from PIL import Image
from websockets.exceptions import InvalidStatus
from websockets.sync.client import connect

from app.services import system_monitor
from conftest import BACKEND, server


def submit(lab, **options):
    params = dict(mode="t2v", prompt="a test scene", count=1, quality="720p", duration_sec=5, aspect_ratio="16:9")
    res = lab.api.post("/api/jobs", json=params | options)
    res.raise_for_status()
    return res.json()


def event(ws, kind, timeout=8, match=lambda data: True):
    end = time.monotonic() + timeout
    while True:
        msg = json.loads(ws.recv(timeout=max(0, end - time.monotonic())))
        if msg["type"] == kind and match(msg["data"]):
            return msg["data"]


def upload(lab, folder, name, content):
    res = lab.api.post("/api/assets/upload", files={"file": (name, content)}, data={"folder": folder})
    res.raise_for_status()
    return res.json()


def test_startup_offline_and_auth(lab, tmp_path):
    assert lab.db.is_file() and (lab.db.parent / "thumb_cache").is_dir()
    assert httpx.get(lab.url + "/api/system/ping").is_success
    assert httpx.get(lab.url + "/api/jobs").json() == {"detail": "Unauthorized"}
    assert httpx.get(lab.url + "/api/jobs").status_code == 401
    assert httpx.get(lab.url + "/api/jobs?token=test-studio").status_code == 401
    with pytest.raises(InvalidStatus) as ex:
        with connect(lab.ws.split("?")[0]):
            pass
    assert ex.value.response.status_code == 401
    with connect(lab.ws.split("?")[0], additional_headers={"Authorization": "Bearer test-studio"}) as ws:
        assert event(ws, "system_status")["comfyui_connected"]
    env = lab.env | dict(COMFYUI_URL="http://127.0.0.1:1", DATA_DIR=str(tmp_path / "data"), ASSET_ROOT=str(tmp_path / "assets"))
    with server("app.main:app", BACKEND, env, "/api/system/ping", tmp_path / "offline.log") as url:
        status = httpx.get(url + "/api/system/status", headers={"Authorization":"Bearer test-studio"}).json()
        assert (status["status"], status["comfyui_connected"]) == ("comfy_offline", False)
    with patch("subprocess.check_output", side_effect=FileNotFoundError):
        assert system_monitor.gpu() == (None, None, None)
    workflows = lab.api.get("/api/workflows").json()["workflows"]
    assert {w["mode"] for w in workflows} == {"i2v", "flf2v", "v2v", "t2v"}
    assert all(set(w) == {"id","name","mode","description","fps","is_default"} for w in workflows)


def test_crud_range_cache_and_paths(lab, png):
    folder = "产品图"
    assert lab.api.post("/api/assets/folders", json={"name": folder}).json()["path"] == folder
    file = upload(lab, folder, "图.png", png)
    assert upload(lab, folder, "图.png", png)["name"] == "图_2.png"
    assert file["width"] == 700 and file["path"] == "产品图/图.png"
    result = lab.api.get(file["thumbnail_url"])
    assert result.is_success and max(Image.open(io.BytesIO(result.content)).size) == 400
    import hashlib
    cache = lab.db.parent / "thumb_cache"
    prefix = hashlib.sha1(file["path"].encode()).hexdigest()
    assert list(cache.glob(prefix + "-*.jpg"))
    upload(lab, folder + "/子目录", "clip.mp4", lab.video.read_bytes())
    listing = lab.api.get("/api/assets", params={"path": folder + "\\子目录", "type":"video", "q":"CLIP"}).json()
    assert listing["current_path"] == folder + "/子目录" and len(listing["breadcrumbs"]) == 3
    clip = listing["files"][0]
    response = lab.api.get(clip["file_url"], headers={"Range":"bytes=2-12"})
    assert response.status_code == 206 and response.content == lab.video.read_bytes()[2:13]
    assert lab.api.get(clip["file_url"], headers={"Range":"bytes=99999999-"}).status_code == 416
    assert lab.api.get(clip["thumbnail_url"]).is_success
    assert lab.api.patch("/api/assets/rename", json={"path":file["path"], "new_name":"hero.png"}).json()["new_path"] == folder + "/hero.png"
    for bad in ("../x", "..\\x", "C:\\boot", "//host/share", "a/../b", "a:stream", "NUL.txt", "/absolute"):
        assert lab.api.get("/api/assets", params={"path":bad}).status_code == 400
    for bad in ("x/y", "x\\y", "a*"):
        assert lab.api.post("/api/assets/folders", json={"name":bad}).status_code == 400
    assert lab.api.request("DELETE", "/api/assets", json={"paths":[folder, "../x"]}).status_code == 400
    assert (lab.assets / folder).is_dir()
    assert lab.api.request("DELETE", "/api/assets", json={"paths":[""]}).status_code == 400
    assert lab.api.request("DELETE", "/api/assets", json={"paths":[folder]}).json() == {"deleted":[folder], "failed":[]}
    for rel in (file["path"], clip["path"]):
        assert not list(cache.glob(hashlib.sha1(rel.encode()).hexdigest() + "-*.jpg"))


def test_duplicate_recommendation_and_guarded_removal(lab, png):
    large = upload(lab, "copies", "original.png", png)
    thumb = lab.api.get(large["thumbnail_url"]).content
    small = upload(lab, "copies", "smaller.jpg", thumb)
    paths = [small["path"], large["path"]]
    result = lab.api.post("/api/assets/thumb", json={"paths": paths}).json()
    assert [item["path"] for item in result["items"]] == paths
    group, = result["groups"]
    assert group["recommended"] == large["path"] and group["reason"] == "resolution"
    assert not group["exact"]
    low, high = result["items"]
    plan = {"remove": {low["path"]: low["key"]}, "retain": {high["path"]: "changed"}}
    assert lab.api.request("DELETE", "/api/assets", json=plan).status_code == 409
    assert lab.api.get(small["file_url"]).content == thumb
    plan["retain"][high["path"]] = high["key"]
    assert lab.api.request("DELETE", "/api/assets", json=plan).json()["deleted"] == [small["path"]]
    assert lab.api.get(large["file_url"]).content == png


def test_sheet_sources_and_output_bounds(lab, png):
    files = [upload(lab, "sheets", name, png) for name in ("front.png", "copy.png")]
    scan = lab.api.post("/api/assets/thumb", json={"paths": [f["path"] for f in files]}).json()
    assert scan["groups"][0]["exact"]
    tiles = [dict(item, crop=dict(x=0, y=0, w=1, h=1), frame=dict(x=i*1200, y=0, w=1200, h=1350))
             for i, item in enumerate(scan["items"])]
    plan = dict(folder="sheets", width=2400, height=1350, tiles=tiles)
    merged = lab.api.post("/api/assets", json=plan).json()
    jpeg = lab.api.get(merged["file_url"]).content
    assert Image.open(io.BytesIO(jpeg)).size == (1920, 1080)
    assert jpeg[6:11] == b"H3S1:"
    assert json.loads(jpeg[11:4+int.from_bytes(jpeg[4:6], "big")]) == [t["key"] for t in tiles]
    ref = lab.api.post("/api/assets", json=plan | {"reference": True}).json()
    assert ref["folder"] == "H3-参考拼图"
    assert all(lab.api.get(f["file_url"]).content == png for f in files)
    tiles[0]["key"] = "changed"
    assert lab.api.post("/api/assets", json=plan).status_code == 409


def test_link_escape(lab, tmp_path):
    link = lab.assets / "outside"
    if os.name == "nt":
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(tmp_path)], check=True, capture_output=True)
    else:
        link.symlink_to(tmp_path, target_is_directory=True)
    (tmp_path / "private.png").write_bytes(b"outside")
    try:
        assert lab.api.get("/api/assets/raw", params={"path":"outside/private.png"}).status_code == 400
        assert not any(f["name"] == "outside" for f in lab.api.get("/api/assets").json()["folders"])
    finally:
        link.rmdir() if os.name == "nt" else link.unlink()


def test_watchdog(lab, png):
    nested = lab.assets / "watch"
    nested.mkdir()
    with connect(lab.ws, additional_headers={"Authorization": "Bearer test-studio"}) as ws:
        assert json.loads(ws.recv(timeout=4))["type"] == "system_status"
        start = time.monotonic()
        (nested / "external.png").write_bytes(png)
        assert event(ws, "assets_changed", timeout=1, match=lambda d: d["folder"] == "watch")
        assert time.monotonic() - start < 1


@pytest.mark.parametrize("count", [1, 2, 4])
def test_queue_progress_mp4_and_tail(lab, count):
    with connect(lab.ws, additional_headers={"Authorization": "Bearer test-studio"}) as ws:
        event(ws, "system_status")
        initial = submit(lab, count=count, seed=42)
        jid = initial["id"]
        assert initial["status"] == "queued" and initial["frames"] == 81
        assert event(ws, "job_created") == initial
        stages = []
        while True:
            msg = json.loads(ws.recv(timeout=12))
            if msg["type"] == "job_progress":
                stages.append(msg["data"])
            if msg["type"] == "job_failed":
                pytest.fail(str(msg))
            if msg["type"] == "job_completed":
                job = msg["data"]
                break
    assert job == lab.api.get("/api/jobs/" + jid).json()
    assert [o["seed"] for o in job["outputs"]] == list(range(42, 42+count))
    assert [p["progress"] for p in stages] == sorted(p["progress"] for p in stages)
    assert {p["current_batch"] for p in stages} == set(range(1, count+1))
    assert any("1/2 步" in p["stage_text"] for p in stages)
    assert any("编码" in p["stage_text"] for p in stages)
    assert all(set(p) == {"job_id","status","progress","current_batch","total_batch","stage_text"} for p in stages)
    out = job["outputs"][-1]
    assert lab.api.get(out["thumbnail_url"]).headers["content-type"] == "image/jpeg"
    res = lab.api.get(out["download_url"], headers={"Range":"bytes=-16"})
    assert res.status_code == 206 and "attachment" in res.headers["content-disposition"]
    assert res.content == lab.video.read_bytes()[-16:]
    preview = lab.api.get(out["url"], params={"preview": True}).raise_for_status()
    assert preview.headers["content-type"] == "video/mp4"
    assert lab.api.get(out["download_url"]).content == lab.video.read_bytes()
    route = f"/api/jobs/{jid}/extract-last-frame"
    def extract(folder):
        return lab.api.post(route, json={"output_index": count-1, "target_folder": folder}).raise_for_status().json()
    with ThreadPoolExecutor(max_workers=3) as pool:
        tail, second, third = pool.map(extract, ["tails"] * 3)
    assert tail["path"] == second["path"] == third["path"] == extract("other")["path"]
    assert len(list(lab.assets.rglob(f"frame_{jid}_{count-1}*.png"))) == 1
    frame = lab.api.post("/api/assets/frame", json={
        "source": out["url"], "time": 0.25, "target_folder": "captures"}).raise_for_status().json()
    assert frame["folder"] == "captures" and frame["path"] != tail["path"]
    with Image.open(lab.assets / frame["path"]) as image:
        assert image.size == (96, 64) and image.getpixel((0, 0))[0] > 200
    if count > 1:
        other = lab.api.post(route, json={"output_index": 0}).raise_for_status().json()
        assert other["path"] != tail["path"]
    img = Image.open(io.BytesIO(lab.api.get(tail["file_url"]).content))
    assert img.format == "PNG" and img.size == (96, 64) and img.getpixel((10,10))[2] > 220
    with sqlite3.connect(lab.db) as db:
        status, saved = db.execute("SELECT status,outputs_json FROM jobs WHERE id=?", (jid,)).fetchone()
        assert status == "completed" and json.loads(saved) == job["outputs"]
    graphs = httpx.get(lab.comfy + "/seen").json()["graphs"][-count:]
    assert [g["3"]["inputs"]["seed"] for g in graphs] == list(range(42, 42+count))
    assert graphs[0]["40"]["inputs"]["length"] == 81
    assert lab.api.delete("/api/jobs/" + jid).is_success
    assert not (lab.root / "outputs" / jid).exists()
    assert lab.api.get("/api/jobs/" + jid).status_code == 404


def test_cancel_and_failure(lab):
    with connect(lab.ws, additional_headers={"Authorization": "Bearer test-studio"}) as ws:
        event(ws, "system_status")
        running = submit(lab, prompt="hold")["id"]
        event(ws, "job_progress", match=lambda d: "渲染视频画面" in d["stage_text"])
        queued = submit(lab)["id"]
        for jid in (queued, running):
            assert lab.api.post(f"/api/jobs/{jid}/cancel").json()["status"] == "cancelled"
            assert event(ws, "job_cancelled") == {"job_id":jid}
        seen = httpx.get(lab.comfy + "/seen").json()
        assert seen["deleted"][-1] == seen["interrupted"][-1]
        failed = submit(lab, prompt="fail")["id"]
        assert event(ws, "job_failed") == {"job_id":failed, "error":"mock sampler error"}
        assert lab.api.get("/api/jobs?status=failed").json()["jobs"][0]["id"] == failed


def test_retry_failed_snapshot(lab, png):
    for name in ["first.png", "last.png"]:
        upload(lab, "retry", name, png)
    job = submit(lab, prompt="fail", mode="flf2v", negative_prompt="keep this",
                 start_frame_path="retry/first.png", end_frame_path="retry/last.png",
                 count=2, seed=2**60 + 3, motion_strength=7, aspect_ratio="9:16")
    route = "/api/jobs/" + job["id"]
    for _ in range(80):
        if lab.api.get(route).json()["status"] == "failed":
            break
        time.sleep(.05)
    retried = lab.api.post(route + "/retry").raise_for_status().json()
    assert retried["id"] != job["id"] and retried["status"] == "queued"
    assert lab.api.get(route).json()["status"] == "failed"
    from app.schemas import CreateJob
    for field in CreateJob.model_fields:
        assert retried[field] == job[field]
    (lab.assets / "retry/first.png").unlink()
    assert lab.api.post(route + "/retry").status_code == 422


def test_static_spa(lab):
    html = lab.api.get("/").text
    assert lab.api.get("/studio/history").text == html
    for path in re.findall(r'(?:src|href)="(/assets/[^"]+)"', html):
        assert lab.api.get(path).is_success
    assert lab.api.get("/").headers["cache-control"] == "no-cache"
    assert "/assets/" in html and 'id="root"' in html
    assert lab.api.get("/api/unknown").status_code == 404
    assert lab.api.get("/assets/missing.js").status_code == 404
