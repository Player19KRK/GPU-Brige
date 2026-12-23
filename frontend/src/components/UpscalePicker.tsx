import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronUp, Loader2 } from 'lucide-react';
import { Upscaler, WorkflowPreset } from '../types/studio';

export const names: Record<Upscaler, string> = {
  relayvsr: 'RelayVSR 2×', seedvr2: 'SeedVR2 7B', recavsr: 'ReCaVSR', flashvsr: 'FlashVSR+',
};

type Props = {
  preset: WorkflowPreset;
  value?: Upscaler;
  selected?: boolean;
  onActivate?: () => void;
  onPick: (model: Upscaler) => void | Promise<void>;
};

export function UpscalePicker({preset, value, selected, onActivate, onPick}: Props) {
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{left:number;bottom:number}>();
  const [pending, setPending] = useState(false);
  const current = value ?? preset.default_upscale!;
  const toggle = () => {
    if (pos) return setPos(undefined);
    const box = anchor.current!.getBoundingClientRect();
    setPos({left: Math.max(8, Math.min(window.innerWidth - 216, box.right - 208)),
            bottom: Math.min(window.innerHeight - 196, window.innerHeight - box.top + 7)});
  };
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(undefined);
    const outside = (e: Event) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target) && !anchor.current?.contains(e.target)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); anchor.current?.focus(); }
    };
    window.addEventListener('resize',close);
    document.addEventListener('scroll',outside,true);
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',key);
    menu.current?.querySelector('button')?.focus({preventScroll:true});
    return () => {
      window.removeEventListener('resize',close);
      document.removeEventListener('scroll',outside,true);
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',key);
    };
  },[pos]);
  async function pick(id: Upscaler) {
    setPos(undefined);
    anchor.current?.focus({preventScroll:true});
    setPending(true);
    try { await onPick(id); } finally { setPending(false); }
  }
  const menuProps = {ref:anchor, type:'button' as const, 'aria-expanded':!!pos, 'aria-haspopup':true, disabled:pending};
  return <>
    {onActivate ? (
      <button {...menuProps} onClick={() => selected ? toggle() : onActivate()}
        title={'720p 生成后放大 · ' + names[current] + ' · 再次点击选择模型'}
        className={'inline-flex items-center gap-0.5 px-1.5 sm:px-2 py-1 rounded-md text-xs touch-manipulation ' +
          (selected ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white font-semibold shadow-sm' : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200')}>
        1080p <ChevronUp size={12} aria-hidden />
      </button>
    ) : (
      <div className="inline-flex items-center text-xs rounded-lg bg-zinc-200/70 dark:bg-zinc-800">
        <button type="button" disabled={pending} onClick={() => pick(current)} title={names[current]}
          className="pl-2 pr-1 py-1 inline-flex items-center gap-1">
          {pending && <Loader2 size={12} className="animate-spin"/>}放大至 1080p
        </button>
        <button {...menuProps} className="px-1 py-1 border-l border-zinc-300 dark:border-zinc-700" onClick={toggle}
          aria-label="选择历史作品超分模型"><ChevronUp size={13}/></button>
      </div>
    )}
    {pos && createPortal(
      <div ref={menu} style={{...pos,maxHeight:'calc(100dvh - ' + (pos.bottom + 8) + 'px)'}}
        role="group" aria-label="超分模型" className="fixed z-[120] w-52 overflow-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white p-1.5 shadow-xl">
        <div className="text-[11px] text-zinc-500 px-2 py-1">{onActivate ? '720p 生成 → 1080p 超分' : '选择模型并放大至 1080p'}</div>
        {preset.upscale_models?.map(id => <button key={id} type="button" onClick={() => pick(id)}
          className="w-full text-left text-xs rounded-lg p-2 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800">
          <span className="flex-1">{names[id]}</span>
          {id===preset.default_upscale && <span className="text-[10px] text-emerald-600">推荐</span>}
          <Check size={14} className={id===current ? '' : 'invisible'}/>
        </button>)}
      </div>,document.body)}
  </>;
}
