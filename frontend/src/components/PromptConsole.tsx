import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Film,
  ImagePlus,
  Plus,
  Loader2,
  Send,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  BatchCount,
  DurationSec,
  GenerationMode,
  GenerationProfile,
  QualityTier,
  SlotMedia,
  WorkflowPreset,
} from '../types/studio';
import { ReferenceModes, type RefControls } from './SheetPreview';
import { ReferenceStack } from './ReferenceStack';
import { getResolutionPreview } from '../lib/format';

interface Props {
  mode: GenerationMode;
  prompt: string;
  negativePrompt: string;
  duration: DurationSec;
  aspectRatio: AspectRatio;
  quality: QualityTier;
  count: BatchCount;
  motionStrength: number;
  seedText: string;
  workflowId: string;
  workflows: WorkflowPreset[];
  referencePlan: RefControls;
  references: SlotMedia[];
  onAddReferences: (items: (File | SlotMedia)[]) => void;
  onRemoveReference: (index: number) => void;
  onMakePrimary: (index:number) => void;
  refSize: 'match' | 'max';
  onRefSizeChange: (size: 'match' | 'max') => void;
  profile: GenerationProfile;
  onProfileChange: (value: GenerationProfile) => void;
  minDuration: DurationSec;
  maxDuration: DurationSec;
  startSlot: SlotMedia | null;
  endSlot: SlotMedia | null;
  refVideoSlot: SlotMedia | null;
  submitting: boolean;
  enhancing: boolean;
  onPromptChange: (val: string) => void;
  onNegativePromptChange: (val: string) => void;
  onDurationChange: (val: DurationSec) => void;
  onAspectRatioChange: (val: AspectRatio) => void;
  onQualityChange: (val: QualityTier) => void;
  onCountChange: (val: BatchCount) => void;
  onMotionStrengthChange: (val: number) => void;
  onSeedTextChange: (val: string) => void;
  onWorkflowIdChange: (val: string) => void;
  onDropFileToSlot: (file: File, slot: 'start' | 'end' | 'ref') => void;
  onDropRemoteAssetToSlot: (media: SlotMedia, slot: 'start' | 'end' | 'ref') => void;
  onClearSlot: (slot: 'start' | 'end' | 'ref') => void;
  onEnhancePrompt: (structure?: boolean) => void;
  onSubmit: () => void;
}

const RATIOS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:3'];
const QUALITIES: { id: QualityTier; label: string }[] = [
  { id: '480p', label: '草稿 480p' },
  { id: '720p', label: '高清 720p' },
  { id: '1080p', label: '超清 1080p' },
];
const COUNTS: BatchCount[] = [1, 2, 4];

const DropSlot: React.FC<{
  label: string;
  accept: string;
  mini?: boolean;
  slotKey: 'start' | 'end' | 'ref';
  media: SlotMedia | null;
  onFile: (file: File) => void;
  onRemote: (media: SlotMedia) => void;
  onClear: () => void;
}> = ({ label, accept, media, mini, onFile, onRemote, onClear }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);

    const remoteRaw = e.dataTransfer.getData('application/x-comfy-asset');
    if (remoteRaw) {
      try {
        const parsed = JSON.parse(remoteRaw) as SlotMedia;
        if (accept.startsWith(parsed.mediaType)) onRemote(parsed);
        return;
      } catch {
        // fallback to file drop
      }
    }
    const file = e.dataTransfer.files?.[0];
    if (file && (!file.type || file.type.startsWith(accept.split("/")[0] + "/"))) onFile(file);
  };

  return (
    <div
      role="button" aria-label={label} tabIndex={0}
      onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); inputRef.current?.click(); } }}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={handleDrop}
      className={`relative ${mini ? 'w-11 h-11 guide-slot' : 'w-20 sm:w-28 h-[74px]'} ${over && mini ? 'guide-slot-over' : ''} shrink-0 rounded-xl border border-dashed flex flex-col items-center justify-center cursor-pointer overflow-hidden transition-all ${
        over
          ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/40 scale-[1.02]'
          : media
            ? 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900'
            : 'border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-500 bg-zinc-50/80 dark:bg-zinc-900/60'
      }`}
      title={media ? label + ' · ' + media.name : label + ' · 点击或拖入素材'}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />

      {media ? (
        <>
          {media.mediaType === 'video' ? (
            <video src={media.previewUrl} muted className="w-full h-full object-cover" />
          ) : (
            <img src={media.previewUrl} alt={media.name} className="w-full h-full object-cover" />
          )}

          {media.uploading && (
            <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center text-white text-[10px] gap-1">
              <Upload className="w-3.5 h-3.5 animate-bounce" />
              <span>上传 {media.progress ?? 0}%</span>
            </div>
          )}

          <span className="absolute bottom-0 inset-x-0 px-1.5 py-0.5 bg-black/60 text-white text-[9px] truncate">
            {label}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            className="absolute top-1 right-1 p-0.5 rounded-full bg-black/70 hover:bg-rose-600 text-white transition-colors"
            title="移除素材"
          >
            <X className="w-3 h-3" />
          </button>
        </>
      ) : (
        <div className="flex flex-col items-center gap-1 px-2 text-center text-zinc-400">
          {mini ? <Plus className="w-4 h-4" /> : accept.includes('video') ? (
            <Film className="w-4 h-4" />
          ) : (
            <ImagePlus className="w-4 h-4" />
          )}
          <span className="text-[10px] font-medium leading-tight text-zinc-500 dark:text-zinc-400">
            {label}
          </span>
        </div>
      )}
    </div>
  );
};

export const PromptConsole: React.FC<Props> = ({
  mode,
  prompt,
  negativePrompt,
  duration,
  aspectRatio,
  quality,
  count,
  motionStrength,
  seedText,
  workflowId,
  workflows,
  referencePlan, references, onAddReferences, onRemoveReference, onMakePrimary,
  refSize, onRefSizeChange, profile, onProfileChange, minDuration, maxDuration,
  startSlot,
  endSlot,
  refVideoSlot,
  submitting,
  enhancing,
  onPromptChange,
  onNegativePromptChange,
  onDurationChange,
  onAspectRatioChange,
  onQualityChange,
  onCountChange,
  onMotionStrengthChange,
  onSeedTextChange,
  onWorkflowIdChange,
  onDropFileToSlot,
  onDropRemoteAssetToSlot,
  onClearSlot,
  onEnhancePrompt,
  onSubmit,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const modeWorkflows = workflows.filter((w) => w.mode === mode);
  const selectedWorkflow = modeWorkflows.find(w => workflowId ? w.id === workflowId : w.is_default);
  const guides = mode === 't2v' ? workflows.some(w => w.mode === 'i2v' && w.supports_image_guides)
    : !!selectedWorkflow?.supports_image_guides;
  const isH3 = selectedWorkflow?.id === 'h3_t2v' || selectedWorkflow?.id === 'h3_i2v';
  const grain = /(?<!no )(?<!without )\bfilm grain\b|(?<!无)(?<!不要)胶片颗粒感?/i;
  const matrix = selectedWorkflow?.resolution_matrix;
  const resPreview = getResolutionPreview(quality, aspectRatio, duration, selectedWorkflow?.fps, matrix);
  const profiles = selectedWorkflow?.generation_profiles;
  const active = [resPreview.width, resPreview.height];
  const canvas = active.map(n => Math.ceil(n / 32) * 32).join('×');
  const sampleFrames = Math.ceil((duration * 24 - 5) / 17) * 17 + 5;

  const referenceSlot = references[0];
  const canSubmit =
    !submitting && !!selectedWorkflow && duration >= minDuration && duration <= maxDuration &&
    !(guides && (references.some(item => item.uploading) || referencePlan.checking || referencePlan.scanError)) &&
    !startSlot?.uploading &&
    !endSlot?.uploading &&
    !refVideoSlot?.uploading &&
    prompt.trim().length > 0 &&
    (mode === 't2v' ||
      (mode === 'i2v' && (guides ? !!(referenceSlot || startSlot || endSlot) : !!startSlot)) ||
      (mode === 'flf2v' && !!startSlot && !!endSlot) ||
      (mode === 'v2v' && !!refVideoSlot));

  const missingHint =
    mode === 'i2v' && !startSlot && !(guides && (referenceSlot || endSlot))
      ? (guides ? '请添加参考图、首帧或尾帧' : '请先拖入首帧图片')
      : mode === 'flf2v' && (!startSlot || !endSlot)
        ? '请拖入首帧与尾帧图片'
        : mode === 'v2v' && !refVideoSlot
          ? '请先拖入参考视频'
          : !prompt.trim()
            ? '请输入画面描述'
            : '';

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-4 pt-8 bg-gradient-to-t from-zinc-50 via-zinc-50/90 to-transparent dark:from-zinc-950 dark:via-zinc-950/90">
      <div data-prompt-console className="pointer-events-auto max-h-[85dvh] overflow-y-auto max-w-4xl mx-auto rounded-2xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-console dark:shadow-console-dark border border-zinc-200/90 dark:border-zinc-800 p-3.5 space-y-3">
        {/* 顶行：自动识别输入 + 实时分辨率安全预览 */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div data-mode={mode} className="flex items-center gap-2">
            {guides && (['start', 'end'] as const).map(slot =>
              <DropSlot key={slot} mini label={slot === 'start' ? '首帧' : '尾帧'} accept="image/*" slotKey={slot}
                media={slot === 'start' ? startSlot : endSlot} onFile={f => onDropFileToSlot(f, slot)}
                onRemote={m => onDropRemoteAssetToSlot(m, slot)} onClear={() => onClearSlot(slot)} />)}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 font-mono">
            {isH3 && <button type="button" className="font-sans text-sky-700 dark:text-sky-300 disabled:opacity-50"
              disabled={enhancing || !prompt.trim() || /integrated_multimodal_description:|subject_definitions:/.test(prompt)}
              title="按素材整理为 H3 模板，保留原文，默认自然环境声、无配乐。请核对后生成。"
              onClick={() => onEnhancePrompt(true)}>H3 模板</button>}
            {isH3 && grain.test(prompt) && (
              <button type="button" className="font-sans text-amber-700 dark:text-amber-300 underline"
                title="将提示词中的胶片颗粒替换为低噪点、纹理稳定的描述"
                onClick={() => onPromptChange(prompt.replace(grain, match =>
                  /film/i.test(match) ? 'clean low-noise footage, temporally stable textures' : '低噪点画面，运动时纹理稳定'))}>
                胶片颗粒改为低噪点
              </button>
            )}
            <span>
              {isH3 && <>{canvas} · {sampleFrames} 帧 → </>}输出 {resPreview.width}×{resPreview.height} · {selectedWorkflow?.fps ?? 16} fps
            </span>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-sans text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <SlidersHorizontal className="w-3 h-3" />
              高级
              {showAdvanced ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronUp className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>

        {/* 折叠高级选项 */}
        {showAdvanced && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200/70 dark:border-zinc-800 text-xs">
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-500">ComfyUI 工作流模板</span>
              <select
                value={workflowId}
                onChange={(e) => onWorkflowIdChange(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 outline-none"
              >
                <option value="">自动选用默认模板</option>
                {modeWorkflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>

            {isH3 ? (
              <div className="space-y-1 text-zinc-500">
                {referenceSlot && <label className="block">
                  <input type="checkbox" checked={refSize === 'max'} onChange={e => onRefSizeChange(e.target.checked ? 'max' : 'match')} />
                  保留参考细节（max，短边上限 2048，较慢）
                </label>}
                <p>{referenceSlot ? '按提交后的图号引用 <Picture 1> 等。默认 match 限制每张图的像素面积。' : '首尾帧等比适配，比例不同会镜像补边。H3 只使用正向提示。'}</p>
              </div>
            ) : <label className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-500">
                <span>运动幅度 / 重绘强度</span>
                <span className="font-mono">{motionStrength} / 10</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={motionStrength}
                onChange={(e) => onMotionStrengthChange(Number(e.target.value))}
                className="w-full accent-zinc-900 dark:accent-white"
              />
            </label>}

            <label className="space-y-1">
              <span className="text-[11px] text-zinc-500">随机种子 Seed（留空随机）</span>
              <input
                type="number"
                value={seedText}
                onChange={(e) => onSeedTextChange(e.target.value)}
                placeholder="随机"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 outline-none font-mono"
              />
            </label>

            {isH3 && <div className="sm:col-span-3 text-[11px] leading-5 text-zinc-500">
              {referenceSlot ? '用 <Subject 1> 说明取自哪张图。详细描述通常写 350–500 个英文单词。' :
                startSlot && endSlot ? '写清从首帧到尾帧连续发生的变化。' : endSlot ? '按时间线收束到尾帧。' : startSlot ? '从首帧构图和主体开始写。' : '用英文说明风格、构图、动作与运镜方向、幅度和速度。'}
              {' 首镜 [Shot 1]，切镜如 [Shot 2] At 00:03.500。对白如 (S1) says: <d>[Chinese] 茶泡好了。</d>。'}
            </div>}
            {!isH3 && <label className="sm:col-span-3 space-y-1">
              <span className="text-[11px] text-zinc-500">反向提示词（可选）</span>
              <input
                type="text"
                value={negativePrompt}
                onChange={(e) => onNegativePromptChange(e.target.value)}
                placeholder="例如：模糊、变形、闪烁、水印、低画质..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 outline-none"
              />
            </label>}
          </div>
        )}

        {/* 中行：素材拖拽槽位 + 提示词输入框 */}
        <div className="flex items-stretch gap-2.5">
          {guides && (
            <ReferenceStack images={references} onAdd={onAddReferences} onRemove={onRemoveReference}
              onMakePrimary={referencePlan.mode==='hero' ? onMakePrimary : undefined} />
          )}
          {(((mode === 'i2v' || mode === 't2v') && !guides) || mode === 'flf2v') && (
            <DropSlot
              label="拖入首帧图"
              accept="image/*"
              slotKey="start"
              media={startSlot}
              onFile={(f) => onDropFileToSlot(f, 'start')}
              onRemote={(m) => onDropRemoteAssetToSlot(m, 'start')}
              onClear={() => onClearSlot('start')}
            />
          )}

          {mode === 'flf2v' && (
            <DropSlot
              label="拖入尾帧图"
              accept="image/*"
              slotKey="end"
              media={endSlot}
              onFile={(f) => onDropFileToSlot(f, 'end')}
              onRemote={(m) => onDropRemoteAssetToSlot(m, 'end')}
              onClear={() => onClearSlot('end')}
            />
          )}

          {mode === 'v2v' && (
            <DropSlot
              label="拖入参考视频"
              accept="video/*"
              slotKey="ref"
              media={refVideoSlot}
              onFile={(f) => onDropFileToSlot(f, 'ref')}
              onRemote={(m) => onDropRemoteAssetToSlot(m, 'ref')}
              onClear={() => onClearSlot('ref')}
            />
          )}

          <div className="relative flex-1">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
                  e.preventDefault();
                  onSubmit();
                }
              }}
              placeholder={
                mode === 't2v'
                  ? '用大白话描述想生成的画面与镜头运动...（Ctrl+Enter 快速生成）'
                  : '描述希望画面怎么动、镜头怎么推拉、光影怎么变化...（Ctrl+V 可直接贴图）'
              }
              className="w-full h-full min-h-[74px] resize-none px-3.5 py-2.5 pr-3 pb-8 sm:pr-24 sm:pb-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200 dark:border-zinc-800 focus:border-zinc-400 dark:focus:border-zinc-600 outline-none text-sm leading-relaxed"
            />
            <button
              type="button"
              disabled={enhancing || !prompt.trim()}
              onClick={() => onEnhancePrompt()}
              className="absolute right-2 bottom-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-500 disabled:opacity-40 transition-all shadow-sm"
              title="让 AI 把大白话润色为专业镜头提示词"
            >
              {enhancing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Wand2 className="w-3 h-3 text-amber-500" />
              )}
              润色
            </button>
          </div>
        </div>

        {guides && references.length > 1 && (
          <ReferenceModes controls={referencePlan} disabled={submitting || references.some(item=>item.uploading)} />
        )}

        {profiles && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div role="group" aria-label="生成档位" className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
              {(['fast', 'balanced', 'quality'] as const).map(id => (
                <button type="button" key={id} aria-pressed={profile === id} onClick={() => onProfileChange(id)}
                  className={`rounded-md px-3 py-1.5 text-xs transition-colors ${profile === id
                    ? 'bg-zinc-900 font-medium text-white shadow-sm dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-700'}`}>
                  {profiles[id].label}
                </button>
              ))}
            </div>
            <span aria-live="polite" className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {profiles[profile].description}{quality === '1080p' && ' · 实验直采，最长 ' + maxDuration + ' 秒'}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <label className="inline-flex items-center gap-2 text-xs">
              时长<input aria-label="视频时长" type="range" min={minDuration} max={maxDuration} step={1} value={duration}
                aria-valuetext={duration + ' 秒'} onChange={e => onDurationChange(Number(e.target.value) as DurationSec)}
                className="w-20 accent-zinc-800 dark:accent-zinc-200" />
              <output className="min-w-6 tabular-nums">{duration} 秒</output>
            </label>

            {/* 比例 */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800/80">
              {RATIOS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onAspectRatioChange(r)}
                  className={`px-2 py-1 rounded-md font-mono text-[11px] transition-all ${
                    aspectRatio === r
                      ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white font-semibold shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            {/* 画质 */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800/80">
              {QUALITIES.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onQualityChange(q.id)}
                  className={`px-2 py-1 rounded-md text-[11px] transition-all ${
                    quality === q.id
                      ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white font-semibold shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {isH3 ? q.id : q.label}
                </button>
              ))}
            </div>

            {/* 数量 */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800/80">
              {COUNTS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onCountChange(c)}
                  className={`px-2 py-1 rounded-md font-mono text-[11px] transition-all ${
                    count === c
                      ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white font-semibold shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                  title={`生成 ${c} 条`}
                >
                  ×{c}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={!canSubmit}
            onClick={onSubmit}
            title={missingHint || '提交至大电脑 ComfyUI 生成 (Ctrl+Enter)'}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                提交中...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                立即生成
                <Send className="w-3 h-3 ml-0.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
