import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AspectRatio,
  AssetFile,
  AssetListResponse,
  BatchCount,
  DurationSec,
  GenerationMode,
  MediaFilter,
  QualityTier,
  SlotMedia,
  StudioConfig,
  SystemStatus,
  ToastMessage,
  VideoJob,
  WorkflowPreset,
  WsEvent,
} from './types/studio';
import { loadStudioConfig, saveStudioConfig, StudioApiClient } from './lib/api';
import { TopBar } from './components/TopBar';
import { AssetSidebar } from './components/AssetSidebar';
import { GalleryCanvas } from './components/GalleryCanvas';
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
  const [duration, setDuration] = useState<DurationSec>(3);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [quality, setQuality] = useState<QualityTier>('480p');
  const [count, setCount] = useState<BatchCount>(1);
  const [motionStrength, setMotionStrength] = useState(5);
  const [seedText, setSeedText] = useState('');
  const [preferredWorkflow, setWorkflowId] = useState('');
  const [referenceSlot, setReferenceSlot] = useState<SlotMedia | null>(null);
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
      const setSlot =
        slot === 'image' ? setReferenceSlot : slot === 'start' ? setStartSlot : slot === 'end' ? setEndSlot : setRefVideoSlot;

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
          path: uploaded.path,
          name: uploaded.name,
          previewUrl: api.resolveMediaUrl(uploaded.thumbnail_url || uploaded.file_url),
          mediaType: uploaded.media_type,
          uploading: false,
          progress: 100,
        } : prev);
        pushToast(`「${uploaded.name}」已自动同步到大电脑`, 'success');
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

  // 全局 Ctrl+V 贴图直传并填入当前空槽位
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          e.preventDefault();
          const namedFile = new File(
            [file],
            `paste_${Date.now().toString().slice(-6)}.png`,
            { type: file.type || 'image/png' }
          );
          setRefVideoSlot(null);
          const targetSlot = mode === 'flf2v' && startSlot && !endSlot ? 'end' : guidedPreset && (mode === 't2v' || guidedMode) ? 'image' : 'start';
          handleDropFileToSlot(namedFile, targetSlot);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, startSlot, endSlot, guidedPreset, guidedMode, handleDropFileToSlot]);

  const handleUploadSidebarFiles = async (files: FileList | File[], targetFolder: string) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploadingCount((c) => c + list.length);
    let okCount = 0;
    for (const file of list) {
      try {
        await api.uploadAsset(file, targetFolder);
        okCount += 1;
      } catch (err) {
        pushToast(`上传 ${file.name} 失败：${err instanceof Error ? err.message : ''}`, 'error');
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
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
      setReferenceSlot(null);
      setStartSlot(null);
      setEndSlot(null);
      setRefVideoSlot(media);
    } else {
      setRefVideoSlot(null);
      if (slot === 'end') setEndSlot(media);
      else if (slot === 'image') setReferenceSlot(media);
      else setStartSlot(media);
    }
    pushToast(`已填入「${asset.name}」`, 'info');
  };

  const handleEnhancePrompt = async () => {
    if (!prompt.trim()) return;
    setEnhancing(true);
    try {
      const enhanced = await api.enhancePrompt(prompt, mode);
      setPrompt(enhanced);
      pushToast('提示词已润色', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提示词润色失败', 'error');
    } finally {
      setEnhancing(false);
    }
  };

  const handleSubmitJob = async () => {
    setSubmitting(true);
    try {
      await api.createJob({
        mode,
        prompt: prompt.trim(),
        negative_prompt: negativePrompt.trim(),
        duration_sec: duration,
        aspect_ratio: aspectRatio,
        quality,
        count,
        start_frame_path: mode === 'i2v' || mode === 'flf2v' ? startSlot?.path ?? null : null,
        reference_image_path: guidedMode ? referenceSlot?.path ?? null : null,
        end_frame_path: guidedMode || mode === 'flf2v' ? endSlot?.path ?? null : null,
        reference_video_path: mode === 'v2v' ? refVideoSlot?.path ?? null : null,
        workflow_id: workflowId || null,
        motion_strength: motionStrength,
        seed: seedText.trim() ? Number(seedText.trim()) : null,
        source: 'web',
      });
      pushToast('任务已提交到大电脑算力队列', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '提交任务失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryJob = async (job: VideoJob) => {
    try {
      const next = await api.retryJob(job);
      setJobs(prev => prev.some(item => item.id === next.id) ? prev : [next, ...prev]);
      pushToast('已按原参数重新提交，当前草稿已保留', 'success');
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
    setCount(job.count);
    setMotionStrength(job.motion_strength);
    setWorkflowId(job.workflow_id);
    function restore(path: string | null | undefined, type: 'image' | 'video' = 'image'): SlotMedia | null {
      if (!path) return null;
      return { path, name: path.split('/').pop() || path, mediaType: type,
        previewUrl: config.demoMode ? assetData.files.find(f => f.path === path)?.thumbnail_url || ''
          : api.resolveMediaUrl('/api/assets/' + (type === 'video' ? 'raw' : 'thumb') + '?path=' + encodeURIComponent(path)) };
    }
    setReferenceSlot(restore(job.reference_image_path));
    setStartSlot(restore(job.start_frame_path));
    setEndSlot(restore(job.end_frame_path));
    setRefVideoSlot(restore(job.reference_video_path, 'video'));
    pushToast('已回填全部生成参数，可直接微调再生成', 'info');
  };

  const handleExtractLastFrame = async (jobId: string, outputIndex: number) => {
    try {
      const frameAsset = await api.extractLastFrame(jobId, outputIndex, currentFolder);
      setRefVideoSlot(null);
      setWorkflowId('');
      setReferenceSlot(null);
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
          <AssetSidebar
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
            onPreviewAsset={(asset) => setPreviewTarget({ kind: 'asset', asset })}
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
              await api.deleteJob(id);
              setJobs((prev) => prev.filter((j) => j.id !== id));
              pushToast('已删除任务记录', 'info');
            }}
            onRetryJob={handleRetryJob}
            onRemixJob={handleRemixJob}
            onExtractLastFrame={handleExtractLastFrame}
            onPreviewVideo={(job, output) => setPreviewTarget({ kind: 'video', job, output })}
          />

          <PromptConsole
            mode={mode}
            prompt={prompt}
            negativePrompt={negativePrompt}
            duration={duration}
            aspectRatio={aspectRatio}
            quality={quality}
            count={count}
            motionStrength={motionStrength}
            seedText={seedText}
            workflowId={workflowId}
            workflows={workflows}
            referenceSlot={referenceSlot}
            startSlot={startSlot}
            endSlot={endSlot}
            refVideoSlot={refVideoSlot}
            submitting={submitting}
            enhancing={enhancing}
            onPromptChange={setPrompt}
            onNegativePromptChange={setNegativePrompt}
            onDurationChange={setDuration}
            onAspectRatioChange={setAspectRatio}
            onQualityChange={setQuality}
            onCountChange={setCount}
            onMotionStrengthChange={setMotionStrength}
            onSeedTextChange={setSeedText}
            onWorkflowIdChange={setWorkflowId}
            onDropFileToSlot={handleDropFileToSlot}
            onDropRemoteAssetToSlot={(m, slot) => {
              if (slot === 'image') setReferenceSlot(m);
              if (slot === 'start') setStartSlot(m);
              if (slot === 'end') setEndSlot(m);
              if (slot === 'ref') setRefVideoSlot(m);
            }}
            onClearSlot={(slot) => {
              if (slot === 'image') setReferenceSlot(null);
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
        resolveMediaUrl={(u) => api.resolveMediaUrl(u)}
        onClose={() => setPreviewTarget(null)}
        onRemixJob={handleRemixJob}
        onExtractLastFrame={handleExtractLastFrame}
        onUseAsset={handleUseAsset}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
