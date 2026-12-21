"""Plan or explicitly download the five H3 weights. Does not load models."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import urllib.request

MANIFEST = Path(__file__).resolve().parent / "config/models.json"
BASE = "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/"


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(4 * 1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def fetch(url, target, spec):
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".safetensors.part")
    offset = tmp.stat().st_size if tmp.exists() else 0
    if offset < spec["size"]:
        req = urllib.request.Request(url, headers={"Range": f"bytes={offset}-"} if offset else {})
        with urllib.request.urlopen(req, timeout=120) as src:
            if src.status == 206 and not src.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
                raise SystemExit("Unexpected range for " + target.name)
            mode = "ab" if src.status == 206 else "wb"
            with tmp.open(mode) as dst:
                shutil.copyfileobj(src, dst, length=4 * 1024 * 1024)
    if tmp.stat().st_size != spec["size"] or digest(tmp) != spec["sha256"]:
        raise SystemExit(f"文件校验失败。保留 {tmp.name} 供检查，移走后可重试。")
    if target.exists():
        raise SystemExit("目标已存在，停止写入 " + target.name)
    tmp.rename(target)


def main():
    parser = argparse.ArgumentParser(description="检查 ComfyUI 的 models 目录。默认不下载。")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    root = args.directory.expanduser().resolve(strict=True)
    if not root.is_dir():
        parser.error("请指定已存在的 ComfyUI 模型根目录")
    spec = json.loads(MANIFEST.read_text(encoding="utf-8"))
    pending = []
    for item in spec["files"]:
        target = root / item["path"]
        if not target.resolve().is_relative_to(root) or target.with_suffix(".safetensors.part").is_symlink():
            raise SystemExit("模型路径超出指定目录或指向链接，请检查目录。")
        if target.exists():
            if target.stat().st_size != item["size"] or (args.verify and digest(target) != item["sha256"]):
                raise SystemExit("已有同名文件与清单不符，保留原文件 " + target.name)
            print("已有", item["path"])
        else:
            pending.append(item)
            print("待下载", item["path"])
    size = sum(x["size"] for x in pending)
    print(f"共缺 {len(pending)} 个文件，完整大小 {size/1e9:.2f} GB。")
    if not args.download or not pending:
        return
    remaining = size
    for item in pending:
        part = (root / item["path"]).with_suffix(".safetensors.part")
        if part.exists():
            remaining -= min(part.stat().st_size, item["size"])
    if shutil.disk_usage(root).free < remaining + 2_000_000_000:
        raise SystemExit("请为剩余下载和至少 2 GB 余量腾出空间。")
    for i, item in enumerate(pending, 1):
        print(f"[{i}/{len(pending)}] {item['path']}", flush=True)
        fetch(BASE + spec["revision"] + "/" + item["path"], root / item["path"], item)
    print("完成。刷新或重启 ComfyUI，再运行 python bridge.py doctor。")


if __name__ == "__main__":
    main()
