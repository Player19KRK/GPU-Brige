from typing import Literal

from pydantic import BaseModel, Field

Mode = Literal["t2v", "i2v", "flf2v", "v2v"]
MediaFilter = Literal["all", "image", "video", "audio"]
Status = Literal["queued", "running", "completed", "failed", "cancelled"]


class Prompt(BaseModel):
    prompt: str = Field(min_length=1)
    mode: Mode


class EnhancePrompt(Prompt):
    h3_duration: int | None = Field(default=None, ge=4, le=15)
    references: int = Field(default=0, ge=0, le=9)
    first_frame: bool = False
    last_frame: bool = False


UpscaleModel = Literal["relayvsr", "seedvr2", "recavsr", "flashvsr"]


class UpscaleRequest(BaseModel):
    source_job_id: str = Field(min_length=1)
    output_index: int = Field(default=0, ge=0)
    upscale_model: UpscaleModel | None = None


class CreateJob(Prompt):
    upscale_model: UpscaleModel | None = None
    negative_prompt: str = ""
    duration_sec: int = Field(ge=3, le=15, strict=True)
    h3_motion: float | None = Field(default=None, strict=True, ge=-3.2, le=3.2)
    h3_cfg: float | None = Field(default=None, strict=True, ge=0.9, le=1.4)
    h3_ref_weight: float | None = Field(default=None, strict=True, ge=0.5, le=1.5)
    h3_camera: Literal["lock", "push", "pull", "left", "right", "up", "down"] | None = None
    h3_travel: int | None = Field(default=None, strict=True, ge=5, le=25)
    h3_hold: int | None = Field(default=None, strict=True, ge=0, le=40)
    h3_arrival: int | None = Field(default=None, strict=True, ge=60, le=100)
    h3_steps: int | None = Field(default=None, strict=True, ge=3, le=32)
    h3_lora_strength: float | None = Field(default=None, strict=True, ge=0.8, le=1.2)
    h3_sol_start: float | None = Field(default=None, strict=True, ge=0, le=0.75)
    ref_image_size: Literal["match", "max"] = "match"
    extra_reference_paths: list[str] = Field(default_factory=list, max_length=8)
    generation_profile: Literal["fast", "balanced", "quality"] = "balanced"
    direct_1080: bool = False
    sol_attention: bool = False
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


class GenerationProfile(BaseModel):
    label: str
    description: str


class WorkflowPreset(BaseModel):
    anyflow_720p: bool = False
    upscale_models: list[UpscaleModel] | None = None
    default_upscale: UpscaleModel | None = None
    generation_profiles: dict[str, GenerationProfile] | None = None
    id: str
    name: str
    mode: Mode
    description: str
    fps: int
    supports_image_guides: bool = False
    is_default: bool
    resolution_matrix: dict[str, dict[str, list[int]]] | None = None
    duration_limits: dict[str, int] | None = None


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
    native_url: str | None = None
    frames: int | None = None
    audio_duration_sec: float | None = None
    sample_width: int | None = None
    sample_height: int | None = None
    sample_frames: int | None = None
    sample_duration_sec: float | None = None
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
    source_job_id: str | None = None
    source_index: int | None = None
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
