# SFTP Auto-Sync（面向 AI 辅助开发的 Windows SFTP 自动同步与 Git 管理工具）

专为 AI 编程工作流（Cursor、Claude Code、Antigravity、Windsurf 等）打造的 **Apple iOS 风格** Windows 桌面端工具。集 **本地/远程 SFTP 双栏浏览、外部修改无感自动上传、代码差异对比（Diff）、Git 版本管理联动与 GitHub Releases 自动更新** 于一体。

## 核心功能

- **Apple iOS / iPadOS 风格无边框界面**：
  - 移除原生 Windows 标题栏，内置红/黄/绿苹果风格窗口控制、毛玻璃顶栏/侧栏、分段控制器与绿色滑块开关；
  - 支持 **iOS 浅色 / 深色模式** 一键切换并持久化保存。
- **多项目管理与安全凭证存储**：
  - 支持多项目「本地根目录 ↔ 远程 SFTP 目录」映射；
  - 支持密码与 SSH 私钥（含 Passphrase）认证及一键测试连接；
  - 凭证采用 **Windows DPAPI (`safeStorage`)** 本地加密存储，绝不明文落盘。
- **AI 外部修改无感实时上传**：
  - 基于 `chokidar` 深度适配 AI 代理及外部编辑器的流式写入与原子保存（`awaitWriteFinish` + 防抖合并 + MD5 内容防重 + 并发队列 + 自动 `mkdir -p`）；
  - 自动读取并热重载项目 `.gitignore`，叠加自定义忽略规则与临时文件安全过滤；
  - **默认安全删除模式**（本地删文件默认不删远程，可在项目设置按需开启）与 **突发批量改动熔断保护**；
  - 支持 SSH Keepalive 心跳保活与断线指数退避自动重连。
- **双栏文件视图与 Side-by-Side Diff**：
  - 左侧本地代码树（带同步状态角标）+ 右侧远程服务器文件树，支持目录联动浏览、手动上传/拉取、新建远程目录、重命名、删除、全量差异扫描预览与 Side-by-Side Diff 对比。
- **Git 版本管理与 SFTP 深度联动**：
  - 支持分支查看/切换/新建、`Fetch / Pull / Push`、暂存/取消暂存/放弃修改、快捷前缀提交与提交历史展开；
  - **切分支 / Git Pull 自动暂停护盾**：操作前自动暂停 SFTP 队列，防误刷服务器；
  - 支持 **一键上传全部 Git 变更到 SFTP** 以及 **按单次 Commit 上传涉及文件到 SFTP**。
- **Windows 系统托盘后台运行**：支持关闭窗口最小化到托盘静默同步，上传失败或断线重连异常时发送 Windows 系统通知。
- **GitHub Releases 自动更新**：启动时静默检查新版本，发现新版本后在顶栏提示，点击后可在 Apple iOS 更新弹窗中查看更新日志、实时下载进度条并一键重启安装。

## 自动发布新版本（GitHub Actions）

已内置 `.github/workflows/release.yml`，以后发布新版只需两步：

1. 修改 `package.json` 中的 `"version"`（例如 `1.0.1`）并提交到 `main`；
2. 创建并推送版本标签：
   ```powershell
   git tag v1.0.1
   git push origin v1.0.1
   ```
3. GitHub Actions 会自动在 Windows 环境完成测试与打包，并将 **NSIS 安装版（`Setup`）**、**绿色便携版（`Portable`）** 及 **`latest.yml` 自动更新清单** 发布到 GitHub Releases。已安装客户端点击更新即可自动升级。

## 开发与打包

> Windows PowerShell 如开启了脚本执行限制策略，请使用 `npm.cmd` 替代 `npm`。

```powershell
# 1. 安装依赖
npm.cmd install

# 2. 启动桌面端开发模式
npm.cmd run dev

# 3. 运行单元测试与本地 SFTP / Git 端到端集成测试
npm.cmd test

# 4. TypeScript 类型检查
npm.cmd run typecheck

# 5. 构建生产产物
npm.cmd run build

# 6. 生成解压版 Windows .exe (dist/win-unpacked)
npm.cmd run build:win

# 7. 打包 Windows 安装程序 (.exe) 与绿色便携版
npm.cmd run dist:win
```
