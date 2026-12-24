import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FilePenLine,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  HardDrive,
  Home,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Upload
} from 'lucide-react'
import { protocolLabel, type FileSyncBadge, type FileTreeNode, type ProjectConfig, type ProjectRuntimeStatus } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatBytes, formatDateTime } from '../utils/format'
import { RemoteDirPickerModal } from './RemoteDirPickerModal'

const isMarkdownFile = (name: string): boolean => /\.(md|markdown)$/i.test(name)

interface DualFilePaneProps {
  project: ProjectConfig
  status: ProjectRuntimeStatus | undefined
}

function renderSyncBadge(badge?: FileSyncBadge, ignored?: boolean) {
  if (ignored || badge === 'ignored') {
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-tertiary font-medium">
        已忽略
      </span>
    )
  }
  switch (badge) {
    case 'synced':
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-medium">
          ✓ 已同步
        </span>
      )
    case 'uploading':
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-blue/15 text-ios-blue font-medium animate-pulse">
          ↑ 上传中
        </span>
      )
    case 'queued':
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] font-medium">
          • 队列中
        </span>
      )
    case 'failed':
      return (
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-red/15 text-ios-red font-medium">
          ! 失败
        </span>
      )
    default:
      return null
  }
}

export const DualFilePane: React.FC<DualFilePaneProps> = ({ project, status }) => {
  const {
    settings,
    badgesByProject,
    downloadProgressByProject,
    localRefreshTick,
    remoteRefreshTick,
    openDiffModal,
    openFileInEditor,
    openFullSyncModal,
    updateProjectRemotePath,
    connectProject,
    showToast,
    bumpLocalRefresh,
    bumpRemoteRefresh
  } = useAppStore()

  const [localDir, setLocalDir] = useState('')
  const [remoteDir, setRemoteDir] = useState('')
  const [localFiles, setLocalFiles] = useState<FileTreeNode[]>([])
  const [remoteFiles, setRemoteFiles] = useState<FileTreeNode[]>([])
  const [localLoading, setLocalLoading] = useState(false)
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const [localQuery, setLocalQuery] = useState('')
  const [remoteQuery, setRemoteQuery] = useState('')
  const [remotePickerOpen, setRemotePickerOpen] = useState(false)

  const isConnected = status?.connectionState === 'connected'
  const isSmb = project.sftp.protocol === 'smb'
  const badges = badgesByProject[project.id] ?? {}
  const downloadProgress = downloadProgressByProject[project.id] ?? null
  const [downloadingDir, setDownloadingDir] = useState(false)

  useEffect(() => {
    setLocalDir('')
    setRemoteDir('')
    setLocalQuery('')
    setRemoteQuery('')
    setRemoteFiles([])
    setRemoteError(null)
  }, [project.id])

  const loadLocal = useCallback(async () => {
    setLocalLoading(true)
    setLocalError(null)
    try {
      const list = await window.sftpApi.listLocalDir(project.id, localDir)
      setLocalFiles(list)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err))
      setLocalFiles([])
    } finally {
      setLocalLoading(false)
    }
  }, [project.id, localDir])

  const loadRemote = useCallback(async () => {
    if (!isConnected) {
      setRemoteFiles([])
      return
    }
    setRemoteLoading(true)
    setRemoteError(null)
    try {
      const list = await window.sftpApi.listRemoteDir(project.id, remoteDir)
      setRemoteFiles(list)
    } catch (err) {
      setRemoteError(err instanceof Error ? err.message : String(err))
      setRemoteFiles([])
    } finally {
      setRemoteLoading(false)
    }
  }, [project.id, remoteDir, isConnected])

  useEffect(() => {
    void loadLocal()
  }, [loadLocal, localRefreshTick])

  useEffect(() => {
    void loadRemote()
  }, [loadRemote, remoteRefreshTick, isConnected])

  const navigateLocal = (nextDir: string) => {
    setLocalDir(nextDir)
    if (settings.linkPaneNavigation && isConnected) {
      setRemoteDir(nextDir)
    }
  }

  const navigateRemote = (nextDir: string) => {
    setRemoteDir(nextDir)
    if (settings.linkPaneNavigation) {
      setLocalDir(nextDir)
    }
  }

  const filteredLocal = useMemo(() => {
    const q = localQuery.trim().toLowerCase()
    if (!q) return localFiles
    return localFiles.filter((f) => f.name.toLowerCase().includes(q))
  }, [localFiles, localQuery])

  const filteredRemote = useMemo(() => {
    const q = remoteQuery.trim().toLowerCase()
    if (!q) return remoteFiles
    return remoteFiles.filter((f) => f.name.toLowerCase().includes(q))
  }, [remoteFiles, remoteQuery])

  const handleUploadNode = async (node: FileTreeNode) => {
    try {
      const res = await window.sftpApi.uploadPaths(project.id, [node.relPath], true)
      showToast('info', `已加入上传队列：${node.name} (${res.queuedCount} 个文件)`)
    } catch (err) {
      showToast('error', `上传失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleUploadCurrentFolder = async () => {
    try {
      const res = await window.sftpApi.uploadPaths(project.id, [localDir || ''], true)
      showToast('info', `已将当前目录 ${res.queuedCount} 个文件加入上传队列`)
    } catch (err) {
      showToast('error', `上传失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleDownloadNode = async (node: FileTreeNode) => {
    if (node.isDirectory) {
      if (
        !window.confirm(
          `确定要从${isSmb ? '挂载盘' : '远程服务器'}下载目录「${node.relPath}」中的全部非忽略文件并覆盖本地同名文件吗？`
        )
      ) {
        return
      }
      setDownloadingDir(true)
      try {
        const res = await window.sftpApi.downloadPaths(project.id, [node.relPath])
        const summary = `已下载 ${res.downloadedCount} 个文件${
          res.skippedCount > 0 ? `，跳过忽略 ${res.skippedCount} 项` : ''
        }${res.failedCount > 0 ? `，失败 ${res.failedCount} 个` : ''}`
        showToast(res.failedCount > 0 ? 'error' : 'success', summary)
        bumpLocalRefresh()
      } catch (err) {
        showToast('error', `下载失败: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setDownloadingDir(false)
      }
      return
    }
    try {
      await window.sftpApi.downloadFile(project.id, node.relPath)
      showToast('success', `已拉取到本地：${node.relPath}`)
      bumpLocalRefresh()
    } catch (err) {
      showToast('error', `下载失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleDownloadCurrentFolder = async () => {
    const label = remoteDir ? `目录「${remoteDir}」` : '根目录'
    if (
      !window.confirm(
        `确定要一键从${isSmb ? '挂载盘' : '远程服务器'}下载${label}中的全部非忽略文件并覆盖本地同名文件吗？`
      )
    ) {
      return
    }
    setDownloadingDir(true)
    try {
      const res = await window.sftpApi.downloadPaths(project.id, [remoteDir || ''])
      const summary = `下载完成：成功 ${res.downloadedCount} 个${
        res.skippedCount > 0 ? `，跳过忽略 ${res.skippedCount} 项` : ''
      }${res.failedCount > 0 ? `，失败 ${res.failedCount} 个` : ''}`
      showToast(res.failedCount > 0 ? 'error' : 'success', summary)
      bumpLocalRefresh()
    } catch (err) {
      showToast('error', `下载失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setDownloadingDir(false)
    }
  }

  const handleCreateFileInCurrentDir = async () => {
    const input = window.prompt('请输入要新建的文件名（如 index.ts、README.md 或 notes/todo.md）：')
    if (!input || !input.trim()) return
    const rel = localDir ? `${localDir}/${input.trim()}` : input.trim()
    try {
      const createdRel = await window.sftpApi.createLocalFile(project.id, rel)
      bumpLocalRefresh()
      openFileInEditor(project.id, createdRel)
      showToast('success', `已创建并打开：${createdRel}`)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleAddIgnore = async (node: FileTreeNode) => {
    const pattern = node.isDirectory ? `${node.relPath}/` : node.relPath
    await window.sftpApi.addIgnorePattern(project.id, pattern)
    showToast('info', `已加入忽略规则：${pattern}`)
    bumpLocalRefresh()
    bumpRemoteRefresh()
  }

  const handleRemoveIgnore = async (node: FileTreeNode) => {
    const pattern = node.isDirectory ? `${node.relPath}/` : node.relPath
    const res = await window.sftpApi.removeIgnorePattern(project.id, pattern)
    if (res.removed) {
      showToast('success', `已取消忽略：${pattern}`)
      bumpLocalRefresh()
      bumpRemoteRefresh()
    } else {
      showToast('info', `该项可能来自 .gitignore、通配规则或内置安全忽略，请在「忽略规则 / .gitignore」中调整`)
    }
  }

  const handleMkdirRemote = async () => {
    const name = window.prompt('请输入要新建的远程目录名称：')
    if (!name || !name.trim()) return
    const rel = remoteDir ? `${remoteDir}/${name.trim()}` : name.trim()
    try {
      await window.sftpApi.mkdirRemote(project.id, rel)
      showToast('success', `已创建远程目录：${rel}`)
      bumpRemoteRefresh()
    } catch (err) {
      showToast('error', `创建失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleRenameRemote = async (node: FileTreeNode) => {
    const newName = window.prompt('重命名远程项：', node.name)
    if (!newName || !newName.trim() || newName.trim() === node.name) return
    const parent = node.relPath.includes('/')
      ? node.relPath.slice(0, node.relPath.lastIndexOf('/'))
      : ''
    const nextRel = parent ? `${parent}/${newName.trim()}` : newName.trim()
    try {
      await window.sftpApi.renameRemote(project.id, node.relPath, nextRel)
      showToast('success', `已重命名为：${newName.trim()}`)
      bumpRemoteRefresh()
    } catch (err) {
      showToast('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleDeleteRemote = async (node: FileTreeNode) => {
    const label = node.isDirectory ? `目录「${node.relPath}」及其全部内容` : `文件「${node.relPath}」`
    if (!window.confirm(`确定要从远程服务器永久删除 ${label} 吗？`)) return
    try {
      await window.sftpApi.deleteRemote(project.id, node.relPath, node.isDirectory)
      showToast('info', `已删除远程：${node.relPath}`)
      bumpRemoteRefresh()
    } catch (err) {
      showToast('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const renderBreadcrumb = (current: string, onNavigate: (p: string) => void) => {
    const parts = current ? current.split('/').filter(Boolean) : []
    return (
      <div className="flex items-center gap-0.5 text-xs text-ios-secondary overflow-x-auto whitespace-nowrap">
        <button
          onClick={() => onNavigate('')}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-ios-fill hover:text-ios-label transition"
          title="返回项目根目录"
        >
          <Home className="w-3.5 h-3.5" />
          <span>根目录</span>
        </button>
        {parts.map((seg, idx) => {
          const target = parts.slice(0, idx + 1).join('/')
          return (
            <React.Fragment key={target}>
              <ChevronRight className="w-3 h-3 text-ios-tertiary shrink-0" />
              <button
                onClick={() => onNavigate(target)}
                className="px-1.5 py-0.5 rounded-lg hover:bg-ios-fill hover:text-ios-label font-mono transition"
              >
                {seg}
              </button>
            </React.Fragment>
          )
        })}
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
      {/* LEFT CARD: LOCAL FILES */}
      <div className="flex flex-col min-h-0 min-w-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
        <div className="px-4 py-3 border-b border-ios-border space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-lg bg-ios-blue/14 flex items-center justify-center shrink-0">
                <HardDrive className="w-3.5 h-3.5 text-ios-blue" />
              </div>
              <span className="text-[13px] font-semibold text-ios-label shrink-0">本地代码</span>
              <span
                className="text-[11px] font-mono text-ios-tertiary truncate"
                title={project.localPath}
              >
                {project.localPath}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => void handleCreateFileInCurrentDir()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label transition"
                title="在当前本地目录新建代码或 Markdown 文件并打开编辑"
              >
                <FilePlus2 className="w-3 h-3 text-ios-blue" />
                新建文件
              </button>
              <button
                onClick={() => void handleUploadCurrentFolder()}
                disabled={!isConnected}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue disabled:opacity-35 transition"
                title="强制上传当前目录中的所有非忽略文件"
              >
                <Upload className="w-3 h-3" />
                上传本目录
              </button>
              <button
                onClick={() => void window.sftpApi.openInExplorer(project.id, localDir)}
                className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
                title="在资源管理器中打开"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void loadLocal()}
                className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
                title="刷新本地目录"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${localLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            {renderBreadcrumb(localDir, navigateLocal)}
            <div className="relative w-36 shrink-0">
              <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
                placeholder="搜索..."
                className="w-full pl-7 pr-2.5 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
              />
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-0.5">
          {localError ? (
            <div className="p-6 text-center text-xs text-ios-red">{localError}</div>
          ) : filteredLocal.length === 0 ? (
            <div className="p-8 text-center text-xs text-ios-tertiary">
              {localLoading ? '正在加载本地目录...' : '当前目录为空'}
            </div>
          ) : (
            filteredLocal.map((node) => {
              const liveBadge = node.ignored ? 'ignored' : (badges[node.relPath] ?? node.syncBadge)
              return (
                <div
                  key={node.relPath}
                  onDoubleClick={() => {
                    if (node.isDirectory) {
                      navigateLocal(node.relPath)
                    } else {
                      openFileInEditor(project.id, node.relPath)
                    }
                  }}
                  className={`group px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-xs hover:bg-ios-fill cursor-pointer select-none transition-colors ${
                    node.ignored ? 'opacity-45' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {node.isDirectory ? (
                      <Folder className="w-4 h-4 text-[#3b9eff] fill-[#3b9eff]/25 shrink-0" />
                    ) : isMarkdownFile(node.name) ? (
                      <FileText className="w-4 h-4 text-ios-blue shrink-0" />
                    ) : (
                      <FileCode2 className="w-4 h-4 text-ios-secondary shrink-0" />
                    )}
                    <span className="truncate font-mono text-ios-label">{node.name}</span>
                    {renderSyncBadge(liveBadge, node.ignored)}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-ios-tertiary font-mono w-16 text-right group-hover:hidden">
                      {node.isDirectory ? '' : formatBytes(node.size)}
                    </span>
                    <span className="text-[11px] text-ios-tertiary font-mono w-24 text-right group-hover:hidden">
                      {formatDateTime(node.mtimeMs)}
                    </span>

                    <div className="hidden group-hover:flex items-center gap-1">
                      {!node.isDirectory && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            openFileInEditor(project.id, node.relPath)
                          }}
                          className="px-2.5 py-0.5 rounded-full bg-ios-blue/14 text-ios-blue text-[11px] font-medium hover:bg-ios-blue/24 inline-flex items-center gap-1"
                          title="在 Sublime 风格编辑器中打开编辑"
                        >
                          <FilePenLine className="w-3 h-3" />
                          编辑
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleUploadNode(node)
                        }}
                        disabled={!isConnected}
                        className="px-2.5 py-0.5 rounded-full bg-ios-blue text-white text-[11px] font-medium hover:brightness-110 disabled:opacity-35 inline-flex items-center gap-1"
                        title="立即上传到远程"
                      >
                        <Upload className="w-3 h-3" />
                        上传
                      </button>
                      {!node.isDirectory && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            void openDiffModal(project.id, node.relPath)
                          }}
                          disabled={!isConnected}
                          className="px-2.5 py-0.5 rounded-full bg-ios-card border border-ios-border text-ios-label text-[11px] font-medium hover:bg-ios-fill-strong disabled:opacity-35 inline-flex items-center gap-1"
                          title="与远程文件对比差异 (Diff)"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          对比
                        </button>
                      )}
                      {!node.ignored ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            void handleAddIgnore(node)
                          }}
                          className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-orange"
                          title="加入忽略规则"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            void handleRemoveIgnore(node)
                          }}
                          className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-green"
                          title="取消忽略（从自定义忽略规则移除）"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Remote files */}
      <div className="flex flex-col min-h-0 min-w-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
        <div className="px-4 py-3 border-b border-ios-border space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-lg bg-ios-green/14 flex items-center justify-center shrink-0">
                {isSmb ? (
                  <HardDrive className="w-3.5 h-3.5 text-ios-green" />
                ) : (
                  <Server className="w-3.5 h-3.5 text-ios-green" />
                )}
              </div>
              <span className="text-[13px] font-semibold text-ios-label shrink-0">
                {isSmb ? 'SMB 挂载盘' : '远程服务器'}
              </span>
              <span
                className="text-[11px] font-mono text-ios-tertiary truncate"
                title={project.remotePath}
              >
                {project.remotePath}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => void openFullSyncModal(project.id, 'download')}
                disabled={!isConnected || downloadingDir}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label disabled:opacity-35 transition"
                title={`扫描${isSmb ? '挂载盘' : '远程服务器'}新增或更新于本地的文件，预览后再勾选拉取`}
              >
                <ArrowLeftRight className="w-3 h-3 text-ios-green" />
                反向扫描
              </button>
              <button
                onClick={() => void handleDownloadCurrentFolder()}
                disabled={!isConnected || downloadingDir}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ios-green/14 hover:bg-ios-green/22 text-[#1e8e3e] dark:text-[#30d158] disabled:opacity-35 transition"
                title="一键下载当前远程目录中的所有非忽略文件到本地"
              >
                {downloadingDir ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                {downloadingDir && downloadProgress
                  ? `下载中 ${downloadProgress.done}/${downloadProgress.total}`
                  : '下载本目录'}
              </button>
              <button
                onClick={() => setRemotePickerOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label transition"
                title="更换目标目录"
              >
                <FolderSearch className="w-3 h-3 text-ios-green" />
                指定目录
              </button>
              <button
                onClick={() => void handleMkdirRemote()}
                disabled={!isConnected}
                className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label disabled:opacity-35 flex items-center justify-center transition"
                title="新建远程目录"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void loadRemote()}
                disabled={!isConnected}
                className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label disabled:opacity-35 flex items-center justify-center transition"
                title="刷新远程目录"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${remoteLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            {renderBreadcrumb(remoteDir, navigateRemote)}
            <div className="relative w-36 shrink-0">
              <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={remoteQuery}
                onChange={(e) => setRemoteQuery(e.target.value)}
                placeholder="搜索..."
                disabled={!isConnected}
                className="w-full pl-7 pr-2.5 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-green/40 disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-0.5">
          {!isConnected ? (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="w-12 h-12 rounded-2xl bg-ios-fill flex items-center justify-center mb-3">
                <Server className="w-6 h-6 text-ios-tertiary" />
              </div>
              <p className="text-xs text-ios-secondary mb-4 max-w-xs leading-relaxed">
                尚未连接到{' '}
                <span className="font-mono text-ios-label">
                  {isSmb ? project.remotePath : project.sftp.host}
                </span>
                ，连接后即可查看目标目录并双向同步文件
              </p>
              <button
                onClick={() => void connectProject(project.id)}
                className="px-5 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition active:scale-95"
              >
                立即连接 {protocolLabel(project.sftp)}
              </button>
            </div>
          ) : remoteLoading && remoteFiles.length === 0 ? (
            <div className="p-8 flex items-center justify-center gap-2 text-xs text-ios-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
              正在读取远程目录...
            </div>
          ) : remoteError ? (
            <div className="p-6 text-center text-xs text-ios-red space-y-2.5">
              <p>{remoteError}</p>
              {remoteDir && (
                <button
                  onClick={() => setRemoteDir('')}
                  className="px-3.5 py-1.5 rounded-full bg-ios-fill text-ios-label hover:bg-ios-fill-strong"
                >
                  返回远程根目录
                </button>
              )}
            </div>
          ) : filteredRemote.length === 0 ? (
            <div className="p-8 text-center text-xs text-ios-tertiary">
              远程目录为空或尚未创建（上传本地文件时会自动创建目录）
            </div>
          ) : (
            filteredRemote.map((node) => (
              <div
                key={node.relPath}
                onDoubleClick={() => {
                  if (node.isDirectory) {
                    navigateRemote(node.relPath)
                  } else {
                    void openDiffModal(project.id, node.relPath)
                  }
                }}
                className={`group px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-xs hover:bg-ios-fill cursor-pointer select-none transition-colors ${
                  node.ignored ? 'opacity-45' : ''
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {node.isDirectory ? (
                    <Folder className="w-4 h-4 text-ios-green fill-ios-green/20 shrink-0" />
                  ) : (
                    <FileCode2 className="w-4 h-4 text-ios-secondary shrink-0" />
                  )}
                  <span className="truncate font-mono text-ios-label">{node.name}</span>
                  {node.ignored && renderSyncBadge('ignored', true)}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-ios-tertiary font-mono w-16 text-right group-hover:hidden">
                    {node.isDirectory ? '' : formatBytes(node.size)}
                  </span>
                  <span className="text-[11px] text-ios-tertiary font-mono w-24 text-right group-hover:hidden">
                    {formatDateTime(node.mtimeMs)}
                  </span>

                  <div className="hidden group-hover:flex items-center gap-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDownloadNode(node)
                      }}
                      disabled={downloadingDir}
                      className="px-2.5 py-0.5 rounded-full bg-ios-green text-white text-[11px] font-medium hover:brightness-110 disabled:opacity-40 inline-flex items-center gap-1"
                      title={
                        node.isDirectory
                          ? '下载此目录中的所有非忽略文件到本地'
                          : '从远程拉取覆盖本地文件'
                      }
                    >
                      <Download className="w-3 h-3" />
                      拉取
                    </button>
                    {!node.isDirectory && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          void openDiffModal(project.id, node.relPath)
                        }}
                        className="px-2.5 py-0.5 rounded-full bg-ios-card border border-ios-border text-ios-label text-[11px] font-medium hover:bg-ios-fill-strong inline-flex items-center gap-1"
                        title="与本地文件对比差异 (Diff)"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                        对比
                      </button>
                    )}
                    {!node.ignored ? (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleAddIgnore(node)
                        }}
                        className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-orange"
                        title="加入忽略规则（本地与远程同步生效）"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleRemoveIgnore(node)
                        }}
                        className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-green"
                        title="取消忽略（从自定义忽略规则移除）"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleRenameRemote(node)
                      }}
                      className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                      title="重命名远程项"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteRemote(node)
                      }}
                      className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                      title="删除远程项"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      <RemoteDirPickerModal
        open={remotePickerOpen}
        projectId={project.id}
        sftp={project.sftp}
        initialPath={project.remotePath}
        onClose={() => setRemotePickerOpen(false)}
        onSelect={(picked) => {
          setRemotePickerOpen(false)
          setRemoteDir('')
          void updateProjectRemotePath(project.id, picked)
        }}
      />
    </div>
  )
}
