"""GPU-Brige launcher. Requires only the standard library before setup."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
ENV = BACKEND / ".env"
VENV = ROOT / ".venv"
PY = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def run(*args, cwd=ROOT):
    subprocess.run(args, cwd=cwd, check=True)


def get(url):
    with HTTP.open(url, timeout=4) as response:
        return json.load(response)


def free(host, port, kind=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET, kind) as sock:
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def choose_port(host, preferred, kind=socket.SOCK_STREAM):
    for port in [preferred, *range(38000, 38100)]:
        if free(host, port, kind):
            return port
    raise SystemExit("无法绑定此地址，请检查网卡和端口。")


def netbird():
    binary = os.getenv("NETBIRD_EXE") or shutil.which("netbird")
    if not binary:
        candidate = Path(os.getenv("ProgramFiles", "C:/Program Files")) / "NetBird/netbird.exe"
        if not candidate.is_file():
            raise SystemExit("未找到 NetBird。安装后重新打开终端，或指定 NETBIRD_EXE。")
        binary = str(candidate)
    state = json.loads(subprocess.check_output([binary, "status", "--json"], timeout=15))
    return binary, state


def address(state):
    raw = (state.get("netbirdIp") or "").split("/")[0]
    if not raw or raw == "N/A":
        return None
    return str(ipaddress.IPv4Address(raw))


def connect():
    binary, state = netbird()
    if address(state) and (state.get("management") or {}).get("connected"):
        print("NetBird 已连接，保留当前端口。")
        return
    port = choose_port("0.0.0.0", state.get("wireguardPort") or 51820, socket.SOCK_DGRAM)
    print(f"使用空闲 UDP {port}。如打开登录页，请在浏览器中登录同一网络。", flush=True)
    result = subprocess.run([binary, "up", "--wireguard-port", str(port)], stdout=subprocess.DEVNULL,
                            stderr=subprocess.PIPE, text=True, errors="replace")
    if result.returncode:
        raise SystemExit("连接未完成。在本机运行 netbird status -d 检查登录或端口状态，勿分享登录链接。")
    print("NetBird 已连接。")


def discover_comfy(port=None):
    for p in [port] if port else [8188, 8000]:
        url = f"http://127.0.0.1:{p}"
        try:
            data = get(url + "/queue")
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and {"queue_running", "queue_pending"} <= data.keys():
            return url
    return None


def configure(remote, comfy_port):
    host = address(netbird()[1]) if remote else "127.0.0.1"
    if not host:
        raise SystemExit("先运行 python bridge.py network 并完成 NetBird 登录。")
    comfy = discover_comfy(comfy_port)
    if not comfy:
        print("尚未找到 ComfyUI。启动后运行 doctor。自定义端口请使用 --comfy-port。")
        comfy = f"http://127.0.0.1:{comfy_port or 8188}"
    if ENV.exists():
        print("保留已有 backend/.env 和密钥。要修改连接参数，请用 configure。")
        return
    port = choose_port(host, 8765)
    with ENV.open("x", encoding="utf-8") as stream:
        if os.name != "nt":
            os.chmod(ENV, 0o600)
        stream.write(f"SERVER_HOST={host}\nSERVER_PORT={port}\nCOMFYUI_URL={comfy}\n"
                     f"API_TOKEN={secrets.token_urlsafe(40)}\nWORKFLOWS_CONFIG=../config/h3.yaml\n")
    print(f"入口 http://{host}:{port} ，密钥只保存在本机。")


def change(args):
    from app.config import Settings
    cfg = Settings()
    host = address(netbird()[1]) if args.netbird else "127.0.0.1"
    if not host:
        raise SystemExit("请先登录 NetBird。")
    changes = {"SERVER_HOST": host, "SERVER_PORT": str(args.port or cfg.server_port)}
    if args.comfy_port:
        changes["COMFYUI_URL"] = f"http://127.0.0.1:{args.comfy_port}"
    lines = ENV.read_text(encoding="utf-8").splitlines()
    keep = [line for line in lines if line.partition("=")[0].strip().upper() not in changes]
    ENV.write_text("\n".join(keep + [f"{k}={v}" for k, v in changes.items()]) + "\n", encoding="utf-8")
    print("已更新工作台地址，保留原密钥。请重新启动 serve。")


def setup(args):
    print("[1/4] 检查环境 · Python 3.10+、Node、FFmpeg", flush=True)
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    missing = [exe for exe in ["node", "ffmpeg", "ffprobe"] if not shutil.which(exe)]
    if missing or not npm:
        raise SystemExit("缺少 " + ", ".join(missing + ([] if npm else ["npm"])) + "。请看 README 环境准备。")
    print("[2/4] 安装独立运行环境 · 不修改 ComfyUI 的 Python", flush=True)
    if not PY.is_file():
        run(sys.executable, "-m", "venv", VENV)
    run(PY, "-m", "pip", "install", "--disable-pip-version-check", "-q",
        "-r", "backend/requirements.txt", "-r", "mcp-bridge/requirements.txt")
    print("[3/4] 构建工作台 · npm ci 和 TypeScript", flush=True)
    run(npm, "ci", "--no-fund", "--no-audit", cwd=ROOT / "frontend")
    run(npm, "run", "build", cwd=ROOT / "frontend")
    print("[4/4] 识别 ComfyUI 和工作台地址", flush=True)
    configure(args.netbird, args.comfy_port)
    print("安装完成。运行 python bridge.py doctor，然后用 python bridge.py serve 启动。")


def pair(data_dir):
    data_dir.mkdir(parents=True, exist_ok=True)
    code = secrets.token_hex(8)
    digest = hashlib.sha256(code.encode()).hexdigest()
    tmp = data_dir / (".pair-" + secrets.token_hex(8))
    tmp.write_text(f"{int(time.time())+600} {digest}", encoding="ascii")
    tmp.replace(data_dir / ".pair")
    return code


def doctor(cfg):
    import httpx
    from check_comfy import inspect_workflows
    failed = False
    for name, binary in [("FFmpeg", cfg.ffmpeg_bin), ("FFprobe", cfg.ffprobe_bin)]:
        ok = bool(shutil.which(binary))
        print(name, "OK" if ok else "缺失")
        failed |= not ok
    if not (cfg.frontend_dist_dir / "index.html").is_file() or not cfg.api_token:
        print("前端或 API 密钥未准备，请运行 setup。")
        failed = True
    url = f"http://{cfg.server_host}:{cfg.server_port}"
    print("工作台", url)
    if not free(cfg.server_host, cfg.server_port):
        try:
            with httpx.Client(timeout=4, trust_env=False) as client:
                result = client.get(url + "/api/system/ping")
                if result.json() != {"ok": True}:
                    raise ValueError("非工作台服务")
                print("工作台正在运行。")
        except (httpx.HTTPError, ValueError):
            print("无法绑定主机或端口已占用。检查 NetBird，或用 configure 更改端口。")
            failed = True
    else:
        print("端口可用，可启动 serve。")
    try:
        report = inspect_workflows(cfg)
    except (httpx.HTTPError, ValueError) as exc:
        print("请启动 ComfyUI，检查", cfg.comfyui_url, type(exc).__name__)
        return 2
    print(f"ComfyUI · {report['nodes']} 类节点，{report['models']} 项模型")
    for item in report["missing_nodes"] + report["missing_models"]:
        print("缺少", item)
    if not report["ready"] or failed:
        return 2
    print("静态检查通过，未提交推理。")
    return 0


def client(target):
    peers = netbird()[1].get("peers", {}).get("details", [])
    if target:
        peers = [p for p in peers if target in (address(p), p.get("fqdn"))]
    if len(peers) > 1:
        raise SystemExit("有多台设备，请用 client --peer 指定 GPU 电脑的 NetBird IP 或完整设备名。")
    found = []
    for peer in peers:
        ip = address(peer)
        if not ip:
            continue
        base = f"http://{ip}:8765"
        try:
            if get(base + "/api/system/ping") == {"ok": True}:
                found.append(base)
        except (OSError, ValueError):
            continue
    if not found:
        raise SystemExit("未发现默认端口的工作台。请核对主机 serve 输出的地址和端口。")
    print("在浏览器打开以下入口，在 GPU 电脑运行 python bridge.py pair")
    print(*found, sep="\n")


def main():
    parser = argparse.ArgumentParser(description="GPU-Brige · ComfyUI 视频工作台")
    subs = parser.add_subparsers(dest="cmd", required=True)
    for name in ("setup", "configure"):
        sub = subs.add_parser(name)
        group = sub.add_mutually_exclusive_group(required=name == "configure")
        group.add_argument("--netbird", action="store_true")
        group.add_argument("--local", action="store_true")
        sub.add_argument("--comfy-port", type=int)
        if name == "configure":
            sub.add_argument("--port", type=int)
    subs.add_parser("client").add_argument("--peer")
    for name in ("network", "serve", "doctor", "pair", "mcp"):
        subs.add_parser(name)
    args = parser.parse_args()
    if args.cmd == "setup":
        return setup(args)
    if args.cmd == "network":
        return connect()
    if args.cmd == "client":
        return client(args.peer)
    if not PY.is_file() or not ENV.exists():
        raise SystemExit("先运行 python bridge.py setup")
    if Path(sys.prefix).resolve() != VENV.resolve():
        return subprocess.call([PY, Path(__file__).resolve(), *sys.argv[1:]], cwd=ROOT)
    sys.path.insert(0, str(BACKEND))
    from app.config import Settings
    cfg = Settings()
    if args.cmd == "configure":
        return change(args)
    if args.cmd == "doctor":
        return doctor(cfg)
    if args.cmd == "pair":
        if not sys.stdout.isatty():
            raise SystemExit("请在 GPU 电脑的交互终端运行配对命令，避免记录配对码。")
        print("一次性配对码（10 分钟有效）", pair(cfg.data_dir))
        return
    url = f"http://{cfg.server_host}:{cfg.server_port}"
    if args.cmd == "mcp":
        env = dict(os.environ, COMFY_STUDIO_URL=url, COMFY_STUDIO_TOKEN=cfg.api_token)
        return subprocess.call([PY, ROOT / "mcp-bridge/server.py"], env=env)
    if not free(cfg.server_host, cfg.server_port):
        raise SystemExit("地址不可用或服务已启动。请运行 python bridge.py doctor。")
    print(f"打开 {url} · 另开终端运行 python bridge.py pair · Ctrl+C 停止", flush=True)
    return subprocess.call([PY, BACKEND / "run_server.py"], cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
