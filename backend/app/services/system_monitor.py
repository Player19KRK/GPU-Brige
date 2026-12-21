import asyncio
import csv
import subprocess

import httpx


def gpu():
    try:
        line = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"],
            text=True, timeout=2, stderr=subprocess.DEVNULL).splitlines()[0]
        name, used, total = next(csv.reader([line], skipinitialspace=True))
        return name.strip(), int(used), int(total)
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return None, None, None


class Monitor:
    def __init__(self, state):
        self.state = state
        self.wake = asyncio.Event()

    async def status(self):
        s = self.state
        gpu_task = asyncio.create_task(asyncio.to_thread(gpu))
        try:
            remote = await s.comfy.queue()
            running, pending = len(remote["queue_running"]), len(remote["queue_pending"])
            connected = True
        except (OSError, httpx.HTTPError, ValueError, KeyError):
            running, pending, connected = 0, 0, False
        name, used, total = await gpu_task
        counts = dict(s.db.conn.execute("SELECT status,count(*) FROM jobs WHERE status IN ('running','queued') GROUP BY status"))
        running = max(running, counts.get("running", 0))
        return dict(status=("rendering" if running else "idle") if connected else "comfy_offline",
                    comfyui_connected=connected, gpu_name=name, vram_used_mb=used, vram_total_mb=total,
                    queue_running=running, queue_pending=pending + counts.get("queued", 0),
                    asset_root="assets", version="1.0.0")

    async def run(self):
        while True:
            self.wake.clear()
            if self.state.hub.clients:
                self.state.hub.emit("system_status", await self.status())
            try:
                await asyncio.wait_for(self.wake.wait(), timeout=5)
            except asyncio.TimeoutError:
                continue
