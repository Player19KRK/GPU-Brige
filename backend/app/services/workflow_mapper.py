import asyncio
import json
import shutil
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from PIL import Image

from ..config import BASE
from .asset_service import safe
from .h3_guidance import CONTROLS, check_controls, apply_guidance


SLOTS = {"reference_image": "reference_image_path", "start_image": "start_frame_path", "end_image": "end_frame_path", "reference_video": "reference_video_path"}
REQUIRED = {"t2v": (), "i2v": ("start_image",), "flf2v": ("start_image", "end_image"), "v2v": ("reference_video",)}


def h3_frames(output_frames):
    return output_frames + (5 - output_frames) % 17


def anchor_size(path):
    with Image.open(path) as image:
        return image.size[::-1] if image.getexif().get(274) in (5, 6, 7, 8) else image.size


class Mapper:
    def __init__(self, cfg):
        self.cfg = cfg
        config = cfg.workflows()
        vsr = config.get("video_upscale")
        if vsr:
            self.vsr_root = BASE.parent / vsr["root"]
        self.matrix = config["resolution_matrix"]
        self.flows = {f["id"]: f for f in config["workflows"]}
        for flow in self.flows.values():
            if flow.get("frame_formula") == "17n_plus_5":
                flow["resolution_matrix"] = self.matrix
                flow["duration_limits"] = config["duration_limits"]
                flow["generation_profiles"] = config["generation_profiles"]
                if vsr:
                    flow["upscale_models"] = vsr["models"]
                    flow["default_upscale"] = vsr["default"]

    @staticmethod
    def sampling_profile(flow, profile_id, resolution):
        preset = flow["generation_profiles"][profile_id]
        return preset.get("by_resolution", {}).get(resolution, preset)

    def check_tuning(self, flow, params, resolution):
        if "generation_profiles" not in flow:
            if any(params[k] is not None for k in ("h3_steps", "h3_lora_strength", "h3_sol_start", *CONTROLS)):
                raise HTTPException(422, "当前工作流不支持 H3 节点参数")
            return
        check_controls(params)
        profile = self.sampling_profile(flow, params["generation_profile"], resolution)
        base = "base_steps" in profile
        steps = params["h3_steps"]
        if steps is not None:
            if base:
                if not 12 <= steps <= 32:
                    raise HTTPException(422, "H3 原版步数范围为 12–32")
            elif "anyflow_lora" in profile:
                if not 3 <= steps <= 6:
                    raise HTTPException(422, "AnyFlow 步数范围为 3–6")
            else:
                raise HTTPException(422, "Pika 使用固定的 6 步噪声序列")
        if base and params["h3_lora_strength"] is not None:
            raise HTTPException(422, "原版 H3 未加载加速 LoRA")
        if not profile["sol"] and params["h3_sol_start"] is not None:
            raise HTTPException(422, "全注意力档位不使用 SOL")

    def select(self, mode, workflow_id):
        for flow in self.flows.values():
            if flow["mode"] == mode and (flow["id"] == workflow_id if workflow_id else flow["is_default"]):
                return flow
        raise HTTPException(422, "没有与模式匹配的工作流")

    def dimensions(self, flow, req, *, retry=False):
        width, height = flow.get("resolution_matrix", self.matrix)[req.quality][req.aspect_ratio]
        n = req.duration_sec * flow["fps"]
        formula = flow.get("frame_formula", "4k_plus_1")
        if formula == "17n_plus_5":
            if req.generation_profile not in flow["generation_profiles"]:
                raise HTTPException(422, "当前主机不支持该生成档位")
            limit = flow["duration_limits"][req.quality]
            # Previously submitted 3 s jobs remain retryable, but new requests start at 4 s.
            if not (3 if retry else 4) <= req.duration_sec <= limit:
                raise HTTPException(422, f"H3 当前档位支持 4–{limit} 秒")
            return width, height, h3_frames(n)
        if req.duration_sec > 8:
            raise HTTPException(422, "当前工作流最多支持 8 秒")
        if formula not in {"4k_plus_1", "duration_times_fps"}:
            raise ValueError(f"未知帧数公式 {formula}")
        return width, height, 4 * (n // 4) + 1 if formula == "4k_plus_1" else n

    async def input_name(self, path, comfy):
        root = self.cfg.comfyui_input_dir
        if root is None:
            prefix = Path(self.cfg.comfyui_input_subdir.replace("\\", "/"))
            for parent in (self.cfg.asset_root, *self.cfg.asset_root.parents):
                if parent.name.casefold() == "input" and self.cfg.asset_root.relative_to(parent) == prefix:
                    root = parent
                    break
        if root and path.is_relative_to(root):
            return path.relative_to(root).as_posix()
        if root:
            directory = safe(root, "studio_bridge")
            directory.mkdir(parents=True, exist_ok=True)
            dest = directory / (uuid4().hex + path.suffix.lower())
            await asyncio.to_thread(shutil.copyfile, path, dest)
            return dest.relative_to(root).as_posix()
        return await comfy.upload(path)

    async def values(self, job, assets, comfy):
        values = {key: job[key] for key in ("prompt", "negative_prompt", "width", "height", "frames", "motion_strength")}
        values["output_frames"] = job["duration_sec"] * job["fps"]
        for key, slot in SLOTS.items():
            if job[slot]:
                path = assets.path(job[slot])
                values[key] = await self.input_name(path, comfy)
                if key in ("start_image", "end_image") and self.flows[job["workflow_id"]].get("supports_image_guides"):
                    values[key + "_size"] = await asyncio.to_thread(anchor_size, path)
        if self.flows[job["workflow_id"]].get("frame_formula") == "17n_plus_5":
            values["quality"] = job["quality"]
            values["generation_profile"] = job.get("generation_profile", "fast" if job["sol_attention"] else "balanced")
            values["ref_image_size"] = job["ref_image_size"]
            for key in ("h3_steps", "h3_lora_strength", "h3_sol_start", *CONTROLS):
                if job.get(key) is not None:
                    values[key] = job[key]
            if job.get("h3_camera") and not job["start_frame_path"]:
                values["start_image"] = values["reference_image"]
                values["start_image_size"] = await asyncio.to_thread(anchor_size, assets.path(job["reference_image_path"]))
            values["extra_images"] = [await self.input_name(assets.path(p), comfy) for p in job["extra_reference_paths"]]
        return values

    def graph(self, flow, values, seed):
        graph = json.loads((BASE / flow["template_file"]).read_text(encoding="utf-8-sig"))
        for key, mapping in flow["nodes"].items():
            value = seed if key == "seed" else values[key]
            if isinstance(mapping, dict):
                node, field = mapping["node_id"], mapping["field"]
                low, high = mapping["min_value"], mapping["max_value"]
                value = low + (value - 1) * (high - low) / 9
            else:
                node, field = mapping
            inputs = graph[str(node)]["inputs"]
            if field not in inputs:
                raise ValueError(f"工作流映射不存在 {node}.{field}")
            inputs[field] = value
        if flow.get("supports_image_guides"):
            self.add_h3_guides(graph, values)
        if graph.get("h_ref", {}).get("class_type") == "MiniMaxH3ReferenceToVideo":
            n = values["output_frames"]
            graph["h_ref"]["inputs"]["length"] = h3_frames(n)
            self.align_h3(graph, values)
            profile = self.sampling_profile(flow, values.get("generation_profile", "balanced"), values.get("quality"))
            guider = graph["h_guide"]["inputs"]
            if "vae" in profile:
                graph["h_vae"]["inputs"]["vae_name"] = profile["vae"]
            if "anyflow_lora" in profile:
                del graph["h_pika"]
                graph["h_unet"]["inputs"]["unet_name"] = profile["unet"]
                graph["shift"] = {"class_type": "MiniMaxH3SigmaShift", "inputs": {
                    "model": ["h_unet", 0], "shift_video": 12.0, "shift_audio": 3.0}}
                graph["af"] = {"class_type": "AnyFlow2LoraLoader", "inputs": {
                    "model": ["shift", 0], "lora_name": profile["anyflow_lora"], "strength": 1.0}}
                guider["model"] = ["af", 0]
                graph["h_pick"]["inputs"]["sampler_name"] = "euler"
                graph["h_sigmas"] = {"class_type": "AnyFlow2Sigmas", "inputs": {"steps": 4, "mode": "ref2va"}}
            elif "base_steps" in profile:
                del graph["h_pika"]
                guider["model"] = ["h_unet", 0]
                graph["h_pick"]["inputs"]["sampler_name"] = "res_multistep"
                graph["h_sigmas"] = {"class_type": "BasicScheduler", "inputs": {
                    "model": ["h_unet", 0], "scheduler": "simple", "steps": profile["base_steps"], "denoise": 1.0}}
            if values.get("h3_motion"):
                # Apply the signed H3 condition projection bias after the profile LoRA.
                graph["motion_dial"] = {"class_type": "LoraLoaderModelOnly", "inputs": {
                    "model": guider["model"], "lora_name": "h3_motion_lora.safetensors",
                    "strength_model": values["h3_motion"]}}
                guider["model"] = ["motion_dial", 0]
            if profile["sol"]:
                graph["sparse"] = {"class_type": "BlockSparseAttention", "inputs": {
                    "model": guider["model"], "selection": "sol-attn", "selection.tau": 1.0,
                    "start_percent": 0.15, "end_percent": 1.0, "dense_blocks": "0,1",
                    "min_tokens": 12288, "extra_tokens": 256,
                    "sink_conditioning": "exact_kv_and_rows", "verbose": False}}
                guider["model"] = ["sparse", 0]
            if "h3_steps" in values:
                graph["h_sigmas"]["inputs"]["steps"] = values["h3_steps"]
            if "h3_lora_strength" in values:
                node, field = ("af", "strength") if "af" in graph else ("h_pika", "strength_model")
                graph[node]["inputs"][field] = values["h3_lora_strength"]
            if "h3_sol_start" in values:
                graph["sparse"]["inputs"]["start_percent"] = values["h3_sol_start"]
            apply_guidance(graph, values)
            if "audio_trim" in graph:
                graph["audio_trim"]["inputs"]["duration"] = values["output_frames"] / graph["video"]["inputs"]["fps"]
        return graph

    @staticmethod
    def align_h3(graph, values):
        # H3 packs 2x2 patches of 16-pixel latents. Pad anchors before sampling
        # and crop decoded frames to preserve the requested framing and size.
        canvas = graph["h_ref"]["inputs"]
        width, height = canvas["width"], canvas["height"]
        dx, dy = -width % 32, -height % 32
        canvas.update(width=width + dx, height=height + dy)
        x, y = dx // 2, dy // 2
        for slot in ("start_image", "end_image"):
            guide = graph.get(slot + "_guide")
            if not guide:
                continue
            sw, sh = values.get(slot + "_size", (width, height))
            scale = min(width / sw, height / sh)
            fw, fh = max(1, round(sw * scale)), max(1, round(sh * scale))
            source = slot
            if (sw, sh) != (fw, fh):
                source = slot + "_fit"
                graph[source] = {"class_type": "ImageScale", "inputs": {
                    "image": [slot, 0], "width": fw, "height": fh,
                    "upscale_method": "lanczos", "crop": "disabled"}}
            px, py = width + dx - fw, height + dy - fh
            if px or py:
                graph[slot + "_pad"] = {"class_type": "PadImageNode", "inputs": {
                    "image": [source, 0], "padding_type": "pad dimensions",
                    "padding_type.left": px // 2, "padding_type.right": px - px // 2,
                    "padding_type.top": py // 2, "padding_type.bottom": py - py // 2,
                    "padding_style": "mirror image"}}
                source = slot + "_pad"
            guide["inputs"]["image"] = [source, 0]
        if not (dx or dy):
            return
        video = graph["video"]["inputs"]
        graph["output_crop"] = {"class_type": "ImageCrop", "inputs": {
            "image": video["images"], "width": width, "height": height, "x": x, "y": y}}
        video["images"] = ["output_crop", 0]

    @staticmethod
    def add_h3_guides(graph, values):
        conditioning = graph["h_guide"]["inputs"]["conditioning"]
        for slot in ("reference_image", "start_image", "end_image"):
            if not values.get(slot):
                continue
            graph[slot] = {"class_type": "LoadImage", "inputs": {"image": values[slot]}}
            if slot == "reference_image":
                inputs = graph["h_ref"]["inputs"]
                inputs["ref_image_size"] = values.get("ref_image_size", "match")
                inputs["ref_images.ref_image_0"] = [slot, 0]
                for index, image in enumerate(values.get("extra_images", []), 1):
                    key = f"reference_image_{index}"
                    graph[key] = {"class_type": "LoadImage", "inputs": {"image": image}}
                    inputs[f"ref_images.ref_image_{index}"] = [key, 0]
                continue
            node = slot + "_guide"
            frame = 0 if slot == "start_image" else values["output_frames"] - 1
            graph[node] = {"class_type": "MiniMaxH3AddGuide", "inputs": {
                "positive": conditioning, "latent": ["h_ref", 1], "vae": ["h_vae", 0],
                "image": [slot, 0], "frame_idx": frame}}
            conditioning = [node, 0]
        graph["h_guide"]["inputs"]["conditioning"] = conditioning
