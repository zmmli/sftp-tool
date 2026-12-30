<div align="center">
  <img src="./resources/icon.png" alt="SFTP Auto-Sync Logo" width="88" height="88" />
  <h1>SFTP Auto-Sync｜SFTP / FTP / SMB 自动同步与远程开发工具</h1>
  <p><strong>面向 AI 辅助开发的跨平台（Windows / macOS）SFTP / FTP / SMB 同步、Git / SVN 本地管理、Sublime 代码编辑与 SSH 终端一体化桌面工具</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-0078D6?style=flat-square" alt="Windows | macOS" />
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

请前往 GitHub Releases 获取最新编译好的 Windows / macOS 安装包：

- **最新版下载地址**：[https://github.com/zmmli/sftp-tool/releases/latest](https://github.com/zmmli/sftp-tool/releases/latest)
- **历史版本列表**：[https://github.com/zmmli/sftp-tool/releases](https://github.com/zmmli/sftp-tool/releases)
- **更新说明**：[v1.3.2 相比 v1.3.1 的变化](./RELEASE_NOTES.md)

| 安装包类型 | 文件名格式 | 说明 |
| :--- | :--- | :--- |
| **Windows 安装版（推荐）** | `SFTP-Auto-Sync-Setup-<版本>-x64.exe` | 标准 NSIS 安装向导，支持桌面快捷方式、**开机自启**以及**应用内检测新版本一键自动下载更新** |
| **Windows 绿色便携版** | `SFTP-Auto-Sync-Portable-<版本>-x64.exe` | 免安装双击即用，适合 U 盘或临时环境使用 |
| **macOS Apple Silicon** | `SFTP-Auto-Sync-<版本>-mac-arm64.dmg` | 适用于 Apple 芯片 Mac，打开后拖入「应用程序」即可 |
| **macOS Intel** | `SFTP-Auto-Sync-<版本>-mac-x64.dmg` | 适用于 Intel 处理器 Mac |

> 提示：
> - **Windows**：若 SmartScreen 首次运行未签名安装包时弹出提示，点击「更多信息 → 仍要运行」即可。
> - **macOS**：首次打开未签名版本若提示“无法验证开发者”或“已损坏”，请在「系统设置 → 隐私与安全性」点击「仍要打开」，或在终端执行 `xattr -cr "/Applications/SFTP Auto-Sync.app"`。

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
支持查看工作区/暂存区以及任意**历史提交中每个改动文件**的语法高亮双栏 Diff，并可一键将变更或单次提交文件推送到远程服务器。

![Git 提交历史与高亮 Diff](./docs/screenshots/git-diff.png)

### 5. 内置交互式 SSH 远程终端
直接复用项目 SSH 凭证打开 PTY 终端并自动进入远程项目目录，切换视图时后台保持会话连接，内置常用快捷命令与右键复制粘贴。

![内置交互式 SSH 终端](./docs/screenshots/ssh-terminal.png)

---

## 连接 FTP 服务器

1. 新建或编辑项目，在「工作模式」中选择 **FTP**。默认协议为 SFTP，未指定协议的旧项目和旧备份也按 SFTP 读取。
2. 填写服务器地址、端口（默认 21）、用户名和密码。选择本地目录，点击「测试连接」和「浏览远程」，确认目标目录。
3. 保存后点击「立即连接 FTP」。启用监听后，本地更改会按顺序上传。普通 FTP 使用被动模式，需要服务器开放被动数据端口。

普通 FTP 会明文传输账号、密码和文件，请仅在可信网络使用。FTP 项目不需要 SSH，不支持 SSH 终端、私钥认证或 FTPS。更换协议或账号后需重新输入凭证并连接，旧连接的待同步任务不会转移。

## 使用独立 SVN 项目

1. 确认终端可以运行 `svn --version`。Windows 用户安装 TortoiseSVN 时可勾选「Command line client tools」。
2. 在「新建项目」中选择「SVN」，指定已有工作副本，或选择空目录后在 SVN 工作区检出。已用「纯 Git」模式打开 SVN 工作副本的用户可通过「编辑项目」切换工作模式。
3. 在「变更」中勾选要提交的文件。顶部「全选」会选中两组中所有无冲突的变更。两组都有可选文件时，「勾选本组」只补选已跟踪的更改。勾选已跟踪目录的属性变更时，未勾选的子文件留在本地。勾选未纳入版本控制的新目录时，应用会执行 `svn add` 并提交该目录下新加入的文件。
4. 将鼠标移到提交说明上方的前缀按钮，或用 Tab 聚焦按钮，查看中文用途说明。点击按钮可添加或切换前缀，填写说明后按 Ctrl + Enter 提交。

如果还需要把文件同步到服务器或挂载盘，请选择 SFTP、FTP 或 SMB 模式，再通过顶部 SVN 入口管理版本。独立 SVN 项目不启用文件同步。

## 核心功能

- **AI 外部修改无感实时上传 & 自动重试**：
  - 基于 `chokidar` 深度适配 AI 代理及外部编辑器的流式写入与原子保存（`awaitWriteFinish` + 防抖合并 + MD5 内容防重 + 并发队列 + 自动 `mkdir -p`）；
  - 单文件瞬时上传失败自动阶梯退避重试（`1.5s → 3s → 6s` 最多 3 次），断线自动重连并恢复失败任务；彻底失败时同时触发软件内弹窗提醒、系统桌面通知与托盘红点告警；
  - 自动读取并热重载项目 `.gitignore`，默认开启**安全删除模式**与**突发批量改动熔断保护**。
- **双栏文件管理 & 双向差异扫描**：
  - 左侧本地代码 + 右侧远程服务器 / SMB 挂载盘双栏联动浏览，支持可视化目录选择器、一键「下载本目录」（并发拉取 + 实时进度）、双向差异扫描（本地 ↔ 远程/挂载盘）以及带语法高亮的双栏 Diff 对比；
  - 本地与远程均支持一键加入/取消自定义忽略规则，忽略项在上传、差异扫描与目录下载时同步生效。
- **Sublime 风格代码 & Markdown 编辑器**：
  - 左侧展示完整项目文件层级树，右键支持新建文件/文件夹、重命名、删除、复制路径、对比远程、立即上传与加入忽略规则；
  - 右侧多标签编辑支持主流编程语言语法高亮、代码折叠与查找替换，图片文件可直接预览；
  - 打开 Markdown 文档自动开启实时分屏预览、目录大纲、截图粘贴自动保存与自定义图片重命名模板。
- **Git / SVN 版本管理与同步保护**：
  - 新建项目时可直接选择「Git」或「SVN」，无需配置文件同步服务器。SVN 支持打开已有工作副本，也可选择空目录后在 SVN 工作区检出。旧版 Git 项目可通过「编辑项目」切换工作模式；
  - **Git**：支持分支切换/新建/合并/删除、冲突识别与中止合并、`Fetch / Pull (--rebase) / Push (--force-with-lease / --tags)`、储藏管理（Stash）、标签管理（Tag）、远程仓库与提交身份配置、提交历史搜索与分页、文件级高亮 Diff、Revert / Reset / Cherry-pick 以及变更/提交文件**多选上传**；
  - **SVN**：支持 `Checkout / Update / Add / Commit / Revert / Cleanup`、行内冲突解决、会话凭证、工作副本与历史修订高亮双栏 Diff，并自动忽略 `.svn/` 目录；
  - **Git / SVN 本机忽略**。点击变更行的划线眼睛图标，或使用「批量忽略文件或目录」（Git）和「忽略选中」（SVN）。目录规则覆盖子项。展开「已忽略」可逐项或全部取消。相同本地目录的项目共享规则，Git 和 SVN 分开保存。升级时自动合并同目录的旧 SVN 规则。更换项目目录后使用新目录的规则，原目录的规则保留在本机，不随项目导出。
  - **提交和上传**。忽略项跳过对应工作区的添加或暂存、提交及上传，冲突仍会显示。历史上传使用选中路径的当前本地内容。已暂存的 Git 忽略项需要先取消暂存或取消忽略才能提交。Git 的「添加到 .gitignore」会修改仓库文件，仅适用于未跟踪文件。自动暂存并提交会跳过未暂存的 `.gitignore`，需要共享时可手动暂存。
  - **TortoiseSVN 忽略属性**。仅修改 `svn:ignore` 或 `svn:global-ignores` 的目录不显示、不计数、不提交。若同一目录还有其他属性变动或无法读取属性，将显示原因并禁止勾选，子文件仍可独立提交。本应用不会还原本地属性或改变其他客户端的提交行为。
  - **文件同步与 Git / SVN 本机忽略相互独立**。本机忽略保留本地修改，不写入 `.gitignore` 或 `svn:ignore`。如果本机配置也需要排除在监听上传和普通文件同步之外，请另行设置文件同步忽略规则。
  - 切分支、拉取、合并、回退与 `SVN Update / Checkout` 前自动暂停上传队列防止误刷服务器，顶部「连接 / 断开连接」与「监听」开关彻底解耦。
- **内置交互式 SSH 终端（仅 SFTP 项目）**：
  - 基于 `xterm.js` + `ssh2` 的完整 PTY 远程终端，支持 ANSI 色彩、自动 `cd` 至项目远程目录、快捷命令、字号缩放与跨视图后台保活。
- **项目配置导入 / 导出（跨机迁移 & 团队协作）**：
  - 支持**脱敏配置导出**（不含密码，可选隐藏本地路径）与**口令加密完整备份**（`scrypt + AES-256-GCM` 含密码导出，导入自动转为本机系统安全加密）；
  - 支持附带导出/恢复应用偏好设置，导入预览提供冲突解决（跳过 / 保留两者 / 覆盖）与跨机本地目录一键修正。覆盖时仅为相同协议、主机、端口、账号和认证方式保留原凭证。
- **开机自启、托盘驻留与多维安全防护**：
  - 支持系统开机自动启动（可静默最小化到托盘）+ 按项目配置「启动时自动连接并监听」；
  - 凭证采用系统安全存储（Windows DPAPI / macOS Keychain，`safeStorage`）加密保存；启用 **Electron Chromium 沙箱** 与外部导航拦截；内置 **SSH 主机指纹首次信任校验（TOFU 防中间人攻击）** 及本地/远程路径穿越拦截；
  - 支持 **GitHub Releases 自动检测与升级**。

---

## 自动发布新版本（GitHub Actions）

仓库使用 [GitHub Actions 发布工作流](./.github/workflows/release.yml)。提交 PR 不会自动发布安装包。

1. 同步更新 `package.json` 与 `package-lock.json` 的项目版本号，按上一个版本标签核对差异并编写 `RELEASE_NOTES.md`。测试通过后将变更合并到 `main`。
2. 维护者在已合并的发布提交上创建并推送与版本号一致的标签。以 v1.3.2 为例
   ```powershell
   git tag v1.3.2
   git push origin v1.3.2
   ```
3. GitHub Actions 会自动在 Windows 与 macOS 环境完成类型检查、自动化测试与双平台打包，并将 **Windows NSIS 安装版 / 绿色便携版** 与 **macOS Apple Silicon / Intel `.dmg` / `.zip`** 自动发布到 [GitHub Releases](https://github.com/zmmli/sftp-tool/releases)。

---

## 开发与打包

> Windows PowerShell 如开启了脚本执行限制策略，请使用 `npm.cmd` 替代 `npm`。

```powershell
# 1. 安装依赖
npm.cmd install

# 2. 启动桌面端开发模式
npm.cmd run dev

# 3. 运行单元测试与本地集成测试
# 可选：在 Python 环境中安装 pyftpdlib 后，npm test 会同时启动本地 FTP 服务进行传输测试。
# 可用 FTP_TEST_PYTHON 环境变量指定 Python 解释器。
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
