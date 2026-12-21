import json
import subprocess

from PIL import Image, ImageOps

TYPES = {ext: kind for kind, extensions in {
    "image": ".png .jpg .jpeg .webp .bmp .gif",
    "video": ".mp4 .mov .webm .mkv .avi",
    "audio": ".mp3 .wav .flac .m4a .ogg"
}.items() for ext in extensions.split()}


def run(args):
    result = subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.strip()[-1000:] or "媒体处理失败")
    return result.stdout


def probe(cfg, path):
    if TYPES.get(path.suffix.lower()) == "image":
        with Image.open(path) as img:
            return img.width, img.height, None
    meta = json.loads(run([cfg.ffprobe_bin, "-v", "error", "-show_entries",
                           "stream=codec_type,width,height:format=duration", "-of", "json", str(path)]))
    video = next((s for s in meta["streams"] if s["codec_type"] == "video"), {})
    duration = meta["format"].get("duration")
    return video.get("width"), video.get("height"), float(duration) if duration else None


def thumbnail(cfg, path, dest):
    kind = TYPES.get(path.suffix.lower())
    if kind == "video":
        args = [cfg.ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y"]
        options = ["-i", str(path), "-frames:v", "1", "-vf",
                   "scale='min(400,iw)':'min(400,ih)':force_original_aspect_ratio=decrease", str(dest)]
        run(args + ["-ss", "0.5"] + options)
        if not dest.exists() or dest.stat().st_size == 0:
            run(args + options)
        if not dest.exists() or dest.stat().st_size == 0:
            raise ValueError("没有可用的视频帧")
    elif kind == "image":
        with Image.open(path) as img:
            img = ImageOps.exif_transpose(img)
            img.thumbnail((400, 400))
            img.convert("RGB").save(dest)
    else:
        Image.new("RGB", (160, 90), "#34425a").save(dest)


def last_frame(cfg, path, dest):
    # Decode through EOF and overwrite the same PNG for each frame, including VFR inputs.
    run([cfg.ffmpeg_bin, "-nostdin", "-v", "error", "-y", "-i", str(path), "-map", "0:v:0",
         "-vsync", "0", "-update", "1", "-f", "image2", "-c:v", "png", str(dest)])
    if not dest.is_file() or not dest.stat().st_size:
        raise ValueError("视频没有可抽取的帧")
