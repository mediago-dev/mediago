# MediaGo 下载模块手动更新方案

2026-12-07 · 七个模块都已接入上游手动更新。本地交付后由维护者执行功能测试。

先把内置 yt-dlp 从 `2026.08.19` 升到 `2026.12.06`，用同一条抖音作品验证。再把手动更新入口交付到「软件设置 → 下载模块」，让模块可以独立于 MediaGo 客户端和 Docker 镜像升级。

## 抖音报错和版本基线

截图中的任务使用 `2026.08.19`，与当前构建清单一致。版本超过 90 天触发第一条警告。随后抖音详情接口返回 HTTP 403，yt-dlp 提示需要新 Cookie。12 月 6 日的官方稳定版在取不到作品详情时仍会给出这条提示。能否恢复截图中的任务，需要用该作品和当前浏览器会话复测。[构建清单](../../packages/tooling/manifests/runtime-deps.json) · [yt-dlp 稳定版](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.06) · [新版抖音提取器](https://github.com/yt-dlp/yt-dlp/blob/2026.12.06/yt_dlp/extractor/tiktok.py)

## 第一步 · 升级随包版本并复测抖音

1. 更新运行依赖清单、平台文件的 SHA-256 和第三方声明。macOS 两种架构共用一个产物，Linux 和 Windows 各有 x64、ARM64 两个产物。逐项核对官方签名的摘要。构建工具的 `--all` 默认覆盖五种平台，清单里的 Windows ARM64 另行校验。[依赖下载工具](../../packages/tooling/src/runtime-deps/download.ts) · [平台列表](../../packages/tooling/src/runtime-deps/layout.ts) · [第三方声明](../../THIRD_PARTY_NOTICES.md)
2. 在桌面包和 Docker 镜像里核对实际执行文件的 `--version`。用同一条可访问作品分别从粘贴链接、桌面内置浏览器、扩展 HTTP 直传发起任务，同时覆盖作品原链和分享短链。对照有无新会话的结果，以任务完成且文件可播放作为下载成功的证据。
3. 桌面浏览器已有按站点取 Cookie 的逻辑，扩展的 HTTP 立即下载目前只为小红书主动补 Cookie。Core 生成临时 Cookie 文件时使用任务 URL 的主机名。重点核对 `v.douyin.com` 跳到 `www.douyin.com` 后的域匹配，以及重试是否复用了旧任务的请求头。对复现的入口修复会话传递，保留原始错误并给出重新打开作品页、从当前会话发起下载的提示。诊断记录使用入口、最终主机名和有无 Cookie 即可。[桌面会话](../../apps/electron/src/services/browser-tab-manager.service.ts) · [扩展会话](../../packages/mediago-extension/src/background/page-cookies.ts) · [Core 参数构建](../../apps/core/internal/core/downloader.go)

## 第二步 · 在设置里交付 yt-dlp 手动更新

在现有「下载设置」下方新增「下载模块」卡片。打开时显示当前实际版本、版本来源和执行位置。用户点「检查更新」后显示可更新到的版本，逐项点「更新」。行内呈现下载进度、已生效版本、可重试的错误，并为已手动更新的模块提供「恢复内置版」。桌面连接 Docker 时可明确选择「本机」或「Docker 服务端」，Web 使用当前服务端。旧服务端显示升级服务端的提示。[现有设置布局](../../apps/ui/src/pages/setting-page/index.tsx) · [现有 Docker 转发](../../apps/core/internal/api/handler/docker.go)

- **更新来源。** yt-dlp 从官方稳定通道检查，按当前执行端的系统和架构选择固定资产名，用随应用信任的公钥验证 `SHA2-256SUMS.sig`，再核对二进制摘要。这让用户在上游发布新版后就能手动获取。[官方校验说明](https://github.com/yt-dlp/yt-dlp#release-files)
- **安装和切换。** 由 Go Core 在其配置目录下的 `runtime-deps` 保存按模块、平台和版本隔离的文件。桌面使用可写的应用数据目录，Docker 使用已有持久卷下的 `/app/mediago/data/runtime-deps`。校验并执行版本探测成功后，原子切换活动版本。对同一模块合并重复请求。已启动任务及其辅助工具使用启动时的版本，新任务使用新版本。失败、断网或进程退出时仍有上一可用版本，手动恢复可选回内置版。[Core 初始化](../../apps/core/internal/app/runtime.go) · [容器路径](../../Dockerfile)
- **实际执行路径。** Core 目前启动时固定下载器路径，yt-dlp 按自己的目录拼 Deno 路径，M3U8 工具同样按目录找 FFmpeg。改为在任务启动时统一取得本次要用的下载器、Deno 和 FFmpeg 路径，向需要的子进程显式传递。设置页和任务使用同一套解析结果。客户端升级后重新比较随包和用户安装的兼容版本，避免之前的手动版本遮住较新的内置版。[下载器参数与启动](../../apps/core/internal/core/downloader.go) · [格式转换](../../apps/core/internal/service/converter.go)
- **接口。** Core 提供模块列表、检查、安装进度、恢复内置版。安装请求只接受已登记的模块和目标版本。桌面写操作走主进程的私有通道，Docker 使用已有认证，并按当前选中的服务端操作。[桌面 Core 启动](../../apps/electron/src/services/downloader.server.ts) · [Core 路由](../../apps/core/internal/api/server/router.go)

## 第三步 · 接入其他下载器和辅助工具

| 模块                       | 更新策略                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| N_m3u8DL-RE、BBDown、aria2 | 依次开放手动更新，验证分片合并、B 站下载、直链下载。aria2 沿用项目采用的 aria2-next 发行源及 `aria2c` 可执行文件名。   |
| Deno                       | 接入同一模块管理器，验证 yt-dlp 使用实际选中的 JavaScript 运行时。                                                     |
| FFmpeg                     | 桌面按项目的桌面发行物验证。Docker 使用 Jellyfin 构建，将 FFmpeg、ffprobe 和匹配的运行依赖一起验证后开放。             |
| MediaGo 下载引擎           | 从 mediago-dev/mediago-core 获取新版。内置引擎继续随应用重建，同版本使用内置构建。安装新版时核对引擎身份和 Go 工具链。 |

设置中的「检查更新」直接读取对应上游的 GitHub Release，按本机或服务端的平台选择资产。下载时校验 GitHub 公布的资产 SHA-256 或上游校验文件。对于早期缺少摘要的发布，使用随包清单中与版本和资产名完全对应的可执行文件摘要。Docker 一起安装 Jellyfin 的 FFmpeg 和 ffprobe。用户可以逐项恢复内置版本。[上游资产选择](../../apps/core/internal/modules/upstream.go) · [桌面引擎重建](../../packages/tooling/src/electron/build.ts) · [Docker FFmpeg 打包](../../packages/tooling/src/runtime-deps/install-docker-ffmpeg.sh)

## 验收

- **抖音。** 记录同一作品在新版下的实际执行版本、任务结果和文件可播放性。若站点继续返回 403，记录具体入口、会话条件和原始错误。
- **手动更新。** 从旧版本检查并更新，确认设置显示的版本与新任务实际使用的版本一致，进行中的下载继续完成。重启应用或重建沿用原持久卷的容器后仍可使用该版本。
- **失败与恢复。** 覆盖网络中断、校验失败、不可写目录和重复点击。检查旧版本仍可下载，以及「恢复内置版」后下一笔任务的执行版本。
- **回归。** 验证 yt-dlp 能找到 Deno、FFmpeg 并完成需要合并的任务。在各模块开放更新前验证相应下载或转码流程。运行仓库的 `one check`、`pnpm one:verify` 和对应的 Core、Electron、Docker 构建。
