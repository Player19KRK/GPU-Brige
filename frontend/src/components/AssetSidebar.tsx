import { LibraryMerge, useGroups } from './LibraryMerge';
import { AssetSort, orderAssets, savedSort } from './AssetSort';
import { useMarquee } from './useMarquee';
import type { StudioApiClient } from '../lib/api';
import { assetKey, isGroup, groupPrefix } from '../lib/sheets';
import React, { useEffect, useRef, useState } from 'react';
import {
  CheckSquare, Layers, Expand,
  ChevronRight,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetFile, AssetListResponse, MediaFilter } from '../types/studio';
import { formatBytes } from '../lib/format';

interface Props {
  api:StudioApiClient;
  onDeletedCopies:(paths:string[])=>void;
  onUseSelection:(assets:AssetFile[])=>void;
  supportsImageGuides: boolean;
  assetRoot: string;
  assetData: AssetListResponse;
  loading: boolean;
  uploadingCount: number;
  mediaFilter: MediaFilter;
  searchQuery: string;
  resolveMediaUrl: (url: string) => string;
  onNavigateFolder: (path: string) => void;
  onFilterChange: (filter: MediaFilter) => void;
  onSearchChange: (q: string) => void;
  onRefresh: () => void;
  onUploadFiles: (files: FileList | File[], targetFolder: string) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRename: (path: string, newName: string) => Promise<void>;
  onDeletePaths: (paths: string[]) => Promise<void>;
  onUseAsset: (asset: AssetFile, slot: 'start' | 'end' | 'ref' | 'image') => void;
  onPreviewAsset: (asset: AssetFile, visible:AssetFile[]) => void;
}

function aspectLabel(width: number | null, height: number | null) {
  if (!width || !height) return '—';
  let a = width, b = height;
  while (b) [a, b] = [b, a % b];
  return (width / a) + ':' + (height / a);
}

const FILTER_TABS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
];

export const AssetSidebar: React.FC<Props> = ({
  api, onUseSelection, onDeletedCopies, supportsImageGuides,
  assetRoot,
  assetData,
  loading,
  uploadingCount,
  mediaFilter,
  searchQuery,
  resolveMediaUrl,
  onNavigateFolder,
  onFilterChange,
  onSearchChange,
  onRefresh,
  onUploadFiles,
  onCreateFolder,
  onRename,
  onDeletePaths,
  onUseAsset,
  onPreviewAsset,
}) => {
  const detailDialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<AssetFile | null>(null);
  const showDetails = (asset: AssetFile) => {
    setDetails(asset);
    detailDialog.current?.showModal();
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const marquee=useMarquee(selectedPaths,setSelectedPaths,setSelectMode);
  const [merge,setMerge]=useState<AssetFile[] | null | 'check'>();
  const [expanded,setExpanded]=useState('');
  const [sort, setSort] = useState(savedSort);
  const list = useRef<HTMLDivElement>(null);
  const ordered = React.useMemo(() => orderAssets(assetData.files, assetData.folders, sort),
    [assetData.files, assetData.folders, sort]);
  const {index,candidates,problem,remember}=useGroups(assetData.files,api);
  const byId=new Map(assetData.files.map(f=>[assetKey(f),f]));
  const byPath=new Map(assetData.files.map(f=>[f.path,f]));
  const members=(path:string)=>(index.get(path)??[]).flatMap(id=>byId.get(id)??[]);
  const hidden=new Set([...index.values()].flat());
  const visible=ordered.files.filter(f=>!hidden.has(assetKey(f))).flatMap(f=>
    expanded===f.path ? [f,...members(f.path)] : [f]);
  const selectedImages=selectedPaths.flatMap(path=>{
    const f=byPath.get(path);
    return f?.media_type==='image'?[f]:[];
  });
  const originals=selectedImages.filter(f=>!isGroup(f) && !hidden.has(assetKey(f)));
  useEffect(()=>{
    setExpanded('');
    setSelectMode(false);
    setSelectedPaths([]);
    setMerge(undefined);
  },[assetData.current_path,mediaFilter,searchQuery]);
  const toggleSelected = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleBatchDelete = async () => {
    if (selectedPaths.length === 0) return;
    if (!window.confirm(`确定从大电脑永久删除选中的 ${selectedPaths.length} 个项目吗？`)) return;
    await onDeletePaths(selectedPaths);
    setSelectedPaths([]);
    setSelectMode(false);
  };

  const submitNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder(newFolderName.trim());
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPath || !renameValue.trim()) return;
    let next=renameValue.trim();
    const asset=byPath.get(renamingPath);
    if(asset && isGroup(asset) && !next.startsWith(groupPrefix))next=groupPrefix+next;
    await onRename(renamingPath, next);
    setRenamingPath(null);
    setRenameValue('');
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files, assetData.current_path);
    }
  };

  return (
    <aside
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragOver(false);
        }
      }}
      onDrop={handleDrop}
      className={`absolute inset-y-0 left-0 z-30 sm:relative sm:z-auto w-80 max-w-full xl:w-[340px] shrink-0 h-full flex flex-col border-r border-zinc-200/80 dark:border-zinc-800/80 bg-white dark:bg-zinc-950 transition-colors ${
        isDragOver ? 'ring-2 ring-inset ring-sky-500 bg-sky-50/40 dark:bg-sky-950/20' : ''
      }`}
    >
      {/* 拖拽上传覆盖提示 */}
      {isDragOver && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/85 dark:bg-zinc-950/85 backdrop-blur-sm pointer-events-none">
          <div className="p-4 rounded-2xl border-2 border-dashed border-sky-500 flex flex-col items-center gap-2 text-sky-600 dark:text-sky-400">
            <Upload className="w-8 h-8" />
            <p className="text-sm font-medium">松开即可传到大电脑当前目录</p>
            <p className="text-xs text-zinc-500">/{assetData.current_path || '素材根目录'}</p>
          </div>
        </div>
      )}

      {/* 顶部标题 & 快捷操作 */}
      <div className="p-3 border-b border-zinc-200/70 dark:border-zinc-800/70 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              素材库
            </span>
            {uploadingCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300 animate-pulse">
                上传中 {uploadingCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 transition-colors"
              title="从本机选择文件上传到大电脑"
            >
              <Upload className="w-3.5 h-3.5" />
              上传
            </button>
            <button
              title="智能合并当前文件夹" aria-label="智能合并当前文件夹" className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              onClick={()=>setMerge(null)}>
              <Layers size={16} />
            </button>
            <button
              onClick={() => setCreatingFolder((v) => !v)}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-colors"
              title="新建文件夹"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedPaths([]);
              }}
              className={`p-1.5 rounded-lg transition-colors ${
                selectMode
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900'
              }`}
              title="多选 · 也可从空白处拖动框选" aria-label="多选" aria-pressed={selectMode}
            >
              <CheckSquare className="w-4 h-4" />
            </button>
            <button
              onClick={onRefresh}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-colors"
              title="刷新远端目录"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                onUploadFiles(e.target.files, assetData.current_path);
                e.target.value = '';
              }
            }}
          />
        </div>

        {/* 搜索及排序 */}
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索素材文件名..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-zinc-100/90 dark:bg-zinc-900 border border-transparent focus:border-zinc-300 dark:focus:border-zinc-700 focus:bg-white dark:focus:bg-zinc-950 outline-none transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <AssetSort value={sort} onChange={next => {
            setSort(next);
            list.current?.scrollTo(0, 0);
          }} />
        </div>

        {/* 类型快筛 */}
        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onFilterChange(tab.id)}
              className={`py-1 text-[11px] font-medium rounded-md transition-all ${
                mediaFilter === tab.id
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 新建文件夹表单 */}
        {creatingFolder && (
          <form onSubmit={submitNewFolder} className="flex items-center gap-1.5 pt-1">
            <input
              autoFocus
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="输入新文件夹名称"
              className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 outline-none"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs rounded-lg bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 font-medium"
            >
              创建
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="p-1 text-zinc-400 hover:text-zinc-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

        {selectMode && (
          <div className="asset-actions">
            <span>已选 {selectedPaths.length}</span>
            <button onClick={()=>setSelectedPaths(visible.map(f=>f.path))}>全选</button>
            <button disabled={originals.length<2} onClick={()=>setMerge(originals)}
              title="只处理尚未合并的单图">智能合并</button>
            {supportsImageGuides && <button disabled={!selectedImages.length}
              onClick={()=>{onUseSelection(selectedImages);marquee.clear()}}>设为参考</button>}
            <button aria-label="批量删除" disabled={!selectedPaths.length} className="text-rose-500" onClick={handleBatchDelete}><Trash2 size={14}/></button>
            <button aria-label="结束多选" onClick={marquee.clear}><X size={15}/></button>
          </div>
        )}
        {problem && <p role="alert" className="text-xs text-amber-600">{problem}</p>}
      </div>

      {/* 面包屑路径导航 */}
      <div className="px-3 py-2 flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400 border-b border-zinc-100 dark:border-zinc-900 overflow-x-auto whitespace-nowrap">
        {assetData.breadcrumbs.map((bc, idx) => (
          <React.Fragment key={bc.path}>
            {idx > 0 && <ChevronRight className="w-3 h-3 shrink-0 text-zinc-400" />}
            <button
              onClick={() => onNavigateFolder(bc.path)}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors ${
                idx === assetData.breadcrumbs.length - 1
                  ? 'font-medium text-zinc-900 dark:text-zinc-100'
                  : ''
              }`}
            >
              {bc.name}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* 文件夹与文件网格 */}
      <div ref={list} {...marquee.events} className="asset-scroll flex-1 overflow-y-auto p-3 space-y-3 select-none">
        {/* 文件夹列表 */}
        {assetData.folders.length > 0 && (
          <div className="space-y-1">
            {ordered.folders.map((folder) => {
              const checked = selectedPaths.includes(folder.path);
              return (
                <div
                  key={folder.path} data-folder=""
                  className={`group flex items-center justify-between px-2.5 py-2 rounded-xl border transition-all cursor-pointer ${
                    checked
                      ? 'border-sky-400 bg-sky-50/50 dark:bg-sky-950/20'
                      : 'border-transparent hover:border-zinc-200 dark:hover:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900/70'
                  }`}
                  onClick={() =>
                    selectMode ? toggleSelected(folder.path) : onNavigateFolder(folder.path)
                  }
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Folder className="w-4 h-4 text-amber-500 shrink-0 fill-amber-500/20" />
                    {renamingPath === folder.path ? (
                      <form
                        onSubmit={submitRename}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1"
                      >
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => setRenamingPath(null)}
                          className="w-32 px-1.5 py-0.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 outline-none"
                        />
                      </form>
                    ) : (
                      <span className="text-xs font-medium truncate text-zinc-800 dark:text-zinc-200">
                        {folder.name}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-zinc-400 group-hover:hidden">
                      {folder.item_count} 项
                    </span>
                    <div
                      className="hidden group-hover:flex items-center gap-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => {
                          setRenamingPath(folder.path);
                          setRenameValue(folder.name);
                        }}
                        className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500"
                        title="重命名"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(`删除文件夹「${folder.name}」及其中全部文件？`)) {
                            onDeletePaths([folder.path]);
                          }
                        }}
                        className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-500"
                        title="删除文件夹"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 文件卡片网格 */}
        {assetData.files.length > 0 ? (
          <div className="grid grid-cols-2 gap-2.5">
            {visible.map((asset) => {
              const bundle=index.has(asset.path);
              const children=bundle?members(asset.path):[];
              const open=expanded===asset.path;
              const activate=()=>{
                if(selectMode)toggleSelected(asset.path);
                else if(children.length)setExpanded(open?'':asset.path);
                else onPreviewAsset(asset,visible);
              };
              const checked = selectedPaths.includes(asset.path);
              const thumbUrl = resolveMediaUrl(asset.thumbnail_url);
              const rawUrl = resolveMediaUrl(asset.file_url);
              return (
                <div
                  key={asset.path} data-asset={asset.path} data-group={bundle || undefined}
                  aria-expanded={bundle?open:undefined}
                  title={bundle ? (open?'点击收起原图':'点击展开原图，悬停可放大拼图') : asset.name}
                  tabIndex={0}
                  onContextMenu={(e) => { e.preventDefault(); showDetails(asset); }}
                  onKeyDown={(e) => {
                    if(e.target===e.currentTarget && (e.key==='Enter'||e.key===' ')){e.preventDefault();activate();return}
                    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault();
                      showDetails(asset);
                    }
                  }}
                  draggable={!selectMode}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-comfy-asset',
                      JSON.stringify({
                        path: asset.path,
                        name: asset.name,
                        previewUrl: thumbUrl,
                        mediaType: asset.media_type,
                      })
                    );
                  }}
                  onClick={e=>{
                    if(e.ctrlKey||e.metaKey||e.shiftKey){setSelectMode(true);toggleSelected(asset.path)}
                    else activate();
                  }}
                  className={`group relative rounded-xl overflow-hidden border transition-all cursor-pointer bg-zinc-50 dark:bg-zinc-900 ${
                    checked
                      ? 'border-sky-500 ring-2 ring-sky-500/25'
                      : 'border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                  }`}
                >
                  {/* 缩略图区域 */}
                  <div className="aspect-[4/3] bg-zinc-100 dark:bg-zinc-900 relative overflow-hidden">
                    {asset.media_type === 'image' && (
                      <img
                        draggable={false} src={thumbUrl}
                        alt={asset.name}
                        loading="lazy"
                        className={`w-full h-full ${bundle ? 'object-contain' : 'object-cover'} group-hover:scale-105 transition-transform duration-300`}
                      />
                    )}
                    {asset.media_type === 'video' && (
                      <video
                        src={rawUrl}
                        preload="none"
                        poster={thumbUrl}
                        muted
                        loop
                        playsInline
                        onMouseEnter={(e) => {
                          e.currentTarget.play().catch(() => {});
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.pause();
                          e.currentTarget.currentTime = 0;
                        }}
                        className="w-full h-full object-cover"
                      />
                    )}
                    {asset.media_type === 'audio' && (
                      <div className="w-full h-full flex items-center justify-center text-zinc-400">
                        <Music className="w-8 h-8" />
                      </div>
                    )}

                    {bundle && <span className="asset-bundle"><Layers size={11}/> {open?'收起':children.length+' 张'}</span>}
                    {checked && <span className="asset-order">{selectedPaths.indexOf(asset.path)+1}</span>}
                    {/* 类型小徽章 */}
                    {!bundle && <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-sm text-white text-[10px] flex items-center gap-1">
                      {asset.media_type === 'image' && <ImageIcon className="w-2.5 h-2.5" />}
                      {asset.media_type === 'video' && <Film className="w-2.5 h-2.5" />}
                      {asset.media_type === 'audio' && <Music className="w-2.5 h-2.5" />}
                    </span>}

                    {/* 悬停快捷按钮 */}
                    {!selectMode && (
                      <div
                        className="absolute inset-x-1.5 bottom-1.5 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-between gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {bundle && <button className="p-1 bg-black/70 rounded-lg text-white" title="放大拼图" aria-label="放大拼图" onClick={()=>onPreviewAsset(asset,visible)}><Expand size={13}/></button>}
                        <button
                          onClick={() =>
                            onUseAsset(asset, asset.media_type === 'video' ? 'ref' : supportsImageGuides ? 'image' : 'start')
                          }
                          className="flex-1 py-1 px-2 rounded-lg bg-zinc-900/90 hover:bg-zinc-900 text-white text-[10px] font-medium backdrop-blur-sm flex items-center justify-center gap-1 shadow"
                          title={asset.media_type === 'video' ? '填入参考视频' : supportsImageGuides ? '填入参考图' : '填入首帧槽位'}
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          {asset.media_type === 'video' || supportsImageGuides ? '设为参考' : '填入首帧'}
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm(bundle ? '删除这张拼图？保留并重新显示原图。' : `从大电脑永久删除「${asset.name}」？`)) {
                              onDeletePaths([asset.path]);
                            }
                          }}
                          className="p-1 rounded-lg bg-black/65 hover:bg-rose-600 text-white backdrop-blur-sm transition-colors"
                          title="删除素材"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 文件名与大小 */}
                  <div className="px-2 py-1.5">
                    {renamingPath === asset.path ? (
                      <form onSubmit={submitRename} onClick={(e) => e.stopPropagation()}>
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => setRenamingPath(null)}
                          className="w-full px-1 py-0.5 text-[11px] rounded border border-zinc-400 bg-white dark:bg-zinc-950 outline-none"
                        />
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-1">
                        <p
                          className="text-[11px] font-medium truncate text-zinc-800 dark:text-zinc-200"
                          title={asset.name}
                        >
                          {bundle ? asset.name.slice(groupPrefix.length).replace(/-[a-z0-9]+\.jpg$/i,'') : asset.name}
                        </p>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingPath(asset.path);
                            setRenameValue(asset.name);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          title="重命名"
                        >
                          <Pencil className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    )}
                    <p className="text-[10px] text-zinc-400 font-mono">
                      {formatBytes(asset.size_bytes)}
                      {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          assetData.folders.length === 0 && (
            <div className="py-12 px-4 text-center border border-dashed border-zinc-200 dark:border-zinc-800 rounded-2xl">
              <Upload className="w-7 h-7 text-zinc-300 dark:text-zinc-700 mx-auto mb-2" />
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">当前目录暂无素材</p>
              <p className="text-[11px] text-zinc-400 mt-1">
                直接把本机图片/视频拖到这里，或任意位置按 Ctrl+V 贴图
              </p>
            </div>
          )
        )}
      </div>

      {marquee.rect && <div className="fixed pointer-events-none z-50 border border-sky-500 bg-sky-400/20"
        style={{left:marquee.rect.x,top:marquee.rect.y,width:marquee.rect.width,height:marquee.rect.height}}/>}
      {marquee.menu && <div className="asset-popup" role="menu" style={{left:marquee.menu.x,top:marquee.menu.y}}>
        <button role="menuitem" onClick={()=>setMerge(null)}><Layers size={15}/>智能合并 · 当前文件夹</button>
        <button role="menuitem" onClick={()=>setMerge('check')}>检查重复图片</button>
        {originals.length>=2 && <button role="menuitem" onClick={()=>setMerge(originals)}>合并选中 {originals.length} 张</button>}
      </div>}
      {merge!==undefined && <LibraryMerge initial={merge==='check'?null:merge} standalone={merge==='check'} onDeletedCopies={onDeletedCopies} api={api} folder={assetData.current_path}
        candidates={candidates} remember={remember} onClose={()=>setMerge(undefined)} onSaved={()=>{marquee.clear();setExpanded('');onRefresh()}}/>}
      <dialog ref={detailDialog} aria-label="素材详情"
        onClick={(e) => { if (e.target === e.currentTarget) detailDialog.current?.close(); }}
        className="m-auto w-[28rem] max-w-[92vw] rounded-xl p-0 text-zinc-900 dark:bg-zinc-900 dark:text-white shadow-xl backdrop:bg-black/35">
        {details && <section className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold">素材详情</h2>
            <button aria-label="关闭详情" onClick={() => detailDialog.current?.close()}><X className="h-4 w-4" /></button>
          </div>
          <p className="break-all text-sm font-medium">{details.name}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt>分辨率</dt><dd>{details.width && details.height ? details.width + ' × ' + details.height : '—'}</dd>
            <dt>比例</dt><dd>{aspectLabel(details.width, details.height)}</dd>
            <dt>时长</dt><dd>{details.media_type === 'image' ? '不适用（图片）' : details.duration_sec != null ? details.duration_sec + ' 秒' : '未知'}</dd>
            <dt>大电脑路径</dt><dd className="break-all select-all">{assetRoot ? (assetRoot.replace(/[/\\]+$/, '') + '/' + details.path).split('/').join('\\') : '路径未获取'}</dd>
          </dl>
        </section>}
      </dialog>
    </aside>
  );
};
