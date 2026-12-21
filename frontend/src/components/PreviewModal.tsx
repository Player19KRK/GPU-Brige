import React, { useEffect } from 'react';
import { Download, RotateCcw, Scissors, X } from 'lucide-react';
import { AssetFile, JobOutput, VideoJob } from '../types/studio';
import { MODE_LABELS } from '../lib/format';

export type PreviewTarget =
  | { kind: 'asset'; asset: AssetFile }
  | { kind: 'video'; job: VideoJob; output: JobOutput }
  | null;

interface Props {
  target: PreviewTarget;
  resolveMediaUrl: (url: string) => string;
  onClose: () => void;
  onRemixJob: (job: VideoJob) => void;
  onExtractLastFrame: (jobId: string, outputIndex: number) => void;
  onUseAsset: (asset: AssetFile, slot: 'start' | 'end' | 'ref') => void;
}

export const PreviewModal: React.FC<Props> = ({
  target,
  resolveMediaUrl,
  onClose,
  onRemixJob,
  onExtractLastFrame,
  onUseAsset,
}) => {
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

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
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 媒体展示区 */}
        <div className="flex-1 bg-zinc-950 flex items-center justify-center min-h-[320px] max-h-[65vh] overflow-hidden">
          {target.kind === 'asset' ? (
            target.asset.media_type === 'video' ? (
              <video
                src={resolveMediaUrl(target.asset.file_url)}
                controls
                autoPlay
                className="max-w-full max-h-[65vh]"
              />
            ) : target.asset.media_type === 'audio' ? (
              <audio src={resolveMediaUrl(target.asset.file_url)} controls autoPlay />
            ) : (
              <img
                src={resolveMediaUrl(target.asset.file_url)}
                alt={target.asset.name}
                className="max-w-full max-h-[65vh] object-contain"
              />
            )
          ) : target.output.url ? (
            <video
              src={resolveMediaUrl(target.output.url)}
              poster={resolveMediaUrl(target.output.thumbnail_url)}
              controls
              autoPlay
              loop
              className="max-w-full max-h-[65vh]"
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
              <div className="flex items-center gap-2 shrink-0">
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
              <span className="text-xs text-zinc-500">可将此远端素材直接填入生成槽位</span>
              <div className="flex items-center gap-2">
                {target.asset.media_type === 'image' && (
                  <>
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
