import React from 'react';
import {
  AlertTriangle,
  Bot,
  Clapperboard,
  Download,
  Film,
  Globe,
  Loader2,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { JobOutput, VideoJob } from '../types/studio';
import { formatRelativeTime, MODE_LABELS } from '../lib/format';

interface Props {
  jobs: VideoJob[];
  resolveMediaUrl: (url: string) => string;
  onCancelJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onRetryJob: (job: VideoJob) => Promise<boolean>;
  onRemixJob: (job: VideoJob) => void;
  onExtractLastFrame: (jobId: string, outputIndex: number) => void;
  onPreviewVideo: (job: VideoJob, output: JobOutput) => void;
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

function Elapsed({ job }: { job: VideoJob }) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (job.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job.status]);
  if (!job.started_at || (!job.completed_at && job.status !== 'running')) return null;
  const end = job.completed_at ? Date.parse(job.completed_at) : now;
  const seconds = Math.max(0, Math.floor((end - Date.parse(job.started_at)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return (
    <span className="text-[11px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
      {job.count > 1 ? '整批耗时' : '耗时'} {minutes > 0 && minutes + '分'}{seconds % 60}秒
    </span>
  );
}

const SourceBadge: React.FC<{ source: VideoJob['source'] }> = ({ source }) => {
  if (source === 'codex' || source === 'workbuddy' || source === 'api') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300 border border-violet-200/70 dark:border-violet-800/60">
        <Bot className="w-2.5 h-2.5" />
        {source === 'codex' ? 'Codex' : source === 'workbuddy' ? 'WorkBuddy' : 'Agent'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
      <Globe className="w-2.5 h-2.5" />
      Web
    </span>
  );
};

export const GalleryCanvas: React.FC<Props> = ({
  jobs,
  resolveMediaUrl,
  onCancelJob,
  onDeleteJob,
  onRetryJob,
  onRemixJob,
  onExtractLastFrame,
  onPreviewVideo,
}) => {
  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  const historyJobs = jobs.filter((j) => j.status !== 'queued' && j.status !== 'running');

  return (
    <main className="flex-1 overflow-y-auto px-5 pt-5 pb-64 space-y-6">
      {/* 1. 运行中 / 排队中任务卡片 */}
      {activeJobs.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
              大电脑正在渲染 ({activeJobs.length})
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {activeJobs.map((job) => (
              <div
                key={job.id}
                className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-sky-200/80 dark:border-sky-900/60 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <SourceBadge source={job.source} />
                      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                        {MODE_LABELS[job.mode]}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {job.duration_sec}s · {job.aspect_ratio} · {job.quality} ×{job.count}
                      </span>
                    </div>
                    <p className="text-sm text-zinc-800 dark:text-zinc-100 line-clamp-2 leading-snug">
                      {job.prompt}
                    </p>
                  </div>
                  <button
                    onClick={() => onCancelJob(job.id)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-zinc-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    取消
                  </button>
                </div>

                {/* 进度条 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-600 dark:text-zinc-300 font-medium">
                      {job.stage_text || (job.status === 'queued' ? '排队等待算力...' : '正在渲染...')}
                    </span>
                    <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                      <Elapsed job={job} />　{job.progress}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-500 transition-all duration-500"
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
            生成作品流 ({historyJobs.length})
          </h2>
        </div>

        {historyJobs.length === 0 ? (
          <div className="py-20 px-6 text-center rounded-3xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/40">
            <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center mx-auto mb-3 text-zinc-400">
              <Clapperboard className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              准备好生成第一条视频了吗？
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 max-w-md mx-auto leading-relaxed">
              直接把图片拖进下方「首帧槽位」，输入一句画面描述，选好时长与比例点击生成；
              也可以直接在 Codex 里用自然语言指挥大电脑出片。
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {historyJobs.map((job) => (
              <article
                key={job.id}
                className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm space-y-3.5"
              >
                {/* 任务头部元信息 */}
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <SourceBadge source={job.source} />
                      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        {MODE_LABELS[job.mode]}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {job.generation_profile && job.workflow_id.startsWith('h3_') ? { fast: '快速', balanced: '均衡', quality: '质量' }[job.generation_profile] + ' · ' : job.sol_attention && 'SOL · '}{job.direct_1080 && '直采 · '}{job.quality} · {job.width}×{job.height} · {job.duration_sec}s · {job.aspect_ratio}
                      </span>
                      <Elapsed job={job} />
                      <span className="text-[11px] text-zinc-400">
                        · {formatRelativeTime(job.created_at)}
                      </span>
                    </div>
                    {job.outputs[0]?.sample_frames && (
                      <p className="text-[11px] text-zinc-500">
                        采样 {job.outputs[0].sample_width}×{job.outputs[0].sample_height} · {job.outputs[0].sample_frames} 帧 · {job.outputs[0].sample_duration_sec?.toFixed(3)} 秒
                        {' → '}成片 {job.outputs[0].width}×{job.outputs[0].height} · {job.outputs[0].frames} 帧 · {job.outputs[0].duration_sec} 秒
                        {' · '}音轨 {job.outputs[0].audio_duration_sec} 秒
                      </p>
                    )}
                    <p className="text-sm text-zinc-800 dark:text-zinc-100 leading-relaxed">
                      {job.prompt}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onRemixJob(job)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                      title="将提示词、素材与全部参数回填至底部控制台"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      复用参数
                    </button>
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
                  <div
                    className={`grid gap-3 ${
                      job.outputs.length === 1
                        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                        : job.outputs.length === 2
                          ? 'grid-cols-1 sm:grid-cols-2'
                          : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'
                    }`}
                  >
                    {job.outputs.map((out) => {
                      const videoUrl = resolveMediaUrl(out.url);
                      const thumbUrl = resolveMediaUrl(out.thumbnail_url);
                      const downloadUrl = resolveMediaUrl(out.download_url || out.url);
                      return (
                        <div
                          key={out.filename}
                          className="group rounded-xl overflow-hidden border border-zinc-200/80 dark:border-zinc-800 bg-zinc-950 flex flex-col"
                        >
                          <div
                            onClick={() => onPreviewVideo(job, out)}
                            className="relative aspect-video bg-zinc-900 cursor-pointer overflow-hidden"
                          >
                            {videoUrl ? (
                              <video
                                src={videoUrl}
                                poster={thumbUrl}
                                muted
                                loop
                                playsInline
                                onMouseEnter={(e) => {
                                  e.currentTarget.play().catch(() => {});
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.pause();
                                }}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={thumbUrl}
                                alt={out.filename}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                            )}
                            <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                              <div className="w-10 h-10 rounded-full bg-white/90 text-zinc-900 flex items-center justify-center shadow-lg">
                                <Play className="w-4 h-4 ml-0.5 fill-current" />
                              </div>
                            </div>
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono">
                              {out.duration_sec}s · {out.frames && out.frames + ' 帧 · '}#{out.index + 1}
                            </span>
                          </div>

                          {/* 成品底部操作栏 */}
                          <div className="px-2.5 py-2 bg-zinc-50 dark:bg-zinc-900/95 flex items-center justify-between gap-1.5 border-t border-zinc-200/70 dark:border-zinc-800">
                            <button
                              onClick={() => onExtractLastFrame(job.id, out.index)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors"
                              title="抽取本视频最后一帧存入素材库，并自动填入下一镜头首帧槽位"
                            >
                              <Scissors className="w-3 h-3 text-sky-500" />
                              截尾帧接力
                            </button>

                            {downloadUrl ? (
                              <a
                                href={downloadUrl}
                                download={out.filename}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                下载 MP4
                              </a>
                            ) : (
                              <button
                                onClick={() => onPreviewVideo(job, out)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-950"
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
