---
description: "按会话提供 Chromium 工具、实时侧栏镜像和用户接管。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-browser

[English](README.md) | 中文

## 概述

在对话旁运行真实的 Chromium。智能体获得 `browser_*` 工具，用户在右侧栏观看同一页面，并可接管以完成登录、验证码或其他人工步骤。键鼠输入通过经过鉴权的 Connection WebSocket 直接发送给 Chromium，不经过模型。

## 法制报告取证

法制报告工作台使用独立的 1440 × 900 Chromium 会话。接管浏览器完成登录后，交还控制权以采集页面。点击报告指标可以定位到截图中的对应区域。

使用本机 U 盾时，在日报配置中下载扩展，解压后在已登录业务系统的浏览器中加载。仅授权可信的工作台和接口地址。`browser_client_fetch` 需要保持工作台打开并连接扩展。独立 IE 会话无法与 Chromium 共享，此时可在工作台粘贴接口返回数据进行人工补录。

`browser_render_static_screenshot` 离线渲染填充后的 HTML，将 PNG 保存到会话工作目录。给每个数值元素添加 `data-metric-key` 即可返回像素坐标。宿主没有 Chromium 时，工作台仍可在本机绘制接口数据摘要。

## 上游来源

本包移植自 [`@noext34/dsh-browser` 0.4.3](https://github.com/Noext/dsh-browser)，MIT 许可证保存在 [`LICENSE`](LICENSE)。移植版接入本仓库的 Connection 基路径、本地化服务、主题语义令牌和构建图，并修复了启动失败或空闲回收后无法重试、`chromiumArgs` 未生效、接管请求不通知查看端的问题。

## 使用

Web 应用中的 `dsh-browser` 行同时加载宿主端和客户端。打开右侧栏的 **远程浏览器**，或让智能体调用 `browser_open`。智能体可以导航、读取和快照页面、点击、输入、按键、操作表单、上传文件、等待、截图和管理标签页。

`browser_screenshot` 会把 PNG 保存到会话当前工作目录，并返回绝对路径。可选的 `path` 指定该目录内的其他相对或绝对 PNG 路径；省略时生成唯一的 `browser-screenshot-<id>.png`。图片仍会通过现有附件服务保存。Chromium 固定使用 UTF-8 的 `C.UTF-8` locale，Linux 镜像包含 Noto CJK 以及 fontconfig、DejaVu、Liberation 字体回退链。

- **接管浏览器** 把控制权交给用户，并拒绝智能体的浏览器工具。
- **完成并交还** 结束正在等待的 `browser_request_human` 工具，把控制权还给智能体。
- 智能体请求被取消时，用户继续持有控制权；请求超时时，控制权还给智能体。
- 收起页签会停止该查看端的画面流；空闲超时后可回收 Chromium。下次工具调用或打开查看端会使用同一持久 Profile 重新启动。

页面自己打开的标签页（`target="_blank"` 链接、登录弹窗）会通过 target 发现加入标签列表，并成为镜像显示的标签页，因此点击链接后镜像不会停留在打开它的页面上。Chromium 只绘制前台的标签页，后台标签页不产生画面帧；所以选择标签页或回退到其他标签页时，也会把该标签页带到前台。地址栏下方的标签栏列出每个标签页，可以切换、关闭或新建。Chromium 启动时打开的空白标签页早于发现机制，不进入标签列表。

只有活动标签拥有画面流。创建、选择和关闭标签会转移画面流，关闭活动标签后会回退到剩余标签。顶级文档导航会重启画面流，并通过代际标记避免旧导航重新拉起已停止的视图。查看端在推流开始前完成注册，丢弃的帧也会 ACK，避免 Chromium 永久等待；重新接入会释放过期的待确认帧。5 秒看门狗和有界的发送背压避免冻结的查看端阻断后续画面。二进制转换、绘制和 ACK 共用有序队列，非活动标签的帧只 ACK、不绘制。协议 2 在 ready 握手后协商帧身份，旧客户端继续使用旧格式。导航时清除旧画布；旧客户端缺少 `Blob.arrayBuffer()` 时，Blob 画面帧自动改用 `FileReader`。

Chromium 按需启动。可执行文件依次从 `DSH_BROWSER_EXECUTABLE`、Playwright 缓存和常见系统位置发现。多用户镜像固定使用 `/usr/bin/chromium`、`headed: false`、`maxSessions: 1` 和 `--no-sandbox --disable-dev-shm-usage`；这些容器专用参数不会强加给其他宿主。

## 配置

| 字段 | 默认值 | 作用 |
| --- | --- | --- |
| `executablePath` | 自动发现 | Chromium 可执行文件 |
| `headed` | `true` | 是否显示宿主窗口；关闭后使用新版无头模式 |
| `persistentProfile` | `true` | 在 `$DSH_HOME/browser-profiles` 保留 Cookie 和登录状态 |
| `width`、`height` | `1280 × 800` | 侧栏尚未报告尺寸时的视口 |
| `quality` | `62` | 画面 JPEG 质量，20–95 |
| `maxSessions` | `2` | 每个宿主允许的并发 Chromium 数 |
| `humanIdleMs` | `600000` | 用户接管租约的空闲过期时间；零表示不过期 |
| `idleTimeoutMs` | `300000` | 回收无人观看的空闲浏览器；零表示不回收 |
| `startUrl` | `about:blank` | 初始 HTTP(S) 页面 |
| `chromiumArgs` | 无 | 额外 Chromium 启动参数 |

可编辑字段使用 Cordis volatile 配置。浏览器 Profile 等同于凭据：目录权限为 `0700`，位于账号自己的持久 home 中，删除或归档账号时随 home 一起处理。

## 模型体验

本包不增加基础提示词，也不会主动请求模型。工具定义进入普通工具目录。页面读取和快照最多返回 20,000 字符，因此只有模型调用浏览器工具后才可能消耗较多输入 token 并影响 KV cache。`browser_screenshot` 添加受宿主图片限额约束的图片附件。用户的键盘、粘贴和鼠标输入不会进入模型上下文。

#### KV 缓存影响

空闲时无影响。工具定义遵循宿主普通目录缓存；工具结果中的页面文本、快照和截图与其他工具结果一样影响后续请求 token 和缓存。

## 已知限制与后续工作

- 仅支持 Chromium，不支持 Firefox 和 WebKit。
- 一个运行中的浏览器属于一个 Agent。本版本在此路径上没有 Agent workspace 信息，因此持久 Profile 使用稳定的账号级回退键；多用户平台限制为一个并发 Chromium，避免争用同一 Profile。
- 镜像只传输画面和输入，不传音频、原生对话框，也不是通用远程桌面。
- 仅允许 HTTP 和 HTTPS 地址。浏览器工具能访问账号容器内 Chromium 能访问的网络，应按 shell 权限对待。
- 平台容器中的 Chromium 不使用自身沙箱；隔离边界是非特权的账号容器。
- 构建镜像和宿主启动时都不会启动 Chromium，第一个查看端或浏览器工具才会启动它。
