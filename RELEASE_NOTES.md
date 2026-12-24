## v1.2.5 macOS 原生窗口与直连更新、Git 进阶功能全面升级

本版本重点优化了 **macOS 桌面原生体验**，并大幅扩展了内置 **Git 工作台**的能力，使其可作为独立的日常 Git 客户端使用。

### 新增与优化

- **macOS 原生窗口布局**：macOS 端改用系统原生左上角红/黄/绿窗口控制按钮（`hiddenInset`），自动适配全屏留白，不再显示 Windows 风格的右上角按钮。
- **macOS 应用内直连下载 DMG**：检测到新版本后，macOS 端自动按芯片架构（Apple Silicon `arm64` / Intel `x64`）在应用内下载对应 `.dmg` 并显示实时进度条，完成后点击即可自动挂载打开安装，同时修正了 macOS 更新提示文案。
- **Git 储藏管理（Stash）**：新增独立「储藏」标签页与快捷储藏按钮，支持带备注储藏（可选 `-u` 包含未跟踪文件）、展开查看包含文件、一键应用（Apply）、弹出（Pop）与删除（Drop）。
- **Git 分支合并与冲突处理**：分支列表支持合并到当前分支与删除分支（支持安全删/强制删）；遇到合并冲突时顶部提示并高亮冲突文件，支持一键在内置编辑器打开解决、标记已解决或中止合并（`merge --abort`）。
- **Git 提交历史进阶操作**：新增按提交信息 / 作者 / Hash / 标签搜索以及「加载更多」分页；单条提交支持复制 Hash、Revert 撤销、Reset 回退（`Soft` / `Mixed` / `Hard` 三档确认并自动暂停同步）、Cherry-pick 与打标签。
- **Git 仓库设置与高频工具**：新增「仓库设置」弹窗管理远程仓库（`origin` 等增删改）、标签（创建/删除/推送）与提交者身份（`user.name` / `user.email`）；拉取支持 `--rebase`，推送支持 `--tags` 与 `--force-with-lease`；变更列表支持路径筛选、编辑器打开、加入 `.gitignore` 与一键放弃全部未暂存修改。

### 下载

| 系统 | 选择文件 |
| --- | --- |
| Windows x64 安装版，支持应用内自动升级 | `SFTP-Auto-Sync-Setup-1.2.5-x64.exe` |
| Windows x64 便携版，免安装 | `SFTP-Auto-Sync-Portable-1.2.5-x64.exe` |
| macOS，Apple 芯片 | `SFTP-Auto-Sync-1.2.5-mac-arm64.dmg` |
| macOS，Intel 芯片 | `SFTP-Auto-Sync-1.2.5-mac-x64.dmg` |

macOS 用户请打开对应的 DMG，将应用拖入「应用程序」文件夹。安装包未经 Apple 签名或公证，首次打开时系统可能显示安全提示。
