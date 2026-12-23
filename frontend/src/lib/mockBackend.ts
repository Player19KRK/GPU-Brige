import {
  AssetFile,
  AssetFolder,
  AssetListResponse,
  CreateJobRequest,
  MediaFilter,
  SystemStatus,
  VideoJob,
  WorkflowPreset,
  WsEvent,
} from '../types/studio';
import { detectMediaType, getResolutionPreview } from './format';

type Listener = (event: WsEvent) => void;

function makeSvgDataUrl(title: string, subtitle: string, bg1: string, bg2: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="400" fill="url(#g)"/>
    <circle cx="510" cy="95" r="85" fill="rgba(255,255,255,0.14)"/>
    <circle cx="135" cy="315" r="110" fill="rgba(255,255,255,0.10)"/>
    <text x="40" y="210" fill="#ffffff" font-family="sans-serif" font-size="28" font-weight="600">${title}</text>
    <text x="40" y="248" fill="rgba(255,255,255,0.82)" font-family="sans-serif" font-size="16">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * 浏览器端演示引擎：无需启动后端即可完整体验拖拽上传、目录管理、队列进度、Remix 与截尾帧。
 * 接入真实 FastAPI 后端后，在设置弹窗关闭「演示模式」即可无缝切换。
 */
export class MockStudioBackend {
  private listeners = new Set<Listener>();
  private folders: AssetFolder[] = [
    {
      name: '产品图',
      path: '产品图',
      item_count: 2,
      modified_at: new Date(Date.now() - 3600_000 * 2).toISOString(),
    },
    {
      name: '参考运镜',
      path: '参考运镜',
      item_count: 0,
      modified_at: new Date(Date.now() - 3600_000 * 6).toISOString(),
    },
  ];

  private files: AssetFile[] = [
    {
      id: '产品图/ceramic_vase.png',
      name: 'ceramic_vase.png',
      path: '产品图/ceramic_vase.png',
      folder: '产品图',
      media_type: 'image',
      size_bytes: 1_240_500,
      width: 1280,
      height: 720,
      duration_sec: null,
      thumbnail_url: makeSvgDataUrl('Ceramic Vase', 'Studio Rim Light · 1280×720', '#18181b', '#52525b'),
      file_url: makeSvgDataUrl('Ceramic Vase', 'Studio Rim Light · 1280×720', '#18181b', '#52525b'),
      modified_at: new Date(Date.now() - 1800_000).toISOString(),
    },
    {
      id: '产品图/perfume_stone.png',
      name: 'perfume_stone.png',
      path: '产品图/perfume_stone.png',
      folder: '产品图',
      media_type: 'image',
      size_bytes: 980_300,
      width: 720,
      height: 1280,
      duration_sec: null,
      thumbnail_url: makeSvgDataUrl('Perfume on Stone', 'Portrait 9:16 · 720×1280', '#334155', '#0f172a'),
      file_url: makeSvgDataUrl('Perfume on Stone', 'Portrait 9:16 · 720×1280', '#334155', '#0f172a'),
      modified_at: new Date(Date.now() - 3200_000).toISOString(),
    },
    {
      id: 'sandstone.png',
      name: 'sandstone.png',
      path: 'sandstone.png',
      folder: '',
      media_type: 'image',
      size_bytes: 845_120,
      width: 1024,
      height: 1024,
      duration_sec: null,
      thumbnail_url: makeSvgDataUrl('Sandstone', 'Macro Minimalist · 1024×1024', '#57534e', '#292524'),
      file_url: makeSvgDataUrl('Sandstone', 'Macro Minimalist · 1024×1024', '#57534e', '#292524'),
      modified_at: new Date(Date.now() - 900_000).toISOString(),
    },
  ];

  private workflows: WorkflowPreset[] = [
    {
      id: 'i2v_default',
      name: 'Wan2.2 图生视频（主力推荐）',
      mode: 'i2v',
      description: '单张首帧图生成自然流畅运镜',
      fps: 16,
      is_default: true,
    },
    {
      id: 't2v_default',
      name: 'Wan2.2 文生视频（通用）',
      mode: 't2v',
      description: '纯文字描述直接生成电影感短视频',
      fps: 16,
      is_default: true,
    },
    {
      id: 'flf2v_default',
      name: '首尾帧平滑过渡',
      mode: 'flf2v',
      description: '指定首尾两帧自动补全中间转场动画',
      fps: 16,
      is_default: true,
    },
    {
      id: 'v2v_default',
      name: '视频风格重绘（V2V）',
      mode: 'v2v',
      description: '保持原运镜，替换画面光影与材质',
      fps: 16,
      is_default: true,
    },
  ];

  private jobs: VideoJob[] = [
    {
      id: 'job_demo_codex_01',
      mode: 'i2v',
      workflow_id: 'i2v_default',
      prompt: '暖光缓慢扫过桌面，镜头从远景推至特写。',
      negative_prompt: '',
      duration_sec: 5,
      aspect_ratio: '16:9',
      quality: '720p',
      width: 1280,
      height: 720,
      fps: 16,
      frames: 81,
      count: 1,
      motion_strength: 5,
      seed: 80429131,
      start_frame_path: '产品图/ceramic_vase.png',
      end_frame_path: null,
      reference_video_path: null,
      source: 'codex',
      status: 'completed',
      progress: 100,
      stage_text: '生成完成',
      current_batch: 1,
      error: null,
      outputs: [
        {
          index: 0,
          filename: 'job_demo_codex_01_0.mp4',
          url: '',
          download_url: '',
          thumbnail_url: makeSvgDataUrl('Codex 演示成片', '1280×720 · 5s · 由 Codex MCP 触发', '#0f172a', '#3f3f46'),
          width: 1280,
          height: 720,
          duration_sec: 5,
          size_bytes: 4_120_000,
          seed: 80429131,
        },
      ],
      created_at: new Date(Date.now() - 1200_000).toISOString(),
      started_at: new Date(Date.now() - 1180_000).toISOString(),
      completed_at: new Date(Date.now() - 1120_000).toISOString(),
    },
  ];

  private timers = new Map<string, number>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener({ type: 'system_status', data: this.getSystemStatusSync() });
    return () => this.listeners.delete(listener);
  }

  private emit(event: WsEvent) {
    this.listeners.forEach((fn) => fn(event));
  }

  private getSystemStatusSync(): SystemStatus {
    const running = this.jobs.filter((j) => j.status === 'running').length;
    const pending = this.jobs.filter((j) => j.status === 'queued').length;
    return {
      status: running > 0 ? 'rendering' : 'idle',
      comfyui_connected: true,
      gpu_name: 'RTX 4090 D (演示模式)',
      vram_used_mb: running > 0 ? 18420 : 3240,
      vram_total_mb: 24576,
      queue_running: running,
      queue_pending: pending,
      asset_root: 'demo/assets',
      version: '1.0.0-demo',
    };
  }

  async getSystemStatus(): Promise<SystemStatus> {
    return this.getSystemStatusSync();
  }

  async getWorkflows(): Promise<WorkflowPreset[]> {
    return this.workflows;
  }

  async listAssets(path = '', type: MediaFilter = 'all', q = ''): Promise<AssetListResponse> {
    const cleanPath = path.replace(/^\/+|\/+$/g, '');
    const parts = cleanPath ? cleanPath.split('/') : [];
    const breadcrumbs = [{ name: '素材库', path: '' }];
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      breadcrumbs.push({ name: part, path: acc });
    }

    const query = q.trim().toLowerCase();
    const folders = this.folders
      .filter((f) => {
        const parent = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
        if (parent !== cleanPath) return false;
        if (query && !f.name.toLowerCase().includes(query)) return false;
        return true;
      })
      .map((f) => ({
        ...f,
        item_count: this.files.filter((file) => file.folder === f.path).length,
      }));

    const files = this.files.filter((file) => {
      if (!query && file.folder !== cleanPath) return false;
      if (query && cleanPath && !file.path.startsWith(`${cleanPath}/`)) return false;
      if (type !== 'all' && file.media_type !== type) return false;
      if (query && !file.name.toLowerCase().includes(query)) return false;
      return true;
    });

    return { current_path: cleanPath, breadcrumbs, folders, files };
  }

  async uploadAsset(
    file: File,
    folder = '',
    onProgress?: (pct: number) => void
  ): Promise<AssetFile> {
    const cleanFolder = folder.replace(/^\/+|\/+$/g, '');
    onProgress?.(35);
    await new Promise((r) => setTimeout(r, 180));
    onProgress?.(85);
    const objectUrl = URL.createObjectURL(file);
    const mediaType = detectMediaType(file.name, file.type) ?? 'image';
    const relPath = cleanFolder ? `${cleanFolder}/${file.name}` : file.name;
    const uniquePath = this.files.some((f) => f.path === relPath)
      ? relPath.replace(/(\.[^.]+)?$/, `_${Date.now().toString().slice(-4)}$1`)
      : relPath;
    const finalName = uniquePath.includes('/')
      ? uniquePath.slice(uniquePath.lastIndexOf('/') + 1)
      : uniquePath;

    const created: AssetFile = {
      id: uniquePath,
      name: finalName,
      path: uniquePath,
      folder: cleanFolder,
      media_type: mediaType,
      size_bytes: file.size,
      width: mediaType === 'image' ? 1280 : null,
      height: mediaType === 'image' ? 720 : null,
      duration_sec: mediaType === 'video' ? 5 : null,
      thumbnail_url: objectUrl,
      file_url: objectUrl,
      modified_at: new Date().toISOString(),
    };
    this.files = [created, ...this.files];
    onProgress?.(100);
    this.emit({ type: 'assets_changed', data: { folder: cleanFolder } });
    return created;
  }

  async createFolder(parentPath: string, name: string): Promise<AssetFolder> {
    const cleanParent = parentPath.replace(/^\/+|\/+$/g, '');
    const cleanName = name.trim();
    const fullPath = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;
    if (this.folders.some((f) => f.path === fullPath)) {
      throw new Error('同名文件夹已存在');
    }
    const created: AssetFolder = {
      name: cleanName,
      path: fullPath,
      item_count: 0,
      modified_at: new Date().toISOString(),
    };
    this.folders = [created, ...this.folders];
    this.emit({ type: 'assets_changed', data: { folder: cleanParent } });
    return created;
  }

  async renameAsset(path: string, newName: string): Promise<void> {
    const cleanNew = newName.trim();
    if (!cleanNew) throw new Error('文件名不能为空');
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const nextPath = dir ? `${dir}/${cleanNew}` : cleanNew;

    this.files = this.files.map((f) =>
      f.path === path ? { ...f, id: nextPath, path: nextPath, name: cleanNew } : f
    );
    this.folders = this.folders.map((folder) =>
      folder.path === path ? { ...folder, path: nextPath, name: cleanNew } : folder
    );
    this.emit({ type: 'assets_changed', data: { folder: dir } });
  }

  async deleteAssets(paths: string[]): Promise<void> {
    const set = new Set(paths);
    this.files = this.files.filter(
      (f) => !set.has(f.path) && !paths.some((p) => f.path.startsWith(`${p}/`))
    );
    this.folders = this.folders.filter(
      (folder) => !set.has(folder.path) && !paths.some((p) => folder.path.startsWith(`${p}/`))
    );
    this.emit({ type: 'assets_changed', data: { folder: '' } });
  }

  async enhancePrompt(prompt: string, mode: string): Promise<string> {
    await new Promise((r) => setTimeout(r, 420));
    const trimmed = prompt.trim() || '极简摄影棚产品展示';
    const suffixMap: Record<string, string> = {
      t2v: '，电影级自然光影，缓慢丝滑轨道推镜，浅景深质感，画面干净通透，4K 商业广告级构图。',
      i2v: '，保持主体结构与材质高度一致，镜头以极慢速度环绕推进，柔光在边缘自然流动，微距电影质感。',
      flf2v: '，首尾画面平滑衔接过渡，中间运镜舒缓连贯，光影渐变自然无闪烁，高级商业视觉表现。',
      v2v: '，保留原有主体动作与镜头节奏，统一升级为高级银白冷调棚拍光影与细腻表面反光。',
    };
    return `${trimmed}${suffixMap[mode] ?? suffixMap.i2v}`;
  }

  async listJobs(): Promise<VideoJob[]> {
    return [...this.jobs];
  }

  async createJob(req: CreateJobRequest): Promise<VideoJob> {
    const { width, height, frames } = getResolutionPreview(
      req.quality,
      req.aspect_ratio,
      req.duration_sec
    );
    const id = `job_${Date.now().toString().slice(-6)}`;
    const seed = req.seed ?? Math.floor(Math.random() * 900_000_000) + 100_000;
    const job: VideoJob = {
      id,
      mode: req.mode,
      workflow_id: req.workflow_id || `${req.mode}_default`,
      prompt: req.prompt,
      negative_prompt: req.negative_prompt ?? '',
      duration_sec: req.duration_sec,
      aspect_ratio: req.aspect_ratio,
      quality: req.quality,
      width,
      height,
      fps: 16,
      frames,
      count: req.count,
      h3_camera: req.h3_camera, h3_travel: req.h3_travel, h3_hold: req.h3_hold, h3_arrival: req.h3_arrival,
      h3_cfg: req.h3_cfg, h3_ref_weight: req.h3_ref_weight,
      h3_motion: req.h3_motion,
      h3_steps: req.h3_steps, h3_sol_start: req.h3_sol_start, h3_lora_strength: req.h3_lora_strength,
      motion_strength: req.motion_strength ?? 5,
      seed,
      reference_image_path: req.reference_image_path ?? null,
      start_frame_path: req.start_frame_path ?? null,
      end_frame_path: req.end_frame_path ?? null,
      reference_video_path: req.reference_video_path ?? null,
      source: req.source ?? 'web',
      status: 'running',
      progress: 4,
      stage_text: '已下发至大电脑 ComfyUI，正在加载模型...',
      current_batch: 1,
      error: null,
      outputs: [],
      created_at: new Date().toISOString(),
      started_at: new Date().toISOString(),
      completed_at: null,
    };

    this.jobs = [job, ...this.jobs];
    this.emit({ type: 'job_created', data: job });
    this.emit({ type: 'system_status', data: this.getSystemStatusSync() });

    let progress = 4;
    const timer = window.setInterval(() => {
      const target = this.jobs.find((j) => j.id === id);
      if (!target || target.status !== 'running') {
        window.clearInterval(timer);
        this.timers.delete(id);
        return;
      }
      progress = Math.min(100, progress + Math.floor(Math.random() * 14) + 8);
      const batch = Math.min(target.count, Math.ceil((progress / 100) * target.count));
      let stage = `正在渲染视频帧 (${Math.min(25, Math.ceil(progress / 4))}/25 步) · 第 ${batch}/${target.count} 条`;
      if (progress >= 90 && progress < 100) {
        stage = '正在编码合成 MP4 并生成缩略图...';
      }

      if (progress >= 100) {
        window.clearInterval(timer);
        this.timers.delete(id);
        const startAsset = this.files.find((f) => f.path === target.start_frame_path);
        const outputs = Array.from({ length: target.count }).map((_, idx) => ({
          index: idx,
          filename: `${id}_${idx}.mp4`,
          url: '',
          download_url: '',
          thumbnail_url:
            startAsset?.thumbnail_url ||
            makeSvgDataUrl(
              `演示成品 #${idx + 1}`,
              `${width}×${height} · ${target.duration_sec}s · Seed ${seed + idx}`,
              '#18181b',
              '#3f3f46'
            ),
          width,
          height,
          duration_sec: target.duration_sec,
          size_bytes: 3_650_000 + idx * 420_000,
          seed: seed + idx,
        }));
        const completed: VideoJob = {
          ...target,
          status: 'completed',
          progress: 100,
          stage_text: '生成完成',
          current_batch: target.count,
          outputs,
          completed_at: new Date().toISOString(),
        };
        this.jobs = this.jobs.map((j) => (j.id === id ? completed : j));
        this.emit({ type: 'job_completed', data: completed });
        this.emit({ type: 'system_status', data: this.getSystemStatusSync() });
      } else {
        target.progress = progress;
        target.stage_text = stage;
        target.current_batch = batch;
        this.emit({
          type: 'job_progress',
          data: {
            job_id: id,
            status: 'running',
            progress,
            stage_text: stage,
            current_batch: batch,
            total_batch: target.count,
          },
        });
      }
    }, 550);

    this.timers.set(id, timer);
    return job;
  }

  async cancelJob(jobId: string): Promise<void> {
    const timer = this.timers.get(jobId);
    if (timer) {
      window.clearInterval(timer);
      this.timers.delete(jobId);
    }
    this.jobs = this.jobs.map((j) =>
      j.id === jobId ? { ...j, status: 'cancelled', stage_text: '已取消' } : j
    );
    this.emit({ type: 'job_cancelled', data: { job_id: jobId } });
    this.emit({ type: 'system_status', data: this.getSystemStatusSync() });
  }

  async deleteJob(jobId: string): Promise<void> {
    await this.cancelJob(jobId);
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
  }

  async extractLastFrame(jobId: string, outputIndex = 0, targetFolder = ''): Promise<AssetFile> {
    const job = this.jobs.find((j) => j.id === jobId);
    const out = job?.outputs[outputIndex];
    const cleanFolder = targetFolder.replace(/^\/+|\/+$/g, '');
    const name = `tail_${jobId}_${outputIndex}.png`;
    const existing = this.files.find(f => f.name === name);
    if (existing) return existing;
    const path = cleanFolder ? `${cleanFolder}/${name}` : name;
    const thumb =
      out?.thumbnail_url ||
      makeSvgDataUrl('已截取尾帧', `${jobId} · 可直接作为下一镜头首帧`, '#27272a', '#52525b');
    const created: AssetFile = {
      id: path,
      name,
      path,
      folder: cleanFolder,
      media_type: 'image',
      size_bytes: 620_400,
      width: job?.width ?? 1280,
      height: job?.height ?? 720,
      duration_sec: null,
      thumbnail_url: thumb,
      file_url: thumb,
      modified_at: new Date().toISOString(),
    };
    this.files = [created, ...this.files];
    this.emit({ type: 'assets_changed', data: { folder: cleanFolder } });
    return created;
  }
}

export const mockBackend = new MockStudioBackend();
