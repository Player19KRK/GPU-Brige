"""Render the browser's crop and layout against original assets on this machine."""
import json
from io import BytesIO
from uuid import uuid4

from fastapi import HTTPException
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from .asset_service import name_ok, stamp
from .media_utils import TYPES


class Crop(BaseModel):
    x: float = Field(ge=0, lt=1)
    y: float = Field(ge=0, lt=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class Frame(BaseModel):
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    w: int = Field(gt=0)
    h: int = Field(gt=0)


class Tile(BaseModel):
    path: str | None = None
    name: str
    key: str
    crop: Crop
    frame: Frame


class Sheet(BaseModel):
    reference: bool = False
    folder: str
    width: int = Field(gt=0, le=3000)
    height: int = Field(gt=0, le=3000)
    tiles: list[Tile] = Field(min_length=2, max_length=9)


def draw(canvas, path, tile):
    c, f = tile.crop, tile.frame
    if (c.x + c.w > 1.000001 or c.y + c.h > 1.000001 or
            f.x + f.w > canvas.width or f.y + f.h > canvas.height):
        raise HTTPException(400, "拼图范围超出画布")
    with Image.open(path) as src:
        ImageOps.exif_transpose(src, in_place=True)
        w, h = src.size
        box = (c.x*w, c.y*h, min(w, (c.x+c.w)*w), min(h, (c.y+c.h)*h))
        scale = min(f.w/(w*c.w), f.h/(h*c.h))
        size = max(1, round(w*c.w*scale)), max(1, round(h*c.h*scale))
        alpha = src.has_transparency_data
        img = src.convert("RGBA" if alpha else "RGB").resize(size, Image.Resampling.LANCZOS, box=box)
        pos = f.x+(f.w-size[0])//2, f.y+(f.h-size[1])//2
        canvas.paste(img, pos, img if alpha else None)


def save_sheet(assets, plan):
    folder = assets.path(plan.folder, True)
    scale = min(1, 1920/plan.width, 1080/plan.height)
    if scale < 1:
        plan.width, plan.height = round(plan.width*scale), round(plan.height*scale)
        for tile in plan.tiles:
            f = tile.frame
            right, bottom = round((f.x+f.w)*scale), round((f.y+f.h)*scale)
            f.x, f.y = round(f.x*scale), round(f.y*scale)
            f.w, f.h = right-f.x, bottom-f.y
            if not f.w or not f.h:
                raise HTTPException(400, "拼图区域过小")
    keys = []
    paths = []
    for tile in plan.tiles:
        if plan.reference:
            if not tile.path:
                raise HTTPException(400, "缺少参考图路径")
            path = assets.path(tile.path)
        else:
            path = assets.path(assets.rel(folder / name_ok(tile.name)))
        if not path.is_file() or TYPES.get(path.suffix.lower()) != "image":
            raise HTTPException(404, "找不到原图，请刷新后重试")
        key = f"{path.name}|{path.stat().st_size}|{stamp(path)}"
        if key != tile.key:
            raise HTTPException(409, "原图已更改，请重新预览")
        keys.append(key)
        paths.append(path)

    # Keep the same APP15 record as older browser-generated groups.
    meta = b"H3S1:" + json.dumps(keys, ensure_ascii=False, separators=(",", ":")).encode()
    if len(meta) > 16380:
        raise HTTPException(400, "请缩短文件名或减少张数")
    canvas = Image.new("RGB", (plan.width, plan.height), "white")
    for path, tile in zip(paths, plan.tiles):
        draw(canvas, path, tile)
    jpeg = BytesIO()
    canvas.save(jpeg, "JPEG", quality=96, subsampling=0)

    if plan.reference:
        return assets.save("H3-参考拼图", f"H3-ref-{uuid4().hex}.jpg",
                           lambda temp: temp.write_bytes(jpeg.getbuffer()))

    def write(temp):
        with temp.open("xb") as out:
            out.write(b"\xff\xd8\xff\xef" + (len(meta)+2).to_bytes(2, "big") + meta)
            out.write(jpeg.getbuffer()[2:])

    name = f"H3合并-{paths[0].stem[:32]}-{uuid4().hex[:12]}.jpg"
    return assets.save(plan.folder, name, write)
