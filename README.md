<div align="center">
  <img src="./resources/icon.png" alt="SFTP Auto-Sync Logo" width="88" height="88" />
  <h1>SFTP Auto-Sync</h1>
  <p><strong>面向 AI 辅助开发的 Windows SFTP 实时自动同步、Sublime 代码编辑、Git 管理与 SSH 终端一体化桌面工具</strong></p>

  <p>
    <a href="https://github.com/zmmli/sftp-tool/releases/latest">
      <img src="https://img.shields.io/github/v/release/zmmli/sftp-tool?style=flat-square&color=007aff&label=最新版本" alt="Latest Release" />
    </a>
    <a href="https://github.com/zmmli/sftp-tool/releases">
      <img src="https://img.shields.io/github/downloads/zmmli/sftp-tool/total?style=flat-square&color=34c759&label=总下载量" alt="Downloads" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square" alt="Windows x64" />
    <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="https://github.com/zmmli/sftp-tool/releases/latest"><strong>📥 前往 GitHub Releases 下载安装包</strong></a>
    &nbsp;·&nbsp;
    <a href="#软件界面预览">界面预览</a>
    &nbsp;·&nbsp;
    <a href="#核心功能">核心功能</a>
    &nbsp;·&nbsp;
    <a href="#开发与打包">本地开发</a>
  </p>
</div>

---

专为 **Cursor、Claude Code、Antigravity、Windsurf** 等 AI 辅助编程工作流打造，采用 **Apple iOS / iPadOS 风格毛玻璃无边框界面**（浅色 / 深色主题一键切换），彻底解决“AI 在本地改完代码后无法即时、安全推送到远程 Linux 服务器”的痛点。

## 下载与安装

请前往 GitHub Releases 获取最新编译好的 Windows 64 位安装包：

- **最新版下载地址**：[https://github.com/zmmli/sftp-tool/releases/latest](https://github.com/zmmli/sftp-tool/releases/latest)
- **历史版本列表**：[https://github.com/zmmli/sftp-tool/releases](https://github.com/zmmli/sftp-tool/releases)

| 安装包类型 | 文件名格式 | 说明 |
| :--- | :--- | :--- |
| **Windows 安装版（推荐）** | `SFTP Auto-Sync-Setup-<版本>-x64.exe` | 标准 NSIS 安装向导，支持桌面快捷方式、**开机自启**以及**应用内检测新版本一键自动下载更新** |
| **绿色便携版** | `SFTP Auto-Sync-Portable-<版本>-x64.exe` | 免安装双击即用，适合 U 盘或临时环境使用 |

> 提示：若 Windows Defender SmartScreen 首次运行未签名安装包时弹出提示，点击「更多信息 → 仍要运行」即可。

---

## 软件界面预览

### 1. 双栏文件实时同步 & 同步日志筛选/放大（浅色主题）
左右双栏目录联动浏览，实时显示本地同步状态角标；底部同步日志支持按级别筛选、关键词搜索与一键放大查看。

![双栏文件同步界面](./docs/screenshots/dual-pane.png)

### 2. Sublime 风格代码编辑器 & 完整项目文件树
内置 CodeMirror 6 + 经典 **Sublime Monokai** 语法高亮（支持多标签、代码折叠、`Ctrl+F` 查找替换、左侧层级文件树及完整右键菜单）。

![Sublime 风格代码编辑器](./docs/screenshots/editor-code.png)

### 3. Markdown 实时分屏预览、目录大纲 & 图片自动重命名
编辑 `.md` 文件自动激活快捷排版工具栏、分屏实时预览、代码块高亮与目录大纲；`Ctrl+V` 粘贴截图或拖入图片自动落盘并按自定义格式重命名（默认 `{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}`）。

![Markdown 实时分屏预览](./docs/screenshots/editor-markdown.png)

### 4. Git 变更与提交历史高亮 Diff（深色主题）
支持查看工作区/暂存区以及任意**历史提交中每个改动文件**的语法高亮双栏 Diff，并可一键将变更或单次提交文件推送到 SFTP。

![Git 提交历史与高亮 Diff](./docs/screenshots/git-diff.png)

### 5. 内置交互式 SSH 远程终端
直接复用项目 SSH 凭证打开 PTY 终端并自动进入远程项目目录，切换视图时后台保持会话连接，内置常用快捷命令与右键复制粘贴。

![内置交互式 SSH 终端](./docs/screenshots/ssh-terminal.png)

---

## 核心功能

- **AI 外部修改无感实时上传 & 自动重试**：
  - 基于 `chokidar` 深度适配 AI 代理及外部编辑器的流式写入与原子保存（`awaitWriteFinish` + 防抖合并 + MD5 内容防重 + 并发队列 + 自动 `mkdir -p`）；
  - 单文件瞬时上传失败自动阶梯退避重试（`1.5s → 3s → 6s` 最多 3 次），断线自动重连并恢复失败任务；彻底失败时同时触发软件内弹窗提醒、系统桌面通知与托盘红点告警；
  - 自动读取并热重载项目 `.gitignore`，默认开启**安全删除模式**与**突发批量改动熔断保护**。
- **双栏文件管理 & 高亮 Side-by-Side Diff**：
  - 左侧本地代码 + 右侧远程服务器双栏联动浏览，支持可视化远程目录选择器、手动上传/拉取、全量差异扫描以及带语法高亮和差异块跳转的双栏 Diff 对比。
- **Sublime 风格代码 & Markdown 编辑器**：
  - 左侧展示完整项目文件层级树，右键支持新建文件/文件夹、重命名、删除、复制路径、对比远程、立即上传与加入忽略规则；
  - 右侧多标签编辑支持主流编程语言语法高亮、代码折叠与查找替换，图片文件可直接预览；
  - 打开 Markdown 文档自动开启实时分屏预览、目录大纲、截图粘贴自动保存与自定义图片重命名模板。
- **Git 版本管理 & SFTP 智能护盾**：
  - 支持分支切换/新建、`Fetch / Pull / Push`、暂存/提交/放弃修改以及提交历史文件级高亮 Diff；
  - 切分支与 `Git Pull` 前自动暂停 SFTP 队列防止误刷服务器，支持一键上传全部 Git 变更或单次提交文件。
- **内置交互式 SSH 终端**：
  - 基于 `xterm.js` + `ssh2` 的完整 PTY 远程终端，支持 ANSI 色彩、自动 `cd` 至项目远程目录、快捷命令、字号缩放与跨视图后台保活。
- **开机自启、托盘驻留与多维安全防护**：
  - 支持 Windows 开机自动启动（可静默最小化到托盘）+ 按项目配置「启动时自动连接并监听」；
  - 凭证采用 **Windows DPAPI (`safeStorage`)** 加密存储；启用 **Electron Chromium 沙箱** 与外部导航拦截；内置 **SSH 主机指纹首次信任校验（TOFU 防中间人攻击）** 及本地/远程路径穿越拦截；
  - 支持 **GitHub Releases 自动检测与一键升级**。

---

## 自动发布新版本（GitHub Actions）

仓库已内置 [`.github/workflows/release.yml`](./.github/workflows/release.yml)，发布新版只需两步：

1. 更新 `package.json` 中的 `"version"`（例如 `1.0.2`）和 `RELEASE_NOTES.md` 并提交到 `main`；
2. 创建并推送版本标签：
   ```powershell
   git tag v1.0.2
   git push origin v1.0.2
   ```
3. GitHub Actions 会自动在 Windows 环境完成类型检查、自动化测试与打包，并将 **NSIS 安装版（`Setup`）**、**绿色便携版（`Portable`）** 及 **`latest.yml`** 自动发布到 [GitHub Releases](https://github.com/zmmli/sftp-tool/releases)。

---

## 开发与打包

> Windows PowerShell 如开启了脚本执行限制策略，请使用 `npm.cmd` 替代 `npm`。

```powershell
# 1. 安装依赖
npm.cmd install

# 2. 启动桌面端开发模式
npm.cmd run dev

# 3. 运行单元测试与本地 SFTP / SSH / Git 端到端集成测试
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
