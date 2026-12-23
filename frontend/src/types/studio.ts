export type GenerationMode = 't2v' | 'i2v' | 'flf2v' | 'v2v';
export type MediaType = 'image' | 'video' | 'audio';
export type MediaFilter = 'all' | MediaType;
export type DurationSec = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3';
export type GenerationProfile = 'fast' | 'balanced' | 'quality';
export type Upscaler = 'relayvsr' | 'seedvr2' | 'recavsr' | 'flashvsr';
export type QualityTier = '480p' | '720p' | '1080p';
export type BatchCount = 1 | 2 | 4;
export type JobSource = 'web' | 'codex' | 'workbuddy' | 'api';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SystemStatus {
  status: 'idle' | 'rendering' | 'comfy_offline';
  comfyui_connected: boolean;
  gpu_name: string | null;
  vram_used_mb: number | null;
  vram_total_mb: number | null;
  queue_running: number;
  queue_pending: number;
  asset_root: string;
  version: string;
}

export interface WorkflowPreset {
  upscale_models?: Upscaler[];
  default_upscale?: Upscaler;
  id: string;
  name: string;
  mode: GenerationMode;
  description: string;
  fps: number;
  supports_image_guides?: boolean;
  duration_limits?: Record<QualityTier, DurationSec>;
  anyflow_720p?: boolean;
  generation_profiles?: Record<GenerationProfile, { label: string; description: string }>;
  resolution_matrix?: Record<QualityTier, Record<AspectRatio, [number, number]>>;
  is_default: boolean;
}

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface AssetFolder {
  name: string;
  path: string;
  item_count: number;
  modified_at: string;
}

export interface AssetFile {
  id: string;
  name: string;
  path: string;
  folder: string;
  media_type: MediaType;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  thumbnail_url: string;
  file_url: string;
  modified_at: string;
}

export interface AssetListResponse {
  current_path: string;
  breadcrumbs: BreadcrumbItem[];
  folders: AssetFolder[];
  files: AssetFile[];
}

export interface JobOutput {
  native_url?: string;
  frames?: number;
  audio_duration_sec?: number;
  sample_width?: number;
  sample_height?: number;
  sample_frames?: number;
  sample_duration_sec?: number;
  index: number;
  filename: string;
  url: string;
  download_url: string;
  thumbnail_url: string;
  width: number;
  height: number;
  duration_sec: number;
  size_bytes: number;
  seed: number;
}

export type H3Camera = 'lock' | 'push' | 'pull' | 'left' | 'right' | 'up' | 'down';
export interface H3Tuning {
  h3_cfg?: number | null;
  h3_ref_weight?: number | null;
  h3_camera?: H3Camera | null;
  h3_travel?: number | null;
  h3_hold?: number | null;
  h3_arrival?: number | null;
  h3_steps?: number | null;
  h3_motion?: number | null;
  h3_lora_strength?: number | null;
  h3_sol_start?: number | null;
}

export function usesAnyFlow(preset: WorkflowPreset | undefined, quality: QualityTier) {
  return !!preset?.anyflow_720p && (quality === '720p' || (quality === '1080p' && !!preset.upscale_models?.length));
}

export interface VideoJob extends H3Tuning {
  source_job_id?: string | null;
  id: string;
  mode: GenerationMode;
  workflow_id: string;
  prompt: string;
  negative_prompt: string;
  duration_sec: DurationSec;
  aspect_ratio: AspectRatio;
  quality: QualityTier;
  width: number;
  height: number;
  fps: number;
  frames: number;
  count: BatchCount;
  motion_strength: number;
  seed: number;
  reference_image_path?: string | null;
  ref_image_size?: 'match' | 'max';
  extra_reference_paths?: string[];
  generation_profile?: GenerationProfile;
  upscale_model?: Upscaler | null;
  direct_1080?: boolean;
  sol_attention?: boolean;
  start_frame_path: string | null;
  end_frame_path: string | null;
  reference_video_path: string | null;
  source: JobSource;
  status: JobStatus;
  progress: number;
  stage_text: string;
  current_batch: number;
  error: string | null;
  outputs: JobOutput[];
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface CreateJobRequest extends H3Tuning {
  mode: GenerationMode;
  prompt: string;
  negative_prompt?: string;
  duration_sec: DurationSec;
  aspect_ratio: AspectRatio;
  quality: QualityTier;
  count: BatchCount;
  reference_image_path?: string | null;
  ref_image_size?: 'match' | 'max';
  extra_reference_paths?: string[];
  generation_profile?: GenerationProfile;
  upscale_model?: Upscaler | null;
  direct_1080?: boolean;
  sol_attention?: boolean;
  start_frame_path?: string | null;
  end_frame_path?: string | null;
  reference_video_path?: string | null;
  workflow_id?: string | null;
  motion_strength?: number;
  seed?: number | null;
  source?: JobSource;
}

export interface SlotMedia {
  localFile?: File;
  path: string;
  name: string;
  previewUrl: string;
  mediaType: MediaType;
  uploading?: boolean;
  progress?: number;
}

export interface StudioConfig {
  demoMode: boolean;
}

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'error';
  message: string;
}

export type WsEvent =
  | { type: 'system_status'; data: SystemStatus }
  | { type: 'job_created'; data: VideoJob }
  | { type: 'job_started'; data: { job_id: string; started_at: string } }
  | {
      type: 'job_progress';
      data: {
        job_id: string;
        status: JobStatus;
        progress: number;
        stage_text: string;
        current_batch: number;
        total_batch: number;
      };
    }
  | { type: 'job_completed'; data: VideoJob }
  | { type: 'job_failed'; data: { job_id: string; error: string } }
  | { type: 'job_cancelled'; data: { job_id: string } }
  | { type: 'assets_changed'; data: { folder: string } };
