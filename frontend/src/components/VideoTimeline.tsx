import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pause, Play } from 'lucide-react';

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function VideoTimeline({ player, seconds }: {
  player: RefObject<HTMLVideoElement>;
  seconds: number;
}) {
  const [duration, setDuration] = useState(seconds);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const pending = useRef<number | null>(null);

  useEffect(() => {
    const video = player.current!;
    const sync = () => {
      if (Number.isFinite(video.duration)) setDuration(video.duration);
      if (pending.current !== null && video.readyState >= video.HAVE_METADATA) {
        video.currentTime = Math.min(pending.current, video.duration);
        pending.current = null;
      }
      setTime(pending.current ?? video.currentTime);
      setPlaying(!video.paused);
    };
    const events = ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'play', 'pause'];
    events.forEach(name => video.addEventListener(name, sync));
    sync();
    return () => events.forEach(name => video.removeEventListener(name, sync));
  }, [player]);

  function seek(next: number) {
    const video = player.current!;
    video.pause();
    setTime(next);
    if (video.readyState >= video.HAVE_METADATA) {
      video.currentTime = next;
    } else {
      // Cards with posters do not load any video until the first interaction.
      pending.current = next;
      if (video.preload !== 'auto') {
        video.preload = 'auto';
        video.load();
      }
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2 bg-zinc-950 pl-1 pr-3 text-white">
      <button type="button" aria-label={playing ? '暂停预览' : '播放预览'}
        className="grid h-8 w-8 shrink-0 place-items-center rounded hover:bg-white/15"
        onClick={() => {
          const video = player.current!;
          if (!video.paused) return video.pause();
          void video.play().catch(err => {
            if (err.name !== 'AbortError') console.warn('视频预览失败', err.message);
          });
        }}>
        {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
      </button>
      <input type="range" min={0} max={duration} step={0.01} value={time}
        aria-label="视频预览进度" aria-valuetext={clock(time) + ' / ' + clock(duration)}
        className="min-w-0 flex-1 h-6 cursor-pointer touch-pan-y accent-sky-400"
        onChange={event => seek(event.currentTarget.valueAsNumber)} />
      <span className="text-[11px] tabular-nums whitespace-nowrap text-zinc-200">
        {clock(time)} / {clock(duration)}
      </span>
    </div>
  );
}
