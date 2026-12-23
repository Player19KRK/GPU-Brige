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


def probe(cfg, path, *, require_audio=False):
    if TYPES.get(path.suffix.lower()) == "image":
        with Image.open(path) as img:
            return img.width, img.height, None
    meta = json.loads(run([cfg.ffprobe_bin, "-v", "error", "-show_entries",
                           "stream=codec_type,width,height:format=duration", "-of", "json", str(path)]))
    if require_audio and not any(s["codec_type"] == "audio" for s in meta["streams"]):
        raise ValueError("生成的视频缺少音轨，请检查 ComfyUI 音频解码和合成节点")
    video = next((s for s in meta["streams"] if s["codec_type"] == "video"), {})
    duration = meta["format"].get("duration")
    return video.get("width"), video.get("height"), float(duration) if duration else None


def h3_output(cfg, path, job, *, allow_silent=False):
    data = json.loads(run([cfg.ffprobe_bin, "-v", "error", "-show_entries",
                           "stream=codec_type,width,height,duration,nb_frames,avg_frame_rate,start_time",
                           "-of", "json", str(path)]))
    streams = {s["codec_type"]: s for s in data["streams"]}
    if "video" not in streams or ("audio" not in streams and not allow_silent):
        raise ValueError("H3 成片缺少视频或音轨")
    v, a = streams["video"], streams.get("audio")
    fps, duration = job["fps"], job["duration_sec"]
    if (v["width"], v["height"]) != (job["width"], job["height"]) or int(v["nb_frames"]) != duration * fps:
        raise ValueError("H3 成片尺寸或帧数与任务不符")
    if a is None:
        if v["avg_frame_rate"] != f"{fps}/1" or abs(float(v["duration"]) - duration) > 1 / fps:
            raise ValueError("静音原片帧率或时长异常")
        return dict(width=v["width"], height=v["height"], frames=int(v["nb_frames"]), duration_sec=float(v["duration"]))
    if (v["avg_frame_rate"] != f"{fps}/1" or abs(float(v["start_time"]) - float(a["start_time"])) > 1 / fps
            or max(abs(float(s["duration"]) - duration) for s in (v, a)) > 1 / fps
            or abs(float(v["duration"]) - float(a["duration"])) > 1 / fps):
        raise ValueError("H3 成片帧率或音画时长异常")
    return dict(width=v["width"], height=v["height"], frames=int(v["nb_frames"]),
                duration_sec=float(v["duration"]), audio_duration_sec=float(a["duration"]))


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
