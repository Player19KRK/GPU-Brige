import asyncio
from itertools import product

import pytest
from fastapi import HTTPException
from app.schemas import CreateJob, VideoJob
from test_h3_controls import studio


def build(studio, *, reference=True, start=False, end=False, size="720p", tier="quality", **controls):
    params = CreateJob(mode="i2v" if reference or start or end else "t2v",
                       reference_image_path="a.png" if reference else None,
                       start_frame_path="a.png" if start else None,
                       end_frame_path="a.png" if end else None,
                       quality=size, duration_sec=5, aspect_ratio="16:9", count=1,
                       prompt="glass on a table", generation_profile=tier, **controls)
    job = studio.create(params)
    saved = studio.s.db.get(job["id"])
    assert VideoJob.model_validate(saved).prompt == params.prompt
    assert all(saved[k] == v for k, v in controls.items())
    m = studio.s.mapper
    if size == "1080p":
        saved.update(quality="720p", width=1344, height=756)
    v = asyncio.run(m.values(saved, studio.s.assets, None))
    g = m.graph(m.select(params.mode, None), v, saved["seed"])
    assert g["h_ref"]["inputs"]["prompt"] == params.prompt
    for node in g.values():
        for link in node["inputs"].values():
            if isinstance(link, list):
                assert link[0] in g
    return g


@pytest.mark.parametrize("camera", ["lock", "push", "pull", "left", "right", "up", "down"])
@pytest.mark.parametrize("start", [False, True])
def test_camera(studio, camera, start):
    options = {} if camera == "lock" else dict(h3_travel=15, h3_arrival=80)
    g = build(studio, start=start, h3_camera=camera, h3_hold=20, **options)
    first = g["start_image_guide"]["inputs"]
    end = g["end_image_guide"]["inputs"]
    assert first["frame_idx"] == 0 and end["frame_idx"] == 119
    assert g["hold_guide"]["inputs"]["frame_idx"] == 24
    assert g["hold_guide"]["inputs"]["image"] == first["image"]
    assert g["h_guide"]["inputs"]["conditioning"] == ["end_image_guide", 0]
    if camera == "lock":
        assert first["image"] == end["image"]
        return
    assert g["arrival_guide"]["inputs"]["frame_idx"] == 95
    assert g["arrival_guide"]["inputs"]["image"] == end["image"]
    assert first["image"] != end["image"]
    for key, node in g.items():
        if node["class_type"] == "ImageCrop" and key != "output_crop":
            v = node["inputs"]
            assert v["width"] == round(1344*.85) and v["height"] == round(768*.85)
            assert 0 <= v["x"] <= 1344 - v["width"]
            assert 0 <= v["y"] <= 768 - v["height"]
    assert g["output_crop"]["inputs"]["image"] == ["trim", 0]


@pytest.mark.parametrize("size,tier", product(["480p", "720p", "1080p"], ["fast","balanced","quality"]))
@pytest.mark.parametrize("cfg,weight", [(1.,1.),(1.1,1.),(1.,.85),(1.1,1.15)])
def test_conditioning(studio, size,tier,cfg,weight):
    g=build(studio, start=True, end=True, size=size, tier=tier, h3_cfg=cfg, h3_ref_weight=weight,
            ref_image_size="max", h3_arrival=75)
    guide=g["h_guide"]
    args=guide["inputs"]
    if cfg == weight == 1:
        assert guide["class_type"] == "BasicGuider"
    elif 1 in (cfg, weight):
        assert guide["class_type"] == "CFGGuider" and args["cfg"] == cfg * weight
    else:
        assert guide["class_type"] == "DualCFGGuider" and args["style"] == "regular"
        assert args["cfg_conds"] == weight and args["cfg_cond2_negative"] == cfg
        assert args["cond2"] == ["text_end_image_guide",0]
    assert ("text_ref" in g) == (weight != 1)
    assert ("uncond" in g) == (cfg != 1)
    if weight != 1:
        assert g["text_ref"]["inputs"] == {k:v for k,v in g["h_ref"]["inputs"].items() if k!="vae"}
    if cfg != 1:
        assert g["uncond"]["inputs"]["prompt"] == ""
    assert g["h_ref"]["inputs"]["vae"] == ["h_vae", 0]
    assert g["arrival_guide"]["inputs"]["frame_idx"] == 89
    assert g["end_image_guide"]["inputs"]["frame_idx"] == 119
    assert g["film"]["inputs"]["guider"] == ["h_guide",0]


def test_protect_inputs(studio):
    for bad in [dict(end=True,h3_camera="push"),dict(h3_travel=10),
                dict(reference=False,h3_ref_weight=.9),dict(h3_hold=10),dict(h3_arrival=70)]:
        with pytest.raises(HTTPException):
            build(studio,**bad)
    assert studio.queue.empty()
    g=build(studio,reference=False,h3_cfg=1.1)
    assert g["h_guide"]["class_type"]=="CFGGuider"
    g=build(studio)
    assert g["h_guide"]["class_type"]=="BasicGuider"
    assert not any(n["class_type"]=="MiniMaxH3AddGuide" for n in g.values())
