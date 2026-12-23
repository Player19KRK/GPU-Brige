import type { GenerationProfile, H3Tuning } from '../types/studio';

const cameras = {
  lock: '首尾同构图', push: '推进', pull: '拉远', left: '左移', right: '右移', up: '上移', down: '下移',
};
type Props = {
  hasStart: boolean;
  hasEnd: boolean;
  referenceCount: number;
  duration: number;
  profile: GenerationProfile;
  anyFlow: boolean;
  upscaling: boolean;
  tuning: H3Tuning;
  onTuningChange: (next: H3Tuning) => void;
  withReference: boolean;
  refSize: 'match' | 'max';
  onRefSizeChange: (next: 'match' | 'max') => void;
};

export function H3Sampling({ hasStart, hasEnd, referenceCount, duration, profile, anyFlow, upscaling, tuning, onTuningChange, withReference, refSize, onRefSizeChange }: Props) {
  const pika = profile !== 'quality';
  const base = !pika && !anyFlow;
  const sparse = base || profile === 'fast';
  const name = pika ? 'Pika Flex · LCM · 固定 6 步' : base ? 'H3 · Res Multistep' : 'AnyFlow 2.0 · Euler';
  const changed = Object.values(tuning).some(v => v != null) || (withReference && refSize === 'max');

  const camera = tuning.h3_camera;
  const canFrame = !hasEnd && (hasStart || referenceCount === 1);
  const passes = 1 + Number((tuning.h3_cfg ?? 1) !== 1) + Number((tuning.h3_ref_weight ?? 1) !== 1);

  function slider(key: Exclude<keyof H3Tuning, 'h3_camera'>, label: string, node: string, min: number, max: number, step: number, initial: number) {
    const value = tuning[key] ?? initial;
    const display = key === 'h3_sol_start' ? Math.round(value * 100) + '%'
      : key === 'h3_motion' ? (value === 0 ? '0 · 原始' : (value > 0 ? '+' : '') + value.toFixed(1))
      : key === 'h3_travel' ? value + '%'
      : key === 'h3_hold' || key === 'h3_arrival' ? (Math.round((duration * 24 - 1) * value / 100) / 24).toFixed(2) + ' 秒'
      : value.toFixed(step === 1 ? 0 : 2);
    return <label title={node} className="min-w-0 space-y-1">
      <span className="flex items-center justify-between gap-1">{label}
        <strong className="tabular-nums">{display}</strong>
      </span>
      <input type="range" aria-label={label} aria-valuetext={display} min={min} max={max} step={step} value={value}
        className="block w-full accent-sky-600" onChange={event => {
          const v = event.currentTarget.valueAsNumber;
          onTuningChange({ ...tuning, [key]: v === initial ? undefined : v });
        }} />
      <span className="block truncate font-mono text-[10px] text-zinc-500">{node}</span>
    </label>;
  }

  return <section className="col-span-2 space-y-2 border-t border-zinc-200 dark:border-zinc-700 pt-2">
    <div className="flex items-center justify-between gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <strong>生成节点</strong>
        <span className="text-zinc-500">{name} · {sparse ? 'SOL' : '全注意力'}{upscaling && ' · 作用于 720p 原片'}</span>
      </div>
      <button type="button" className="shrink-0 text-sky-600 disabled:text-zinc-400" disabled={!changed}
        onClick={() => { onTuningChange({}); onRefSizeChange('match'); }}>恢复档位默认</button>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
      {slider('h3_motion', '运动幅度', '负值减弱 · 正值增强 · 可能影响镜头', -3.2, 3.2, 0.1, 0)}
      {!pika && (base
        ? slider('h3_steps', '采样步数', 'BasicScheduler.steps', 12, 32, 1, 20)
        : slider('h3_steps', '采样步数', 'AnyFlow2Sigmas.steps', 3, 6, 1, 4))}
      {!base && slider('h3_lora_strength', '加速 LoRA 强度', pika ? 'h_pika.strength_model' : 'af.strength', 0.8, 1.2, 0.05, 1)}
      {sparse && slider('h3_sol_start', 'SOL 启用起点', 'BlockSparseAttention.start_percent', 0, 0.75, 0.05, 0.15)}
      {slider('h3_cfg', 'CFG 引导', '默认 1.00 · 蒸馏模型', 0.9, 1.4, 0.05, 1)}
      {withReference && slider('h3_ref_weight', '参考图引导', '视觉潜变量 · 默认 1.00', 0.5, 1.5, 0.05, 1)}
      {withReference && <label className="min-w-0 space-y-1">
        <span>参考图尺寸 · 保留参考图细节</span>
        <select aria-label="参考图尺寸" value={refSize}
          onChange={e => onRefSizeChange(e.target.value === 'max' ? 'max' : 'match')}
          className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700">
          <option value="match">匹配生成面积 · match</option>
          <option value="max">高细节 · 短边上限 2048 · max</option>
        </select>
        <span className="block font-mono text-[10px] text-zinc-500">h_ref.ref_image_size</span>
      </label>}
    </div>
    <div className="leading-relaxed text-zinc-500">
      {!!tuning.h3_motion && <p>运动幅度需要 h3_motion_lora.safetensors，可能同时影响主体和镜头。</p>}
      {passes > 1 && <p className="text-amber-700 dark:text-amber-400">实验引导已启用 · 每步 {passes} 路条件计算，耗时增加，音画效果可能改变。</p>}
      {!base && <span>加速 LoRA 强度不控制参考图相似度。{!pika && 'AnyFlow 推荐 4 步。'}</span>}
      {sparse && <span> SOL 起点越晚，全注意力阶段越长。</span>}
      {withReference && <p>参考图引导调节整组图像条件，尺寸控制细节，两者均不改变首尾帧。{refSize === 'max' ? '大图可能明显增加耗时和显存占用。' : '按画布面积等比缩小大图。'}</p>}
    </div>
    <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2 space-y-2">
      <div className="flex items-baseline gap-2"><strong>构图与时间</strong>
        <span className="text-zinc-500">关键帧引导 · 24 fps</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
        {canFrame && <label className="min-w-0 space-y-1">
          <span>镜头运动</span>
          <select value={camera ?? ''} aria-label="镜头运动"
            onChange={e => {
              const next = (Object.keys(cameras) as (keyof typeof cameras)[]).find(id => id === e.target.value);
              onTuningChange({ ...tuning, h3_camera: next, h3_travel: undefined,
                h3_hold: hasStart || next ? tuning.h3_hold : undefined, h3_arrival: undefined });
            }}
            className="block w-full px-2 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700">
            <option value="">原始构图 · 不加引导</option>
            {Object.entries(cameras).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
        {camera && camera !== 'lock' && slider('h3_travel', '构图裁切幅度', '宽高各裁去的比例', 5, 25, 1, 10)}
        {(hasStart || camera) && slider('h3_hold', '保持起始构图至', '首帧锚点 · 0–40%', 0, 40, 5, 0)}
        {(hasEnd || (camera && camera !== 'lock')) && slider('h3_arrival', '目标构图到达时间', '尾帧锚点 · 60–100%', 60, 100, 5, 100)}
      </div>
      <p className="text-zinc-500 leading-relaxed">
        {hasEnd ? '保留指定尾帧。提前到达会在所选时刻再加一张尾帧引导。'
          : !canFrame ? '添加首帧或单张外观参考图后可设置运镜。添加尾帧可控制目标到达时间。'
          : camera ? (hasStart ? '使用首帧' : '使用单张参考图') +
            (camera === 'lock' ? '同时引导片头和片尾。' : '生成裁切构图作为关键帧。拉远和平移会裁切起始画面。')
          : '这里用起止构图引导运镜。整体动作大小可在上方「运动幅度」调节。'}
      </p>
    </div>
  </section>;
}
