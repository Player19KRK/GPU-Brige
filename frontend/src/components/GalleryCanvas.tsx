import { approximateTime, compactTime, estimateSeconds } from '../lib/generationTime';
import React from 'react';
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  Clapperboard,
  Download,
  Film,
  Loader2,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { FrameCapture, type CaptureAction } from './FrameCapture';
import { VideoTimeline } from './VideoTimeline';
import { OutputUpscale, names, type UpscaleAction } from './UpscalePicker';
import { JobOutput, VideoJob, WorkflowPreset } from '../types/studio';
import { formatRelativeTime, MODE_LABELS } from '../lib/format';

interface Props {
  jobs: VideoJob[];
  presets: WorkflowPreset[];
  onUpscale: UpscaleAction;
  resolveMediaUrl: (url: string) => string;
  onCancelJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onRetryJob: (job: VideoJob) => Promise<boolean>;
  onRemixJob: (job: VideoJob) => void;
  onCapture: CaptureAction;
  onExtractLastFrame: (jobId: string, outputIndex: number) => void;
  onPreviewVideo: (job: VideoJob, output: JobOutput) => void;
}

function RemixButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 px-1.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
      title="将提示词、素材与生成设置回填至底部控制台"
    >
      <RotateCcw className="w-3.5 h-3.5" />
      复用参数
    </button>
  );
}

function RetryButton({ job, onRetry }: { job: VideoJob; onRetry: Props['onRetryJob'] }) {
  const [state, setState] = React.useState<'idle' | 'sending' | 'sent'>('idle');
  const locked = React.useRef(false);
  const Icon = state === 'sending' ? Loader2 : RotateCcw;
  return (
    <button
      type="button"
      disabled={state !== 'idle'}
      onClick={async () => {
        if (locked.current) return;
        locked.current = true;
        setState('sending');
        const sent = await onRetry(job);
        locked.current = sent;
        setState(sent ? 'sent' : 'idle');
      }}
      title="按原提示词、素材、工作流和随机种子重新生成，不改动当前草稿"
      className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
    >
      <Icon size={14} className={state === 'sending' ? 'animate-spin' : ''} />
      {state === 'sending' ? '提交中…' : state === 'sent' ? '已重新提交' : '一键重试'}
    </button>
  );
}

function PromptExcerpt({ text }: { text: string }) {
  const paragraph = React.useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [clipped, setClipped] = React.useState(false);
  const id = React.useId();

  React.useLayoutEffect(() => {
    const node = paragraph.current;
    if (!node || expanded) return;
    node.scrollTop = 0;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div className="studio-excerpt flex items-start gap-2">
      <p id={id} ref={paragraph}
        className={`min-w-0 flex-1 text-sm leading-5 [overflow-wrap:anywhere] text-zinc-700 dark:text-zinc-200 ${
          expanded ? 'max-h-[min(32dvh,16rem)] overflow-y-auto whitespace-pre-wrap pr-1' : 'line-clamp-2'
        }`}>
        {text}
      </p>
      {clipped && (
        <button type="button" aria-controls={id} aria-expanded={expanded}
          className="inline-flex shrink-0 items-center gap-0.5 text-xs leading-5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
          onClick={() => setExpanded(value => !value)}>
          {expanded ? '收起' : '展开'}
          <ChevronDown className={`h-3.5 w-3.5 ${expanded ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
}

function stageLabel(job: VideoJob) {
  if (job.status === 'queued') return '排队中';
  const text = (job.stage_text || '').replace(/ · 第 \d+\/\d+ 条$/, '');
  const stage = text.split(' · ').pop() || '';
  const model = job.upscale_model && names[job.upscale_model];
  const enlarging = model && text.startsWith(model);
  let label = stage || '准备中';
  if (/准备|等待/.test(stage)) label = enlarging ? '准备放大' : '准备中';
  else if (stage.includes('加载')) label = '加载中';
  else if (stage.includes('渲染')) label = enlarging ? '放大中' : '生成中';
  else if (stage.includes('放大中')) label = '放大中';
  else if (stage.includes('编码合成')) label = '视频编码中';
  else if (stage.includes('保留原始音轨')) label = '合并音轨中';
  const prefix = enlarging ? model + ' · ' : text.startsWith('720p · ') ? '720p · ' : '';
  const batch = job.count > 1 && job.current_batch ? ' · ' + job.current_batch + '/' + job.count : '';
  return prefix + label + batch;
}

function Elapsed({ job, estimate }: { job: VideoJob; estimate?: number | null }) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (job.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job.status]);
  if (job.status === 'queued' && estimate) return <span>预计生成用时 {approximateTime(estimate)}</span>;
  if (!job.started_at || (!job.completed_at && job.status !== 'running')) return null;
  const end = job.completed_at ? Date.parse(job.completed_at) : now;
  const seconds = Math.max(0, Math.floor((end - Date.parse(job.started_at)) / 1000));
  const remaining = job.status === 'running' && estimate ? Math.ceil(estimate - seconds) : null;
  return (
    <span className="text-xs font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
      {job.count > 1 ? '整批耗时' : '耗时'} {compactTime(seconds)}
      {remaining !== null && (remaining > 0
        ? ' · 预计还需 ' + compactTime(remaining)
        : ' · 已超出预估')}
    </span>
  );
}

const SourceBadge: React.FC<{ source: VideoJob['source'] }> = ({ source }) => {
  if (source === 'codex' || source === 'workbuddy' || source === 'api') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-medium bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300 border border-violet-200/70 dark:border-violet-800/60">
        <Bot className="w-2.5 h-2.5" />
        {source === 'codex' ? 'Codex' : source === 'workbuddy' ? 'WorkBuddy' : 'Agent'}
      </span>
    );
  }
  return null;
};

export const GalleryCanvas: React.FC<Props> = ({
  jobs, presets, onUpscale,
  resolveMediaUrl,
  onCancelJob,
  onDeleteJob,
  onRetryJob,
  onRemixJob,
  onExtractLastFrame, onCapture,
  onPreviewVideo,
}) => {
  const gallery = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const root = gallery.current;
    if (!root) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !(entry.target instanceof HTMLVideoElement)) continue;
        const video = entry.target;
        if (video.dataset.cover) video.poster = video.dataset.cover;
        observer.unobserve(video);
      }
    }, { root, rootMargin: '260px 0px' });
    root.querySelectorAll<HTMLVideoElement>('video[data-cover]').forEach(video => {
      if (video.getAttribute('poster') !== video.dataset.cover) observer.observe(video);
    });
    return () => observer.disconnect();
  }, [jobs, resolveMediaUrl]);
  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  const historyJobs = jobs.filter((j) => j.status !== 'queued' && j.status !== 'running');

  return (
    <main ref={gallery} className="studio-gallery min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
      {/* 1. 运行中 / 排队中任务卡片 */}
      {activeJobs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
              生成队列 ({activeJobs.length})
            </h2>
          </div>

          <div className="studio-jobs">
            {activeJobs.map((job) => (
              <div
                key={job.id}
                className="min-w-0 p-3 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-x-1.5 gap-y-1 flex-wrap">
                    <SourceBadge source={job.source} />
                    <span className="px-1.5 py-0.5 rounded-md text-xs font-medium bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                      {MODE_LABELS[job.mode]}
                    </span>
                    <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                      {job.duration_sec} 秒 · {job.aspect_ratio} · {job.quality}{job.count > 1 && ' ×' + job.count}
                    </span>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <RemixButton onClick={() => onRemixJob(job)} />
                    <button
                      type="button"
                      onClick={() => onCancelJob(job.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-zinc-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      取消
                    </button>
                  </div>
                </div>

                <PromptExcerpt text={job.prompt} />

                {/* 进度条 */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="text-zinc-600 dark:text-zinc-300 font-medium">
                      <span title={job.stage_text}>{stageLabel(job)}</span>
                    </span>
                    <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                      <Elapsed job={job} estimate={estimateSeconds(job, historyJobs)} />　{job.progress}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-zinc-800 dark:bg-zinc-200 transition-all duration-500"
                      style={{ width: `${Math.max(4, job.progress)}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 2. 生成作品画廊 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
            <Film className="w-3.5 h-3.5" />
            作品 ({historyJobs.length})
          </h2>
        </div>

        {historyJobs.length === 0 ? (
          <div className="py-20 px-6 text-center rounded-3xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/40">
            <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center mx-auto mb-3 text-zinc-400">
              <Clapperboard className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              暂无作品
            </h3>
          </div>
        ) : (
          <div className="studio-jobs">
            {historyJobs.map((job) => (
              <article
                key={job.id}
                className={`min-w-0 p-3 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 space-y-2 ${job.outputs.length > 1 ? 'studio-batch' : ''}`}
              >
                {/* 任务头部元信息 */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-x-1.5 gap-y-1 flex-wrap">
                    <SourceBadge source={job.source} />
                    <span className="px-1.5 py-0.5 rounded-md text-xs font-medium bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {MODE_LABELS[job.mode]}
                    </span>
                    <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                      {job.generation_profile && job.workflow_id.startsWith('h3_') ? { fast: '快速', balanced: '均衡', quality: '质量' }[job.generation_profile] + ' · ' : ''}{job.quality}{job.upscale_model && ' · ' + (job.source_job_id ? '历史放大' : '720p 超分') + ' · ' + names[job.upscale_model]} · {job.duration_sec} 秒 · {job.aspect_ratio}
                    </span>
                    <span className="inline-flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-400">
                      <Elapsed job={job} />
                      <span>{formatRelativeTime(job.created_at)}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <RemixButton onClick={() => onRemixJob(job)} />
                    <button
                      onClick={() => {
                        if (window.confirm('确定删除这条任务记录和对应的生成视频吗？')) {
                          onDeleteJob(job.id);
                        }
                      }}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                      title="删除任务"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <PromptExcerpt text={job.prompt} />

                {/* 失败 / 取消提示 */}
                {job.status === 'failed' && (
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 flex-1 basis-48 break-words">生成失败：{job.error?.includes('patchify_video') || (job.error?.includes('shape') && job.error.includes('is invalid for input of size'))
                      ? '原画面尺寸未对齐，重试时会自动修正'
                      : job.error || 'ComfyUI 执行异常，请检查大电脑日志'}</span>
                    <RetryButton job={job} onRetry={onRetryJob} />
                  </div>
                )}

                {job.status === 'cancelled' && (
                  <div className="px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800/60 text-xs text-zinc-500">
                    任务已取消
                  </div>
                )}

                {/* 输出视频卡片网格 */}
                {job.outputs.length > 0 && (
                  <div className={job.outputs.length > 1 ? 'studio-outputs' : ''}>
                    {job.outputs.map((out) => {
                      const player = React.createRef<HTMLVideoElement>();
                      const videoUrl = resolveMediaUrl(out.url && out.url.startsWith('/api/outputs/') ? out.url + '?preview=1' : out.url);
                      const thumbUrl = resolveMediaUrl(out.thumbnail_url);
                      const downloadUrl = resolveMediaUrl(out.download_url || out.url);
                      return (
                        <div
                          key={out.filename}
                          className="group rounded-xl overflow-hidden border border-zinc-200/80 dark:border-zinc-800 bg-zinc-950 flex flex-col"
                        >
                          <div
                            onClick={() => onPreviewVideo(job, out)}
                            className="relative aspect-video bg-zinc-950 cursor-pointer overflow-hidden"
                          >
                            {videoUrl ? (
                              <video
                                ref={player} data-fps={job.fps} crossOrigin="anonymous"
                                src={videoUrl}
                                data-cover={thumbUrl}
                                preload={thumbUrl ? 'none' : 'metadata'}
                                muted
                                loop
                                playsInline
                                onMouseEnter={e => {
                                  const video = e.currentTarget;
                                  video.dataset.hover = String(window.setTimeout(() => {
                                    if (video.isConnected && video.matches(':hover')) void video.play().catch(err => {
                                      if (err.name !== 'AbortError') console.warn('视频预览失败', err.message);
                                    });
                                  }, 220));
                                }}
                                onMouseLeave={e => {
                                  clearTimeout(Number(e.currentTarget.dataset.hover));
                                  e.currentTarget.pause();
                                }}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <img
                                src={thumbUrl}
                                alt={out.filename}
                                className="w-full h-full object-contain"
                              />
                            )}
                            <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                              <div className="w-10 h-10 rounded-full bg-white/90 text-zinc-900 flex items-center justify-center shadow-lg">
                                <Play className="w-4 h-4 ml-0.5 fill-current" />
                              </div>
                            </div>
                            {job.count > 1 && <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-xs">
                              {out.index + 1}/{job.count}
                            </span>}
                          </div>

                          {videoUrl && <VideoTimeline player={player} seconds={out.duration_sec} />}
                          {/* 成品底部操作栏 */}
                          <div className="px-2 py-1.5 bg-zinc-50 dark:bg-zinc-900/95 flex flex-wrap items-center justify-between gap-1 border-t border-zinc-200/70 dark:border-zinc-800">
                            {videoUrl && <FrameCapture player={player} filename={out.filename} onCapture={onCapture} />}
                            <button
                              onClick={() => onExtractLastFrame(job.id, out.index)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors"
                              title="抽取本视频最后一帧存入素材库，并自动填入下一镜头首帧槽位"
                            >
                              <Scissors className="w-3 h-3 text-sky-500" />
                              截尾帧接力
                            </button>

                            <OutputUpscale job={job} output={out} presets={presets} onUpscale={onUpscale} />
                            {out.native_url && <a className="text-xs px-1 py-1" href={resolveMediaUrl(out.native_url + '?download=1')} download>720p 原片</a>}
                            {downloadUrl ? (
                              <a
                                href={downloadUrl}
                                download={out.filename}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                下载 MP4
                              </a>
                            ) : (
                              <button
                                onClick={() => onPreviewVideo(job, out)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-950"
                              >
                                <Sparkles className="w-3 h-3" />
                                预览
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
};
