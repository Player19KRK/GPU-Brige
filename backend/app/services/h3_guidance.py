"""Build H3 conditioning from existing ComfyUI nodes. No prompt rewriting."""
from fastapi import HTTPException


CONTROLS = ("h3_motion", "h3_cfg", "h3_ref_weight", "h3_camera", "h3_travel", "h3_hold", "h3_arrival")


def check_controls(params):
    camera = params["h3_camera"]
    start, end = params["start_frame_path"], params["end_frame_path"]
    reference = params["reference_image_path"]
    if params["h3_ref_weight"] is not None and not reference:
        raise HTTPException(422, "参考图引导需要外观参考图")
    if camera and (end or not (start or (reference and not params["extra_reference_paths"]))):
        raise HTTPException(422, "构图运镜需要首帧或单张外观图，不能覆盖指定尾帧")
    if params["h3_travel"] is not None and camera in (None, "lock"):
        raise HTTPException(422, "镜头幅度需要选择移动方式")
    if params["h3_hold"] is not None and not (start or camera):
        raise HTTPException(422, "起始保持需要首帧")
    if params["h3_arrival"] is not None and not (end or camera):
        raise HTTPException(422, "到达时间需要尾帧或构图运镜")


def framing(graph, image, camera, travel):
    """Prepare two full-canvas guides. Never transform the decoded output."""
    canvas = graph["h_ref"]["inputs"]
    w, h = canvas["width"], canvas["height"]
    cw, ch = round(w * (100 - travel) / 100), round(h * (100 - travel) / 100)
    def crop(name, x, y):
        graph[name + "_crop"] = {"class_type": "ImageCrop", "inputs": {
            "image": image, "width": cw, "height": ch, "x": x, "y": y}}
        graph[name] = {"class_type": "ImageScale", "inputs": {
            "image": [name + "_crop", 0], "width": w, "height": h,
            "upscale_method": "lanczos", "crop": "disabled"}}
        return [name, 0]

    if camera == "lock":
        return image, image
    if camera in ("push", "pull"):
        close = crop("zoom_guide", (w - cw) // 2, (h - ch) // 2)
        return (image, close) if camera == "push" else (close, image)
    if camera in ("left", "right"):
        a, b = crop("pan_a", 0, (h - ch) // 2), crop("pan_b", w - cw, (h - ch) // 2)
    else:
        a, b = crop("pan_a", (w - cw) // 2, 0), crop("pan_b", (w - cw) // 2, h - ch)
    return (a, b) if camera in ("right", "down") else (b, a)


def apply_guidance(graph, values):
    cfg = values.get("h3_cfg", 1.0)
    weight = values.get("h3_ref_weight", 1.0)
    camera = values.get("h3_camera")
    first, last = values.get("h3_hold", 0), values.get("h3_arrival", 100)
    if not camera and first == 0 and last == 100 and cfg == weight == 1:
        return

    final = values["output_frames"] - 1
    start = graph["start_image_guide"]["inputs"]["image"] if "start_image_guide" in graph else None
    end = graph["end_image_guide"]["inputs"]["image"] if "end_image_guide" in graph else None
    if camera:
        start, end = framing(graph, start, camera, values.get("h3_travel", 10))
    anchors = []
    if start:
        anchors.append(("start_image_guide", 0, start))
        if first:
            anchors.append(("hold_guide", round(final * first / 100), start))
    if end:
        if last < 100:
            anchors.append(("arrival_guide", round(final * last / 100), end))
        anchors.append(("end_image_guide", final, end))

    def branch(prefix, root):
        # Keep identical keyframe conditioning across the guidance branches.
        cond = [root, 0]
        for name, index, image in anchors:
            graph[prefix + name] = {"class_type": "MiniMaxH3AddGuide", "inputs": {
                "positive": cond, "latent": ["h_ref", 1], "vae": ["h_vae", 0],
                "image": image, "frame_idx": index}}
            cond = [prefix + name, 0]
        return cond

    guide = graph["h_guide"]
    model = guide["inputs"]["model"]
    full = branch("", "h_ref")
    guide["inputs"]["conditioning"] = full
    ref_inputs = graph["h_ref"]["inputs"].copy()
    if weight != 1:
        # H3 explicitly supports omitting the VAE: keep the same multimodal
        # token stream, but omit the direct visual latents in this branch.
        ref_inputs.pop("vae")
        graph["text_ref"] = {"class_type": "MiniMaxH3ReferenceToVideo", "inputs": ref_inputs}
        middle = branch("text_", "text_ref")
    if cfg != 1:
        graph["uncond"] = {"class_type": "MiniMaxH3ReferenceToVideo",
                           "inputs": dict(ref_inputs, prompt="")}
        negative = branch("uncond_", "uncond")
    if cfg != 1 and weight != 1:
        # regular = uncond + cfg*(middle-uncond) + weight*(full-middle)
        graph["h_guide"] = {"class_type": "DualCFGGuider", "inputs": {
            "model": model, "cond1": full, "cond2": middle, "negative": negative,
            "cfg_conds": weight, "cfg_cond2_negative": cfg, "style": "regular"}}
    elif cfg != 1 or weight != 1:
        graph["h_guide"] = {"class_type": "CFGGuider", "inputs": {
            "model": model, "positive": full, "negative": negative if cfg != 1 else middle,
            "cfg": cfg if cfg != 1 else weight}}
