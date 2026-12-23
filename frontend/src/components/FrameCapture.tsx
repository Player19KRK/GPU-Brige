import { useState, type RefObject } from 'react';
import { Camera, Loader2 } from 'lucide-react';

export type CaptureAction = (video: HTMLVideoElement, filename: string) => Promise<void>;

// 卡片只预载海报。首次直接截取时，等到视频帧就绪，拖动进度条时等定位完成。
function waitForFrame(video: HTMLVideoElement) {
  return new Promise<void>((resolve, reject) => {
    // 有封面时 loadeddata 可能早于第一帧绘制，显式定位后再读取。
    const loaded = () => {
      if (!video.seeking) video.currentTime = video.currentTime;
    };
    const finish = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', loaded);
      video.removeEventListener('seeked', ready);
      video.removeEventListener('error', failed);
    };
    const ready = () => {
      if (video.seeking || video.readyState < video.HAVE_CURRENT_DATA) return;
      finish();
      resolve();
    };
    const failed = () => {
      finish();
      reject(new Error('视频帧加载失败，请在预览中定位画面后重试'));
    };
    const timer = window.setTimeout(failed, 15000);
    video.addEventListener('loadeddata', loaded);
    video.addEventListener('seeked', ready);
    video.addEventListener('error', failed);
    if (video.readyState === video.HAVE_NOTHING) {
      video.preload = 'auto';
      video.load();
    }
  });
}

export async function captureFrame(video: HTMLVideoElement, filename: string) {
  video.pause();
  if (video.seeking || video.readyState < video.HAVE_CURRENT_DATA) await waitForFrame(video);
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法读取视频画面');
  ctx.drawImage(video, 0, 0);
  const name = filename.replace(/\.[^.]+$/, '').slice(0, 64);
  const time = video.currentTime.toFixed(3);
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('无法生成截帧图片');
  return new File([png], `frame_${name}_${time}s.png`, { type: 'image/png' });
}

export function FrameCapture({ player, filename, onCapture }: {
  player: RefObject<HTMLVideoElement>;
  filename: string;
  onCapture: CaptureAction;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <button type="button" disabled={saving}
      title="暂停并按视频原尺寸保存 PNG 到素材库当前文件夹"
      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 disabled:opacity-60"
      onClick={async () => {
        if (!player.current) return;
        setSaving(true);
        await onCapture(player.current, filename);
        setSaving(false);
      }}>
      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5 text-sky-500" />}
      {saving ? '保存中…' : '截取当前帧'}
    </button>
  );
}
