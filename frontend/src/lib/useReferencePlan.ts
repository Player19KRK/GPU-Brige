import { useEffect, useMemo, useState } from 'react';
import type { SlotMedia } from '../types/studio';
import type { Inspection, StudioApiClient } from './api';
import { processImages, type RefMode, type Sheet } from './sheets';
import { planSheet } from './sheetLayout';

export function useReferencePlan(items:SlotMedia[], api:StudioApiClient, demo:boolean) {
  const [mode,setMode] = useState<RefMode>('hero');
  const [trim,setTrim] = useState(true);
  const [retry,refresh] = useState(0);
  const [checked,setChecked]=useState<{items:SlotMedia[]; data?:Inspection; error?:string}>();
  const [accepted,accept]=useState<SlotMedia[]>();
  const inspect=!demo && items.length>1 && items.every(item=>!item.uploading);
  const scan=checked?.items===items ? checked : undefined;
  const data=scan?.data;
  useEffect(()=>{
    if(!inspect)return;
    const ctrl=new AbortController();
    const timer=setTimeout(()=>{
      api.inspectImages(items.map(m=>m.path),ctrl.signal).then(
        result=>{if(!ctrl.signal.aborted)setChecked({items,data:result})},
        err=>{if(!ctrl.signal.aborted)setChecked({items,error:err.message})});
    },160);
    return ()=>{clearTimeout(timer);ctrl.abort()};
  },[inspect,items,api,retry]);

  const plan=useMemo(()=>{
    const keep = mode === 'hero' ? 1 : mode === 'separate' ? items.length : 0;
    const sources = items.map(item=>demo || item.uploading ? item.previewUrl :
      api.resolveMediaUrl('/api/assets/raw?path='+encodeURIComponent(item.path)));
    const outputs = items.slice(0,keep).map(item=>item.path);
    const photos = items.map((item,i)=>({
      name:item.name, thumb:item.previewUrl, url:sources[i], file:item.localFile,
    })).slice(keep);
    let pending:Promise<Sheet> | undefined;
    let saved:Promise<string> | undefined;
    const getSheet = photos.length < 2 ? undefined : () => {
      pending ??= processImages({action:'compose',photos,trim}).catch(error=>{
        pending=undefined;
        throw error;
      });
      return pending;
    };
    const outputCount = getSheet ? keep+1 : items.length;
    let prepared:Promise<ReturnType<typeof planSheet>> | undefined;
    const prepare=()=>{
      prepared ??= processImages({action:'analyse',photos},new AbortController().signal,()=>{})
        .then(ms=>planSheet(ms.map(m=>trim?m:{box:{x:0,y:0,w:1,h:1},ratio:m.fullRatio})))
        .catch(error=>{prepared=undefined;throw error});
      return prepared;
    };
    const create=async (inspection?:Inspection)=>{
      if(demo){
        const {blob}=await getSheet!();
        const file=new File([blob],'H3-ref-'+Date.now()+'.jpg',{type:blob.type});
        return (await api.uploadAsset(file,'H3-参考拼图')).path;
      }
      if(!inspection)throw new Error('请等待参考图检查完成');
      // 预览过就复用相同坐标。直接生成只分析缩略图，原图始终由 GPU 主机 读取。
      const layout=pending ? (await pending).plan : await prepare();
      const result=await api.saveReference(inspection.items.slice(keep),layout);
      return result.path;
    };
    const paths = async (inspection?:Inspection) => {
      if(!getSheet)return items.map(item=>item.path);
      saved ??= create(inspection).catch(error=>{saved=undefined;throw error});
      return [...outputs,await saved];
    };
    return {mode,setMode,trim,setTrim,outputCount,sources,getSheet,paths,prepare};
  },[items,api,demo,mode,trim]);
  const review=inspect && data?.groups.length && accepted!==items ? data.groups : undefined;
  useEffect(()=>{
    if(!data || review || !plan.getSheet)return;
    plan.prepare().catch(err=>console.warn('预排版失败，提交时将重试',err));
  },[data,review,plan]);
  return {...plan,paths:()=>plan.paths(data),review,accept:(next=items)=>accept(next),
    checking:inspect && !scan,scanError:inspect ? scan?.error : undefined,
    retryScan:()=>{setChecked(undefined);refresh(n=>n+1)}};
}
