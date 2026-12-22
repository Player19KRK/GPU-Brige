"""Compare cached previews locally. Only matching bytes count as identical."""
from functools import lru_cache

from fastapi import HTTPException
from PIL import Image, ImageChops, ImageFilter, ImageStat
from pydantic import BaseModel, Field

from .asset_service import stamp
from .media_utils import TYPES


class Inspect(BaseModel):
    paths: list[str]


class RemoveCopies(BaseModel):
    remove: dict[str, str] = Field(min_length=1)
    retain: dict[str, str] = Field(min_length=1)


def identify(assets, rel):
    path = assets.path(rel)
    if not path.is_file() or TYPES.get(path.suffix.lower()) != "image":
        raise HTTPException(409, "图片已变动，请刷新后重新检查")
    return path, f"{path.name}|{path.stat().st_size}|{stamp(path)}"


@lru_cache(maxsize=2048)
def fingerprint(thumb):
    with Image.open(thumb) as source:
        rgb = source.convert("RGB").resize((40, 40), Image.Resampling.BILINEAR)
        gray = rgb.convert("L").resize((17, 16)).tobytes()
        bits = 0
        for i in range(len(gray)-1):
            if i % 17 != 16:
                bits = bits*2 + (gray[i] > gray[i+1])
        return source.width/source.height, bits, rgb


def similar(a, b):
    if abs(a[0]/b[0]-1) > .035 or (a[1] ^ b[1]).bit_count() > 54:
        return False
    diff = ImageStat.Stat(ImageChops.difference(a[2], b[2]))
    return max(diff.mean) <= 4.5 and max(diff.rms) <= 10


def identical(left, right):
    if left.stat().st_size != right.stat().st_size:
        return False
    with left.open("rb") as a, right.open("rb") as b:
        while block := a.read(256 * 1024):
            if block != b.read(len(block)):
                return False
        return not b.read(1)


@lru_cache(maxsize=2048)
def dimensions(path, version):
    with Image.open(path) as src:
        # Match the displayed orientation of phone photos.
        if src.getexif().get(274) in (5, 6, 7, 8):
            return src.height, src.width
        return src.size


@lru_cache(maxsize=512)
def detail_score(path, version):
    # Compare only equally sized candidates. Suppress fine noise and count
    # strong luminance transitions, keeping the cost bounded on large images.
    with Image.open(path) as src:
        src.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        luminance = src.convert("L").filter(ImageFilter.GaussianBlur(.6))
    edges = ImageChops.difference(luminance, luminance.filter(ImageFilter.GaussianBlur(1.2)))
    strength = sum(count * (level - 3)**2 for level, count in enumerate(edges.histogram()) if level > 3)
    return strength / (edges.width * edges.height)


def recommend(assets, group):
    # Keep the input order in inspection.items: it sets the main video reference.
    members = []
    for item in group["members"]:
        width, height = dimensions(assets.path(item["path"]), item["key"])
        members.append(dict(item, width=width, height=height))
    members.sort(key=lambda m: m["width"] * m["height"], reverse=True)
    pixels = members[0]["width"] * members[0]["height"]
    top = [m for m in members if m["width"] * m["height"] == pixels]
    reason = "resolution"
    if group["exact"]:
        reason = "identical"
    elif len(top) > 1:
        scores = {m["path"]: detail_score(assets.path(m["path"]), m["key"]) for m in top}
        top.sort(key=lambda m: scores[m["path"]], reverse=True)
        members[:len(top)] = top
        reason = "detail" if scores[top[0]["path"]] > scores[top[1]["path"]] else "tie"
    return dict(members=members, exact=group["exact"], recommended=members[0]["path"], reason=reason)


def inspect_images(assets, req):
    groups, items, anchors = [], [], []
    for rel in dict.fromkeys(req.paths):
        path, key = identify(assets, rel)
        mark = fingerprint(assets.thumb(path))
        item = dict(path=rel, key=key, name=path.name, size=path.stat().st_size)
        items.append(item)
        for anchor, other, group in anchors:
            if not similar(mark, other):
                continue
            group["exact"] = group["exact"] and identical(anchor, path)
            group["members"].append(item)
            break
        else:
            group = dict(members=[item], exact=True)
            anchors.append((path, mark, group))
            groups.append(group)
    return dict(items=items, groups=[recommend(assets, g) for g in groups if len(g["members"]) > 1])


def check_removal(assets, req):
    # Recheck every selection and every retained original before changing a file.
    checked = {}
    for rel, key in (req.retain | req.remove).items():
        path, current = identify(assets, rel)
        if key != current:
            raise HTTPException(409, "文件已更改，请重新检查后再删除")
        checked[rel] = path
    saved = {checked[rel] for rel in req.retain}
    targets = {checked[rel] for rel in req.remove}
    if saved & targets:
        raise HTTPException(409, "同一文件不能既保留又删除")
    return [checked[rel] for rel in req.remove]
