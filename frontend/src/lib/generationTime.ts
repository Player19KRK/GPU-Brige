import type { Upscaler, VideoJob } from '../types/studio';

// 本机 H3 五秒样片的生成秒数。1080p 只有均衡实测，其他档按 720p 的相对速度折算。
const baseline = {
  '480p': { fast: 31, balanced: 36, quality: 76 },
  '720p': { fast: 74, balanced: 132, quality: 219 },
  '1080p': { fast: 480 * 74 / 132, balanced: 480, quality: 480 * 219 / 132 },
};

type EstimateInput = Pick<VideoJob, 'workflow_id' | 'mode' | 'duration_sec' | 'aspect_ratio' |
  'quality' | 'count' | 'generation_profile' | 'sol_attention' | 'ref_image_size' |
  'reference_image_path' | 'extra_reference_paths' | 'upscale_model' | 'source_job_id'> & { referenceCount?: number };

const profile = (job: EstimateInput) => job.generation_profile ?? (job.sol_attention ? 'fast' : 'balanced');
const refs = (job: EstimateInput) => job.referenceCount ??
  (Number(!!job.reference_image_path) + (job.extra_reference_paths?.length ?? 0));

// 10 秒样片的超分耗时参考值。没有同配置记录时，保留启动开销，其余按片长折算。
const upscaleSeconds: Record<Upscaler, number> = { relayvsr: 34, recavsr: 45, seedvr2: 282, flashvsr: 106 };
function enlargement(model: Upscaler, duration: number) {
  return 4 + (upscaleSeconds[model] - 4) * duration / 10;
}

function median(samples: number[]) {
  samples.sort((a, b) => a - b);
  return (samples[Math.floor(samples.length / 2)] + samples[Math.floor((samples.length - 1) / 2)]) / 2;
}

export function estimateSeconds(job: EstimateInput, history: VideoJob[]): number | null {
  if (!job.upscale_model) return nativeSeconds(job, history);
  const model = job.upscale_model;
  const samples: number[] = [];
  for (const past of history) {
    if (past.status !== 'completed' || !past.started_at || !past.completed_at ||
        past.upscale_model !== model || !!past.source_job_id !== !!job.source_job_id ||
        past.duration_sec !== job.duration_sec || past.aspect_ratio !== job.aspect_ratio) continue;
    if (!job.source_job_id && (past.workflow_id !== job.workflow_id || profile(past) !== profile(job) ||
        refs(past) !== refs(job) || past.ref_image_size !== job.ref_image_size)) continue;
    const seconds = (Date.parse(past.completed_at) - Date.parse(past.started_at)) / 1000 / past.count;
    if (seconds >= 5) samples.push(seconds);
  }
  if (samples.length) return job.count * median(samples);
  const native = job.source_job_id ? 0 : nativeSeconds({ ...job, quality: '720p' }, history);
  return native === null ? null : native + job.count * enlargement(model, job.duration_sec);
}

function nativeSeconds(job: EstimateInput, history: VideoJob[]): number | null {
  const h3 = job.workflow_id?.startsWith('h3_');
  const tier = profile(job);
  const base = baseline[job.quality][tier];
  const samples: number[] = [];
  let nearest = Infinity;
  for (const past of history) {
    if (past.upscale_model || past.status !== 'completed' || !past.started_at || !past.completed_at || past.quality !== job.quality) continue;
    if (h3 ? !past.workflow_id?.startsWith('h3_') : past.workflow_id !== job.workflow_id) continue;
    const seconds = (Date.parse(past.completed_at) - Date.parse(past.started_at)) / 1000 / past.count;
    // 排除缓存命中，排队时间不计入生成时间。
    if (!(seconds > 0) || (h3 && seconds < 5)) continue;
    const distance = (profile(past) === tier ? 0 : 20) + Math.abs(job.duration_sec - past.duration_sec) * 4
      + Math.abs(refs(job) - refs(past)) + Number(job.aspect_ratio !== past.aspect_ratio)
      + Number(job.ref_image_size !== past.ref_image_size) + Number(job.mode !== past.mode);
    if (distance > nearest) continue;
    if (distance < nearest) samples.length = 0;
    nearest = distance;
    const rate = h3 ? base / baseline[past.quality][profile(past)] : 1;
    samples.push(seconds * rate * Math.pow(job.duration_sec / past.duration_sec, h3 ? 1.6 : 1));
  }
  if (!samples.length) return h3 ? base * Math.pow(job.duration_sec / 5, 1.6) * job.count : null;
  return job.count * median(samples);
}

export function compactTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return (minutes ? minutes + '分' : '') + (seconds % 60 || !minutes ? seconds % 60 + '秒' : '');
}

export function approximateTime(seconds: number) {
  const step = seconds < 600 ? 5 : 15;
  const rounded = Math.max(step, Math.round(seconds / step) * step);
  return compactTime(rounded);
}
