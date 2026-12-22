import type { Geometry, SheetPlan } from './sheetLayout';
import type { AssetFile } from '../types/studio';

export type RefMode = 'separate' | 'sheet' | 'hero';
export const modes = { separate:'独立参考', sheet:'智能拼合', hero:'主图 + 拼合' };
export type Photo = { name:string; url:string; thumb:string; file?:File };
export type Sheet = { blob:Blob; plan:SheetPlan; width:number; height:number; cropped:number };
export type Analysis = Geometry & { colors:number[]; fullRatio:number };
export type SheetRequest = { action:'analyse'; photos:Photo[] } | { action:'compose'; photos:Photo[]; trim:boolean };

export function processImages(request:SheetRequest & {action:'compose'}, signal?:AbortSignal):Promise<Sheet>;
export function processImages(request:SheetRequest & {action:'analyse'}, signal:AbortSignal, progress:(n:number)=>void):Promise<Analysis[]>;
export function processImages(request:SheetRequest, signal?:AbortSignal, progress?:(n:number)=>void) {
  return new Promise<Sheet | Analysis[]>((resolve,reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./sheetWorker.ts',import.meta.url), {type:'module'});
    const stop = () => {
      worker.terminate();
      signal?.removeEventListener('abort', cancel);
    };
    const cancel = () => { stop(); reject(signal?.reason); };
    signal?.addEventListener('abort',cancel);
    worker.onerror = e => { stop(); reject(new Error(e.message || '本地拼图组件启动失败，请刷新页面')); };
    worker.onmessage = ({data}) => {
      if ('progress' in data) { progress?.(data.progress); return; }
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.postMessage(request);
  });
}

export const groupPrefix = 'H3合并-';
export const isGroup = (a:AssetFile) => a.name.startsWith(groupPrefix) && /\.jpe?g$/i.test(a.name);
export const assetKey = (a:AssetFile) => a.name + '|' + a.size_bytes + '|' + a.modified_at;
export function asPhoto(a:AssetFile, resolve:(url:string)=>string):Photo {
  return {name:a.name,url:resolve(a.file_url),thumb:resolve(a.thumbnail_url || a.file_url)};
}

// 在 JPEG 的 APP15 段记录同目录原图标识，不改原文件，也不依赖某一台电脑的缓存。
const magic = 'H3S1:';
export async function groupFile(sheet:Sheet, members:AssetFile[]) {
  const meta = new TextEncoder().encode(magic + JSON.stringify(members.map(assetKey)));
  const len = meta.length + 2;
  const header = new Uint8Array([255,239,len >> 8,len & 255]);
  const jpeg = sheet.blob;
  if (jpeg.type !== 'image/jpeg' || len > 16382) throw new Error('无法写入拼图信息，请缩短文件名或减少张数');
  const stamp = Date.now().toString(36);
  return new File([jpeg.slice(0,2),header,meta,jpeg.slice(2)],
    groupPrefix + members[0].name.split('.')[0].slice(0,32) + '-' + stamp + '.jpg',{type:jpeg.type});
}

export async function readGroup(url:string):Promise<string[]> {
  const response = await fetch(url,{headers:{Range:'bytes=0-16385'}});
  if (!response.ok) throw new Error('无法读取拼图信息');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[2] !== 255 || bytes[3] !== 239) throw new Error('拼图未附带原图记录');
  const text = new TextDecoder().decode(bytes.subarray(6,4+bytes[4]*256+bytes[5]));
  if (!text.startsWith(magic)) throw new Error('无法识别拼图记录');
  const ids:unknown = JSON.parse(text.slice(magic.length));
  if (!Array.isArray(ids) || ids.length > 9 || !ids.every(v=>typeof v==='string')) throw new Error('原图列表损坏');
  return ids;
}

function family(name:string) {
  return name.toLowerCase().replace(/\.[^.]+$/,'')
    .replace(/(?:[\s_().（）-]*(?:正面|背面|正视图?|俯视图?|[左右]?侧[面视图]*|前视图|后视图|front|side|back|left|right|view|top|detail|\d+)[\s_().（）-]*)+$/gi,'')
    .trim();
}

export function suggestGroups(files:AssetFile[], features:Analysis[]) {
  const names = files.map(a=>family(a.name));
  const available = new Set(files.map((_,i)=>i));
  const groups:number[][] = [];
  for (const i of available) {
    const a = features[i];
    const candidates = Array.from(available).filter(j=>j>i).map(j=>{
      const b = features[j];
      const similar = a.colors.reduce((s,x,k)=>s+Math.min(x,b.colors[k]),0);
      const sameName = names[i] && names[i] === names[j] && !/^(img|dsc|image|pic|照片|图片)$/.test(names[i]);
      const score = similar - Math.min(.12,Math.abs(Math.log(a.ratio/b.ratio))*.08)
        + (sameName ? .68 : 0);
      return {j,score};
    }).filter(c=>c.score>=.65).sort((a,b)=>b.score-a.score);
    if (!candidates.length) continue;
    const group = [i,...candidates.slice(0,2).map(c=>c.j)].sort((a,b)=>a-b);
    groups.push(group);
    group.forEach(n=>available.delete(n));
  }
  return groups;
}
