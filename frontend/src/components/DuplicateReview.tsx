import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { MatchGroup, MatchImage, StudioApiClient } from '../lib/api';
import { SheetDialog } from './SheetPreview';
import { ZoomImage } from './ZoomImage';
import { formatBytes } from '../lib/format';

const reasons={resolution:'分辨率最高',detail:'同分辨率下更清晰',identical:'文件完全相同',tie:'分辨率和清晰度相同'};
const specs=(m:MatchImage)=>`${m.width} × ${m.height} · ${formatBytes(m.size)}`;

interface Props {
  groups:MatchGroup[];
  api:StudioApiClient;
  standalone?:boolean;
  onResolve:(excluded:string[],deleted:string[])=>void;
}

export function DuplicateReview({groups,api,standalone,onResolve}:Props){
  const [stage,setStage]=useState<'notice'|'overview'|'compare'|'confirm'>('notice');
  const [active,setActive]=useState(0);
  const [index,setIndex]=useState(0);
  const strip=useRef<HTMLDivElement>(null);
  const [returnTo,setReturnTo]=useState<'overview'|'compare'>('overview');
  const grid=useRef<HTMLDivElement>(null);
  const scroll=useRef(0);
  const all=groups.flatMap(g=>g.members);
  const defaults=groups.flatMap(g=>g.members.filter(m=>m.path!==g.recommended).map(m=>m.path));
  const [selected,select]=useState(()=>new Set(defaults));
  const [keepers,setKeepers]=useState(()=>groups.map(g=>g.recommended));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [removed,setRemoved]=useState<string[]>([]);
  const rows=groups.map((group,row)=>{
    const keep=group.members.find(m=>m.path===keepers[row])!;
    return {group,keep,others:group.members.filter(m=>m!==keep)};
  });
  const {group:current,keep:a,others}=rows[active];
  const b=others[index];
  const exact=groups.filter(g=>g.exact).length;
  const chosen=all.filter(m=>selected.has(m.path));
  const original=(path:string)=>api.resolveMediaUrl('/api/assets/raw?path='+encodeURIComponent(path));
  const thumb=(path:string)=>api.resolveMediaUrl('/api/assets/thumb?path='+encodeURIComponent(path));
  const close=()=>onResolve(removed,removed);
  const open=(row:number,candidate:number)=>{
    setActive(row);
    setIndex(candidate);
    setStage('compare');
  };
  const move=(step:number)=>{
    if(others.length>1)setIndex(prev=>(prev+step+others.length)%others.length);
    else {
      setIndex(0);
      setActive(prev=>(prev+step+groups.length)%groups.length);
    }
  };
  useLayoutEffect(()=>{
    if(stage==='compare'){
      strip.current?.querySelector('[data-current=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if(stage!=='overview' || !grid.current)return;
    grid.current.scrollTop=scroll.current;
    const card=grid.current.querySelector<HTMLButtonElement>('[data-current=true] button');
    card?.focus({preventScroll:true});
    card?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[stage,active,index]);
  useEffect(()=>{
    if(stage!=='compare' && stage!=='overview')return;
    const keydown=(e:KeyboardEvent)=>{
      if(e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)return;
      if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
        e.preventDefault();
        move(e.key==='ArrowRight'?1:-1);
      } else if(e.key==='ArrowUp' || e.key==='ArrowDown'){
        if(e.target instanceof HTMLInputElement && e.target.type==='range')return;
        e.preventDefault();
        setIndex(0);
        setActive(prev=>(prev+(e.key==='ArrowDown'?1:-1)+groups.length)%groups.length);
      }
    };
    window.addEventListener('keydown',keydown);
    return ()=>window.removeEventListener('keydown',keydown);
  },[stage,groups.length,others.length]);
  const swap=(row:number,candidate:MatchImage)=>{
    const {keep,group}=rows[row];
    const next=new Set(selected);
    next.add(keep.path);
    next.delete(candidate.path);
    select(next);
    setKeepers(prev=>prev.map((path,i)=>i===row ? candidate.path : path));
    setActive(row);
    setIndex(group.members.filter(m=>m!==candidate).indexOf(keep));
  };
  const toggle=(path:string,row:number)=>{
    const {keep,others:rest}=rows[row];
    if(path===keep.path){
      swap(row,rest.find(m=>!selected.has(m.path)) ?? rest[row===active?index:0]);
      return;
    }
    const next=new Set(selected);
    if(next.has(path))next.delete(path);
    else next.add(path);
    select(next);
  };
  const erase=async()=>{
    setBusy(true);
    try {
      const result=await api.removeCopies(chosen,all.filter(m=>!selected.has(m.path)));
      if(result.failed.length){
        setRemoved(result.deleted);
        setError('已删除 '+result.deleted.length+' 张，部分未删除。'+result.failed.map(f=>f.path+' · '+f.error).join('，'));
      } else onResolve(result.deleted,result.deleted);
    } catch(e) {
      setError((e instanceof Error?e.message:'未收到删除结果')+'。请刷新素材库核对后再操作。');
    } finally {setBusy(false)}
  };
  return <SheetDialog title={stage==='notice'?'发现重复图片':stage==='confirm'?'确认删除原图':stage==='overview'?'待删图片总览':'对比重复图片'}
    onClose={stage==='compare'?()=>setStage('overview'):close} busy={busy}>
    {stage==='notice' && <>
      <section className="sheet-intro">
        <h3>发现 {groups.length} 组，可去掉 {defaults.length} 张</h3>
        <p>文件完全相同 {exact} 组 · 画面高度相似 {groups.length-exact} 组</p>
        <p>默认保留像素最多的版本，像素数相同时优先保留更清晰的一张。可在对比后改选。</p>
      </section>
      <footer>
        <button type="button" className="sheet-tab" onClick={close}>全部保留</button>
        {!standalone && <button type="button" className="sheet-tab" onClick={()=>onResolve(defaults,[])}>仅本次跳过</button>}
        <button type="button" className="sheet-primary" onClick={()=>setStage('overview')}>查看待删列表</button>
      </footer>
    </>}
    {stage==='overview' && <>
      <div className="sheet-line dup-summary">
        <strong>{groups.length} 组 · {all.length} 张图片</strong>
        <span>点击小图对比 · ← → 切换图片 · ↑ ↓ 切换组</span>
      </div>
      <div className="dup-grid" ref={grid} onScroll={e=>{scroll.current=e.currentTarget.scrollTop}}>
        {rows.map(({group,keep,others:rest},row)=>{
          const tile=(m:MatchImage,i:number)=>{
            const primary=m===keep;
            return <div key={m.path} className={primary?'dup-keeper':'dup-option'}
              data-current={!primary && active===row && index===i} data-delete={selected.has(m.path)}>
              <button className="dup-photo" aria-label={primary?'查看保留图 '+m.path:'对比 '+m.path}
                onClick={()=>open(row,primary?(active===row?index:0):i)}>
                <img loading="lazy" src={thumb(m.path)} alt={m.name}/>
              </button>
              <div className="dup-meta">
                <span title={m.path}>{m.name}</span>
                <strong>{specs(m)}</strong>
                <div>
                  <label><input type="checkbox" aria-label={'删除 '+m.path} checked={selected.has(m.path)}
                    onChange={()=>toggle(m.path,row)}/>
                    {selected.has(m.path)?'待删除':'保留'}{m.path===group.recommended && !selected.has(m.path) && ' · 推荐'}
                  </label>
                  {!primary && selected.has(m.path) && <button className="dup-swap"
                    title="保留此图，原保留图改为待删除" onClick={()=>swap(row,m)}>换留这张</button>}
                </div>
              </div>
            </div>;
          };
          return <article key={group.recommended} data-multiple={rest.length>1} data-active={active===row}>
            <div className="dup-card-title">
              <strong>第 {row+1} 组 · {group.exact?'完全相同':'高度相似'}</strong>
              <span>{keep.path!==group.recommended?'已改选':reasons[group.reason]} · 待删 {rest.filter(m=>selected.has(m.path)).length} 张</span>
            </div>
            <div className="dup-row">
              {tile(keep,-1)}
              <div className="dup-options">{rest.map(tile)}</div>
            </div>
          </article>;
        })}
      </div>
    </>}
    {stage==='compare' && <>
      <div className="sheet-line">
        <button className="sheet-tab" onClick={()=>setStage('overview')}><ChevronLeft size={15}/>返回总览</button>
        <div className="dup-pages">
          <button aria-label="上一张" disabled={defaults.length<2} onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
          <span aria-live="polite">第 {active+1} 组 · {index+1} / {others.length} 张 · {current.exact?'完全相同':'高度相似'}</span>
          <button aria-label="下一张" disabled={defaults.length<2} onClick={()=>move(1)}><ChevronRight size={16}/></button>
        </div>
        <span>← → 切图 · ↑ ↓ 换组 · 滚轮缩放</span>
      </div>
      <div className="sheet-stage">
        <ZoomImage key={a.path} src={original(a.path)} alt={a.name}
          compare={{url:original(b.path),alt:b.name,leftInfo:specs(a),rightInfo:specs(b)}}/>
      </div>
      <div ref={strip} className="dup-files">
        {[a,...others].map((m,i)=><div key={m.path} data-current={m===b} data-delete={selected.has(m.path)}>
          <button title={m.path} disabled={m===a} onClick={()=>setIndex(i-1)}>
            <img src={thumb(m.path)} alt=""/>
            <span><strong>{specs(m)}</strong><br/>{m===a?'左图 · 保留':m===b?'右图':'对比'} · {m.path}</span>
          </button>
          <label><input type="checkbox" aria-label={'删除 '+m.path} checked={selected.has(m.path)}
            onChange={()=>toggle(m.path,active)}/>{selected.has(m.path)?'待删除':'保留'}
            {m.path===current.recommended && <span className="dup-reason">推荐 · {reasons[current.reason]}</span>}
          </label>
        </div>)}
      </div>
    </>}
    {(stage==='overview' || stage==='compare') && <footer>
        <span>已选 {chosen.length} 张 · 每组至少保留一张</span>
        <button onClick={()=>select(new Set())}>清空选择</button>
        <button onClick={()=>{select(new Set(defaults));setKeepers(groups.map(g=>g.recommended))}}>恢复默认</button>
        <button className="sheet-tab" onClick={close}>取消</button>
        <button className="sheet-primary dup-danger" disabled={!chosen.length} onClick={()=>{setReturnTo(stage);setStage('confirm')}}>
          <Trash2 size={14}/>删除已选 {chosen.length} 张</button>
      </footer>}
    {stage==='confirm' && <>
      <section className="sheet-intro">
        {error ? <p role="alert">{error}</p> : <>
          <h3>从 GPU 主机 永久删除这 {chosen.length} 张原图？</h3>
          <p>删除后无法撤销，引用这些原图的历史任务可能无法重试。已保存的拼图不会自动重做。</p>
          {groups.some(g=>!g.exact && g.members.some(m=>selected.has(m.path))) &&
            <p className="text-amber-600">包含相似图片，细节可能不同，请确认已经对比。</p>}
          <ul className="dup-list">{chosen.map(m=><li key={m.path}>{m.path} · {specs(m)}</li>)}</ul>
        </>}
      </section>
      <footer>{error ? <button onClick={close}>关闭并刷新</button> : <>
        <button disabled={busy} className="sheet-tab" onClick={()=>setStage(returnTo)}>返回改选</button>
        <button disabled={busy} className="sheet-primary dup-danger" onClick={erase}>
          {busy?'删除中…':'确认永久删除 '+chosen.length+' 张'}</button>
      </>}</footer>
    </>}
  </SheetDialog>;
}
