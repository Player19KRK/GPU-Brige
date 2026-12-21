import asyncio
import hashlib
import os
import re
import shutil
import stat
import subprocess
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath
from urllib.parse import quote
from uuid import uuid4

from fastapi import HTTPException
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from . import media_utils as media


def name_ok(name):
    if (not name or name.startswith(".") or name.endswith((" ", ".")) or
            re.search(r'[<>:"/\\|?*\x00-\x1f]', name) or PureWindowsPath(name).is_reserved()):
        raise HTTPException(400, "非法文件名或路径")
    return name


def safe(root, rel, allow_root=False):
    rel = rel.replace("\\", "/")
    if not rel and allow_root:
        return root
    parts = rel.split("/")
    candidate = root
    for part in parts:
        candidate /= name_ok(part)
        if candidate.is_symlink() or (candidate.exists() and
                getattr(candidate.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise HTTPException(400, "不支持链接路径")
    target = candidate.resolve()
    if not target.is_relative_to(root) or target == root:
        raise HTTPException(400, "路径超出根目录")
    return target


def visible(path):
    return not (path.name.startswith(".") or path.suffix.lower() == ".tmp" or path.is_symlink() or
                getattr(path.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def publish(tmp, target):
    for index in range(1, 1_000_000):
        dest = target if index == 1 else target.with_name(f"{target.stem}_{index}{target.suffix}")
        try:
            if os.name == "nt":
                tmp.rename(dest)
            else:
                os.link(tmp, dest)
                tmp.unlink()
            return dest
        except FileExistsError:
            continue
    raise HTTPException(409, "重名文件过多")


def stamp(path):
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat().replace("+00:00", "Z")


class Assets:
    def __init__(self, cfg):
        self.cfg = cfg
        self.root = cfg.asset_root
        self.cache = cfg.data_dir / "thumb_cache"
        for path in (self.root, self.cache, cfg.output_root):
            path.mkdir(parents=True, exist_ok=True)

    def path(self, rel, allow_root=False):
        return safe(self.root, rel, allow_root)

    def rel(self, path):
        return "" if path == self.root else path.relative_to(self.root).as_posix()

    def folder(self, path):
        return dict(name=path.name, path=self.rel(path), modified_at=stamp(path),
                    item_count=sum(visible(p) for p in path.iterdir()))

    def file(self, path):
        if not path.is_file():
            raise HTTPException(404, "找不到素材")
        kind = media.TYPES.get(path.suffix.lower())
        if not kind:
            raise HTTPException(400, "不支持的媒体类型")
        rel = self.rel(path)
        try:
            width, height, duration = media.probe(self.cfg, path)
        except (ValueError, OSError, subprocess.TimeoutExpired):
            width = height = duration = None  # Metadata is nullable for damaged or unprobeable files.
        return dict(id=rel, name=path.name, path=rel, folder=self.rel(path.parent), media_type=kind,
                    size_bytes=path.stat().st_size, width=width, height=height, duration_sec=duration,
                    thumbnail_url="/api/assets/thumb?path=" + quote(rel),
                    file_url="/api/assets/raw?path=" + quote(rel), modified_at=stamp(path))

    def list(self, rel, kind, query):
        directory = self.path(rel, True)
        if not directory.is_dir():
            raise HTTPException(404, "找不到目录")
        crumbs = [{"name": "素材库", "path": ""}]
        current = self.root
        for part in directory.relative_to(self.root).parts:
            current /= part
            crumbs.append(dict(name=part, path=self.rel(current)))
        folders, files = [], []
        for entry in sorted(directory.iterdir(), key=lambda p: p.name.casefold()):
            if not visible(entry) or query.casefold() not in entry.name.casefold():
                continue
            if entry.is_dir():
                folders.append(self.folder(entry))
            elif (typ := media.TYPES.get(entry.suffix.lower())) and kind in ("all", typ):
                files.append(self.file(entry))
        return dict(current_path=self.rel(directory), breadcrumbs=crumbs, folders=folders, files=files)

    def save(self, folder, name, write):
        directory = self.path(folder, True)
        name_ok(name)
        if Path(name).suffix.lower() not in media.TYPES:
            raise HTTPException(400, "不支持的媒体类型")
        directory.mkdir(parents=True, exist_ok=True)
        temp = directory / f".{uuid4().hex}.tmp"
        try:
            write(temp)
            return self.file(publish(temp, directory / name))
        finally:
            temp.unlink(missing_ok=True)

    def find_frame(self, name, row):
        # Reuse earlier releases' frames by name. The filesystem ID also follows renames.
        if row:
            known = self.path(row["path"])
            if known.is_file() and str(known.stat().st_ino) == row["file_id"]:
                return self.file(known)
        for path in self.root.rglob("*.png" if row else name):
            if not visible(path) or not path.is_file():
                continue
            if not row or str(path.stat().st_ino) == row["file_id"]:
                return self.file(self.path(self.rel(path)))
        return None

    def upload(self, file, folder):
        def copy(path):
            with path.open("xb") as out:
                shutil.copyfileobj(file.file, out, 1024 * 1024)
        return self.save(folder, file.filename or "", copy)

    def cache_prefix(self, path):
        return hashlib.sha1(self.rel(path).encode()).hexdigest()

    def thumb(self, path):
        if not path.is_file():
            raise HTTPException(404, "找不到素材")
        dest = self.cache / f"{self.cache_prefix(path)}-{path.stat().st_mtime_ns}.jpg"
        if not dest.exists():
            tmp = self.cache / f".{uuid4().hex}.jpg"
            try:
                media.thumbnail(self.cfg, path, tmp)
                tmp.replace(dest)
            finally:
                tmp.unlink(missing_ok=True)
        return dest

    def clear_cache(self, path):
        paths = [path] if path.is_file() else (p for p in path.rglob("*") if p.is_file())
        for item in paths:
            for cached in self.cache.glob(self.cache_prefix(item) + "-*.jpg"):
                cached.unlink(missing_ok=True)


class AssetWatcher(FileSystemEventHandler):
    def __init__(self, assets, hub):
        self.assets = assets
        self.hub = hub
        self.loop = asyncio.get_running_loop()
        self.timers = {}
        self.observer = Observer()
        self.observer.schedule(self, str(assets.root), recursive=True)
        self.observer.start()

    def on_any_event(self, event):
        if event.event_type not in {"created", "deleted", "modified", "moved"}:
            return
        for raw in (event.src_path, getattr(event, "dest_path", "")):
            if not raw:
                continue
            p = Path(os.fsdecode(raw))
            if p == self.assets.root or any(s.startswith(".") for s in p.relative_to(self.assets.root).parts):
                continue
            self.loop.call_soon_threadsafe(self.changed, self.assets.rel(p.parent))

    def changed(self, folder):
        if folder in self.timers:
            self.timers[folder].cancel()
        self.timers[folder] = self.loop.call_later(0.4, self.flush, folder)

    def flush(self, folder):
        self.timers.pop(folder)
        self.hub.emit("assets_changed", {"folder": folder})

    async def close(self):
        self.observer.stop()
        await asyncio.to_thread(self.observer.join)
        for timer in self.timers.values():
            timer.cancel()
