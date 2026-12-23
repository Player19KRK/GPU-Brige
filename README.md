# GPU-Brige

把装有 **ComfyUI** 的 GPU 电脑变成自己的视频工作台。用笔记本或手机浏览器上传参考图、写提示词、看进度、下载 MP4。也可以让 Agent 通过 MCP 提交和管理任务。

**想交给 Agent？** 把本仓库链接和这句话一起发给它。

> 请先读 AGENTS.md，帮我部署 GPU-Brige。复用已有 ComfyUI，自动检查环境、网络和模型。遇到登录、安装授权、大文件下载或必须由我决定的事情再问我。先验收连接，不要自动生成视频。

[Agent 部署说明](AGENTS.md) · [三步启动](#三步启动) · [模型准备](#模型准备) · [常见问题](#常见问题)

```mermaid
flowchart LR
  U["浏览器<br/>素材与提示词"] <-->|"本机或 NetBird 私网"| S
  A["Agent · MCP"] <-->|"任务和进度"| S
  subgraph GPU["GPU 电脑"]
    S["GPU-Brige<br/>网页与队列"] <-->|"本机 API"| C["ComfyUI<br/>H3 工作流"]
    S --> V["素材库与 MP4"]
  end
```

内置 MiniMax H3 文生视频、图生视频、外观参考图与可选首尾帧。支持 4–15 秒、24 fps、480p / 720p / 1080p。480p 和 720p 使用 832×480 和 1344×768 画布，去除对齐边缘后输出精确横竖比例。1080p 默认支持 4–5 秒实验直采，配置独立超分服务后可先生成 4–15 秒的 720p 原片，再放大到 1080p。生成档位与分辨率独立，快速用 Pika 6 步和 SOL，均衡默认用 Pika 6 步全注意力，质量用裁剪版 H3 20 步和 SOL。通过 API 的 generation_profile 传 fast、balanced 或 quality。实际可用规格取决于显存、驱动和模型兼容性。单人或互相信任的小组共用一套素材和任务，配对成员拥有完整操作权限。

## 生成时间和进度

「立即生成」旁会随档位、时长、分辨率、超分模型和条数更新预计用时。多条任务显示整批时间，不含排队。估算优先参考相近的历史记录，缺少样本时使用参考机的耗时，首次加载模型或更换显卡后可能有偏差。队列按实际节点显示加载、生成、解码、编码和放大等阶段。超过估计时间时会继续显示已耗时。

作品列表按窗口宽度分栏。长提示词默认收起，点「展开」可查看全文，复用参数会带回完整提示词。

## 参考图与素材库

- 最多可添加 9 张参考图。默认「主图 + 拼合」保留主图，其他图片至少有两张时合成一张。也可以选择「独立参考」或「智能拼合」。展开图片可换主图，点击「预览拼合」可检查自动裁边。
- 在素材库空白处拖动框选，或右键选择「智能合并」处理当前文件夹，不含子文件夹。确认后，GPU 主机用原图合成最大 1920 × 1080 的等比拼图。原图保留并折叠，单击拼图即可展开。
- 右键选择「检查重复图片」。每组左侧显示建议保留的版本，优先比较总像素数，像素数相同再估算清晰度。点击右侧小图打开滑块对比，左右键切图，上下键换组，滚轮缩放，按 Esc 返回。
- 「高度相似」的图可能有文字、颜色或角度差异。合并时可选「仅本次跳过」保留原文件。确认永久删除会影响所有配对成员及引用这些文件的历史任务。

## 三步启动

### 1　选一台 GPU 电脑

Windows 优先。需要 [ComfyUI](https://docs.comfy.org/installation/system_requirements)、Python 3.10+、Node.js 22 LTS 或更新的兼容版本、npm、FFmpeg 和 FFprobe。已有 ComfyUI 就启动它，不用重装。下载仓库 ZIP 并解压，或用 Git 克隆。在项目根目录打开 PowerShell。

| 用法 | GPU 电脑上的命令 |
| --- | --- |
| 只在本机使用 | `.\deploy.ps1 -Role Local -InstallMissing -Start` |
| 从另一台设备访问 | `.\deploy.ps1 -Role Host -InstallMissing -Start` |

`-InstallMissing` 通过 WinGet 补齐缺少的基础工具。**尚未安装 ComfyUI** 才加 `-InstallComfy`，按桌面向导完成首次安装并启动。模型需另行准备。已有工具时可去掉安装参数。脚本不会修改系统执行策略、开放公网端口或设置开机自启。

<details>
<summary>已备好依赖，或无法运行 PowerShell 脚本</summary>

在 GPU 电脑逐条运行。只在本机用时，跳过第一行，并去掉第二行的 `--netbird`。

```text
python bridge.py network
python bridge.py setup --netbird
python bridge.py doctor
python bridge.py serve
```

`setup` 在独立的 `.venv` 安装依赖，编译前端并创建 `backend/.env`，重跑保留已有配置。自动检测本机 8188 和 8000 的 ComfyUI 队列。自定义端口可在首次 setup 加 `--comfy-port 端口号`。已安装后可用 `python bridge.py configure --netbird --comfy-port 端口号` 切换到远程，或 `python bridge.py configure --local` 切回本机，随后重启工作台。可加 `--port` 指定工作台端口。

</details>

### 2　打开工作台并配对

保留运行窗口。浏览器打开终端显示的地址，默认端口 8765，占用时以实际输出为准。远程使用时两台设备都要登录同一个获准访问的 [NetBird 网络](https://netbird.io/)。远端只需 NetBird 和浏览器，不用装 ComfyUI。Windows 客户端也可以运行 `.\deploy.ps1 -Role Client -InstallMissing` 自动发现默认端口的工作台，多台设备时加 `-Peer 主机的NetBird地址`。

在 **GPU 电脑** 的项目目录另开一个终端，运行下面这一行。

```text
python bridge.py pair
```

把显示的码填入网页。10 分钟内有效，仅用一次，重新生成会替换上一个码。配对后浏览器使用 HttpOnly 会话，12 小时或服务重启后重新配对。不要将配对码发到聊天、截图或工单中。

### 3　按网页提示开始创作

```mermaid
flowchart LR
  P["输入配对码"] --> D{"节点和模型齐全？"}
  D -->|缺少| M["按页面清单补齐"] --> R["刷新 ComfyUI 并重新检查"] --> D
  D -->|齐全| T["直接输入提示词<br/>480p · 5 秒 · 1 条"] --> F["输入描述并点击生成"] --> V["预览和下载 MP4"]
```

可以试试「固定镜头，晨光透过窗帘，白色陶杯上方的热气轻轻飘动」。仅点击生成才会提交新任务。演示模式使用模拟数据。以后先打开 ComfyUI，再运行 `python bridge.py serve` 或双击 `start.cmd`。用 Ctrl+C 停止前台服务。工作台会恢复先前已排队的任务。

### 续拍与重试

- **自动选模式**　只输入文字即可文生视频。放入参考图、首帧或尾帧后自动图生视频，清空图片即可切回。
- **截尾帧接力**　从成片提取最后一帧，直接填入下一条的首帧。同一成片重复点击复用已保存的图片。H3 采样时自动补齐尺寸，编码前裁回目标大小。
- **一键重试**　失败卡片上的按钮会按原提示词、素材路径、工作流、种子及其他参数新建任务，当前草稿不变。原素材被删除时需要先恢复文件。
- **耗时**　从开始执行算到任务结束，排队时间不计入。批量任务显示整批耗时。

已有安装升级前先等队列清空，停止工作台，更新源码后依次运行 `python bridge.py setup`、`python bridge.py doctor`、`python bridge.py serve`。保留原配置和数据目录，重启后重新配对浏览器。

## 模型准备

本仓库只含工作流与[固定版本清单](config/models.json)。默认配置需要支持 H3 的 ComfyUI 和 [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) 中的 5 个文件，全部缺少时约 **42.03 GB**，还要预留 ComfyUI、缓存和成片空间。文件大小不等于显存要求。

先将下方示例路径换成实际的 **ComfyUI 模型根目录**。第一行只列缺项。确认模型使用条款、空间和流量后再用第二行。已有同名文件不会被覆盖。下载支持续传，成功后校验 SHA-256。给已有文件做完整校验可加 `--verify`。

```powershell
python models.py "C:\ComfyUI\models"
python models.py "C:\ComfyUI\models" --download
```

| 相对目录 | 文件 |
| --- | --- |
| `diffusion_models` | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` |
| `loras` | `pika_h3_flex_ref2va_v1_bf16.safetensors` |
| `text_encoders` | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` |
| `vae` | `minimax_h3_video_vae_int8_convrot.safetensors`、`minimax_h3_audio_vae_fp32.safetensors` |

刷新或重启 ComfyUI，再运行 `python bridge.py doctor`。它核对队列、23 类节点与 5 项模型名称，不加载权重。模型位于子目录时，请按 ComfyUI 实际枚举名称调整 [H3 工作流](backend/workflows/h3_t2v.json)。缺节点先检查 ComfyUI 版本。显卡不支持相应量化格式时需要换用兼容工作流。`config/test-only.yaml` 和 `*_default.json` 是测试夹具。

## 工作台与 H3 高级设置

- 素材库支持按修改时间、文件名、大小、类型和分辨率排序。浏览器记住选择，文件夹置顶。单张参考图可直接拖到首帧或尾帧，多张时先展开。
- 队列和历史作品可以复用参数与种子。生成前的估时考虑参考图数量、首尾帧、采样步数和历史耗时，未计入排队时间。
- 作品卡片按需加载静音预览，拖动进度条可定位。打开作品或下载时使用原片。「截取当前帧」从原视频提取 PNG，保存到素材库当前文件夹。
- 「高级 → 生成节点」直接调整采样参数，保留输入的提示词。快速和均衡固定为 6 步，默认质量档为 20 步。CFG 和参考图引导默认为 1，偏离默认值会增加条件计算。构图与时间通过首尾帧引导，可能涉及裁切。

### 可选的运动幅度

默认值 0 不加载运动权重。要启用滑杆，将 [H3 Motion LoRA](https://github.com/matlowai/ComfyUI-Dials/blob/5984e0865fa1e989c4791012042fb8a9d0b720b7/dials/h3_motion_lora.safetensors) 保存为 `models/loras/h3_motion_lora.safetensors`，刷新 ComfyUI 模型列表。文件 SHA-256 为 `8118fc666905a2a47c89c8b669993c4a5d6ee2cd1baab885be660a25f0bf1385`。

API 字段 `h3_motion` 范围为 -3.2 至 +3.2。负值倾向减弱运动，正值倾向增强运动。该值传给 `LoraLoaderModelOnly.strength_model`，可能同时影响主体和镜头。效果随模型、参考图和种子而变。仅验证了节点连接及权重变化，未验证各种组合的成片效果。

### 可选的 AnyFlow 2.0 质量档

保留基础模型。另在 ComfyUI 中准备下方列出的扩散模型、LoRA 和 VAE，确认可用节点包含 `MiniMaxH3SigmaShift`、`AnyFlow2LoraLoader` 和 `AnyFlow2Sigmas`。在 [config/h3.yaml](config/h3.yaml) 的 `generation_profiles` 下替换原有的 `quality` 项，保留 `fast` 和 `balanced`。

```yaml
  quality:
    label: 质量
    description: 720p 原片用 AnyFlow 2.0 四步全注意力，其他原生尺寸用 H3 20 步 SOL
    sol: true
    base_steps: 20
    by_resolution:
      720p:
        sol: false
        unet: minimax_h3_ref2va_bf16.safetensors
        anyflow_lora: AnyFlow2-H3-Ref2VA-33B-4step.pt
        vae: minimax_h3_video_vae_fp16.safetensors
```

重启工作台后，720p 质量档和 1080p 超分所用的 720p 质量档原片启用 AnyFlow。480p 和实验性 1080p 直采保持原流程。上述可选权重不在默认下载清单中，仅提交用到它们的任务时检查。

## 可选的 1080p 超分

只需要原生生成时无需配置。启用前请在 GPU 主机单独启动一个仅监听本机 8197 端口的 ComfyUI，使用独立的输入和输出目录。主服务仍负责原生生成。两个服务共用显卡，工作台会在切换时按可用显存卸载空闲模型，请勿同时向这两个服务提交其他工作。

1. 在超分实例中准备要使用的节点和权重。默认下载清单和 `doctor` 仅检查原生工作流。模型文件名及节点参数见 [vsr_graph.py](backend/app/services/vsr_graph.py)。
2. 在 [config/h3.yaml](config/h3.yaml) 顶层添加下方配置。`root` 指向超分实例下包含 `input` 和 `output` 的目录。可用绝对路径，或相对于仓库根目录的路径。仅列出已安装的模型，`default` 需包含在 `models` 内。
3. 重新构建前端并重启工作台。单击选中 1080p 后再次单击，或从其他档位双击 1080p，即可向上展开模型列表。合成结果保留原音轨，并可单独下载 720p 原片。历史作品可直接点「放大至 1080p」，只处理所选视频，不重新生成原片。

```yaml
video_upscale:
  root: D:/ComfyUI-VSR
  default: relayvsr
  models: [relayvsr]
```

| 模型标识 | 超分实例需要的节点或模型 |
| --- | --- |
| `relayvsr` | RelayVSR 2× 的 INT8 权重、Flash VAE、RelayVSRConditioning 与 VSRDecode |
| `seedvr2` | SeedVR2 7B INT8、FP16 VAE 及对应预处理、分块、合并、后处理节点 |
| `recavsr` | ReCaVSRLoader、ReCaVSRUpscale 及对应的 transformer 权重 |
| `flashvsr` | FlashVSRPlusModelLoader、FlashVSRPlusUpscaleFrames 及本地 base 权重 |

API 新建 1080p 任务可指定 `upscale_model`。历史放大向 `POST /api/jobs` 提交 `source_job_id`、从 0 开始的 `output_index` 和可选的 `upscale_model`。移除 `video_upscale` 并重启工作台可恢复实验直采。

## 给 Agent 的接口

在 GPU 主机将下方 stdio 命令注册到支持 MCP 的 Agent。替换成实际绝对路径。启动器从本机读取密钥，不需要在 JSON 里填写令牌。

```json
{
  "mcpServers": {
    "gpu-brige": {
      "command": "python",
      "args": ["C:/tools/GPU-Brige/bridge.py", "mcp"]
    }
  }
}
```

先调用 `get_studio_status`，再按需使用 `list_remote_assets`、`upload_local_asset`、`generate_video`、`get_job_status`、`download_job_outputs`、`extract_last_frame`。另有 `delete_remote_assets` 与 `enhance_video_prompt`。远程 MCP 客户端可在独立环境安装 `mcp-bridge/requirements.txt`，用本机密钥管理器注入 `COMFY_STUDIO_URL` 与 `COMFY_STUDIO_TOKEN` 后启动 `mcp-bridge/server.py`。普通浏览器无需这些变量。

## 常见问题

| 遇到的情况 | 下一步 |
| --- | --- |
| 只看到 127.0.0.1 | 先完成 NetBird 登录，再用 `python bridge.py configure --netbird`，重启工作台 |
| NetBird 登录或端口冲突 | 在出错端执行 `python bridge.py network`。它会选择空闲 UDP 端口；有浏览器登录时由本人完成。别关闭现有远控程序 |
| 登录后显示 0 个已连接设备 | 先从另一端访问网页，再查 `netbird status -d` 的握手和中继；确认双方网络策略允许访问工作台端口 |
| 网页 401 或换了浏览器 | 重新运行 `python bridge.py pair`，输入最新配对码 |
| 工作台正常但 ComfyUI 离线 | 检查 GPU 主机 ComfyUI 实际端口，运行 `python bridge.py doctor` |
| SOL 注意力 | 快速和质量依赖 BlockSparseAttention 及兼容内核。均衡使用全注意力。质量走 BasicScheduler 和 res_multistep，耗时更长，建议先试 5 秒 |
| 缺少模型或生成失败 | 对照向导缺项、显卡支持与 ComfyUI 日志。先试单条 480p，确认原任务状态后再重试 |

## 数据与开发

仅供本机或受信任的私网使用。默认不对外开放 ComfyUI。配对成员可以查看、下载和删除共用素材。媒体、SQLite、缩略图和输出保存在 `backend/data/`，ComfyUI 也可能保留自己的输入与输出。可选的外部提示词服务默认关闭，填入 `LLM_API_BASE`、`LLM_API_KEY` 和 `LLM_MODEL` 后，使用润色会把提示词发给指定服务。

前端在 `frontend/src`，FastAPI 后端在 `backend/app`。先运行 setup，然后在 Windows 执行 `.venv\Scripts\python.exe -m pytest backend/tests -q`。测试使用临时目录和模拟 ComfyUI，不需要 GPU。提交前检查 `git diff --cached`，不要提交运行目录、密钥、模型或个人素材。
