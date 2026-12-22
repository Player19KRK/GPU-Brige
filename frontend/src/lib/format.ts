import { AspectRatio, DurationSec, GenerationMode, QualityTier } from '../types/studio';

export const RESOLUTION_MATRIX: Record<QualityTier, Record<AspectRatio, [number, number]>> = {
  '480p': {
    '16:9': [832, 480],
    '9:16': [480, 832],
    '1:1': [640, 640],
    '4:3': [640, 480],
  },
  '720p': {
    '16:9': [1280, 720],
    '9:16': [720, 1280],
    '1:1': [960, 960],
    '4:3': [960, 720],
  },
  '1080p': {
    '16:9': [1920, 1088],
    '9:16': [1088, 1920],
    '1:1': [1280, 1280],
    '4:3': [1440, 1088],
  },
};

export const MODE_LABELS: Record<GenerationMode, string> = {
  t2v: '文生视频',
  i2v: '图生视频',
  flf2v: '首尾帧过渡',
  v2v: '视频重绘',
};

export function getResolutionPreview(
  quality: QualityTier,
  ratio: AspectRatio,
  duration: DurationSec,
  fps = 16,
  matrix?: typeof RESOLUTION_MATRIX
): { width: number; height: number; frames: number } {
  const [width, height] = (matrix ?? RESOLUTION_MATRIX)[quality][ratio];
  return {
    width,
    height,
    frames: matrix ? duration * fps : duration * fps + 1,
  };
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec}秒前`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`;
}

export function detectMediaType(filename: string, mime = ''): 'image' | 'video' | 'audio' | null {
  const lower = filename.toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(lower)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/.test(lower)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg)$/.test(lower)) return 'audio';
  return null;
}
