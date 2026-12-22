import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Loader2 } from 'lucide-react';
import { createPortal } from 'react-dom';
import { ZoomImage } from './ZoomImage';
import { type Sheet, type RefMode, modes } from '../lib/sheets';
import './Sheets.css';

export function SheetDialog({ title, onClose, children, busy=false }:{
  title:string; onClose:()=>void; children:ReactNode; busy?:boolean;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return createPortal(<dialog aria-label={title} ref={ref} className="sheet-dialog"
    onCancel={e=>{e.preventDefault();if(!busy)onClose();}}
    onClick={e=>{if(!busy && e.target===e.currentTarget)onClose();}}>
    <div className="sheet-body">
      <header><strong>{title}</strong>
        <button aria-label="关闭" disabled={busy} onClick={onClose}><X size={18}/></button>
      </header>
      {children}
    </div>
  </dialog>, document.body);
}

export function ResultView({sheet}:{sheet:Sheet}) {
  const [url,setUrl]=useState('');
  useEffect(()=>{
    const u=URL.createObjectURL(sheet.blob);
    setUrl(u);
    return ()=>URL.revokeObjectURL(u);
  },[sheet]);
  return <div className="relative h-full">
    {url && <ZoomImage src={url} alt="拼合结果"/>}
    <span className="sheet-info">{sheet.width} × {sheet.height} · 裁边 {sheet.cropped} 张</span>
  </div>;
}

export const busyLabel = <span className="inline-flex items-center gap-2"><Loader2 size={16} className="animate-spin"/>正在本地处理…</span>;

export interface RefControls {
  checking:boolean; scanError?:string; retryScan:()=>void;
  mode:RefMode; setMode:(mode:RefMode)=>void;
  trim:boolean; setTrim:(value:boolean)=>void;
  sources:string[]; outputCount:number; getSheet?:()=>Promise<Sheet>;
}

export function ReferenceModes({controls,disabled}:{controls:RefControls;disabled:boolean}) {
  const { mode, setMode, sources, outputCount, getSheet, trim, setTrim }=controls;
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(0);
  const [sheet,setSheet]=useState<Sheet>();
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!open || !getSheet)return;
    let active=true;
    setSheet(undefined);
    setError('');
    getSheet().then(s=>{if(active)setSheet(s)},e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[open,getSheet]);
  const isSheet=!!getSheet && index===outputCount-1;
  return <div className="flex gap-2 flex-wrap items-center text-xs">
    <div className="sheet-segment" role="group" aria-label="参考图处理">
      {(Object.keys(modes) as RefMode[]).map(id=><button type="button" key={id}
        disabled={disabled} aria-pressed={mode===id} onClick={()=>setMode(id)}>{modes[id]}</button>)}
    </div>
    <span className="text-zinc-500 text-[11px]" aria-live="polite">{sources.length} 张 → 提交 {outputCount} 张</span>
    <button type="button" disabled={disabled || controls.checking} onClick={()=>{setIndex(outputCount-1);setOpen(true)}}
      className="text-sky-700 dark:text-sky-300 font-medium disabled:opacity-40">{getSheet?'预览拼合':'预览参考图'}</button>
    {controls.checking && <span role="status" className="text-zinc-500">正在查重…</span>}
    {controls.scanError && <button className="text-rose-500" onClick={controls.retryScan}>查重失败 · {controls.scanError} · 点击重试</button>}
    {open && <SheetDialog title="H3 参考图预览" onClose={()=>setOpen(false)}>
      <div className="sheet-line">
        <div className="flex gap-1 flex-wrap">
          {Array.from({length:outputCount},(_,i)=><button key={i} className="sheet-tab" aria-pressed={index===i} onClick={()=>setIndex(i)}>
            {getSheet && i===outputCount-1?'拼合图':mode==='hero' && !i?'主图':`图 ${i+1}`}
          </button>)}
        </div>
        {getSheet && <label><input type="checkbox" checked={trim} onChange={e=>setTrim(e.target.checked)}/> 自动裁边</label>}
      </div>
      <section className="sheet-stage">{isSheet ? error || (sheet ? <ResultView sheet={sheet}/> : busyLabel)
        : <ZoomImage src={sources[index]} alt={`第 ${index+1} 张参考图`}/>}</section>
      <footer><span>{getSheet ? mode==='hero'?'图 1 保留原图，图 2 合并其余视角。':'所有视角合并为图 1。'
        : mode==='hero'?'主图后只有一张图，直接保留两张原图。':'按编号使用每张原图。'} 预览不会上传拼图。</span>
        <button className="sheet-primary" onClick={()=>setOpen(false)}>完成</button>
      </footer>
    </SheetDialog>}
  </div>;
}
