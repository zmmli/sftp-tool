## v1.3.2 Git 和 SVN 忽略规则

- 同一本地目录的 SMB、SFTP、FTP 及独立版本控制项目共享本机忽略列表。Git 和 SVN 规则分开存储。旧版 SVN 列表按目录合并去重。
- 仅修改 SVN 忽略属性的根目录和子目录从变更列表、计数和提交目标中移除。混合属性修改会提示并暂停该目录的提交。
- Git 支持本机忽略已跟踪文件、未跟踪文件和目录。已忽略文件若仍在暂存区，应用会提示处理并阻止提交。
- Git 工作区的单项、批量和历史上传统一检查本机忽略规则。项目根目录的 `.gitignore` 发生变化时同步刷新同目录项目。普通文件同步保留各项目的独立设置。

### 使用提示

- Git 和 SVN 工作区均可通过变更行的划线眼睛图标忽略文件。展开「已忽略」可以逐项或全部取消，操作对本机同目录的项目生效。
- Git 的本机忽略不会写入 `.gitignore`。如需将该文件的修改提交给团队，请先手动暂存。
- TortoiseSVN 设置的忽略属性仍留在工作副本中。本应用的提交保护不影响其他 SVN 客户端。

### 下载

| 系统 | 选择文件 |
| --- | --- |
| Windows x64 安装版，支持应用内自动升级 | `SFTP-Auto-Sync-Setup-1.3.2-x64.exe` |
| Windows x64 便携版，免安装 | `SFTP-Auto-Sync-Portable-1.3.2-x64.exe` |
| macOS，Apple 芯片 | `SFTP-Auto-Sync-1.3.2-mac-arm64.dmg` |
| macOS，Intel 芯片 | `SFTP-Auto-Sync-1.3.2-mac-x64.dmg` |

使用 SVN 功能需要系统已安装 `svn` 命令行工具，并可通过 PATH 访问。Windows 用户安装 TortoiseSVN 时可勾选「Command line client tools」。

macOS 用户请打开对应的 DMG，将应用拖入「应用程序」文件夹。安装包未经 Apple 签名或公证，首次打开时系统可能显示安全提示。

[查看 v1.3.1 至 v1.3.2 的完整变更](https://github.com/zmmli/sftp-tool/compare/v1.3.1...v1.3.2)
