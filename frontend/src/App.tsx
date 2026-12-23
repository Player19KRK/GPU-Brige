import { usesAnyFlow } from './types/studio';
import { approximateTime, estimateSeconds, estimateTime } from './lib/generationTime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AspectRatio,
  AssetFile,
  AssetListResponse,
  BatchCount,
  DurationSec,
  GenerationMode,
  GenerationProfile,
  H3Tuning,
  MediaFilter,
  QualityTier,
  SlotMedia,
  StudioConfig,
  SystemStatus,
  ToastMessage,
  VideoJob,
  Upscaler,
  WorkflowPreset,
  WsEvent,
} from './types/studio';
import { loadStudioConfig, saveStudioConfig, StudioApiClient } from './lib/api';
import { TopBar } from './components/TopBar';
import { AssetSidebar } from './components/AssetSidebar';
import { captureFrame } from './components/FrameCapture';
import { GalleryCanvas } from './components/GalleryCanvas';
import { DuplicateReview } from './components/DuplicateReview';
import { useReferencePlan } from './lib/useReferencePlan';
import { MAX_REFERENCES } from './components/ReferenceStack';
import { PromptConsole } from './components/PromptConsole';
import { SettingsModal } from './components/SettingsModal';
import { PreviewModal, PreviewTarget } from './components/PreviewModal';
import { ToastContainer } from './components/ToastContainer';

const EMPTY_ASSETS: AssetListResponse = {
  current_path: '',
  breadcrumbs: [{ name: '素材库', path: '' }],
  folders: [],
  files: [],
};

export default function App() {
  const [config, setConfig] = useState<StudioConfig>(() => loadStudioConfig());
  const api = useMemo(() => new StudioApiClient(config), []);

  // UI 全局状态
  const [darkMode, setDarkMode] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 640);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // 远端系统与数据状态
  const [serverOnline, setServerOnline] = useState(true);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowPreset[]>([]);
  const [jobs, setJobs] = useState<VideoJob[]>([]);

  // 素材管理器状态
  const [currentFolder, setCurrentFolder] = useState('');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [assetData, setAssetData] = useState<AssetListResponse>(EMPTY_ASSETS);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);

  // 控制台生成参数状态
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [duration, setDuration] = useState<DurationSec>(5);
  const [tuning, setTuning] = useState<H3Tuning>({});
  const [refSize, setRefSize] = useState<'match' | 'max'>('match');
  const [profile, setProfile] = useState<GenerationProfile>('balanced');
  const [references, setReferences] = useState<SlotMedia[]>([]);
  const referenceSlot = references[0];
  const plan = useReferencePlan(references, api, config.demoMode);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [upscaler, setUpscaler] = useState<Upscaler>();
  const [quality, setQuality] = useState<QualityTier>('480p');
  const [count, setCount] = useState<BatchCount>(1);
  const [motionStrength, setMotionStrength] = useState(5);
  const [seedText, setSeedText] = useState('');
  const [preferredWorkflow, setWorkflowId] = useState('');
  const [startSlot, setStartSlot] = useState<SlotMedia | null>(null);
  const [endSlot, setEndSlot] = useState<SlotMedia | null>(null);
  const [refVideoSlot, setRefVideoSlot] = useState<SlotMedia | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [enhancing, setEnhancing] = useState(false);

  const folderRef = useRef(currentFolder);
  const filterRef = useRef(mediaFilter);
  const searchRef = useRef(searchQuery);
  folderRef.current = currentFolder;
  filterRef.current = mediaFilter;
  searchRef.current = searchQuery;

  const pushToast = useCallback((message: string, type: ToastMessage['type'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    const pair = () => setSettingsOpen(true);
    window.addEventListener('brige-pair', pair);
    return () => window.removeEventListener('brige-pair', pair);
  }, []);

  // 明暗主题同步
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const fetchAssets = useCallback(
    async (
      folder = folderRef.current,
      filter = filterRef.current,
      q = searchRef.current
    ) => {
      setAssetsLoading(true);
      try {
        const res = await api.listAssets(folder, filter, q);
        setAssetData(res);
      } catch (err) {
        if (!config.demoMode && !(err instanceof Error && err.message === '请先配对 GPU 主机')) {
          pushToast(err instanceof Error ? err.message : '加载远端素材失败', 'error');
        }
      } finally {
        setAssetsLoading(false);
      }
    },
    [api, config.demoMode, pushToast]
  );

  const bootstrapData = useCallback(async () => {
    try {
      const [status, wf, jobList] = await Promise.all([
        api.getSystemStatus(),
        api.getWorkflows(),
        api.listJobs(),
      ]);
      setSystemStatus(status);
      setWorkflows(wf);
      setJobs(jobList);
      setServerOnline(true);
    } catch {
      setServerOnline(false);
    }
    await fetchAssets();
  }, [api, fetchAssets]);

  // 配置变更时重连 API & WebSocket
  useEffect(() => {
    api.updateConfig(config);
    bootstrapData();

    const handleWsEvent = (event: WsEvent) => {
      switch (event.type) {
        case 'system_status':
          setSystemStatus(event.data);
          break;
        case 'job_created':
          setJobs((prev) => [event.data, ...prev.filter((j) => j.id !== event.data.id)]);
          break;
        case 'job_started':
          setJobs(prev => prev.map(j => j.id === event.data.job_id
            ? { ...j, status: 'running', started_at: event.data.started_at, stage_text: '准备生成' } : j));
          break;
        case 'job_progress':
          setJobs((prev) =>
            prev.map((j) =>
              j.id === event.data.job_id
                ? {
                    ...j,
                    status: event.data.status,
                    progress: event.data.progress,
                    stage_text: event.data.stage_text,
                    current_batch: event.data.current_batch,
                  }
                : j
            )
          );
          break;
        case 'job_completed':
          setJobs((prev) => [event.data, ...prev.filter((j) => j.id !== event.data.id)]);
          pushToast('视频已生成完成！', 'success');
          break;
        case 'job_failed':
          setJobs((prev) =>
            prev.map((j) =>
              j.id === event.data.job_id
                ? { ...j, status: 'failed', error: event.data.error }
                : j
            )
          );
          pushToast(`生成失败：${event.data.error}`, 'error');
          void bootstrapData();
          break;
        case 'job_cancelled':
          void bootstrapData();
          setJobs((prev) =>
            prev.map((j) =>
              j.id === event.data.job_id ? { ...j, status: 'cancelled', stage_text: '已取消' } : j
            )
          );
          break;
        case 'assets_changed':
          fetchAssets();
          break;
      }
    };

    api.connectEvents(handleWsEvent, (online) => setServerOnline(online));
    return () => api.disconnectEvents();
  }, [api, config, bootstrapData, fetchAssets, pushToast]);

  // 目录 / 筛选 / 搜索变化重新加载素材
  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchAssets(currentFolder, mediaFilter, searchQuery);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [currentFolder, mediaFilter, searchQuery, fetchAssets]);

  // Drop-to-Use：直接把本机文件拖到生成槽位 -> 立即本地预览 + 后台静默上传到大电脑
  const handleDropFileToSlot = useCallback(
    async (file: File, slot: 'start' | 'end' | 'ref' | 'image') => {
      const localUrl = URL.createObjectURL(file);
      const isVideo = file.type.startsWith('video/');
      // 用本地预览地址追踪上传，完成顺序和中途移除都不改变图号。
      const updateImage: React.Dispatch<React.SetStateAction<SlotMedia | null>> = update => {
        setReferences(previous => {
          if (typeof update !== 'function') return update ? [...previous, update] : previous;
          return previous.flatMap(item => {
            if (item.previewUrl !== localUrl) return [item];
            const next = update(item);
            return next ? [next] : [];
          });
        });
      };
      const setSlot = slot === 'image' ? updateImage :
        slot === 'start' ? setStartSlot : slot === 'end' ? setEndSlot : setRefVideoSlot;

      setSlot({
        path: '',
        name: file.name,
        previewUrl: localUrl,
        mediaType: isVideo ? 'video' : 'image',
        uploading: true,
        progress: 0,
      });

      setUploadingCount((c) => c + 1);
      try {
        const uploaded = await api.uploadAsset(file, folderRef.current, (pct) => {
          setSlot(prev => prev?.previewUrl === localUrl ? { ...prev, progress: pct } : prev);
        });
        setSlot(prev => prev?.previewUrl === localUrl ? {
          localFile: slot === 'image' ? file : undefined,
          path: uploaded.path,
          name: uploaded.name,
          previewUrl: api.resolveMediaUrl(uploaded.thumbnail_url || uploaded.file_url),
          mediaType: uploaded.media_type,
          uploading: false,
          progress: 100,
        } : prev);
        if (slot !== 'image') pushToast(`「${uploaded.name}」已自动同步到大电脑`, 'success');
      } catch (err) {
        setSlot(prev => prev?.previewUrl === localUrl ? null : prev);
        pushToast(err instanceof Error ? err.message : '素材上传失败', 'error');
      } finally {
        URL.revokeObjectURL(localUrl);
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    },
    [api, pushToast]
  );

  const guidedPreset = workflows.find(w => w.mode === 'i2v' && w.supports_image_guides);
  const mode: GenerationMode = refVideoSlot ? 'v2v'
    : endSlot && !guidedPreset ? 'flf2v'
    : referenceSlot || startSlot || endSlot ? 'i2v' : 't2v';
  const workflowId = workflows.some(w => w.mode === mode && w.id === preferredWorkflow) ? preferredWorkflow : '';
  const guidedMode = mode === 'i2v' && !!guidedPreset && (!workflowId || workflowId === guidedPreset.id);

  const preset = workflows.find(w => w.mode === mode && (workflowId ? w.id === workflowId : w.is_default));
  const limits = preset?.duration_limits;
  const minDuration: DurationSec = limits ? 4 : 3;
  const maxDuration = limits?.[quality] ?? 8;
  useEffect(() => {
    if (!preset) return;
    if (duration > maxDuration) {
      setDuration(maxDuration);
      pushToast(quality + ' 当前最长 ' + maxDuration + ' 秒，已调整时长', 'info');
    }
    if (duration < minDuration) setDuration(minDuration);
  }, [duration, maxDuration, minDuration, preset, pushToast, quality]);
  const addReferences = useCallback((items: (File | SlotMedia)[]) => {
    if (!items.length) return pushToast('素材无效，请重新拖入', 'error');
    const images = items.filter(item => item instanceof File
      ? /\.(png|jpe?g|webp|bmp|gif)$/i.test(item.name) && (!item.type || item.type.startsWith('image/'))
      : item.mediaType === 'image');
    const seen=new Set(references.map(r=>r.path));
    const fresh=images.filter(item=>{
      if(item instanceof File)return true;
      if(seen.has(item.path))return false;
      seen.add(item.path);
      return true;
    });
    if(fresh.length!==images.length)pushToast('同一文件已在参考图中，已跳过重复添加','info');
    const room = MAX_REFERENCES - references.length;
    if (images.length !== items.length) pushToast('仅支持 PNG、JPG、WebP、BMP 和 GIF 图片', 'error');
    if (fresh.length > room) pushToast(`最多 ${MAX_REFERENCES} 张参考图，已跳过 ${fresh.length - room} 张`);
    for (const item of fresh.slice(0, room)) {
      if (item instanceof File) void handleDropFileToSlot(item, 'image');
      else setReferences(prev => [...prev, item]);
    }
  }, [references, handleDropFileToSlot, pushToast]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      setRefVideoSlot(null);
      if (guidedPreset && (mode === 't2v' || guidedMode)) {
        addReferences(files);
      } else {
        void handleDropFileToSlot(files[0], mode === 'flf2v' && startSlot && !endSlot ? 'end' : 'start');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, startSlot, endSlot, guidedPreset, guidedMode, addReferences, handleDropFileToSlot]);

  const handleUploadSidebarFiles = async (files: FileList | File[], targetFolder: string) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploadingCount((c) => c + list.length);
    let okCount = 0;
    const pending = list.values();
    const upload = async () => {
      for (const file of pending) {
        try {
          await api.uploadAsset(file, targetFolder);
          okCount += 1;
        } catch (err) {
          pushToast(`上传 ${file.name} 失败：${err instanceof Error ? err.message : ''}`, 'error');
        } finally {
          setUploadingCount((c) => Math.max(0, c - 1));
        }
      }
    };
    await Promise.all([upload(), upload()]);
    if (okCount > 0) {
      pushToast(`已上传 ${okCount} 个素材到大电脑`, 'success');
      fetchAssets();
    }
  };

  const handleUseAsset = (asset: AssetFile, slot: 'start' | 'end' | 'ref' | 'image') => {
    const media: SlotMedia = {
      path: asset.path,
      name: asset.name,
      previewUrl: api.resolveMediaUrl(asset.thumbnail_url || asset.file_url),
      mediaType: asset.media_type,
    };
    setWorkflowId('');
    if (slot === 'ref') {
      if (!workflows.some(w => w.mode === 'v2v')) {
        pushToast('当前工作流仅支持图片，请在成片上选择截取尾帧', 'info');
        return;
      }
      setReferences([]);
      setStartSlot(null);
      setEndSlot(null);
      setRefVideoSlot(media);
    } else {
      setRefVideoSlot(null);
      if (slot === 'end') setEndSlot(media);
      else if (slot === 'image') return addReferences([media]);
      else setStartSlot(media);
    }
    pushToast(`已填入「${asset.name}」`, 'info');
  };

  const handleEnhancePrompt = async (structure = false) => {
    if (!prompt.trim()) return;
    setEnhancing(true);
    try {
      const enhanced = await api.enhancePrompt(prompt, mode, structure ? {
        h3_duration: duration, references: plan.outputCount,
        first_frame: !!startSlot, last_frame: !!endSlot,
      } : undefined);
      setPrompt(enhanced);
      pushToast(structure ? '已保留原文，请核对主体、环境声、配乐和分镜' : '提示词已润色', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提示词润色失败', 'error');
    } finally {
      setEnhancing(false);
    }
  };

  const forgetDeleted=(paths:string[],remaining?:SlotMedia[])=>{
    if(!paths.length)return;
    setReferences(prev=>remaining ?? prev.filter(r=>!paths.includes(r.path)));
    setStartSlot(prev=>prev && paths.includes(prev.path)?null:prev);
    setEndSlot(prev=>prev && paths.includes(prev.path)?null:prev);
    fetchAssets();
  };

  const canFrame = guidedMode && !endSlot && (!!startSlot || references.length === 1);
  const camera = canFrame ? tuning.h3_camera : undefined;
  const activeTuning: H3Tuning = {
    ...tuning, h3_camera: camera,
    h3_travel: camera && camera !== 'lock' ? tuning.h3_travel : undefined,
    h3_hold: guidedMode && (startSlot || camera) ? tuning.h3_hold : undefined,
    h3_arrival: guidedMode && (endSlot || (camera && camera !== 'lock')) ? tuning.h3_arrival : undefined,
    h3_ref_weight: guidedMode && referenceSlot ? tuning.h3_ref_weight : undefined,
  };
  const resetSampler = () => setTuning(({ h3_steps, h3_lora_strength, h3_sol_start, ...rest }) => rest);

  const generationParams = {
    ...(preset?.id === 'h3_t2v' || preset?.id === 'h3_i2v' ? activeTuning : {}),
    start_frame_path: mode === 'i2v' || mode === 'flf2v' ? startSlot?.path ?? null : null,
    end_frame_path: guidedMode || mode === 'flf2v' ? endSlot?.path ?? null : null,
    mode, duration_sec: duration, aspect_ratio: aspectRatio, quality, count,
    ref_image_size: guidedMode && referenceSlot ? refSize : 'match' as const,
    generation_profile: preset?.generation_profiles ? profile : undefined,
    upscale_model: quality === '1080p' && preset?.upscale_models?.length ? upscaler ?? preset.default_upscale : undefined,
  };
  const estimate = preset ? estimateTime({
    ...generationParams, sol_attention: profile === 'quality' && !usesAnyFlow(preset, quality),
    workflow_id: preset.id, referenceCount: guidedMode ? plan.outputCount : 0,
  }, jobs) : null;

  const showSubmitted = (job: VideoJob, message: string) => {
    setJobs(prev => prev.some(item => item.id === job.id) ? prev : [job, ...prev]);
    const seconds = estimateSeconds(job, jobs);
    const busy = jobs.some(item => item.id !== job.id && (item.status === 'running' || item.status === 'queued'));
    const estimate = seconds ? '，预计生成用时 ' + approximateTime(seconds) + (busy ? '（不含排队）' : '') : '';
    pushToast(message + estimate, 'success');
  };

  const handleSubmitJob = async () => {
    setSubmitting(true);
    try {
      const paths = guidedMode ? await plan.paths() : [];
      const job = await api.createJob({
        ...generationParams,
        prompt: prompt.trim(),
        negative_prompt: limits ? "" : negativePrompt.trim(),
        reference_image_path: paths[0] ?? null,
        extra_reference_paths: paths.slice(1),
        reference_video_path: mode === 'v2v' ? refVideoSlot?.path ?? null : null,
        workflow_id: workflowId || null,
        motion_strength: limits ? undefined : motionStrength,
        seed: seedText.trim() ? Number(seedText.trim()) : null,
        source: 'web',
      });
      showSubmitted(job, '已提交');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提交任务失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpscale = async (job: VideoJob, index: number, model: Upscaler) => {
    try {
      const next = await api.upscaleJob(job.id, index, model);
      showSubmitted(next, '已提交 1080p 超分');
      setPreviewTarget(null);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提交超分失败', 'error');
    }
  };

  const handleRetryJob = async (job: VideoJob) => {
    try {
      const next = await api.retryJob(job);
      showSubmitted(next, '已重新提交');
      return true;
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '重试提交失败，请检查任务队列', 'error');
      return false;
    }
  };

  const handleRemixJob = (job: VideoJob) => {
    setPrompt(job.prompt);
    setNegativePrompt(job.negative_prompt);
    setDuration(job.duration_sec);
    setAspectRatio(job.aspect_ratio);
    setQuality(job.quality);
    setUpscaler(job.upscale_model ?? undefined);
    setCount(job.count);
    setMotionStrength(job.motion_strength);
    setWorkflowId(job.workflow_id);
    // 历史任务保存的已经是最终参考图，回填时避免二次拼合。
    plan.setMode('separate');
    function restore(path: string | null | undefined, type: 'image' | 'video' = 'image'): SlotMedia | null {
      if (!path) return null;
      return { path, name: path.split('/').pop() || path, mediaType: type,
        previewUrl: config.demoMode ? assetData.files.find(f => f.path === path)?.thumbnail_url || ''
          : api.resolveMediaUrl('/api/assets/' + (type === 'video' ? 'raw' : 'thumb') + '?path=' + encodeURIComponent(path)) };
    }
    setReferences([job.reference_image_path, ...(job.extra_reference_paths ?? [])].flatMap(path => {
      const media = restore(path);
      return media ? [media] : [];
    }));
    setProfile(job.generation_profile ?? (job.sol_attention ? 'fast' : 'balanced'));
    setSeedText(String(job.seed));
    // A historical upscale can inherit an earlier source model from a different resolution.
    const qualityTier = job.generation_profile === 'quality';
    const base = qualityTier && !usesAnyFlow(workflows.find(w => w.id === job.workflow_id), job.quality);
    const steps = job.h3_steps;
    setTuning({
      h3_motion: job.h3_motion || undefined,
      h3_cfg: job.h3_cfg, h3_ref_weight: job.h3_ref_weight,
      h3_camera: job.h3_camera, h3_travel: job.h3_travel,
      h3_hold: job.h3_hold, h3_arrival: job.h3_arrival,
      h3_steps: qualityTier && steps && (base ? steps >= 12 : steps <= 6) ? steps : undefined,
      h3_lora_strength: base ? undefined : job.h3_lora_strength,
      h3_sol_start: base || job.generation_profile === 'fast' ? job.h3_sol_start : undefined,
    });
    setRefSize(job.ref_image_size ?? 'match');
    setStartSlot(restore(job.start_frame_path));
    setEndSlot(restore(job.end_frame_path));
    setRefVideoSlot(restore(job.reference_video_path, 'video'));
    pushToast('已回填全部生成参数，可直接微调再生成', 'info');
  };

  const handleCapture = async (video: HTMLVideoElement, filename: string) => {
    const folder = folderRef.current;
    try {
      video.pause();
      const saved = config.demoMode
        ? await api.uploadAsset(await captureFrame(video, filename), folder)
        : await api.saveFrame(video, folder);
      pushToast(`已保存到素材库 / ${saved.path}`, 'success');
      if (folder === folderRef.current) void fetchAssets();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '保存当前帧失败', 'error');
    }
  };

  const handleExtractLastFrame = async (jobId: string, outputIndex: number) => {
    try {
      const frameAsset = await api.extractLastFrame(jobId, outputIndex, currentFolder);
      setRefVideoSlot(null);
      setWorkflowId('');
      setReferences([]);
      setEndSlot(null);
      setStartSlot({
        path: frameAsset.path,
        name: frameAsset.name,
        previewUrl: api.resolveMediaUrl(frameAsset.thumbnail_url || frameAsset.file_url),
        mediaType: 'image',
      });
      pushToast('尾帧已载入首帧槽位，同一视频只入库一次', 'success');
      fetchAssets();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '截取尾帧失败', 'error');
    }
  };

  const handleSaveConfig = (next: StudioConfig) => {
    saveStudioConfig(next);
    setConfig(next);
    pushToast(next.demoMode ? '已切换至本地演示模式' : '连接配置已更新，正在同步大电脑...', 'info');
  };

  return (
    <div className="h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {guidedMode && plan.review && <DuplicateReview api={api} groups={plan.review} onResolve={(excluded,deleted)=>{
        if(deleted.length){
          const left=references.filter(r=>!deleted.includes(r.path));
          plan.accept(left);
          forgetDeleted(deleted,left);
        }
        else if(excluded.length)setReferences(prev=>prev.filter(r=>!excluded.includes(r.path)));
        else plan.accept();
      }}/>}
      <TopBar
        systemStatus={systemStatus}
        serverOnline={serverOnline}
        demoMode={config.demoMode}
        darkMode={darkMode}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleDark={() => setDarkMode((v) => !v)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {sidebarOpen && (
          <AssetSidebar onDeletedCopies={forgetDeleted}
            api={api}
            onUseSelection={files=>{
              setRefVideoSlot(null);
              setWorkflowId('');
              addReferences(files.map(f=>({path:f.path,name:f.name,mediaType:f.media_type,
                previewUrl:api.resolveMediaUrl(f.thumbnail_url || f.file_url)})));
            }}
            supportsImageGuides={!!guidedPreset}
            assetRoot={systemStatus?.asset_root ?? ''}
            assetData={assetData}
            loading={assetsLoading}
            uploadingCount={uploadingCount}
            mediaFilter={mediaFilter}
            searchQuery={searchQuery}
            resolveMediaUrl={(u) => api.resolveMediaUrl(u)}
            onNavigateFolder={setCurrentFolder}
            onFilterChange={setMediaFilter}
            onSearchChange={setSearchQuery}
            onRefresh={() => fetchAssets()}
            onUploadFiles={handleUploadSidebarFiles}
            onCreateFolder={async (name) => {
              try {
                await api.createFolder(currentFolder, name);
                pushToast(`已创建文件夹「${name}」`, 'success');
                fetchAssets();
              } catch (err) {
                pushToast(err instanceof Error ? err.message : '创建文件夹失败', 'error');
              }
            }}
            onRename={async (path, newName) => {
              try {
                await api.renameAsset(path, newName);
                pushToast('重命名成功', 'success');
                fetchAssets();
              } catch (err) {
                pushToast(err instanceof Error ? err.message : '重命名失败', 'error');
              }
            }}
            onDeletePaths={async (paths) => {
              try {
                await api.deleteAssets(paths);
                pushToast(`已从大电脑删除 ${paths.length} 个项目`, 'success');
                fetchAssets();
              } catch (err) {
                pushToast(err instanceof Error ? err.message : '删除失败', 'error');
              }
            }}
            onUseAsset={handleUseAsset}
            onPreviewAsset={(asset,visible) => setPreviewTarget({kind:'asset',asset,images:visible.filter(f=>f.media_type==='image')})}
          />
        )}

        {/* 右侧：作品画廊 + 底部悬浮傻瓜式控制台 */}
        <div className="relative flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          <GalleryCanvas
            jobs={jobs}
            resolveMediaUrl={(u) => api.resolveMediaUrl(u)}
            onCancelJob={async (id) => {
              await api.cancelJob(id);
              pushToast('已发送取消指令', 'info');
            }}
            onDeleteJob={async (id) => {
              try { await api.deleteJob(id); }
              catch (err) { pushToast(err instanceof Error ? err.message : '删除失败', 'error'); return; }
              setJobs((prev) => prev.filter((j) => j.id !== id));
              pushToast('已删除任务记录', 'info');
            }}
            presets={workflows}
            onUpscale={handleUpscale}
            onRetryJob={handleRetryJob}
            onRemixJob={handleRemixJob}
            onExtractLastFrame={handleExtractLastFrame} onCapture={handleCapture}
            onPreviewVideo={(job, output) => setPreviewTarget({ kind: 'video', job, output })}
          />

          <PromptConsole
            estimate={estimate}
            mode={mode}
            prompt={prompt}
            negativePrompt={negativePrompt}
            duration={duration}
            aspectRatio={aspectRatio}
            quality={quality}
            upscaler={upscaler}
            onUpscalerChange={setUpscaler}
            count={count}
            motionStrength={motionStrength}
            seedText={seedText}
            workflowId={workflowId}
            workflows={workflows}
            referencePlan={plan}
            references={references}
            onAddReferences={addReferences}
            onMakePrimary={index => setReferences(prev => [prev[index], ...prev.filter((_,i)=>i!==index)])}
            onRemoveReference={index => setReferences(prev => prev.filter((_, i) => i !== index))}
            refSize={refSize}
            onRefSizeChange={setRefSize}
            profile={profile}
            tuning={activeTuning} onTuningChange={setTuning}
            onProfileChange={next => {
              if (next !== profile) resetSampler();
              setProfile(next);
            }}
            minDuration={minDuration}
            maxDuration={maxDuration}
            startSlot={startSlot}
            endSlot={endSlot}
            refVideoSlot={refVideoSlot}
            submitting={submitting}
            enhancing={enhancing}
            onPromptChange={setPrompt}
            onNegativePromptChange={setNegativePrompt}
            onDurationChange={setDuration}
            onAspectRatioChange={setAspectRatio}
            onQualityChange={next => {
              if (profile === 'quality' && usesAnyFlow(preset, quality) !== usesAnyFlow(preset, next)) resetSampler();
              setQuality(next);
            }}
            onCountChange={setCount}
            onMotionStrengthChange={setMotionStrength}
            onSeedTextChange={setSeedText}
            onWorkflowIdChange={setWorkflowId}
            onDropFileToSlot={handleDropFileToSlot}
            onDropRemoteAssetToSlot={(m, slot) => {
              if (slot === 'start') setStartSlot(m);
              if (slot === 'end') setEndSlot(m);
              if (slot === 'ref') setRefVideoSlot(m);
            }}
            onClearSlot={(slot) => {
              if (slot === 'start') setStartSlot(null);
              if (slot === 'end') setEndSlot(null);
              if (slot === 'ref') setRefVideoSlot(null);
            }}
            onEnhancePrompt={handleEnhancePrompt}
            onSubmit={handleSubmitJob}
          />
        </div>
      </div>

      <SettingsModal
        open={settingsOpen}
        config={config}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveConfig}

      />

      <PreviewModal
        target={previewTarget}
        presets={workflows}
        onUpscale={handleUpscale}
        onNavigate={setPreviewTarget}
        resolveMediaUrl={(u) => api.resolveMediaUrl(u)}
        onClose={() => setPreviewTarget(null)}
        onRemixJob={handleRemixJob}
        onExtractLastFrame={handleExtractLastFrame} onCapture={handleCapture}
        allowReference={!!guidedPreset}
        onUseAsset={handleUseAsset}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
