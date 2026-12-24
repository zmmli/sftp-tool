import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronRight,
  FileCode2,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Loader2,
  RefreshCw,
  Search,
  Server,
  X
} from 'lucide-react'
import { protocolLabel, type RemoteBrowseEntry, type SftpConnectionConfig } from '@shared/types'

interface RemoteDirPickerModalProps {
  open: boolean
  projectId?: string
  sftp: SftpConnectionConfig
  initialPath: string
  onClose: () => void
  onSelect: (remotePath: string) => void
}

function isWinOrUnc(p: string): boolean {
  const t = p.trim()
  return /^[a-zA-Z]:([\\/]|$)/.test(t) || /^(\\\\|\/\/)[^\\/]+[\\/]+[^\\/]+/.test(t)
}

function getParentRemotePath(remotePath: string): string {
  const trimmed = remotePath.trim()
  if (isWinOrUnc(trimmed)) {
    const norm = trimmed.replace(/\//g, '\\').replace(/\\+$/, '')
    if (/^[a-zA-Z]:$/.test(norm)) return `${norm}\\`
    if (/^\\\\[^\\]+\\[^\\]+$/.test(norm)) return `${norm}\\`
    const idx = norm.lastIndexOf('\\')
    if (idx < 0) return norm
    const parent = norm.slice(0, idx)
    if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`
    if (/^\\\\[^\\]+\\[^\\]+$/.test(parent)) return `${parent}\\`
    return parent
  }
  const cleaned = trimmed.replace(/\/+/g, '/').replace(/\/$/, '')
  if (!cleaned || cleaned === '/') return '/'
  const idx = cleaned.lastIndexOf('/')
  if (idx <= 0) return '/'
  return cleaned.slice(0, idx)
}

function joinPickerChild(base: string, child: string, isSmb: boolean): string {
  if (isSmb && isWinOrUnc(base)) {
    const cleanChild = child.trim().replace(/\//g, '\\').replace(/^\\+|\\+$/g, '')
    return base.endsWith('\\') ? `${base}${cleanChild}` : `${base}\\${cleanChild}`
  }
  const cleanChild = child.trim().replace(/^\/+|\/+$/g, '')
  return base === '/' ? `/${cleanChild}` : `${base.replace(/\/+$/, '')}/${cleanChild}`
}

export const RemoteDirPickerModal: React.FC<RemoteDirPickerModalProps> = ({
  open,
  projectId,
  sftp,
  initialPath,
  onClose,
  onSelect
}) => {
  const [currentPath, setCurrentPath] = useState(initialPath || '/')
  const [pathInput, setPathInput] = useState(initialPath || '/')
  const [homePath, setHomePath] = useState('/')
  const [entries, setEntries] = useState<RemoteBrowseEntry[]>([])
  const [selectedPath, setSelectedPath] = useState(initialPath || '/')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [showFiles, setShowFiles] = useState(true)

  const [creatingDir, setCreatingDir] = useState(false)
  const [newDirName, setNewDirName] = useState('')
  const [creatingBusy, setCreatingBusy] = useState(false)

  const loadDirectory = useCallback(
    async (targetPath?: string) => {
      setLoading(true)
      setError(null)
      try {
        const res = await window.sftpApi.browseRemoteDirs(projectId, sftp, targetPath)
        setCurrentPath(res.currentPath)
        setPathInput(res.currentPath)
        setHomePath(res.homePath)
        setEntries(res.entries)
        setSelectedPath(res.currentPath)
        setQuery('')
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [projectId, sftp]
  )

  useEffect(() => {
    if (!open) return
    setCreatingDir(false)
    setNewDirName('')
    void loadDirectory(initialPath || undefined)
    return () => {
      void window.sftpApi.closeBrowseSession()
    }
  }, [open, initialPath, loadDirectory])

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((item) => {
      if (!showFiles && !item.isDirectory) return false
      if (!q) return true
      return item.name.toLowerCase().includes(q)
    })
  }, [entries, query, showFiles])

  const isSmb = sftp.protocol === 'smb'
  const breadcrumbSegments = useMemo(() => {
    if (isSmb && isWinOrUnc(currentPath)) {
      return currentPath.replace(/\//g, '\\').split('\\').filter(Boolean)
    }
    return currentPath.split('/').filter(Boolean)
  }, [currentPath, isSmb])

  if (!open) return null

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const target = pathInput.trim() || (isSmb ? currentPath : '/')
    void loadDirectory(target)
  }

  const handleCreateDir = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newDirName.trim().replace(/^[\\/]+|[\\/]+$/g, '')
    if (!clean) return
    const fullNewPath = joinPickerChild(currentPath, clean, isSmb)
    setCreatingBusy(true)
    setError(null)
    try {
      const created = await window.sftpApi.browseRemoteMkdir(projectId, sftp, fullNewPath)
      setCreatingDir(false)
      setNewDirName('')
      await loadDirectory(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreatingBusy(false)
    }
  }

  const handleClose = () => {
    void window.sftpApi.closeBrowseSession()
    onClose()
  }

  const handleConfirm = () => {
    void window.sftpApi.closeBrowseSession()
    onSelect(selectedPath || currentPath)
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-2xl h-[78vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-ios-green/14 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4 text-ios-green" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-ios-label truncate">
                {isSmb ? '浏览并指定 SMB 挂载盘目录' : `浏览并指定远程 ${protocolLabel(sftp)} 目录`}
              </h3>
              <div className="text-[11px] font-mono text-ios-tertiary truncate">
                {isSmb
                  ? currentPath || initialPath || '本地挂载盘'
                  : `${sftp.username}@${sftp.host}:${sftp.port || 22}`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation & Path Input Bar */}
        <div className="px-5 py-3 bg-ios-card border-b border-ios-border space-y-2.5 shrink-0">
          <form onSubmit={handleJumpSubmit} className="flex items-center gap-2">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void loadDirectory(isSmb ? homePath : '/')}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 transition"
                title={isSmb ? `跳转到起始目录 (${homePath})` : '跳转到服务器根目录 /'}
              >
                <HardDrive className="w-3.5 h-3.5 text-ios-blue" />{isSmb ? '根' : '/'}
              </button>
              <button
                type="button"
                onClick={() => void loadDirectory(homePath)}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 transition"
                title={`跳转到用户主目录 (${homePath})`}
              >
                <Home className="w-3.5 h-3.5 text-ios-green" />~
              </button>
              <button
                type="button"
                onClick={() => void loadDirectory(getParentRemotePath(currentPath))}
                disabled={loading || getParentRemotePath(currentPath) === currentPath}
                className="p-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label disabled:opacity-35 transition"
                title="返回上一级目录"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            </div>

            <input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/var/www/app"
              className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-ios-bg border border-ios-border text-xs font-mono text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40 focus:border-ios-blue"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-xs font-medium shrink-0 disabled:opacity-40 transition"
            >
              前往
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatingDir((v) => !v)
                setNewDirName('')
              }}
              disabled={loading}
              className="p-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label disabled:opacity-40 transition"
              title="在当前位置新建远程目录"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void loadDirectory(currentPath)}
              disabled={loading}
              className="p-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label disabled:opacity-40 transition"
              title="刷新目录列表"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </form>

          {/* Inline Create Folder Bar */}
          {creatingDir && (
            <form
              onSubmit={handleCreateDir}
              className="flex items-center gap-2 p-2 rounded-xl bg-ios-blue/8 border border-ios-blue/20"
            >
              <FolderPlus className="w-3.5 h-3.5 text-ios-blue shrink-0 ml-1" />
              <input
                autoFocus
                value={newDirName}
                onChange={(e) => setNewDirName(e.target.value)}
                placeholder="输入新目录名称（支持多级，如 app/frontend）"
                className="flex-1 px-2.5 py-1 rounded-lg bg-ios-card border border-ios-border text-xs font-mono text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
              />
              <button
                type="submit"
                disabled={creatingBusy || !newDirName.trim()}
                className="px-3 py-1 rounded-lg bg-ios-blue text-white text-xs font-medium hover:brightness-110 disabled:opacity-40 inline-flex items-center gap-1"
              >
                {creatingBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                创建并进入
              </button>
              <button
                type="button"
                onClick={() => setCreatingDir(false)}
                className="px-2 py-1 rounded-lg text-xs text-ios-secondary hover:text-ios-label"
              >
                取消
              </button>
            </form>
          )}

          {/* Breadcrumb + Search + Show Files toggle */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 text-[11px] text-ios-secondary overflow-x-auto whitespace-nowrap">
              {!(isSmb && isWinOrUnc(currentPath)) && (
                <button
                  type="button"
                  onClick={() => void loadDirectory('/')}
                  className="px-1.5 py-0.5 rounded-lg hover:bg-ios-fill hover:text-ios-label font-mono transition"
                >
                  /
                </button>
              )}
              {breadcrumbSegments.map((seg, idx) => {
                const isUnc = isSmb && currentPath.replace(/\//g, '\\').startsWith('\\\\')
                const isDrive = isSmb && isWinOrUnc(currentPath) && !isUnc
                const segPath = isUnc
                  ? `\\\\${breadcrumbSegments.slice(0, idx + 1).join('\\')}${idx <= 1 ? '\\' : ''}`
                  : isDrive
                    ? `${breadcrumbSegments.slice(0, idx + 1).join('\\')}${idx === 0 ? '\\' : ''}`
                    : `/${breadcrumbSegments.slice(0, idx + 1).join('/')}`
                return (
                  <React.Fragment key={segPath}>
                    {(idx > 0 || !(isSmb && isWinOrUnc(currentPath))) && (
                      <ChevronRight className="w-3 h-3 text-ios-tertiary shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => void loadDirectory(segPath)}
                      className="px-1.5 py-0.5 rounded-lg hover:bg-ios-fill hover:text-ios-label font-mono transition"
                    >
                      {seg}
                    </button>
                  </React.Fragment>
                )
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1 text-[11px] text-ios-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showFiles}
                  onChange={(e) => setShowFiles(e.target.checked)}
                  className="rounded border-ios-border accent-[#007aff]"
                />
                显示文件
              </label>
              <div className="relative w-32">
                <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="筛选..."
                  className="w-full pl-7 pr-2 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Directory List */}
        <div
          className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5"
          onClick={() => setSelectedPath(currentPath)}
        >
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2.5 text-xs text-ios-secondary">
              <Loader2 className="w-6 h-6 animate-spin text-ios-blue" />
              <span>正在连接 {protocolLabel(sftp)} 并加载目录列表...</span>
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="text-xs text-ios-red bg-ios-red/10 border border-ios-red/20 rounded-2xl px-4 py-3 max-w-md">
                {error}
              </div>
              <button
                type="button"
                onClick={() => void loadDirectory(currentPath)}
                className="px-4 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label"
              >
                重试连接
              </button>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-xs text-ios-tertiary gap-1.5">
              <Folder className="w-8 h-8 opacity-35" />
              <span>{query ? '没有匹配的目录或文件' : '此目录为空，可直接指定为目标目录'}</span>
            </div>
          ) : (
            filteredEntries.map((item) => {
              const isSelected = item.isDirectory && selectedPath === item.fullPath
              return (
                <div
                  key={item.fullPath}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (item.isDirectory) {
                      setSelectedPath(item.fullPath)
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    if (item.isDirectory) {
                      void loadDirectory(item.fullPath)
                    }
                  }}
                  className={`group px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-xs select-none transition-colors ${
                    item.isDirectory
                      ? isSelected
                        ? 'bg-ios-blue/14 text-ios-blue ring-1 ring-ios-blue/30 cursor-pointer'
                        : 'hover:bg-ios-fill text-ios-label cursor-pointer'
                      : 'opacity-45 cursor-default'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {item.isDirectory ? (
                      <Folder
                        className={`w-4 h-4 shrink-0 ${
                          isSelected
                            ? 'text-ios-blue fill-ios-blue/25'
                            : 'text-ios-green fill-ios-green/20'
                        }`}
                      />
                    ) : (
                      <FileCode2 className="w-4 h-4 text-ios-tertiary shrink-0" />
                    )}
                    <span className="truncate font-mono">{item.name}</span>
                    {isSelected && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full bg-ios-blue text-white font-medium shrink-0">
                        <Check className="w-2.5 h-2.5" />
                        已选中
                      </span>
                    )}
                  </div>

                  {item.isDirectory && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void loadDirectory(item.fullPath)
                      }}
                      className="px-2 py-0.5 rounded-full text-[11px] text-ios-secondary hover:text-ios-label hover:bg-ios-fill-strong inline-flex items-center gap-0.5 opacity-70 group-hover:opacity-100 transition shrink-0"
                      title="双击或点击进入此目录"
                    >
                      进入
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 ios-glass border-t border-ios-border flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex items-center gap-2 text-xs">
            <span className="text-ios-secondary shrink-0">目标路径：</span>
            <span
              className="px-2.5 py-1 rounded-lg bg-ios-fill font-mono text-ios-label truncate"
              title={selectedPath}
            >
              {selectedPath}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label transition"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={loading || !!error}
              className="px-5 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-40 inline-flex items-center gap-1.5 transition"
            >
              <Check className="w-3.5 h-3.5" />
              指定为此目录
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
