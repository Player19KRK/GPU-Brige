import asyncio
import shutil

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from ..schemas import AssetFile, AssetFolder, AssetList, DeleteAssets, Folder, MediaFilter, Rename
from ..services.asset_service import name_ok
from ..services.media_utils import TYPES

router = APIRouter(prefix="/api/assets")


@router.get("", response_model=AssetList)
def listing(request: Request, path: str = "", type: MediaFilter = "all", q: str = ""):
    return request.app.state.assets.list(path, type, q)


@router.post("/upload", response_model=AssetFile)
async def upload(request: Request, file: UploadFile = File(), folder: str = Form("")):
    state = request.app.state
    result = await asyncio.to_thread(state.assets.upload, file, folder)
    state.watcher.changed(result["folder"])
    return result


@router.post("/folders", response_model=AssetFolder)
async def mkdir(req: Folder, request: Request):
    s = request.app.state
    parent = s.assets.path(req.parent_path, True)
    path = s.assets.path(s.assets.rel(parent / name_ok(req.name)))
    if not parent.is_dir():
        raise HTTPException(404, "找不到父目录")
    try:
        path.mkdir()
    except FileExistsError:
        raise HTTPException(409, "已存在同名项目")
    s.watcher.changed(s.assets.rel(parent))
    return s.assets.folder(path)


@router.patch("/rename")
async def rename(req: Rename, request: Request):
    s = request.app.state
    src = s.assets.path(req.path)
    dst = s.assets.path(s.assets.rel(src.with_name(name_ok(req.new_name))))
    if not src.exists():
        raise HTTPException(404, "找不到素材")
    if src.is_file() and dst.suffix.lower() not in TYPES:
        raise HTTPException(400, "不支持的媒体类型")
    if dst.exists() and dst != src:
        raise HTTPException(409, "已存在同名项目")
    s.assets.clear_cache(src)
    src.rename(dst)
    s.watcher.changed(s.assets.rel(dst.parent))
    return dict(old_path=s.assets.rel(src), new_path=s.assets.rel(dst), name=dst.name)


@router.delete("")
async def delete(req: DeleteAssets, request: Request):
    s = request.app.state
    paths = [s.assets.path(rel) for rel in req.paths]
    deleted, failed = [], []
    for path in paths:
        try:
            await asyncio.to_thread(s.assets.clear_cache, path)
            if path.is_dir():
                await asyncio.to_thread(shutil.rmtree, path)
            else:
                path.unlink()
        except OSError as exc:
            failed.append({"path": s.assets.rel(path), "error": str(exc)})
        else:
            deleted.append(s.assets.rel(path))
            s.watcher.changed(s.assets.rel(path.parent))
    return dict(deleted=deleted, failed=failed)


@router.get("/raw")
def raw(request: Request, path: str):
    target = request.app.state.assets.path(path)
    if not target.is_file():
        raise HTTPException(404, "找不到素材")
    if target.suffix.lower() not in TYPES:
        raise HTTPException(400, "不支持的媒体类型")
    return FileResponse(target, headers={"X-Content-Type-Options": "nosniff"})


@router.get("/thumb")
def thumb(request: Request, path: str):
    assets = request.app.state.assets
    return FileResponse(assets.thumb(assets.path(path)), media_type="image/jpeg")
