# GPU-Brige 交接

- `bridge.py` 与 `deploy.ps1` 负责本地或 NetBird 部署，`models.py` 按固定版本清单选择性下载模型。默认只监听本机。
- `frontend/src` 提供配对、检查和创作向导，`backend/app` 处理登录、素材、队列和成片，`mcp-bridge` 提供 Agent 工具。
- 安装时生成 `backend/.env`，包含随机 API 密钥、主机与 ComfyUI 地址。运行数据、配对码和权重不要提交。
- 在新机器上先按 README 安装，执行 doctor 验证，再经用户同意测试真实出片。修改后先构建前端，再运行 backend/tests。
