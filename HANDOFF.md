# GPU-Brige 交接

- `bridge.py` 与 `deploy.ps1` 负责本地或 NetBird 部署，`models.py` 按固定版本清单选择性下载模型。默认只监听本机。
- `frontend/src` 提供配对、检查和创作向导，`backend/app` 处理登录、素材、队列和成片，`mcp-bridge` 提供 Agent 工具。
- 安装时生成 `backend/.env`，包含随机 API 密钥、主机与 ComfyUI 地址。运行数据、配对码和权重不要提交。
- 在新机器上先按 README 安装，执行 doctor 验证，再经用户同意测试真实出片。修改后先构建前端，再运行 backend/tests。

- App.tsx 和 PromptConsole.tsx 按素材自动选择模式，GalleryCanvas.tsx 显示执行耗时并提供一键重试。草稿与原任务保留。
- jobs.py 新增 POST /api/jobs/{jid}/retry，复用原任务参数。database.py 自动建立 extracted_frames 表，按成片去重。
- workflow_mapper.py 将 H3 采样尺寸对齐后裁回目标尺寸。check_comfy.py 现在核对 19 类节点和 5 项模型。
- 升级后重新构建前端并重启服务，再运行 doctor 检查工作流。无需新增环境变量。

- H3 支持音频输出和三档生成，任务参数增加 generation_profile、extra_reference_paths 和 ref_image_size。480p、720p 支持 4–15 秒，1080p 实验直采支持 4–5 秒。
- 前端 ReferenceStack、LibraryMerge、DuplicateReview 支持最多九张参考、分组预览和查重对比。默认按像素数和清晰度保留一张，单独确认后才删除选中的原图。
- 后端 sheet.py 和 duplicates.py 处理原图。POST /api/assets 合成拼图，POST /api/assets/thumb 查重，DELETE /api/assets 支持按原图版本批量确认删除。沿用浏览器配对，无新增配置。
- 升级时重新构建前端并重启工作台，按 README 检查模型和工作流。自动测试用模拟服务，真实画面、对白和口型还需按目标硬件验收。

- 2026-12-22 视频工作台精简生成面板和作品卡。PromptConsole、ReferenceStack、GalleryCanvas 删去采样、补边和提示词长说明，保留可操作选项。
- App 和 lib/generationTime.ts 在提交与重试时按已完成任务估算整批用时，按实收参考图数量匹配，生成中显示预计剩余。无新增配置或后端字段。
- test_browser.py 改按可见按钮文字定位。桌面和手机模拟提交已验收，下一步用实际任务对比估时误差，尤其是 1080p 快速和质量档。

- 2026-12-23 GalleryCanvas.tsx 让队列和历史作品里的长提示词默认显示两行，展开后单独滚动。复用参数仍读取完整原文。
- index.css 按作品区可用宽度分列，批量作品可跨两列。PromptConsole.tsx 改为底部独立布局，滚动作品时操作按钮不被遮挡。无新配置、接口或依赖。
- 已用 360、390、1030、1440、2560 像素宽度验证中英文、长串、展开收起、参数回填及底部操作。后续可留意大批量作品混排的间距。

- 2026-12-23 App、PromptConsole 和 generationTime 支持提交前实时估时，GalleryCanvas 按 comfy_client 上报的阶段更新进度。保留已有浏览器配对。
- jobs、upscale、vsr_graph 增加可选 1080p 超分和历史作品放大。配置项 video_upscale 指定本机超分目录及模型，任务新增 upscale_model、source_job_id、source_index，原片链接为 native_url。
- 公开版默认保留原生直采。按 README 配置独立 8197 服务后启用超分。35 项测试和五种窗口宽度的模拟交互通过，真实出片需在安装对应节点与权重的目标机验收。

- 2026-12-23 App、H3Sampling、AssetSort 和作品区支持运动幅度、采样控制、按参考图估时、队列复用、素材排序、进度条、截帧及从原片重新超分。
- schemas、database、h3_guidance 和 workflow_mapper 保存 h3_motion 等节点参数。运动幅度默认 0，非零时需安装运动权重。可在 generation_profiles.quality.by_resolution 下启用 720p AnyFlow，前端读取 anyflow_720p。配置见 README。
- 保留原有配对和默认五项模型。升级时重新构建前端并重启后端。节点与界面测试不包含真实推理，下一步可在备齐可选权重的设备上验证成片。
