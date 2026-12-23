"""Check the configured API graphs without queuing work or loading model weights."""
import json

import httpx

from app.config import BASE


def inspect_workflows(cfg, *, motion=False, anyflow=None):
    classes = set()
    models = set()
    for flow in cfg.workflows()["workflows"]:
        graph = json.loads((BASE / flow["template_file"]).read_text(encoding="utf-8-sig"))
        for node in graph.values():
            cls = node["class_type"]
            classes.add(cls)
            for key, value in node["inputs"].items():
                if isinstance(value, str) and value.lower().endswith((".safetensors", ".ckpt", ".gguf", ".pth")):
                    models.add((cls, key, value))
        if flow.get("frame_formula") == "17n_plus_5":
            classes.update(("BlockSparseAttention", "BasicScheduler"))
        if flow.get("supports_image_guides"):
            classes.update(("LoadImage", "MiniMaxH3AddGuide", "ImageScale", "PadImageNode", "ImageCrop"))
    if motion:
        classes.add("LoraLoaderModelOnly")
        models.add(("LoraLoaderModelOnly", "lora_name", "h3_motion_lora.safetensors"))
    if anyflow:
        classes.update(("MiniMaxH3SigmaShift", "AnyFlow2LoraLoader", "AnyFlow2Sigmas"))
        models.add(("UNETLoader", "unet_name", anyflow["unet"]))
        models.add(("AnyFlow2LoraLoader", "lora_name", anyflow["anyflow_lora"]))
        if "vae" in anyflow:
            models.add(("VAELoader", "vae_name", anyflow["vae"]))
    with httpx.Client(base_url=cfg.comfyui_url, timeout=15, trust_env=False) as http:
        queue = http.get("/queue").raise_for_status().json()
        if not {"queue_running", "queue_pending"} <= queue.keys():
            raise ValueError("该端口没有返回 ComfyUI 队列")
        info = http.get("/object_info").raise_for_status().json()
    missing = sorted(classes - info.keys())
    files = []
    for cls, key, filename in sorted(models):
        fields = info.get(cls, {}).get("input", {})
        spec = fields.get("required", {}).get(key) or fields.get("optional", {}).get(key)
        options = spec[0] if spec and isinstance(spec[0], list) else []
        if spec and len(spec) > 1 and isinstance(spec[1], dict):
            options = spec[1].get("options", options)
        if filename not in options:
            files.append(f"{cls}.{key} → {filename}")
    return {"nodes": len(classes), "models": len(models), "missing_nodes": missing,
            "missing_models": files, "ready": not missing and not files}
