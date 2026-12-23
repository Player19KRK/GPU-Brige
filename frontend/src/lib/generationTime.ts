import type { Upscaler, VideoJob } from '../types/studio';

type EstimateInput = Pick<VideoJob, 'workflow_id' | 'mode' | 'duration_sec' | 'aspect_ratio' |
  'quality' | 'count' | 'h3_cfg' | 'h3_ref_weight' | 'h3_steps' | 'h3_sol_start' | 'generation_profile' | 'sol_attention' | 'ref_image_size' |
  'reference_image_path' | 'extra_reference_paths' | 'upscale_model' | 'source_job_id'> & {
  referenceCount?: number;
  start_frame_path?: string | null;
  end_frame_path?: string | null;
};

const profile = (job: EstimateInput) => job.generation_profile ?? (job.sol_attention ? 'fast' : 'balanced');
const refs = (job: EstimateInput) => job.referenceCount ??
  (Number(!!job.reference_image_path) + (job.extra_reference_paths?.length ?? 0));

// 五秒双参考样片。1080p 超分使用 720p 曲线，最后一行只用于旧版直采。
const baseline = {
  '480p': { fast: 30.54, balanced: 39, quality: 76.46 },
  '720p': { fast: 73.51, balanced: 132.48, quality: 143.92 },
  '1080p': { fast: 480 * 74 / 132, balanced: 480, quality: 480 * 219 / 132 },
};

// H3 先将 24 fps 帧数上对齐到 17n+5，再编码成 5n+2 个时序位置。
function temporalLength(seconds: number) {
  return Math.ceil((seconds * 24 - 5) / 17) * 5 + 2;
}

const nativeSize = (job: EstimateInput) => job.upscale_model ? '720p' : job.quality;
const anchors = (job: EstimateInput) => Number(!!job.start_frame_path) + Number(!!job.end_frame_path);

// 5 秒与 15 秒基准标定片长曲线。每张图的增量以双图为基准，随采样工作量变化。
// 720p 均衡 8 秒实测单图约 285 秒，三图约 330 秒。高图数暂按相同斜率外推。
function nativeCost(job: EstimateInput) {
  const size = nativeSize(job);
  const tier = profile(job);
  const exponent = size === '480p' ? 1.4 : tier === 'fast' ? 1.52 : 1.8;
  const perImage = size === '480p' ? 0.05 : 0.07;
  const timeScale = (temporalLength(job.duration_sec) / temporalLength(5)) ** exponent;
  const base720 = size === '720p' && tier === 'quality' && job.sol_attention;
  const seconds = base720 ? 219.42 : baseline[size][tier];
  const defaultSteps = size === '720p' && !base720 ? 4 : 20;
  const stepScale = tier === 'quality' ? (job.h3_steps ?? defaultSteps) / defaultSteps : 1;
  // Each non-unit guidance scale introduces another evaluation. This is a
  // conservative estimate until the same mode has its own measured history.
  const passes = 1 + Number((job.h3_cfg ?? 1) !== 1) + Number((job.h3_ref_weight ?? 1) !== 1);
  return seconds * passes * stepScale * timeScale * (1 + (refs(job) - 2) * perImage);
}

// 只扣除一次放大。RelayVSR 以 5、6、10 秒原片落盘至成片完成的时间拟合。
function upscaleCost(model: Upscaler, seconds: number) {
  if (model === 'relayvsr') return 9 + 2.5 * seconds;
  const tenSeconds = { recavsr: 45, seedvr2: 282, flashvsr: 106 };
  return 4 + (tenSeconds[model] - 4) * seconds / 10;
}

function median(samples: number[]) {
  samples.sort((a, b) => a - b);
  return (samples[Math.floor(samples.length / 2)] + samples[Math.floor((samples.length - 1) / 2)]) / 2;
}

function perClip(job: VideoJob) {
  if (job.status !== 'completed' || !job.started_at || !job.completed_at) return 0;
  return (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000 / job.count;
}

function estimateNative(job: EstimateInput, history: VideoJob[]) {
  const expected = nativeCost(job);
  const sameDuration: number[] = [];
  const otherDurations: number[] = [];
  for (const past of history) {
    if (past.source_job_id || past.duration_sec < 4 || !past.workflow_id?.startsWith('h3_') ||
        nativeSize(past) !== nativeSize(job) || profile(past) !== profile(job)) continue;
    // 旧质量档的 20 步 SOL 不能用于估算四步 AnyFlow。首尾帧与外观参考分别处理。
    if (nativeSize(past) === '720p' && profile(past) === 'quality' && !!past.sol_attention !== !!job.sol_attention) continue;
    if (((past.h3_cfg ?? 1) === 1) !== ((job.h3_cfg ?? 1) === 1) ||
        ((past.h3_ref_weight ?? 1) === 1) !== ((job.h3_ref_weight ?? 1) === 1)) continue;
    if ((past.h3_sol_start ?? 0.15) !== (job.h3_sol_start ?? 0.15)) continue;
    if (anchors(past) !== anchors(job) || past.aspect_ratio !== job.aspect_ratio) continue;
    if ((refs(past) > 0 && past.ref_image_size === 'max') !== (refs(job) > 0 && job.ref_image_size === 'max')) continue;
    const elapsed = perClip(past) - (past.upscale_model ? upscaleCost(past.upscale_model, past.duration_sec) : 0);
    if (!(elapsed >= 5)) continue;
    // 对齐参考数和实际采样长度后，学习同档位的速度偏差，避免单个慢任务主导。
    const samples = past.duration_sec === job.duration_sec ? sameDuration : otherDurations;
    samples.push(elapsed / nativeCost(past));
  }
  const ratios = sameDuration.length ? sameDuration : otherDurations;
  if (!ratios.length) return expected;
  const priorWeight = sameDuration.length ? 1 : 3;
  return expected * (priorWeight + ratios.length * median(ratios)) / (priorWeight + ratios.length);
}

function estimateUpscale(job: EstimateInput, history: VideoJob[]) {
  const model = job.upscale_model;
  if (!model) return 0;
  const base = upscaleCost(model, job.duration_sec);
  if (!job.source_job_id) return base;
  const samples = history.filter(p => p.source_job_id && p.upscale_model === model &&
    p.duration_sec === job.duration_sec && p.aspect_ratio === job.aspect_ratio).map(perClip).filter(n => n >= 5);
  return samples.length ? median(samples) : base;
}

export function estimateTime(job: EstimateInput, history: VideoJob[]) {
  let native = 0;
  if (!job.source_job_id) {
    if (job.workflow_id?.startsWith('h3_')) {
      native = estimateNative(job, history);
    } else {
      const samples = history.filter(p => p.workflow_id === job.workflow_id && p.quality === job.quality && !p.upscale_model)
        .map(p => perClip(p) * job.duration_sec / p.duration_sec).filter(n => n > 0);
      if (!samples.length) return null;
      native = median(samples);
    }
  }
  const upscale = estimateUpscale(job, history);
  return { native, upscale, total: (native + upscale) * job.count };
}

export function estimateSeconds(job: EstimateInput, history: VideoJob[]) {
  return estimateTime(job, history)?.total ?? null;
}

export function compactTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return (minutes ? minutes + '分' : '') + (seconds % 60 || !minutes ? seconds % 60 + '秒' : '');
}

export function approximateTime(seconds: number) {
  const step = seconds < 120 ? 1 : seconds < 600 ? 5 : 15;
  const rounded = Math.max(step, Math.round(seconds / step) * step);
  return compactTime(rounded);
}
