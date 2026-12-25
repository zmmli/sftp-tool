## v1.3.0 新增内置 SVN 版本控制工作区与同步护盾

本版本在现有 Git 工作台基础上全新加入**内置 SVN 版本控制工作区**，与 SFTP / FTP / SMB 远程同步及纯本地模式深度联动，并自动屏蔽 `.svn/` 元数据目录。

### 新增与优化

- **内置 SVN 版本控制工作区**：
  - 顶部导航栏新增 **SVN** 视图入口，实时展示当前 SVN 分支/目录（如 `trunk`、`branches/...`）、修订号（`r128`）与变更数量角标；
  - 支持完整日常 SVN 操作：**检出（Checkout）**、**更新（Update）**、**纳入版本控制（Add）**、**按文件勾选提交（Commit，勾选未跟踪文件自动先 `svn add`）**、**还原/删除（Revert）**、**清理工作副本锁（Cleanup）** 与 **行内冲突解决（Resolve：标记已解决 / 采用本地 / 采用远程 / 还原 BASE）**；
  - 基于 `svn --xml` 解析，跨系统语言环境稳定兼容中文路径及含 `@` 文件名，并提供会话级可选 SVN 账号凭证（仅内存保存，不落盘）；
  - 支持工作副本 vs `BASE` 基准及历史提交修订 `r(N-1)` vs `rN` 的**语法高亮双栏 Side-by-Side Diff**，支持单文件对比远程或直接上传。
- **SVN 同步保护与安全忽略**：
  - 执行 `SVN Update` / `SVN Checkout` 前自动暂停同步上传队列并弹出护盾横幅，防止拉取大批量更新时误刷目标服务器；
  - 支持一键上传全部 SVN 变更或历史修订文件到 SFTP / FTP / SMB 目标目录；
  - 将 `.svn/` 加入默认忽略与硬编码安全忽略规则，彻底避免误传 `.svn` 元数据。

### 下载

| 系统 | 选择文件 |
| --- | --- |
| Windows x64 安装版，支持应用内自动升级 | `SFTP-Auto-Sync-Setup-1.3.0-x64.exe` |
| Windows x64 便携版，免安装 | `SFTP-Auto-Sync-Portable-1.3.0-x64.exe` |
| macOS，Apple 芯片 | `SFTP-Auto-Sync-1.3.0-mac-arm64.dmg` |
| macOS，Intel 芯片 | `SFTP-Auto-Sync-1.3.0-mac-x64.dmg` |

macOS 用户请打开对应的 DMG，将应用拖入「应用程序」文件夹。安装包未经 Apple 签名或公证，首次打开时系统可能显示安全提示。
