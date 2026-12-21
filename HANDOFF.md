# GPU-Brige 交接

- `bridge.py` 与 `deploy.ps1` 负责本地或 NetBird 部署，`models.py` 按固定版本清单选择性下载模型。默认只监听本机。
- `frontend/src` 提供配对、检查和创作向导，`backend/app` 处理登录、素材、队列和成片，`mcp-bridge` 提供 Agent 工具。
- 安装时生成 `backend/.env`，包含随机 API 密钥、主机与 ComfyUI 地址。运行数据、配对码和权重不要提交。
- 在新机器上先按 README 安装，执行 doctor 验证，再经用户同意测试真实出片。修改后先构建前端，再运行 backend/tests。

- App.tsx 和 PromptConsole.tsx 按素材自动选择模式，GalleryCanvas.tsx 显示执行耗时并提供一键重试。草稿与原任务保留。
- jobs.py 新增 POST /api/jobs/{jid}/retry，复用原任务参数。database.py 自动建立 extracted_frames 表，按成片去重。
- workflow_mapper.py 将 H3 采样尺寸对齐后裁回目标尺寸。check_comfy.py 现在核对 19 类节点和 5 项模型。
- 升级后重新构建前端并重启服务，再运行 doctor 检查工作流。无需新增环境变量。
