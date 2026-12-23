import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, Plus, X } from 'lucide-react';
import type { SlotMedia } from '../types/studio';
import './ReferenceStack.css';

export const REFERENCE_DRAG = 'application/x-comfy-reference';

function dragReference(event: React.DragEvent, image: SlotMedia) {
  event.dataTransfer.effectAllowed = 'copy';
  event.dataTransfer.setData(REFERENCE_DRAG, image.path);
}

export const MAX_REFERENCES = 9;

interface Props {
  images: SlotMedia[];
  onAdd: (items: (File | SlotMedia)[]) => void;
  onRemove: (index: number) => void;
  onMakePrimary?: (index:number) => void;
}

export function ReferenceStack({ images, onAdd, onRemove, onMakePrimary }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const count = images.length;
  const single = count === 1 && !images[0].uploading;
  const pending = images.filter(image => image.uploading).length;
  const pick = () => input.current?.click();

  // 控制台可独立滚动，展开层挂在 body，避免被裁掉。
  useLayoutEffect(() => {
    if (!open) return;
    if (!count) {
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    const consoleBox = anchor.current!.closest('[data-prompt-console]')!;
    const place = () => {
      const box = anchor.current!.getBoundingClientRect();
      const panel = tray.current!;
      const capacity = innerWidth < 600 ? 3 : 5;
      const cols = Math.ceil(count / Math.ceil(count / capacity));
      const rows = Math.ceil(count / cols);
      const gap = innerWidth < 600 ? 12 : 18;
      const width = Math.min(count <= 4 ? 172 : 148, (innerWidth - 44 + gap) / cols - gap);
      const height = Math.min(width * 0.88, (innerHeight - 56) / rows - gap);
      const left = Math.max(22, Math.min(box.left, innerWidth - 22 - cols * (width + gap) + gap));
      const gridHeight = rows * (height + gap) - gap;
      const consoleTop = consoleBox.getBoundingClientRect().top;
      const edge = consoleTop > gridHeight + 40 ? consoleTop : box.top;
      const top = Math.max(22, edge - gridHeight - 18);
      Object.assign(panel.style, {
        top: top + 'px', left: left + 'px', gap: gap + 'px',
        gridTemplateColumns: `repeat(${cols}, ${width}px)`, gridAutoRows: height + 'px',
      });
      panel.style.setProperty('--ref-height', height + 'px');
      panel.style.transformOrigin = `${box.left + box.width / 2 - left}px ${box.top + box.height / 2 - top}px`;
    };
    const outside = (e: PointerEvent) => {
      if (!tray.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(consoleBox);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, count]);

  const drop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    const data = event.dataTransfer;
    const asset = data.getData('application/x-comfy-asset');
    if (asset) {
      let media: SlotMedia;
      try {
        media = JSON.parse(asset);
      } catch {
        onAdd([]);
        return;
      }
      onAdd([media]);
    } else if (data.files.length) onAdd(Array.from(data.files));
  };

  return (
    <div ref={anchor} className="ref-anchor relative shrink-0 w-20 sm:w-28 h-[74px]"
      data-over={over}
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={drop}>
      <input ref={input} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.bmp" hidden
        onChange={e => { if (e.target.files?.length) onAdd(Array.from(e.target.files)); e.target.value = ''; }} />
      <button type="button" ref={trigger} aria-label="参考图" aria-expanded={open}
        draggable={single}
        onDragStart={e => single && dragReference(e, images[0])}
        title={single ? '拖入首帧或尾帧，点击查看参考图' : count ? `点击${open ? '收起' : '展开'}参考图（${count}/${MAX_REFERENCES}）` : `选择或拖入参考图，最多 ${MAX_REFERENCES} 张`}
        className="ref-deck" onClick={() => count ? setOpen(!open) : pick()}>
        {count ? <>
          {images.slice(0, 3).map((image, i) => (
            <img key={i} src={image.previewUrl} alt={image.name} draggable={false} />
          ))}
          <span className="ref-count" aria-live="polite">
            {pending ? `↑ ${count - pending}/${count}` : `${count}/${MAX_REFERENCES}`}
          </span>
        </> : <span className="flex flex-col gap-1 items-center text-zinc-500 dark:text-zinc-400 text-[11px]">
          <ImagePlus size={18} strokeWidth={1.65} />参考图
        </span>}
      </button>
      {count > 0 && count < MAX_REFERENCES &&
        <button type="button" className="ref-add" aria-label="添加参考图" title="添加参考图" onClick={pick}><Plus size={15} /></button>}
      {open && count > 0 && createPortal(
        <div className="ref-tray" ref={tray} data-dragging={dragging} role="group" aria-label="已选参考图">
          {images.map((image, i) => (
            <div className="ref-float" key={i} title={image.uploading ? image.name : image.name + ' · 可拖入首帧或尾帧'}>
              <div className="ref-photo" draggable={!image.uploading}
                onDragStart={e => dragReference(e, image)}
                onDrag={() => setDragging(true)}
                onDragEnd={() => setDragging(false)}>
                <img src={image.previewUrl} alt={image.name} draggable={false} />
                {onMakePrimary && i>0 && <button type="button" className="make-primary"
                  aria-label={`将参考图 ${i+1} 设为主图`} onClick={()=>onMakePrimary(i)}>设为主图</button>}
                <span className="ref-index">{onMakePrimary && i===0 && count>1 ? '主图' : i + 1}{image.uploading && ` · ${image.progress}%`}</span>
                <button type="button" className="ref-remove" aria-label={`移除参考图 ${i + 1}`}
                  onClick={() => onRemove(i)}><X size={14} /></button>
              </div>
            </div>
          ))}
        </div>, document.body)}
    </div>
  );
}
