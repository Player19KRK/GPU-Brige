import React from 'react';
import {
  Clapperboard,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  WifiOff,
} from 'lucide-react';
import { SystemStatus } from '../types/studio';

interface Props {
  systemStatus: SystemStatus | null;
  serverOnline: boolean;
  demoMode: boolean;
  darkMode: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onToggleDark: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<Props> = ({
  systemStatus,
  serverOnline,
  demoMode,
  darkMode,
  sidebarOpen,
  onToggleSidebar,
  onToggleDark,
  onOpenSettings,
}) => {
  const isRendering = serverOnline && systemStatus?.status === 'rendering';
  const isComfyDown = serverOnline && systemStatus?.status === 'comfy_offline';

  const statusColor = !serverOnline
    ? 'bg-zinc-400'
    : isComfyDown
      ? 'bg-amber-500'
      : isRendering
        ? 'bg-sky-500 animate-pulse'
        : 'bg-emerald-500';

  const statusLabel = !serverOnline
    ? '大电脑未连接'
    : isComfyDown
      ? 'ComfyUI 未启动'
      : isRendering
        ? `正在渲染 · 运行 ${systemStatus?.queue_running ?? 1}${
            (systemStatus?.queue_pending ?? 0) > 0 ? ` / 排队 ${systemStatus?.queue_pending}` : ''
          }`
        : '算力空闲就绪';

  return (
    <header className="h-14 shrink-0 px-2 sm:px-4 flex items-center justify-between border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md z-30">
      <div className="flex items-center gap-1 sm:gap-3">
        <button
          onClick={onToggleSidebar}
          className="p-1 sm:p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-colors"
          title={sidebarOpen ? '收起素材库' : '展开素材库'}
        >
          {sidebarOpen ? (
            <PanelLeftClose className="w-4 h-4" />
          ) : (
            <PanelLeftOpen className="w-4 h-4" />
          )}
        </button>

        <div className="flex items-center gap-1 sm:gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center shadow-sm">
            <Clapperboard className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-lg sm:text-xl leading-none whitespace-nowrap tracking-tight">GPU-Brige</span>
              {demoMode && (
                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                  演示模式
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 右侧：算力状态常驻灯 & 工具按钮 */}
      <div className="flex items-center gap-1 sm:gap-2.5">
        <button
          onClick={onOpenSettings}
          className="flex items-center gap-1 sm:gap-2.5 px-1.5 sm:px-3 py-1.5 rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/90 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors text-xs"
          title="配对与连接检查"
        >
          {!serverOnline ? (
            <WifiOff className="w-3.5 h-3.5 text-zinc-400" />
          ) : (
            <span className={`w-2 h-2 rounded-full ${statusColor}`} />
          )}
          <span className="sr-only sm:not-sr-only font-medium text-zinc-700 dark:text-zinc-200">{statusLabel}</span>
          {serverOnline && systemStatus?.vram_used_mb != null && systemStatus.vram_total_mb != null && (
            <span title="显存用量 / 总显存" className="whitespace-nowrap font-mono text-xs text-zinc-500">
              {(systemStatus.vram_used_mb / 1024).toFixed(1)}/{(systemStatus.vram_total_mb / 1024).toFixed(0)}G
            </span>
          )}
        </button>

        <button
          onClick={onToggleDark}
          className="p-1 sm:p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-colors"
          title={darkMode ? '切换浅色极简模式' : '切换深色暗房模式'}
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          onClick={onOpenSettings}
          className="p-1 sm:p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-900 transition-colors"
          title="远端连接设置"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
