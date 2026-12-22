import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { AssetFile } from '../types/studio';
import { DuplicateReview } from './DuplicateReview';
import type { MatchGroup, StudioApiClient } from '../lib/api';
import { asPhoto, assetKey, groupFile, isGroup, processImages, readGroup, suggestGroups, type Analysis, type Sheet } from '../lib/sheets';
import { planSheet, type SheetPlan } from '../lib/sheetLayout';
import { SheetDialog, ResultView, busyLabel } from './SheetPreview';

type Group = { members:AssetFile[]; checked:boolean; saved?:boolean };
const group = (members:AssetFile[]):Group=>({members,checked:true});

export function useGroups(files:AssetFile[],api:StudioApiClient) {
  const [index,setIndex]=useState<Map<string,string[]>>(new Map());
  const [problem,setProblem]=useState('');
  const cache=useRef(new Map<string,string[]>());
  const load = async (list:AssetFile[], report?:(msg:string)=>void) => {
    const groups=new Map<string,string[]>();
    for (const file of list.filter(isGroup)) {
      const key=file.path+assetKey(file);
      let members=cache.current.get(key);
      if(!members) {
        try {
          members=await readGroup(api.resolveMediaUrl(file.file_url));
        } catch(e) {
          if(!report)throw e;
          report(file.name+' 无法展开，已显示原图。'+(e instanceof Error?e.message:'读取失败'));
          continue;
        }
        cache.current.set(key,members);
      }
      groups.set(file.path,members);
    }
    return groups;
  };
  useEffect(()=>{
    let live=true;
    setProblem('');
    setIndex(prev=>new Map([...prev].filter(([path])=>files.some(f=>f.path===path))));
    load(files,msg=>{if(live)setProblem(msg)}).then(data=>{if(live)setIndex(data)});
    return ()=>{live=false};
  },[files,api]);
  const candidates=async (folder:string)=>{
    const {files:list}=await api.listAssets(folder,'image');
    const covered=new Set(Array.from((await load(list)).values()).flat());
    return list.filter(f=>!isGroup(f) && !covered.has(assetKey(f)));
  };
  const remember=(file:AssetFile,members:AssetFile[])=>{
    cache.current.set(file.path+assetKey(file),members.map(assetKey));
  };
  return {index,candidates,problem,remember};
}

interface Props {
  standalone:boolean;
  onDeletedCopies:(paths:string[])=>void;
  initial: AssetFile[] | null;
  folder:string;
  api:StudioApiClient;
  candidates:(folder:string)=>Promise<AssetFile[]>;
  onClose:()=>void;
  remember:(file:AssetFile,members:AssetFile[])=>void;
  onSaved:()=>void;
}

export function LibraryMerge({initial,folder,api,candidates,remember,onClose,onSaved,standalone,onDeletedCopies}:Props) {
  const [review,setReview]=useState<MatchGroup[]>();
  const [files,setFiles]=useState<AssetFile[]>([]);
  const [groups,setGroups]=useState<Group[]>([]);
  const [active,setActive]=useState(0);
  const [trim,setTrim]=useState(true);
  const [phase,setPhase]=useState<'ready'|'scan'|'edit'|'save'|'done'>('ready');
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [preview,setPreview]=useState<Sheet>();
  const [failed,setFailed]=useState('');
  const scan=useRef<AbortController>();
  const measurements=useRef(new Map<AssetFile,Analysis>());
  const plans=useRef(new Map<string,SheetPlan>());
  const keyOf=(g:Group)=>JSON.stringify([trim,...g.members.map(assetKey)]);
  const sheets=useRef(new Map<string,Sheet>());
  const current=groups[active];
  const saving=phase==='save';
  const picked=groups.filter(g=>g.checked && !g.saved && g.members.length>=2);
  const saved=groups.filter(g=>g.saved).length;
  const used=new Set(groups.flatMap(g=>g.members.map(a=>a.path)));
  const loose=files.filter(f=>!used.has(f.path));
  const photo=(f:AssetFile)=>asPhoto(f,s=>api.resolveMediaUrl(s));
  const render=async (g:Group, signal?:AbortSignal)=>{
    const key=keyOf(g);
    const cached=sheets.current.get(key);
    if(cached)return cached;
    const result=await processImages({action:'compose',photos:g.members.map(photo),trim},signal);
    if(sheets.current.size>=8)sheets.current.clear();
    sheets.current.set(key,result);
    plans.current.set(key,result.plan);
    return result;
  };
  useEffect(()=>()=>scan.current?.abort(),[]);
  useEffect(()=>{
    setPreview(undefined);
    setFailed('');
    if(phase!=='edit'|| !current || current.members.length<2)return;
    const controller = new AbortController();
    render(current,controller.signal).then(s=>{if(!controller.signal.aborted)setPreview(s)},e=>{
      if(!controller.signal.aborted)setFailed(e.message);
    });
    return ()=>controller.abort();
  },[current?.members,trim,phase]);

  const start=async(approved?:AssetFile[])=>{
    setPhase('scan');
    setError('');
    const controller=new AbortController();
    scan.current=controller;
    try {
      setStatus('读取当前文件夹…');
      const list=approved ?? initial ?? (standalone ?
        (await api.listAssets(folder,'image')).files.filter(f=>!isGroup(f)) : await candidates(folder));
      const sorted=initial ? list : [...list].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
      if(sorted.length<2){
        setPhase('ready');setError(standalone?'没有可对比的图片。':'剩余图片不足两张，无法合并。');return;
      }
      setFiles(sorted);
      if(!approved){
        setStatus('GPU 主机 正在检查重复图片…');
        const check=await api.inspectImages(sorted.map(f=>f.path),controller.signal);
        if(check.groups.length){setReview(check.groups);return}
        if(standalone){setPhase('ready');setError('未发现重复图片。');return}
      }
      if(initial && sorted.length<=9){
        setGroups([group(sorted)]);
      } else {
        setStatus('正在识别商品视角…');
        const features=await processImages({action:'analyse',photos:sorted.map(photo)},controller.signal,
          n=>setStatus(`本地分析 ${n} / ${sorted.length}`));
        sorted.forEach((file,i)=>measurements.current.set(file,features[i]));
        const plans=suggestGroups(sorted,features);
        setGroups(plans.map(ids=>group(ids.map(i=>sorted[i]))));
      }
      setPhase('edit');
    } catch(e) {
      if(controller.signal.aborted)return;
      setPhase('ready');setError(e instanceof Error ? e.message : '读取素材失败');
    }
  };
  const saveGroup=async (g:Group)=>{
    if(api.getConfig().demoMode){
      return api.uploadAsset(await groupFile(await render(g),g.members),folder);
    }
    // 已预览的组沿用确切坐标，未打开的组直接复用分析阶段的轮廓。
    let plan=plans.current.get(keyOf(g));
    if(!plan && measurements.current.size){
      plan=planSheet(g.members.map(file=>{
        const measured=measurements.current.get(file)!;
        return trim ? measured : {box:{x:0,y:0,w:1,h:1},ratio:measured.fullRatio};
      }));
    }
    return api.saveSheet(folder,g.members,plan ?? (await render(g)).plan);
  };
  const save=async()=>{
    setPhase('save');
    setError('');
    let completed=0;
    const progress=()=>setStatus(`GPU 主机 正在用原图合成 · 已保存 ${completed} / ${picked.length}`);
    progress();
    // 最多同时合成两张。等同批请求全部结束，失败时准确显示已经保存的数量。
    for(let i=0;i<picked.length;i+=2){
      const results=await Promise.allSettled(picked.slice(i,i+2).map(async g=>{
        const file=await saveGroup(g);
        remember(file,g.members);
        completed++;
        progress();
        setGroups(prev=>prev.map(item=>item===g ? {...item,saved:true} : item));
      }));
      const failure=results.find(result=>result.status==='rejected');
      if(failure){
        setError(failure.reason.message+'。请刷新核对已保存的拼图后再操作。');
        break;
      }
    }
    setPhase('done');
    onSaved();
  };
  const update=(members:AssetFile[])=>{
    setGroups(prev=>prev.map((g,i)=>i===active?group(members):g));
  };
  const addGroup=()=>{
    setGroups([...groups,group([])]);
    setActive(groups.length);
  };
  const first=(file:AssetFile)=>update([file,...current.members.filter(m=>m!==file)]);
  if(review)return <DuplicateReview groups={review} api={api} standalone={standalone}
    onResolve={(excluded,deleted)=>{
      onDeletedCopies(deleted);
      const left=files.filter(f=>!excluded.includes(f.path));
      setReview(undefined);
      if(standalone || left.length<2){onClose();return}
      void start(left);
    }}/>;
  return <SheetDialog title={standalone?'检查重复图片':'智能合并'} onClose={onClose} busy={saving}>
    {phase==='ready' && <section className="sheet-intro">
      <h3>{initial ? `已选 ${initial.length} 张图片` : '分析当前文件夹的全部图片'}</h3>
      <p className="truncate" title={folder}>素材库{folder && ' / '+folder} · 不含子文件夹</p>
      {standalone ? <p>检查单图和已折叠的原图，跳过拼图本身。已保存的拼图不会被改写。</p> : <>
      <p>{initial && initial.length<=9 ? '按选择顺序拼成一张，可在预览中调整。' :
        '按文件名、主体颜色和比例匹配同款视角，优先三张一组。未匹配的图片保留单张。'}</p>
      <p>本机分析和预览，确认后由 GPU 主机 直接用原图合成。原图仅折叠显示，点击拼图即可展开。</p></>}
      {error && <p role="alert" className="text-rose-500">{error}</p>}
    </section>}
    {(phase==='scan'||saving) && <div className="sheet-intro text-center" role="status">{status}</div>}
    {phase==='edit' && <>
      <div className="sheet-line">
        <span>共 {files.length} 张 · {groups.length} 组 · {loose.length} 张未分组</span>
        <label><input type="checkbox" checked={trim} onChange={e=>setTrim(e.target.checked)}/> 自动裁边</label>
      </div>
      <div className="merge-work">
        <div className="merge-groups">
          {groups.map((g,i)=><div key={i} className="merge-group" data-current={i===active}>
            <input type="checkbox" aria-label={`保存第 ${i+1} 组`} checked={g.checked} disabled={g.members.length<2}
              onChange={e=>setGroups(groups.map((v,j)=>i===j?{...v,checked:e.target.checked}:v))}/>
            <button onClick={()=>setActive(i)}>
              <span>第 {i+1} 组 · {g.members.length} 张</span>
              <span className="flex gap-1">{g.members.slice(0,3).map(f=><img key={f.path} src={photo(f).thumb} alt={f.name}/>)}</span>
            </button>
          </div>)}
          <button className="sheet-tab" onClick={addGroup}>＋ 新建组</button>
        </div>
        <div className="merge-editor">
          <div className="sheet-stage">
            {current?.members.length>=2 ? failed || (preview ? <ResultView sheet={preview}/> : busyLabel)
              : <span>{groups.length?'从下方添加至少两张图片':'未发现可靠的匹配，可新建组或手动选择图片。'}</span>}
          </div>
          {current && <div className="merge-strip">
            <span>组内顺序<br/>点击置首</span>
            {current.members.map(f=><div key={f.path} className="relative">
              <button title={f.name+' · 点击置首'} onClick={()=>first(f)}><img src={photo(f).thumb} alt={f.name}/></button>
              <button className="merge-remove" aria-label={'移出 '+f.name} onClick={()=>update(current.members.filter(m=>m!==f))}><X size={12}/></button>
            </div>)}
          </div>}
          {!!loose.length && <div className="merge-strip"><span>未分组<br/>点击加入</span>
            {loose.map(f=><button key={f.path} title={f.name+' · 加入当前组'} disabled={current?.members.length>=9}
              onClick={()=>current?update([...current.members,f]):setGroups([group([f])])}>
              <img loading="lazy" src={photo(f).thumb} alt={f.name}/></button>)}
          </div>}
        </div>
      </div>
    </>}
    {phase==='done' && <div className="sheet-intro">
      <h3>已保存 {saved} 张拼图</h3>
      {error && <p role="alert" className="text-rose-500">{error}</p>}
      <p>原图已保留，点击带细边框的拼图可展开。</p>
    </div>}
    <footer>
      {phase==='edit' && groups.length>1 && <div className="flex gap-1">
        <button disabled={!active} aria-label="上一组" onClick={()=>setActive(active-1)}><ChevronLeft size={17}/></button>
        <span>{active+1} / {groups.length}</span>
        <button disabled={active>=groups.length-1} aria-label="下一组" onClick={()=>setActive(active+1)}><ChevronRight size={17}/></button>
      </div>}
      {!saving && <button onClick={onClose} className="sheet-tab">{phase==='done'?'完成':'取消'}</button>}
      {phase==='ready' && <button className="sheet-primary" onClick={()=>start()}>{standalone?'开始查重':initial && initial.length<=9?'预览拼合':'开始分析'}</button>}
      {phase==='edit' && <button className="sheet-primary" disabled={!picked.length || (current?.checked && current.members.length>=2 && !preview)}
        onClick={save}>确认保存 {picked.length} 张拼图</button>}
    </footer>
  </SheetDialog>;
}
