import {
  AssetFile,
  AssetFolder,
  AssetListResponse,
  CreateJobRequest,
  MediaFilter,
  StudioConfig,
  SystemStatus,
  VideoJob,
  WorkflowPreset,
  WsEvent,
} from '../types/studio';
import { mockBackend } from './mockBackend';

export function loadStudioConfig(): StudioConfig {
  return { demoMode: sessionStorage.getItem('brige-demo') === 'true' };
}

export function saveStudioConfig(cfg: StudioConfig): void {
  sessionStorage.setItem('brige-demo', String(cfg.demoMode));
}

export class StudioApiClient {
  private config: StudioConfig;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private mockUnsub: (() => void) | null = null;

  constructor(config: StudioConfig) {
    this.config = config;
  }

  updateConfig(config: StudioConfig) {
    this.config = config;
  }

  getConfig(): StudioConfig {
    return this.config;
  }

  resolveMediaUrl(url: string): string {
    return url;
  }

  private headers(json = true): HeadersInit {
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${path}`, {
      ...init,
      headers: {
        ...this.headers(!(init?.body instanceof FormData)),
        ...(init?.headers ?? {}),
      },
    });
    if (res.status === 401) {
      window.dispatchEvent(new Event('brige-pair'));
      throw new Error('请先配对 GPU 主机');
    }
    if (!res.ok) {
      let detail = `请求失败 (${res.status})`;
      try {
        const err = await res.json();
        if (err?.detail) detail = typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
      } catch (err) {
        console.warn('无法解析错误响应', err);
      }
      throw new Error(detail);
    }
    return (await res.json()) as T;
  }

  async getSystemStatus(): Promise<SystemStatus> {
    if (this.config.demoMode) return mockBackend.getSystemStatus();
    return this.request<SystemStatus>('/api/system/status');
  }

  async getWorkflows(): Promise<WorkflowPreset[]> {
    if (this.config.demoMode) return mockBackend.getWorkflows();
    const res = await this.request<{ workflows: WorkflowPreset[] }>('/api/workflows');
    return res.workflows;
  }

  async listAssets(path = '', type: MediaFilter = 'all', q = ''): Promise<AssetListResponse> {
    if (this.config.demoMode) return mockBackend.listAssets(path, type, q);
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    if (type !== 'all') params.set('type', type);
    if (q.trim()) params.set('q', q.trim());
    return this.request<AssetListResponse>(`/api/assets?${params.toString()}`);
  }

  uploadAsset(
    file: File,
    folder = '',
    onProgress?: (pct: number) => void
  ): Promise<AssetFile> {
    if (this.config.demoMode) return mockBackend.uploadAsset(file, folder, onProgress);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/assets/upload`);
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && onProgress) {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as AssetFile);
          } catch {
            reject(new Error('无法解析上传返回结果'));
          }
        } else {
          reject(new Error(`上传失败 (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('网络错误：无法连接到大电脑'));
      const form = new FormData();
      form.append('file', file);
      form.append('folder', folder);
      xhr.send(form);
    });
  }

  async createFolder(parentPath: string, name: string): Promise<AssetFolder> {
    if (this.config.demoMode) return mockBackend.createFolder(parentPath, name);
    return this.request<AssetFolder>('/api/assets/folders', {
      method: 'POST',
      body: JSON.stringify({ parent_path: parentPath, name }),
    });
  }

  async renameAsset(path: string, newName: string): Promise<void> {
    if (this.config.demoMode) return mockBackend.renameAsset(path, newName);
    await this.request('/api/assets/rename', {
      method: 'PATCH',
      body: JSON.stringify({ path, new_name: newName }),
    });
  }

  async deleteAssets(paths: string[]): Promise<void> {
    if (this.config.demoMode) return mockBackend.deleteAssets(paths);
    await this.request('/api/assets', {
      method: 'DELETE',
      body: JSON.stringify({ paths }),
    });
  }

  async enhancePrompt(prompt: string, mode: string): Promise<string> {
    if (this.config.demoMode) return mockBackend.enhancePrompt(prompt, mode);
    const res = await this.request<{ enhanced_prompt: string }>('/api/prompt/enhance', {
      method: 'POST',
      body: JSON.stringify({ prompt, mode }),
    });
    return res.enhanced_prompt;
  }

  async listJobs(limit = 50): Promise<VideoJob[]> {
    if (this.config.demoMode) return mockBackend.listJobs();
    const res = await this.request<{ jobs: VideoJob[]; total: number }>(`/api/jobs?limit=${limit}`);
    return res.jobs;
  }

  async createJob(req: CreateJobRequest): Promise<VideoJob> {
    if (this.config.demoMode) return mockBackend.createJob(req);
    return this.request<VideoJob>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ ...req, source: req.source ?? 'web' }),
    });
  }

  async retryJob(job: VideoJob): Promise<VideoJob> {
    if (this.config.demoMode) return mockBackend.createJob(job);
    return this.request<VideoJob>('/api/jobs/' + encodeURIComponent(job.id) + '/retry', { method: 'POST' });
  }

  async cancelJob(jobId: string): Promise<void> {
    if (this.config.demoMode) return mockBackend.cancelJob(jobId);
    await this.request(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  }

  async deleteJob(jobId: string): Promise<void> {
    if (this.config.demoMode) return mockBackend.deleteJob(jobId);
    await this.request(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
  }

  async extractLastFrame(jobId: string, outputIndex = 0, targetFolder = ''): Promise<AssetFile> {
    if (this.config.demoMode) return mockBackend.extractLastFrame(jobId, outputIndex, targetFolder);
    return this.request<AssetFile>(`/api/jobs/${encodeURIComponent(jobId)}/extract-last-frame`, {
      method: 'POST',
      body: JSON.stringify({ output_index: outputIndex, target_folder: targetFolder }),
    });
  }

  connectEvents(onEvent: (event: WsEvent) => void, onOnlineChange?: (online: boolean) => void) {
    this.disconnectEvents();

    if (this.config.demoMode) {
      onOnlineChange?.(true);
      this.mockUnsub = mockBackend.subscribe(onEvent);
      return;
    }

    const openSocket = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = proto + '//' + window.location.host + '/ws/events';
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => onOnlineChange?.(true);
      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as WsEvent;
          onEvent(parsed);
        } catch (err) {
          console.warn('无法解析进度消息', err);
        }
      };
      ws.onclose = () => {
        onOnlineChange?.(false);
        this.reconnectTimer = window.setTimeout(openSocket, 3000);
      };
      ws.onerror = () => {
        ws.close();
      };
    };

    openSocket();
  }

  disconnectEvents() {
    if (this.mockUnsub) {
      this.mockUnsub();
      this.mockUnsub = null;
    }
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
