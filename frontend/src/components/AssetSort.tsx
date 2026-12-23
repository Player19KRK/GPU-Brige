import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown } from 'lucide-react';
import type { AssetFile, AssetFolder } from '../types/studio';

const modes = [
  ['latest', '修改时间', '最新优先'],
  ['oldest', '修改时间', '最早优先'],
  ['name', '文件名', 'A → Z'],
  ['reverse', '文件名', 'Z → A'],
  ['largest', '文件大小', '从大到小'],
  ['smallest', '文件大小', '从小到大'],
  ['type', '文件类型', '按扩展名'],
  ['pixels', '分辨率', '从高到低'],
] as const;
type Mode = typeof modes[number][0];
const storageKey = 'studio.assetSort';
const names = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const extension = (file: AssetFile) => file.name.split('.').pop()!;
const pixels = (file: AssetFile) => (file.width ?? 0) * (file.height ?? 0);

export function savedSort(): Mode {
  const saved = localStorage.getItem(storageKey);
  return modes.find(([key]) => key === saved)?.[0] ?? 'name';
}

export function orderAssets(files: AssetFile[], folders: AssetFolder[], mode: Mode) {
  function order(a: AssetFile | AssetFolder, b: AssetFile | AssetFolder) {
    const byName = names.compare(a.name, b.name);
    if (mode === 'reverse') return -byName;
    if (mode === 'latest' || mode === 'oldest') {
      const delta = Date.parse(a.modified_at) - Date.parse(b.modified_at);
      return (mode === 'latest' ? -delta : delta) || byName;
    }
    if ('size_bytes' in a && 'size_bytes' in b) {
      if (mode === 'largest') return b.size_bytes - a.size_bytes || byName;
      if (mode === 'smallest') return a.size_bytes - b.size_bytes || byName;
      if (mode === 'type') return names.compare(extension(a), extension(b)) || byName;
      if (mode === 'pixels') return pixels(b) - pixels(a) || byName;
    }
    return byName;
  }
  return { files: [...files].sort(order), folders: [...folders].sort(order) };
}

export function AssetSort({ value, onChange }: { value: Mode; onChange: (mode: Mode) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [, label, direction] = modes.find(([key]) => key === value)!;

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return <div ref={root} className="relative shrink-0" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }} onKeyDown={e => {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    }
  }}>
    <button ref={button} type="button" aria-expanded={open} title={'排序 · ' + label + ' · ' + direction}
      className="flex h-full items-center gap-1 rounded-lg bg-zinc-100 px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
      onClick={() => setOpen(!open)}>
      <ArrowUpDown size={14} />排序<ChevronDown size={12} className={open ? 'rotate-180' : ''} />
    </button>
    {open && <div role="group" aria-label="素材排列方式"
      className="absolute right-0 top-full z-40 mt-1.5 w-52 max-h-[55dvh] overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
      {modes.map(([key, title, hint], i) => <div key={key}
        className={i && i % 2 === 0 ? 'mt-1 border-t border-zinc-100 pt-1 dark:border-zinc-800' : ''}>
        <button type="button" aria-pressed={key === value}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-zinc-100 aria-pressed:bg-sky-50 aria-pressed:text-sky-700 dark:hover:bg-zinc-800 dark:aria-pressed:bg-sky-950 dark:aria-pressed:text-sky-300"
          onClick={() => {
            onChange(key);
            localStorage.setItem(storageKey, key);
            setOpen(false);
            button.current?.focus();
          }}>
          <Check size={14} className={key === value ? '' : 'invisible'} />
          {title}<span className="ml-auto text-[11px] opacity-75">{hint}</span>
        </button>
      </div>)}
    </div>}
  </div>;
}
