from typing import Literal

from pydantic import BaseModel, Field

Mode = Literal["t2v", "i2v", "flf2v", "v2v"]
MediaFilter = Literal["all", "image", "video", "audio"]
Status = Literal["queued", "running", "completed", "failed", "cancelled"]


class Prompt(BaseModel):
    prompt: str = Field(min_length=1)
    mode: Mode


class CreateJob(Prompt):
    negative_prompt: str = ""
    duration_sec: Literal[3, 4, 5, 6, 7, 8]
    aspect_ratio: Literal["16:9", "9:16", "1:1", "4:3"]
    quality: Literal["480p", "720p", "1080p"]
    count: Literal[1, 2, 4]
    reference_image_path: str | None = None
    start_frame_path: str | None = None
    end_frame_path: str | None = None
    reference_video_path: str | None = None
    workflow_id: str | None = None
    motion_strength: int = Field(default=5, ge=1, le=10)
    seed: int | None = Field(default=None, ge=-(2**63), le=2**63-1)
    source: Literal["web", "codex", "workbuddy", "api"] = "web"


class SystemStatus(BaseModel):
    status: Literal["idle", "rendering", "comfy_offline"]
    comfyui_connected: bool
    gpu_name: str | None
    vram_used_mb: int | None
    vram_total_mb: int | None
    queue_running: int
    queue_pending: int
    asset_root: str
    version: str


class WorkflowPreset(BaseModel):
    id: str
    name: str
    mode: Mode
    description: str
    fps: int
    supports_image_guides: bool = False
    is_default: bool


class Breadcrumb(BaseModel):
    name: str
    path: str


class AssetFolder(Breadcrumb):
    item_count: int
    modified_at: str


class AssetFile(Breadcrumb):
    id: str
    folder: str
    media_type: Literal["image", "video", "audio"]
    size_bytes: int
    width: int | None
    height: int | None
    duration_sec: float | None
    thumbnail_url: str
    file_url: str
    modified_at: str


class AssetList(BaseModel):
    current_path: str
    breadcrumbs: list[Breadcrumb]
    folders: list[AssetFolder]
    files: list[AssetFile]


class Folder(BaseModel):
    parent_path: str = ""
    name: str


class Rename(BaseModel):
    path: str
    new_name: str


class DeleteAssets(BaseModel):
    paths: list[str]


class Extract(BaseModel):
    output_index: int = Field(default=0, ge=0)
    target_folder: str = ""


class Output(BaseModel):
    index: int
    filename: str
    url: str
    download_url: str
    thumbnail_url: str
    width: int
    height: int
    duration_sec: float
    size_bytes: int
    seed: int


class VideoJob(CreateJob):
    id: str
    workflow_id: str
    width: int
    height: int
    fps: int
    frames: int
    seed: int
    status: Status
    progress: int
    stage_text: str
    current_batch: int
    error: str | None
    outputs: list[Output]
    created_at: str
    started_at: str | None
    completed_at: str | None
