# Agent Note: Shared Chromium human handover

Status: implemented

[English](2026-12-15-shared-chromium-human-handover.md) | 中文

## Problem

多用户平台需要让智能体浏览器自动化与人工登录、验证码操作落在同一个已认证浏览器中。纯无头提供方向用户隐藏页面，而较早的 Xvfb/noVNC 设计会引入第二套远程桌面技术栈和仅 attach 的智能体提供方。浏览器还位于 `/u/<账号>/` 后面，上游插件如果连接根路径 WebSocket，就无法到达正确的账号容器。

## Decision

**一个按需启动的 Chromium 同时承担自动化和交接。** 源码移植的 `@deepseek-ai/dsh-client-browser` 包注册面向模型的 `browser_*` 工具和右侧栏镜像。智能体和用户共享 CDP target，不共享页面 HTML，也不使用 iframe。镜像采用 JPEG screencast 帧和直接的键盘、指针、导航、标签页消息，因此用户凭据留在模型上下文之外。

**工具注册表和 BrowserSession 两层都执行控制权租约。** 用户接管后拒绝智能体工具；智能体的新 claim 不能覆盖更新的人工租约。导航和标签页操作与键盘、指针输入一样需要人工租约。`browser_request_human` 阻塞智能体直到交还、超时或取消；取消时明确让用户继续持有控制权。请求帧和 ready 快照都携带待处理请求，因此新打开或重连的查看端也能看到交接横幅。

**Connection 负责浏览器通道寻址。** 客户端从 `ctx.connection` 获得 `openSocket` 能力，而不是自行拼接根 URL。现有 `/u/<账号>/` 鉴权和 upgrade 路由因此仍是唯一网关路径。WebSocket 包装同时接受 Blob 和 ArrayBuffer 帧，不需要修改共享 Connection API。

**账号容器是隔离和持久化边界。** 多用户配置每账号只允许一个 Chromium，使用镜像中的 `/usr/bin/chromium`，并通过已修复的 `chromiumArgs` 链路传入容器专用的 `--no-sandbox --disable-dev-shm-usage`。持久 Profile 位于 `$DSH_HOME/browser-profiles`，其保留和删除由账号 home 生命周期负责。镜像构建和宿主启动时都不会启动 Chromium。

**截图发布为普通 PNG 文件。** `browser_screenshot` 把可选目标路径解析到会话经过校验的当前工作目录，省略时创建唯一 PNG，并在现有附件元数据旁返回绝对执行路径。Chromium 使用 UTF-8 的 `C.UTF-8` locale。离线 Chromium 包校验会拒绝缺少 fontconfig、Noto CJK、DejaVu 或 Liberation 字体的清单，避免仅安装浏览器的镜像悄悄发布为中文不可读。

**失败和被回收的会话可以替换。** dispose 会删除精确的缓存项并关闭其查看端，因此启动失败或空闲回收不会使后续工具永久失效。宿主关闭时会等待浏览器完成清理。上游独立调试宿主不属于移植范围。

**镜像不会让 Chromium 永久等待一个未确认帧。** 查看端在 `Page.startScreencast` 前加入接收集合；没有接收者的帧会被丢弃但仍会 ACK，重新接入会确认并释放过期的待处理帧，5 秒看门狗会释放被遗弃的帧，停止推流时会释放在途帧，推流停止期间到达的帧会被 ACK 而不是丢弃。发送背压会丢弃并确认帧，而不是在冻结查看端后形成无界队列。接入失败会回滚查看端计数。创建视图会停止旧画面并启动新的活动画面；关闭视图使用关闭前的活动状态，避免同步 `onClosed` 回调跳过回退推流。

**旧帧不能覆盖当前活动页面。** 协议 2 在 ready 握手后协商视图身份，旧端继续使用旧格式。客户端按到达顺序串行完成二进制转换、绘制和 ACK。非活动视图的帧只 ACK、不绘制；帧处理失败会重连，而不是静默保留旧像素。缺少 `Blob.arrayBuffer()` 时，Blob 解码回退到 `FileReader`。

**顶级导航开启新的推流代际。** `Page.frameNavigated` 在视口队列后调度停止和启动。代际检查防止该重启任务复活随后已停止、关闭、切走或缩放的视图。导航加载期间客户端清除旧画布，因此重启失败也不会伪装成仍在更新的旧页面。

**镜像跟随 Chromium 正在显示的标签页。** 会话开启 target 发现，并把此后创建的每个页面 target 打开为活动视图，因此页面新开的标签页（`target="_blank"` 链接、登录弹窗）会被镜像，而不是让镜像停在已被 Chromium 隐藏的标签页上。发现机制可能在 `Target.createTarget` 应答之前就报告该标签页，所以打开按 target 单飞。Chromium 只绘制前台的标签页，画面流正来自这些绘制，因此选择标签页和回退标签页都会调用 `Target.activateTarget`。早于发现机制的页面 target 只记录、不处理：Chromium 启动时会打开一个空白标签页。页面关闭标签页时，通过同样的发现事件把它移出标签列表。

## Verification

本包有 56 项聚焦测试，覆盖租约互斥、坐标映射、地址和 Profile 策略、请求发布、取消、超时、智能体与人工竞态、工作区 PNG 发布、过期帧 ACK 恢复和看门狗、活动视图推流、有序帧传递、非活动视图过滤、导航重启和取消、页面新开标签页的接纳与移除、前台激活、旧版 Blob 解码、语义主题令牌。在加入标签页接纳之前，Host 和 Client 源码面曾使用 TypeScript 6.0.3 配合仓库真实源码类型检查。标签页接纳的测试和类型检查尚未运行：编写它的机器没有安装依赖树。锁文件 importer、项目引用和两份平台 Profile 模板均经过程序化解析核对。门户迁移测试固定了浏览器行的幂等补齐。离线包测试会拒绝缺少中文字体的 Chromium 清单。真实 Chromium 和网关检查记录在 `multi-user/deploy/TESTING.md`；本次改动刻意没有构建镜像或启动服务。

## Alternatives considered

**保留 Xvfb/noVNC 设计。** 否决，因为它会为每个开启账号增加四个常驻进程、第二套远程显示协议和独立的 CDP attach 配置。移植插件已经用单个按需进程提供所需的同浏览器画面和输入链路。

**只使用现有 browser-use 提供方。** 否决，因为无头智能体提供方既没有实时画面也没有接管入口；把它 attach 到手工管理的浏览器仍会保留进程和路由复杂度，并且不能解决交接所有权。

**把上游包作为绝对路径外挂插件发布。** 对本产品否决，因为基路径 WebSocket 缺陷、容器启动参数、生命周期清理、本地化和请求通知都需要修改源码。工作区包还能让这些行为进入正常编译和测试图。

**为二进制浏览器扩展 Connection 的 socket API。** 否决，因为现有包装已经能传输任意接收数据并处理经过鉴权的基路径。由本功能自行解码 JPEG，避免为单一消费者扩大共享传输接口。

## Consequences

- 每次页面读取或快照最多增加 20,000 字符，每次截图增加图片附件；空闲时没有基础模型 token 成本。
- 一个运行中的浏览器属于一个 Agent；本版本缺少 workspace 字段，因此持久 Profile 使用稳定的账号级回退键。平台单进程限制避免 Profile 争用。
- 只有平台 Profile 会关闭 Chromium 自身沙箱。非特权账号容器而不是渲染器沙箱是安全边界；浏览器工具必须按 shell 权限对待。
- 镜像不是完整远程桌面，音频和原生对话框不在契约内。
- 移植保留上游 MIT 署名；后续兼容性修复由工作区源码显式拥有，而不是通过外部预编译产物悄悄分叉。
