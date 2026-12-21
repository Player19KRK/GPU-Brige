import asyncio
import json
import shutil
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from ..config import BASE
from .asset_service import safe


SLOTS = {"reference_image": "reference_image_path", "start_image": "start_frame_path", "end_image": "end_frame_path", "reference_video": "reference_video_path"}
REQUIRED = {"t2v": (), "i2v": ("start_image",), "flf2v": ("start_image", "end_image"), "v2v": ("reference_video",)}


class Mapper:
    def __init__(self, cfg):
        self.cfg = cfg
        config = cfg.workflows()
        self.matrix = config["resolution_matrix"]
        self.flows = {f["id"]: f for f in config["workflows"]}

    def select(self, mode, workflow_id):
        for flow in self.flows.values():
            if flow["mode"] == mode and (flow["id"] == workflow_id if workflow_id else flow["is_default"]):
                return flow
        raise HTTPException(422, "没有与模式匹配的工作流")

    def dimensions(self, flow, req):
        width, height = flow.get("resolution_matrix", self.matrix)[req.quality][req.aspect_ratio]
        n = req.duration_sec * flow["fps"]
        formula = flow.get("frame_formula", "4k_plus_1")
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
                values[key] = await self.input_name(assets.path(job[slot]), comfy)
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
            self.align_h3(graph)
        return graph

    @staticmethod
    def align_h3(graph):
        # H3 packs 2x2 patches of 16-pixel latents. Pad anchors before sampling
        # and crop decoded frames to preserve the requested framing and size.
        canvas = graph["h_ref"]["inputs"]
        width, height = canvas["width"], canvas["height"]
        dx, dy = -width % 32, -height % 32
        if not (dx or dy):
            return
        canvas.update(width=width + dx, height=height + dy)
        x, y = dx // 2, dy // 2
        for slot in ("start_image", "end_image"):
            guide = graph.get(slot + "_guide")
            if not guide:
                continue
            graph[slot + "_fit"] = {"class_type": "ImageScale", "inputs": {
                "image": [slot, 0], "width": width, "height": height,
                "upscale_method": "lanczos", "crop": "center"}}
            graph[slot + "_pad"] = {"class_type": "ImagePadForOutpaint", "inputs": {
                "image": [slot + "_fit", 0], "left": x, "right": dx - x,
                "top": y, "bottom": dy - y, "feathering": 0}}
            guide["inputs"]["image"] = [slot + "_pad", 0]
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
                graph["h_ref"]["inputs"]["ref_images.ref_image_0"] = [slot, 0]
                continue
            node = slot + "_guide"
            frame = 0 if slot == "start_image" else values["output_frames"] - 1
            graph[node] = {"class_type": "MiniMaxH3AddGuide", "inputs": {
                "positive": conditioning, "latent": ["h_ref", 1], "vae": ["h_vae", 0],
                "image": [slot, 0], "frame_idx": frame}}
            conditioning = [node, 0]
        graph["h_guide"]["inputs"]["conditioning"] = conditioning
