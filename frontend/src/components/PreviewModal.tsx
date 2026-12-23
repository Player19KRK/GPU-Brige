import React, { useEffect } from 'react';
import { Download, RotateCcw, Scissors, X } from 'lucide-react';
import { FrameCapture, type CaptureAction } from './FrameCapture';
import { OutputUpscale, type UpscaleAction } from './UpscalePicker';
import { AssetFile, JobOutput, VideoJob, WorkflowPreset } from '../types/studio';
import { ZoomImage } from './ZoomImage';
import { MODE_LABELS } from '../lib/format';

export type PreviewTarget =
  | { kind: 'asset'; asset: AssetFile; images:AssetFile[] }
  | { kind: 'video'; job: VideoJob; output: JobOutput }
  | null;

interface Props {
  target: PreviewTarget;
  presets: WorkflowPreset[];
  onUpscale: UpscaleAction;
  onNavigate: (target:PreviewTarget)=>void;
  resolveMediaUrl: (url: string) => string;
  onClose: () => void;
  onRemixJob: (job: VideoJob) => void;
  onCapture: CaptureAction;
  onExtractLastFrame: (jobId: string, outputIndex: number) => void;
  allowReference: boolean;
  onUseAsset: (asset: AssetFile, slot: 'start' | 'end' | 'ref' | 'image') => void;
}

export const PreviewModal: React.FC<Props> = ({
  target, onNavigate, presets, onUpscale,
  resolveMediaUrl,
  onClose,
  onRemixJob,
  onExtractLastFrame, onCapture,
  allowReference, onUseAsset,
}) => {
  const player = React.useRef<HTMLVideoElement>(null);
  const images=target?.kind==='asset' && target.asset.media_type==='image' ? target.images : [];
  const position=target?.kind==='asset' ? images.findIndex(m=>m.path===target.asset.path) : -1;
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if(document.querySelector('dialog[open]'))return;
      if (e.key === 'Escape') onClose();
      if(position<0 || images.length<2 || e.altKey || e.metaKey || e.ctrlKey)return;
      if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
        e.preventDefault();
        const next=(position+(e.key==='ArrowRight'?1:-1)+images.length)%images.length;
        onNavigate({kind:'asset',asset:images[next],images});
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose, onNavigate, position, images]);

  if (!target) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/75 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-2xl"
      >
        {/* 头部 */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">
              {target.kind === 'asset' ? target.asset.name : target.output.filename}
            </p>
            <p className="text-[11px] text-zinc-500 font-mono">
              {target.kind === 'asset'
                ? target.asset.path
                : `${MODE_LABELS[target.job.mode]} · ${target.output.width}×${target.output.height} · ${target.output.duration_sec}s · Seed ${target.output.seed}`}
            </p>
          </div>
          {images.length>1 && <span className="ml-auto whitespace-nowrap text-xs text-zinc-500">← {position+1} / {images.length} →</span>}
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 媒体展示区 */}
        <div className="flex-auto bg-zinc-950 flex flex-col items-center justify-center min-h-0 max-h-[65dvh] overflow-hidden">
          {target.kind === 'asset' ? (
            target.asset.media_type === 'video' ? (
              <video ref={player} crossOrigin="anonymous" playsInline
                src={resolveMediaUrl(target.asset.file_url)}
                controls
                autoPlay
                className="w-full min-h-0 max-h-[65dvh] object-contain"
              />
            ) : target.asset.media_type === 'audio' ? (
              <audio src={resolveMediaUrl(target.asset.file_url)} controls autoPlay />
            ) : (
              <div className="h-[62dvh] w-full">
                <ZoomImage src={resolveMediaUrl(target.asset.file_url)} alt={target.asset.name} />
              </div>
            )
          ) : target.output.url ? (
            <video ref={player} data-fps={target.job.fps} crossOrigin="anonymous" playsInline
              src={resolveMediaUrl(target.output.url)}
              poster={resolveMediaUrl(target.output.thumbnail_url)}
              controls
              autoPlay
              loop
              className="w-full min-h-0 max-h-[65dvh] object-contain"
            />
          ) : (
            <img
              src={resolveMediaUrl(target.output.thumbnail_url)}
              alt={target.output.filename}
              className="max-w-full max-h-[65vh] object-contain"
            />
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
          {target.kind === 'video' ? (
            <>
              <p className="text-xs text-zinc-600 dark:text-zinc-300 line-clamp-2 flex-1">
                {target.job.prompt}
              </p>
              <div className="flex flex-wrap items-center gap-2 max-w-full">
                {target.output.url && <FrameCapture player={player} filename={target.output.filename} onCapture={onCapture} />}
                <button
                  onClick={() => {
                    onRemixJob(target.job);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  复用参数
                </button>
                <button
                  onClick={() => {
                    onExtractLastFrame(target.job.id, target.output.index);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <Scissors className="w-3.5 h-3.5 text-sky-500" />
                  截尾帧接力
                </button>
                <OutputUpscale job={target.job} output={target.output} presets={presets} onUpscale={onUpscale} />
                {target.output.url && (
                  <a
                    href={resolveMediaUrl(target.output.download_url || target.output.url)}
                    download={target.output.filename}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 text-white dark:bg-white dark:text-zinc-950"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载 MP4
                  </a>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="text-xs text-zinc-500">{target.asset.media_type==='image' ? '滚轮缩放 · 按住左键拖动 · 双击复位' : '可将此远端素材直接填入生成槽位'}</span>
              <div className="flex flex-wrap items-center gap-2">
                {target.asset.media_type === 'video' &&
                  <FrameCapture player={player} filename={target.asset.name} onCapture={onCapture} />}
                {target.asset.media_type === 'image' && (
                  <>
                    {allowReference && <button className="text-xs font-medium" onClick={()=>{
                      onUseAsset(target.asset,'image');
                      onClose();
                    }}>添加参考图</button>}
                    <button
                      onClick={() => {
                        onUseAsset(target.asset, 'start');
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-950"
                    >
                      填入首帧
                    </button>
                    <button
                      onClick={() => {
                        onUseAsset(target.asset, 'end');
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      填入尾帧
                    </button>
                  </>
                )}
                {target.asset.media_type === 'video' && (
                  <button
                    onClick={() => {
                      onUseAsset(target.asset, 'ref');
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-950"
                  >
                    填入参考视频
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
