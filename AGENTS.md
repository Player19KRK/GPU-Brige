# GPU-Brige | Agent 部署入口

用户发来此仓库并要求部署时，先只读检查，再自动完成可执行的步骤。用户只咨询或只要求客户端时，不动 GPU 主机。保留现有安装、网络与任务，所有命令从仓库根目录执行。向用户使用其语言，每一步只显示当前进度、检查结果和下一步。

## 1 / 4 识别角色

- 检查工作区与 HANDOFF.md。看当前机器是否已有 ComfyUI、GPU、Python、Node、FFmpeg、NetBird 和已有配置。可查询本机回环 8188、8000 的 `/queue`，以及 `netbird status --json` 中的管理状态、地址、对端数量和端口。不要输出完整状态、凭据或本地用户目录。
- 已有用户授权的 GPU 机器就在那里部署后端。仅有客户端且无主机访问权时，继续完成客户端准备，提供给 GPU 端 Agent 的一行指令。无法判断用本机还是第二台电脑才问一次。不要猜测远程账号，不自动开 SSH、路由器端口或公网服务。
- 默认本机回环。用户明确要跨机时用 NetBird，双方需进入同一授权网络。已有网络正常就沿用。登录、验证码和系统弹窗由用户操作，不接收账号密码。不要更改代理或关闭其他远控工具。

## 2 / 4 部署

- Windows 用 PowerShell 的 `.\deploy.ps1 -Role Local`、`-Role Host` 或 `-Role Client`。按需加 `-InstallMissing` 安装用户已授权的缺项。不要改系统执行策略。若 PowerShell 脚本受限，直接使用 README 的 Python 命令。客户端只用浏览器时无需安装 Python、Node 或工作台。
- 优先复用已运行的 ComfyUI。未安装且获准时使用 `-InstallComfy`，请用户在桌面完成安装向导；已有桌面程序则从已核实的安装位置启动并等待队列接口。不要给 ComfyUI 本身开放公网访问。主机依赖和前端构建由 `python bridge.py setup` 完成，远程加 `--netbird`。已有 .env 保留。切换监听地址前确认角色，使用 `configure --netbird` 或 `configure --local`。
- 若 NetBird 未连接，`python bridge.py network` 会检查空闲 UDP 端口后启动，遇到登录请交给用户。已有有效连接时不用重置。仅在用户授权的设备上操作。
- 没有 GPU 电脑的远程操作权限时，交给那边 Agent 的话为「请按本项目 AGENTS.md 以 Host 角色部署，在 GPU 电脑运行 ComfyUI，给我工作台入口，不要把配对码或密钥发到聊天里」。

## 3 / 4 验收与恢复

- 运行 `python bridge.py doctor`。退出码 2 表示有未就绪项，允许先把工作台启动以展示清单。若缺节点先检查版本。若缺权重先查已有模型路径和名称，使用 `python models.py "模型根目录"` 估算。只在用户同意大小、位置和模型条款后加 `--download`。不覆盖同名文件，不把权重放在 Git 仓库内。需要重启 ComfyUI 时先确认没有运行或排队的任务。
- 启动前检查已有实例和可能恢复的队列。首次部署用 `python bridge.py serve` 保持独立进程运行，Windows 后台启动可使用 `Start-Process -WindowStyle Hidden -WorkingDirectory (Get-Location).Path -FilePath (Resolve-Path .venv\Scripts\python.exe).Path -ArgumentList 'bridge.py','serve' -PassThru`。记录本次启动的 PID，不杀其他进程。确认首页 200、`/api/system/ping` 返回 ok、未认证 `/api/jobs` 返回 401。客户端执行 `python bridge.py client`，多台设备时加 `--peer`。自定义端口按服务输出访问。
- 只返回工作台 URL。让用户在主机自己的交互终端执行 `python bridge.py pair`，在网页输入一次性码。不要在 Agent 日志生成或打印配对码，禁止将 .env、Cookie、令牌、SSO 回调或完整日志发给外部服务。授权后可用本机 `python bridge.py mcp` 作为 stdio 服务。不要把密钥写进客户端配置。
- 未获明确授权，不提交真实推理、不调用外部提示词服务、不删除素材、不自动恢复旧任务。需要实际出片时，先取得用户明确的内容与用量授权，检查历史避免重复提交，验证 MP4 下载后再报告。

## 4 / 4 交付

分别汇报「工作台能打开」「ComfyUI 及工作流通过」「实际成片」的状态。遇到阻塞只问当前必需的一件事，给用户可复制的一条命令。保留已完成步骤，解决后继续。不要把演示模式或模型列表当成真实出片。
