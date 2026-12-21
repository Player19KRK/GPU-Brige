from pathlib import Path

import yaml
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BASE / ".env", env_file_encoding="utf-8", extra="ignore")
    server_host: str = "127.0.0.1"
    server_port: int = 8765
    api_token: str = ""
    comfyui_url: str = "http://127.0.0.1:8188"
    asset_root: Path = BASE / "data/assets"
    output_root: Path = BASE / "data/outputs"
    data_dir: Path = BASE / "data"
    comfyui_input_subdir: str = ""
    comfyui_input_dir: Path | None = None
    frontend_dist_dir: Path = Path("../frontend/dist")
    workflows_config: Path = Path("../config/h3.yaml")
    ffmpeg_bin: str = "ffmpeg"
    ffprobe_bin: str = "ffprobe"
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    job_timeout_sec: int = 7200

    def model_post_init(self, context):
        for key in ("asset_root", "output_root", "data_dir", "frontend_dist_dir", "workflows_config", "comfyui_input_dir"):
            path = getattr(self, key)
            if path is not None:
                setattr(self, key, (BASE / path).resolve())

    def workflows(self):
        return yaml.safe_load(self.workflows_config.read_text(encoding="utf-8"))
