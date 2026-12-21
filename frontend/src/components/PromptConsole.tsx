import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Film,
  ImagePlus,
  Plus,
  Check,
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
  QualityTier,
  SlotMedia,
  WorkflowPreset,
} from '../types/studio';
import { getResolutionPreview, MODE_LABELS } from '../lib/format';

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
  referenceSlot: SlotMedia | null;
  startSlot: SlotMedia | null;
  endSlot: SlotMedia | null;
  refVideoSlot: SlotMedia | null;
  submitting: boolean;
  enhancing: boolean;
  onModeChange: (mode: GenerationMode) => void;
  onPromptChange: (val: string) => void;
  onNegativePromptChange: (val: string) => void;
  onDurationChange: (val: DurationSec) => void;
  onAspectRatioChange: (val: AspectRatio) => void;
  onQualityChange: (val: QualityTier) => void;
  onCountChange: (val: BatchCount) => void;
  onMotionStrengthChange: (val: number) => void;
  onSeedTextChange: (val: string) => void;
  onWorkflowIdChange: (val: string) => void;
  onDropFileToSlot: (file: File, slot: 'start' | 'end' | 'ref' | 'image') => void;
  onDropRemoteAssetToSlot: (media: SlotMedia, slot: 'start' | 'end' | 'ref' | 'image') => void;
  onClearSlot: (slot: 'start' | 'end' | 'ref' | 'image') => void;
  onEnhancePrompt: () => void;
  onSubmit: () => void;
}

const MODES: GenerationMode[] = ['t2v', 'i2v', 'flf2v', 'v2v'];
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
  slotKey: 'start' | 'end' | 'ref' | 'image';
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
  referenceSlot,
  startSlot,
  endSlot,
  refVideoSlot,
  submitting,
  enhancing,
  onModeChange,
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
  const [menuOpen, setMenuOpen] = useState(false);
  const modeMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: PointerEvent) => { if (!modeMenu.current?.contains(e.target as Node)) setMenuOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); modeMenu.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  const modeWorkflows = workflows.filter((w) => w.mode === mode);
  const selectedWorkflow = modeWorkflows.find(w => workflowId ? w.id === workflowId : w.is_default);
  const guides = !!selectedWorkflow?.supports_image_guides;
  const resPreview = getResolutionPreview(quality, aspectRatio, duration, selectedWorkflow?.fps);

  const canSubmit =
    !submitting &&
    !(guides && referenceSlot?.uploading) &&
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
      <div className="pointer-events-auto max-w-4xl mx-auto rounded-2xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-console dark:shadow-console-dark border border-zinc-200/90 dark:border-zinc-800 p-3.5 space-y-3">
        {/* 顶行：场景模式切换 + 实时分辨率安全预览 */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div ref={modeMenu} className="relative">
              <button type="button" aria-expanded={menuOpen} aria-controls="generation-modes"
                onClick={() => setMenuOpen(v => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium dark:border-zinc-700">
                {MODE_LABELS[mode]}<ChevronUp className="h-3.5 w-3.5" />
              </button>
              {menuOpen && <div id="generation-modes" aria-label="生成模式"
                className="studio-popover absolute bottom-full left-0 z-30 mb-2 min-w-32 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                {MODES.filter(m => workflows.some(w => w.mode === m)).map(m =>
                  <button key={m} type="button" aria-pressed={mode === m}
                    onClick={() => { onModeChange(m); setMenuOpen(false); modeMenu.current?.querySelector('button')?.focus(); }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
                    {MODE_LABELS[m]}{mode === m && <Check className="h-3.5 w-3.5" />}
                  </button>)}
              </div>}
            </div>
            {guides && (['start', 'end'] as const).map(slot =>
              <DropSlot key={slot} mini label={slot === 'start' ? '首帧' : '尾帧'} accept="image/*" slotKey={slot}
                media={slot === 'start' ? startSlot : endSlot} onFile={f => onDropFileToSlot(f, slot)}
                onRemote={m => onDropRemoteAssetToSlot(m, slot)} onClear={() => onClearSlot(slot)} />)}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono">
            <span>
              输出 {resPreview.width}×{resPreview.height} · {selectedWorkflow?.fps ?? 16} fps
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

            <label className="space-y-1">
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
            </label>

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

            <label className="sm:col-span-3 space-y-1">
              <span className="text-[11px] text-zinc-500">反向提示词（可选）</span>
              <input
                type="text"
                value={negativePrompt}
                onChange={(e) => onNegativePromptChange(e.target.value)}
                placeholder="例如：模糊、变形、闪烁、水印、低画质..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 outline-none"
              />
            </label>
          </div>
        )}

        {/* 中行：素材拖拽槽位 + 提示词输入框 */}
        <div className="flex items-stretch gap-2.5">
          {guides && (
            <DropSlot label="参考图" accept="image/*" slotKey="image" media={referenceSlot}
              onFile={f => onDropFileToSlot(f, 'image')} onRemote={m => onDropRemoteAssetToSlot(m, 'image')}
              onClear={() => onClearSlot('image')} />
          )}
          {((mode === 'i2v' && !guides) || mode === 'flf2v') && (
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
              onClick={onEnhancePrompt}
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

        {/* 底行：胶囊式傻瓜参数栏 + 生成按钮 */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <label className="inline-flex items-center gap-2 text-xs">
              时长<input aria-label="视频时长" type="range" min={3} max={8} step={1} value={duration}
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
                  {q.label}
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
