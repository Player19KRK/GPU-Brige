import pytest
from pydantic import ValidationError

from test_h3_motion import build, studio


@pytest.mark.parametrize("tier", ["fast", "balanced", "quality"])
@pytest.mark.parametrize("size", ["480p", "720p", "1080p"])
@pytest.mark.parametrize("strength", [-3.2, 0, 0.8, 3.2])
def test_motion_model_chain(studio, tier, size, strength):
    graph = build(studio, reference=False, start=True, tier=tier, size=size, h3_motion=strength)
    base = tier == "quality" and size == "480p"
    source = "h_pika" if tier != "quality" else "h_unet" if base else "af"
    guide = graph["h_guide"]["inputs"]["model"]
    if tier == "fast" or base:
        assert guide == ["sparse", 0]
        guide = graph["sparse"]["inputs"]["model"]
    if not strength:
        assert "motion_dial" not in graph
        assert guide == [source, 0]
        return
    assert guide == ["motion_dial", 0]
    assert graph["motion_dial"] == {"class_type": "LoraLoaderModelOnly", "inputs": {
        "model": [source, 0], "lora_name": "h3_motion_lora.safetensors", "strength_model": strength}}


@pytest.mark.parametrize("reference", [False, True])
def test_motion_with_guidance(studio, reference):
    options = dict(h3_ref_weight=1.15, h3_camera="push") if reference else {}
    graph = build(studio, reference=reference, h3_cfg=1.05, h3_motion=-0.8, **options)
    assert graph["h_guide"]["inputs"]["model"] == ["motion_dial", 0]
    assert graph["motion_dial"]["inputs"]["strength_model"] == -0.8


@pytest.mark.parametrize("value", [-3.3, 3.3, True, "0.8"])
def test_invalid_motion(studio, value):
    with pytest.raises(ValidationError, match="h3_motion"):
        build(studio, h3_motion=value)
