import { useEffect, useState, FormEvent } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { StudioConfig } from '../types/studio';

interface Props {
  open: boolean;
  config: StudioConfig;
  onClose: () => void;
  onSave: (cfg: StudioConfig) => void;
}

interface Report {
  nodes: number;
  models: number;
  ready: boolean;
  missing_nodes: string[];
  missing_models: string[];
}

export function SettingsModal({ open, onClose, onSave, config }: Props) {
  const [code, setCode] = useState('');
  const [paired, setPaired] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setMessage('');
    setReport(null);
    try {
      if (e && !paired) {
        const result = await fetch('/api/pair', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code.trim() }),
        });
        if (!result.ok) throw new Error('配对码无效或已过期，请重新生成。');
        setCode('');
      }
      const res = await fetch('/api/system/readiness');
      if (res.status === 401) {
        setPaired(false);
        return;
      }
      setPaired(true);
      if (!res.ok) throw new Error('无法读取工作流。请启动 ComfyUI，再运行 python bridge.py doctor 检查。');
      setReport(await res.json());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '连接失败，请检查网络');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open) void check();
    else setCode('');
  }, [open]);

  if (!open) return null;
  const step = !paired ? 1 : report?.ready ? 3 : 2;
  const enter = (demoMode: boolean) => { onSave({ demoMode }); onClose(); };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/50">
      <form onSubmit={check} role="dialog" aria-label="连接向导"
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-zinc-900 shadow-2xl p-6 space-y-5 text-sm">
        <div className="flex items-center justify-between">
          <strong>GPU-Brige · 连接向导</strong>
          <button type="button" aria-label="关闭" onClick={onClose}><X size={18}/></button>
        </div>
        <ol className="flex gap-2 text-xs">
          {['配对主机', '检查 ComfyUI', '开始创作'].map((label, i) => (
            <li key={label} className={'flex-1 border-t-2 pt-2 ' + (i < step ? 'border-teal-500' : 'opacity-50')}>
              {i + 1}　{label}
            </li>
          ))}
        </ol>
        {!paired ? (
          <div className="space-y-3">
            <p>在 GPU 电脑的项目目录运行下方命令。把显示的配对码填在这里，10 分钟内有效，只能用一次。</p>
            <code className="block p-3 rounded-lg bg-zinc-100 dark:bg-zinc-800">python bridge.py pair</code>
            <input className="w-full rounded-lg bg-transparent border p-3 font-mono" type="password"
              autoComplete="one-time-code" aria-label="一次性配对码" placeholder="一次性配对码"
              value={code} onChange={e => setCode(e.target.value)} required />
          </div>
        ) : report?.ready ? (
          <div className="space-y-2">
            <p className="flex gap-2 items-center font-semibold"><Check size={16}/>已找到 {report.nodes} 类节点和 {report.models} 项模型</p>
            <p>输入描述即可文生视频。放入参考图、首帧或尾帧后会自动切换到图生视频。建议先试 480p、3 秒、1 条。</p>
          </div>
        ) : report && (
          <div className="space-y-2 break-all">
            <strong>还需补齐以下项目</strong>
            {[...report.missing_nodes, ...report.missing_models].map(v => <div key={v} className="font-mono text-xs">{v}</div>)}
            <p>在 GPU 电脑上按 README 的模型表配置，重启 ComfyUI 后重新检查。</p>
          </div>
        )}
        {message && <p role="alert" className="text-rose-500">{message}</p>}
        <div className="flex flex-wrap justify-between gap-3 items-center">
          <button type="button" className="text-xs underline" onClick={() => enter(true)}>仅体验演示</button>
          {paired && !report?.ready && <button type="button" onClick={() => enter(false)}>查看素材</button>}
          {report?.ready ? <button type="button" onClick={() => enter(false)} className="bg-teal-700 text-white rounded-lg px-4 py-2">进入工作台</button> :
            <button type="submit" disabled={busy} className="bg-teal-700 text-white rounded-lg px-4 py-2 disabled:opacity-60">
              {busy ? <Loader2 size={18} className="animate-spin"/> : paired ? '重新检查' : '配对并检查'}
            </button>}
        </div>
        {config.demoMode && <p className="text-xs">当前处于演示模式，配对后选择进入工作台即可切换。</p>}
      </form>
    </div>
  );
}
