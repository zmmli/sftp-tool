import { IgnoredPaths } from './IgnoredPaths'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudDownload,
  EyeOff,
  FileDiff,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud
} from 'lucide-react'
import {
  isRemoteSyncProtocol,
  protocolLabel,
  type ProjectConfig,
  type ProjectRuntimeStatus,
  type SvnChangeItem,
  type SvnCredentials,
  type SvnDiffResult,
  type SvnLogEntry,
  type SvnResolveAccept
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { SideBySideDiffViewer } from './DiffViewer'
import { IosSwitch } from './IosSwitch'

type SelectedSvnDiffTarget =
  | { kind: 'worktree'; path: string }
  | {
      kind: 'revision'
      revision: string
      path: string
      repoPath: string
      action: string
      copyFromPath?: string
      copyFromRev?: string
      inWorkingCopy: boolean
    }

interface SvnWorkspaceProps {
  project: ProjectConfig
  status: ProjectRuntimeStatus | undefined
}

const COMMIT_PREFIXES = [
  { prefix: 'feat:', title: '新增功能', description: '添加新功能或新特性。' },
  { prefix: 'fix:', title: '修复问题', description: '修复程序错误或缺陷。' },
  { prefix: 'refactor:', title: '代码重构', description: '优化代码结构，保持原有功能不变。' },
  { prefix: 'style:', title: '格式调整', description: '调整代码格式、缩进或空格，不改变程序逻辑。' },
  { prefix: 'chore:', title: '日常维护', description: '更新依赖、构建配置或辅助工具。' }
]

function CommitPrefixButtons({ onSelect }: { onSelect: (prefix: string) => void }) {
  const id = React.useId()
  const [activePrefix, setActivePrefix] = useState<string | null>(null)

  return (
    <div className="flex items-center gap-1 flex-wrap">
      {COMMIT_PREFIXES.map(({ prefix, title, description }, index) => {
        const hintId = `${id}-hint-${index}`
        // Keep the hint inside the 340px minimum panel while its arrow stays over the button.
        const align =
          index < 2 ? 'justify-start' : index === COMMIT_PREFIXES.length - 1 ? 'justify-end' : 'justify-center'
        return (
          <div key={prefix} className="relative flex">
            <button
              type="button"
              aria-describedby={hintId}
              onMouseEnter={() => setActivePrefix(prefix)}
              onMouseLeave={() => setActivePrefix(null)}
              onFocus={() => setActivePrefix(prefix)}
              onBlur={() => setActivePrefix(null)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setActivePrefix(null)
              }}
              onClick={() => {
                setActivePrefix(null)
                onSelect(prefix)
              }}
              className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-ios-card border border-ios-border text-ios-secondary hover:text-ios-blue hover:border-ios-blue/40 transition"
            >
              {prefix}
            </button>
            <div
              id={hintId}
              role="tooltip"
              className={`absolute inset-x-0 bottom-full mb-2 z-10 flex ${align} pointer-events-none text-xs text-ios-card ${
                activePrefix === prefix ? 'transition-opacity delay-300 opacity-100' : 'invisible opacity-0'
              }`}
            >
              <div className="shrink-0 w-52 rounded-lg bg-ios-label px-3 py-2 shadow-ios-float">
                <div className="font-semibold mb-0.5">{title}</div>
                {description}
              </div>
              <span className="absolute top-full left-1/2 -translate-x-1/2 -translate-y-1/2 size-2 rotate-45 bg-ios-label" />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function getSvnStatusBadge(item: SvnChangeItem) {
  switch (item.status) {
    case 'A':
    case '?':
      return {
        label: item.status === '?' ? 'U' : 'A',
        cls: 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]'
      }
    case 'D':
    case '!':
      return { label: item.status, cls: 'bg-ios-red/15 text-ios-red' }
    case 'C':
      return {
        label: 'C',
        cls: 'bg-ios-red/20 text-ios-red ring-1 ring-ios-red/40'
      }
    case 'R':
      return { label: 'R', cls: 'bg-ios-blue/15 text-ios-blue' }
    default:
      return {
        label: item.status || 'M',
        cls: 'bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a]'
      }
  }
}

export const SvnWorkspace: React.FC<SvnWorkspaceProps> = ({ project, status }) => {
  const {
    svnStatusByProject,
    refreshSvnStatus,
    setSvnIgnored,
    setGitShieldBanner,
    openDiffModal,
    showToast,
    bumpLocalRefresh
  } = useAppStore()

  const svnStatus = svnStatusByProject[project.id]
  const isRemoteSync = isRemoteSyncProtocol(project.sftp.protocol)
  const isConnected = isRemoteSync && status?.connectionState === 'connected'
  const targetProtoLabel = protocolLabel(project.sftp)

  const [leftTab, setLeftTab] = useState<'changes' | 'history'>('changes')
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [busyOp, setBusyOp] = useState<string | null>(null)

  // Optional session-only SVN credentials popover (for servers without cached auth)
  const [authMenuOpen, setAuthMenuOpen] = useState(false)
  const [svnUsername, setSvnUsername] = useState('')
  const [svnPassword, setSvnPassword] = useState('')

  // Checkout form (when folder is not yet an SVN working copy)
  const [checkoutUrl, setCheckoutUrl] = useState('')
  const [checkoutUser, setCheckoutUser] = useState('')
  const [checkoutPass, setCheckoutPass] = useState('')

  // Checked paths for SVN commit
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set())
  const seenTrackedRef = useRef<Set<string>>(new Set())

  // Selected diff target
  const [selectedFile, setSelectedFile] = useState<SelectedSvnDiffTarget | null>(null)
  const [diffResult, setDiffResult] = useState<SvnDiffResult | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [onlyChanges, setOnlyChanges] = useState(false)

  // Commit form
  const [commitMsg, setCommitMsg] = useState('')

  // Conflict resolve menu target
  const [resolveMenuPath, setResolveMenuPath] = useState<string | null>(null)

  // History
  const [logs, setLogs] = useState<SvnLogEntry[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [expandedRev, setExpandedRev] = useState<string | null>(null)

  const activeCredentials = useMemo<SvnCredentials | undefined>(() => {
    if (!svnUsername.trim() && !svnPassword) return undefined
    return {
      localPath: project.localPath,
      username: svnUsername.trim() || undefined,
      password: svnPassword || undefined
    }
  }, [project.localPath, svnUsername, svnPassword])

  const reloadAll = useCallback(async () => {
    setLoadingStatus(true)
    try {
      await refreshSvnStatus(project.id)
    } finally {
      setLoadingStatus(false)
    }
  }, [project.id, refreshSvnStatus])

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const list = await window.sftpApi.svnLog(project.id, 50, activeCredentials)
      setLogs(list)
    } catch (err) {
      setLogs([])
      setHistoryError(err instanceof Error ? err.message : String(err))
    } finally {
      setHistoryLoading(false)
    }
  }, [project.id, activeCredentials])

  useEffect(() => {
    setSelectedFile(null)
    setDiffResult(null)
    setExpandedRev(null)
    setResolveMenuPath(null)
    setCheckedPaths(new Set())
    seenTrackedRef.current = new Set()
    void reloadAll()
  }, [project.id, reloadAll])

  // Keep checkedPaths synced: auto-select newly modified tracked changes, preserve user's unchecks
  useEffect(() => {
    if (!svnStatus?.isWorkingCopy) return
    const trackedPaths = svnStatus.changes.filter((c) => !c.conflicted && !c.commitBlocked).map((c) => c.path)
    const allValidPaths = new Set([
      ...trackedPaths,
      ...svnStatus.unversioned.filter((u) => !u.conflicted).map((u) => u.path)
    ])

    const previouslyTracked = seenTrackedRef.current
    seenTrackedRef.current = new Set(trackedPaths)
    setCheckedPaths((prev) => {
      const next = new Set<string>()
      for (const p of prev) {
        if (allValidPaths.has(p)) next.add(p)
      }
      for (const p of trackedPaths) {
        if (!previouslyTracked.has(p)) {
          next.add(p)
        }
      }
      return next
    })
  }, [svnStatus?.isWorkingCopy, svnStatus?.changes, svnStatus?.unversioned])

  useEffect(() => {
    if (leftTab === 'history' && svnStatus?.isWorkingCopy) {
      void loadHistory()
    }
  }, [leftTab, svnStatus?.isWorkingCopy, loadHistory])

  // Load diff when selected file changes or status changes
  useEffect(() => {
    if (!selectedFile || !svnStatus?.isWorkingCopy) return
    let cancelled = false
    setDiffLoading(true)
    const promise =
      selectedFile.kind === 'revision'
        ? window.sftpApi.svnRevisionFileDiff(
            project.id,
            selectedFile.revision,
            selectedFile.repoPath,
            selectedFile.path,
            selectedFile.copyFromPath,
            selectedFile.copyFromRev
          )
        : window.sftpApi.svnFileDiff(project.id, selectedFile.path)

    void promise
      .then((res) => {
        if (!cancelled) setDiffResult(res)
      })
      .catch(() => {
        if (!cancelled) setDiffResult(null)
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [project.id, selectedFile, svnStatus?.totalChanges, svnStatus?.isWorkingCopy])

  const toggleCheckedPath = (relPath: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!checkoutUrl.trim()) {
      showToast('error', '请输入 SVN 仓库地址')
      return
    }
    setBusyOp('checkout')
    try {
      const creds: SvnCredentials | undefined =
        checkoutUser.trim() || checkoutPass
          ? {
              localPath: project.localPath,
              username: checkoutUser.trim() || undefined,
              password: checkoutPass || undefined
            }
          : undefined
      const res = await window.sftpApi.svnCheckout(project.id, checkoutUrl.trim(), creds)
      if (res.sftpAutoPaused) {
        setGitShieldBanner(project.id, res.message)
      }
      if (creds) {
        setSvnUsername(checkoutUser.trim())
        setSvnPassword(checkoutPass)
      }
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleUpdate = async () => {
    setBusyOp('update')
    try {
      const res = await window.sftpApi.svnUpdate(project.id, activeCredentials)
      if (res.sftpAutoPaused) {
        setGitShieldBanner(project.id, res.message)
      }
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleCleanup = async () => {
    setBusyOp('cleanup')
    try {
      await window.sftpApi.svnCleanup(project.id)
      showToast('success', 'SVN 工作副本清理完成')
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleIgnore = async (paths: string[], ignored: boolean) => {
    if (busyOp || !paths.length) return
    if (paths.length > 1 && !window.confirm(
      ignored
        ? `在本机忽略选中的 ${paths.length} 个路径及其子项？这些变更将从 SVN 提交和上传列表中移除，文件同步规则保持不变。`
        : `取消忽略全部 ${paths.length} 个路径？已跟踪的变更将重新默认勾选。`
    )) return
    setBusyOp('ignore')
    try {
      const result = await setSvnIgnored(project.id, paths, ignored)
      if (ignored && selectedFile?.kind === 'worktree' &&
        ![...result.changes, ...result.unversioned].some((item) => item.path === selectedFile.path)) {
        setSelectedFile(null)
        setDiffResult(null)
        setDiffLoading(false)
      }
      showToast('success', ignored ? '已在本机忽略，可在「已忽略」中恢复' : '已取消忽略')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const ignoreButton = (item: SvnChangeItem) => !item.conflicted && item.path !== '.' && (
    <button
      type="button"
      disabled={busyOp !== null}
      onClick={(e) => {
        e.stopPropagation()
        void handleIgnore([item.path], true)
      }}
      className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label disabled:opacity-40"
      title="本机同目录共享，忽略此路径及子项，跳过 SVN 提交和 SVN 工作区上传，不影响文件同步"
      aria-label={`忽略变更 ${item.path}`}
    >
      <EyeOff className="w-3.5 h-3.5" />
    </button>
  )

  const handleAdd = async (paths: string[]) => {
    if (busyOp || paths.length === 0) return
    setBusyOp('add')
    try {
      await window.sftpApi.svnAdd(project.id, paths)
      setCheckedPaths((prev) => {
        const next = new Set(prev)
        for (const p of paths) next.add(p)
        return next
      })
      showToast('success', `已将 ${paths.length} 个文件加入 SVN 版本控制`)
      await refreshSvnStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleRevert = async (item: SvnChangeItem) => {
    const desc = item.unversioned
      ? `确定要永久删除未纳入版本控制的新文件「${item.path}」吗？`
      : item.status === 'A'
        ? `确定要撤销「${item.path}」的添加标记吗？（文件将保留在本地并恢复为未纳入版本控制状态）`
        : `确定要还原「${item.path}」的本地修改吗？（开启监听时会自动同步还原后的文件到服务器）`
    if (!window.confirm(desc)) return
    try {
      await window.sftpApi.svnRevert(project.id, [
        { path: item.path, unversioned: item.unversioned }
      ])
      if (selectedFile?.path === item.path) {
        setSelectedFile(null)
        setDiffResult(null)
      }
      setCheckedPaths((prev) => {
        const next = new Set(prev)
        next.delete(item.path)
        return next
      })
      showToast('info', `已还原 ${item.path}`)
      bumpLocalRefresh()
      await refreshSvnStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleResolve = async (relPath: string, accept: SvnResolveAccept) => {
    setResolveMenuPath(null)
    setBusyOp(`resolve-${relPath}`)
    try {
      await window.sftpApi.svnResolve(project.id, relPath, accept)
      showToast('success', `已解决冲突：${relPath}`)
      bumpLocalRefresh()
      await refreshSvnStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleCommit = async () => {
    if (busyOp) return
    if (!commitMsg.trim()) {
      showToast('error', '请先输入提交说明 (Commit Message)')
      return
    }
    const targetPaths = Array.from(checkedPaths)
    if (targetPaths.length === 0) {
      showToast('error', '请先勾选至少一个要提交的变更文件')
      return
    }
    setBusyOp('commit')
    try {
      await window.sftpApi.svnCommit(project.id, commitMsg.trim(), targetPaths, activeCredentials)
      setCommitMsg('')
      setSelectedFile(null)
      setDiffResult(null)
      setCheckedPaths(new Set())
      showToast('success', `已提交 ${targetPaths.length} 个文件到 SVN 仓库`)
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleUploadSvnChanges = async () => {
    setBusyOp('sftp-svn')
    try {
      const res = await window.sftpApi.svnUploadChangesToSftp(project.id)
      if (res.queuedCount === 0) {
        showToast('info', '没有可上传的 SVN 变更文件')
      } else {
        showToast('success', `已将 ${res.queuedCount} 个 SVN 变更文件加入 ${targetProtoLabel} 上传队列`)
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleUploadPath = async (relPath: string) => {
    try {
      const { queuedCount } = await window.sftpApi.svnUploadPathToSftp(project.id, relPath)
      showToast('info', queuedCount
        ? `已将 ${queuedCount} 个本地文件加入 ${targetProtoLabel} 上传队列`
        : '没有可上传的文件，请检查 SVN 忽略和文件同步规则')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleToggleRevision = (entry: SvnLogEntry) => {
    if (expandedRev === entry.revision) {
      setExpandedRev(null)
      return
    }
    setExpandedRev(entry.revision)
    const firstFile =
      entry.changedPaths.find((p) => p.kind !== 'dir') ?? entry.changedPaths[0]
    if (firstFile) {
      setSelectedFile({
        kind: 'revision',
        revision: entry.revision,
        path: firstFile.path,
        repoPath: firstFile.repoPath,
        action: firstFile.action,
        copyFromPath: firstFile.copyFromPath,
        copyFromRev: firstFile.copyFromRev,
        inWorkingCopy: firstFile.inWorkingCopy
      })
    }
  }

  const handleUploadRevision = async (entry: SvnLogEntry) => {
    const uploadable = entry.changedPaths
      .filter((p) => p.inWorkingCopy && p.action !== 'D' && p.kind !== 'dir' && p.path !== '.')
      .map((p) => p.path)
    setBusyOp(`rev-sftp-${entry.revision}`)
    try {
      const res = await window.sftpApi.svnUploadRevisionToSftp(
        project.id,
        entry.revision,
        uploadable
      )
      if (res.queuedCount === 0) {
        showToast('info', `修订 r${entry.revision} 中暂无存在于本地的可上传文件`)
      } else {
        showToast(
          'success',
          `已将修订 r${entry.revision} 对应的 ${res.queuedCount} 个本地文件加入 ${targetProtoLabel} 队列`
        )
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  // Non-SVN working copy state
  if (svnStatus && !svnStatus.isWorkingCopy) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center rounded-2xl bg-ios-card border border-ios-border shadow-ios-card p-8 overflow-y-auto">
        <div className="max-w-md w-full text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-ios-orange/15 flex items-center justify-center mx-auto">
            <Layers className="w-7 h-7 text-ios-orange" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-ios-label">
              {svnStatus.svnAvailable ? '当前项目尚未关联 SVN 工作副本' : '未检测到系统 SVN 命令行'}
            </h2>
            <p className="text-xs text-ios-secondary leading-relaxed">
              {svnStatus.error ||
                '填写 SVN 仓库地址，将代码检出到当前项目目录。检出后即可查看差异、更新和提交代码。'}
            </p>
          </div>

          {svnStatus.svnAvailable ? (
            <form
              onSubmit={handleCheckout}
              className="text-left space-y-2.5 p-4 rounded-2xl bg-ios-bg border border-ios-border"
            >
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-ios-secondary">
                  SVN 仓库地址 (Repository URL)
                </label>
                <input
                  value={checkoutUrl}
                  onChange={(e) => setCheckoutUrl(e.target.value)}
                  placeholder="https://svn.example.com/repo/trunk"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-ios-card border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-orange/40 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-ios-secondary">
                    用户名（可选）
                  </label>
                  <input
                    value={checkoutUser}
                    onChange={(e) => setCheckoutUser(e.target.value)}
                    placeholder="已缓存凭证可留空"
                    className="w-full px-3 py-1.5 text-xs rounded-xl bg-ios-card border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-orange/40"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-ios-secondary">
                    密码（可选）
                  </label>
                  <input
                    type="password"
                    value={checkoutPass}
                    onChange={(e) => setCheckoutPass(e.target.value)}
                    placeholder="仅本次会话使用"
                    className="w-full px-3 py-1.5 text-xs rounded-xl bg-ios-card border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-orange/40"
                  />
                </div>
              </div>

              <div className="pt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void reloadAll()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-secondary hover:text-ios-label transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
                  重新检测
                </button>
                <button
                  type="submit"
                  disabled={!checkoutUrl.trim() || busyOp === 'checkout'}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ios-orange hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-40 transition"
                >
                  {busyOp === 'checkout' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  检出到项目目录 (svn checkout)
                </button>
              </div>
            </form>
          ) : (
            <button
              onClick={() => void reloadAll()}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
              重新检测系统 SVN
            </button>
          )}
        </div>
      </div>
    )
  }

  const trackedList = svnStatus?.changes ?? []
  const unversionedList = svnStatus?.unversioned ?? []
  const hasAnyChanges = trackedList.length > 0 || unversionedList.length > 0
  const ignoredPaths = svnStatus?.ignoredPaths ?? []
  const trackedPaths = trackedList.filter((c) => !c.conflicted && !c.commitBlocked).map((c) => c.path)
  const unversionedPaths = unversionedList.filter((c) => !c.conflicted && !c.commitBlocked).map((c) => c.path)
  const allChangePaths = [...trackedPaths, ...unversionedPaths]
  const selectedForIgnore = allChangePaths.filter((p) => p !== '.' && checkedPaths.has(p))
  const hasSessionAuth = Boolean(svnUsername.trim() || svnPassword)

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Top SVN Toolbar Card */}
      <div className="shrink-0 px-4 py-2.5 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex items-center justify-between gap-3">
        {/* Left: Working Copy Info + Update / Cleanup / Auth / Refresh */}
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <div
            title={svnStatus?.url ?? project.localPath}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ios-fill text-xs font-semibold text-ios-label max-w-[260px]"
          >
            <Layers className="w-3.5 h-3.5 text-ios-orange shrink-0" />
            <span className="font-mono truncate">{svnStatus?.branchLabel || 'loading...'}</span>
            {svnStatus?.revision && (
              <span className="px-1.5 py-0 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] text-[10px] font-mono shrink-0">
                r{svnStatus.revision}
              </span>
            )}
          </div>

          {svnStatus?.hasConflicts && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-red/15 text-ios-red text-[11px] font-medium">
              <AlertTriangle className="w-3 h-3" />
              存在冲突
            </span>
          )}

          <div className="h-4 w-px bg-ios-border" />

          <button
            onClick={() => void handleUpdate()}
            disabled={busyOp !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
            title={isRemoteSync ? '从 SVN 更新最新代码，自动暂停同步监听' : '从 SVN 更新最新代码'}
          >
            {busyOp === 'update' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudDownload className="w-3.5 h-3.5 text-ios-blue" />
            )}
            更新 (Update)
          </button>

          <button
            onClick={() => void handleCleanup()}
            disabled={busyOp !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
            title="清理工作副本锁定状态 (svn cleanup)"
          >
            {busyOp === 'cleanup' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-ios-secondary" />
            )}
            清理
          </button>

          {/* Session SVN Credentials Popover */}
          <div className="relative">
            <button
              onClick={() => setAuthMenuOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium transition ${
                hasSessionAuth
                  ? 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]'
                  : 'bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label'
              }`}
              title="设置本次会话使用的 SVN 账号密码（若系统已缓存凭证则无需填写）"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {hasSessionAuth ? '已填凭证' : '凭证'}
            </button>
            {authMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setAuthMenuOpen(false)} />
                <div className="absolute left-0 mt-2 w-64 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-3.5 z-40 space-y-2.5">
                  <div className="text-xs font-semibold text-ios-label">SVN 会话凭证（可选）</div>
                  <p className="text-[11px] text-ios-tertiary leading-relaxed">
                    仅保存在当前窗口内存中，不写入磁盘。系统已有 SVN 凭证缓存时可留空。
                  </p>
                  <input
                    value={svnUsername}
                    onChange={(e) => setSvnUsername(e.target.value)}
                    placeholder="SVN 用户名"
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-ios-bg border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                  />
                  <input
                    type="password"
                    value={svnPassword}
                    onChange={(e) => setSvnPassword(e.target.value)}
                    placeholder="SVN 密码"
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-ios-bg border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSvnUsername('')
                        setSvnPassword('')
                      }}
                      className="text-[11px] text-ios-secondary hover:text-ios-red"
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthMenuOpen(false)}
                      className="px-3 py-1 rounded-full bg-ios-blue text-white text-[11px] font-medium"
                    >
                      确定
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <button
            onClick={() => void reloadAll()}
            className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
            title="刷新 SVN 状态"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Right: Signature SVN -> Remote Sync Push Button */}
        {isRemoteSync && (
          <button
            onClick={() => void handleUploadSvnChanges()}
            disabled={!hasAnyChanges || busyOp !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-35 disabled:cursor-not-allowed transition shrink-0"
            title={`仅将当前 SVN 修改和新增的文件快速推送到 ${targetProtoLabel}`}
          >
            {busyOp === 'sftp-svn' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UploadCloud className="w-3.5 h-3.5" />
            )}
            上传 SVN 变更到 {targetProtoLabel} ({svnStatus?.totalChanges ?? 0})
          </button>
        )}
      </div>

      {/* Main Two-Column Apple Card Workspace */}
      <div className="flex-1 min-h-0 flex gap-3">
        {/* LEFT CARD: Changes & Commit / History */}
        <div className="w-[43%] min-w-[340px] flex flex-col min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-ios-border flex flex-wrap gap-2 items-center justify-between shrink-0">
            <div className="inline-flex p-0.5 rounded-xl bg-ios-fill">
              <button
                onClick={() => setLeftTab('changes')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-xs font-medium transition ${
                  leftTab === 'changes'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <FileDiff className="w-3.5 h-3.5" />
                变更 ({svnStatus?.totalChanges ?? 0})
              </button>
              <button
                onClick={() => setLeftTab('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-xs font-medium transition ${
                  leftTab === 'history'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                提交历史
              </button>
            </div>

            {leftTab === 'changes' && hasAnyChanges && (
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={!selectedForIgnore.length || busyOp !== null}
                  onClick={() => void handleIgnore(selectedForIgnore, true)}
                  className="text-ios-secondary hover:text-ios-label disabled:opacity-40"
                  title="忽略已勾选的文件和子目录，本机同目录的项目共享"
                >
                  忽略选中
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedPaths(new Set(allChangePaths))}
                  className="text-ios-blue hover:underline font-medium"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedPaths(new Set())}
                  className="text-ios-secondary hover:text-ios-label"
                >
                  清空
                </button>
              </div>
            )}
          </div>

          {leftTab === 'changes' ? (
            <>
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <IgnoredPaths vcs="SVN" ignoredPaths={ignoredPaths} busy={busyOp !== null}
                  onRestore={(paths) => void handleIgnore(paths, false)} />
                {!hasAnyChanges ? (
                  <div className="py-12 text-center space-y-1.5">
                    <Check className="w-7 h-7 text-ios-green mx-auto" />
                    <p className="text-xs font-medium text-ios-label">
                      {ignoredPaths.length ? '暂无未忽略的变更' : '工作副本干净，暂无未提交修改'}
                    </p>
                    <p className="text-[11px] text-ios-tertiary">
                      本地代码修改后会自动出现在这里
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Tracked Changes Section */}
                    {trackedList.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            已跟踪更改 ({trackedList.length})
                          </span>
                          {trackedPaths.length > 0 && unversionedPaths.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setCheckedPaths((prev) => new Set([...prev, ...trackedPaths]))}
                              className="text-[11px] text-ios-secondary hover:text-ios-label font-medium"
                            >
                              勾选本组
                            </button>
                          )}
                        </div>

                        <div className="space-y-0.5">
                          {trackedList.map((item) => {
                            const badge = getSvnStatusBadge(item)
                            const active =
                              selectedFile?.kind === 'worktree' && selectedFile.path === item.path
                            const checked = checkedPaths.has(item.path)
                            return (
                              <div key={`t:${item.path}`} className="relative">
                                <div
                                  onClick={() =>
                                    setSelectedFile({ kind: 'worktree', path: item.path })
                                  }
                                  className={`group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                                    active
                                      ? 'bg-ios-blue/14 text-ios-blue'
                                      : 'hover:bg-ios-fill text-ios-label'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={item.conflicted || !!item.commitBlocked}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleCheckedPath(item.path)}
                                      className="rounded border-ios-border accent-ios-blue cursor-pointer shrink-0"
                                      title="勾选以包含在本次 SVN 提交中"
                                    />
                                    <span
                                      className={`w-5 h-5 rounded-md text-[10px] font-bold font-mono flex items-center justify-center shrink-0 ${badge.cls}`}
                                    >
                                      {badge.label}
                                    </span>
                                    <span className="truncate font-mono">{item.path === '.' ? '项目根目录' : item.path}</span>
                                    {item.commitBlocked && (
                                      <span className="text-ios-orange text-[11px]" title={item.commitBlocked}>
                                        {item.commitBlocked}
                                      </span>
                                    )}
                                  </div>

                                  <div className="hidden group-hover:flex group-focus-within:flex items-center gap-1 shrink-0">
                                    {ignoreButton(item)}
                                    {item.conflicted && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setResolveMenuPath((cur) =>
                                            cur === item.path ? null : item.path
                                          )
                                        }}
                                        className="px-1.5 py-0.5 rounded-full bg-ios-red/15 hover:bg-ios-red/25 text-ios-red text-[10px] font-medium inline-flex items-center gap-0.5"
                                        title="解决 SVN 冲突"
                                      >
                                        <ShieldAlert className="w-3 h-3" />
                                        解决冲突
                                      </button>
                                    )}
                                    {isRemoteSync && !item.deleted && item.path !== '.' && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          void handleUploadPath(item.path)
                                        }}
                                        className="p-1 rounded-full hover:bg-ios-blue/15 text-ios-blue"
                                        title={`上传此文件到 ${targetProtoLabel}`}
                                      >
                                        <Upload className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleRevert(item)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                                      title="还原修改 (svn revert)"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {resolveMenuPath === item.path && (
                                  <div className="mt-1 ml-7 p-2 rounded-xl bg-ios-bg border border-ios-border flex items-center gap-1.5 flex-wrap text-[11px]">
                                    <span className="text-ios-tertiary mr-1">冲突处理：</span>
                                    <button
                                      type="button"
                                      onClick={() => void handleResolve(item.path, 'working')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border hover:border-ios-blue text-ios-label"
                                    >
                                      标记已解决
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleResolve(item.path, 'mine-full')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border hover:border-ios-blue text-ios-label"
                                    >
                                      采用本地版本
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleResolve(item.path, 'theirs-full')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border hover:border-ios-blue text-ios-label"
                                    >
                                      采用远程版本
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleResolve(item.path, 'base')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border hover:border-ios-blue text-ios-label"
                                    >
                                      还原为 BASE
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Unversioned Files Section */}
                    {unversionedList.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            未纳入版本控制 ({unversionedList.length})
                          </span>
                          <button
                            type="button"
                            disabled={busyOp !== null}
                            onClick={() => void handleAdd(unversionedPaths)}
                            className="text-[11px] text-ios-blue hover:underline font-medium"
                          >
                            全部添加 (svn add)
                          </button>
                        </div>

                        <div className="space-y-0.5">
                          {unversionedList.map((item) => {
                            const badge = getSvnStatusBadge(item)
                            const active =
                              selectedFile?.kind === 'worktree' && selectedFile.path === item.path
                            const checked = checkedPaths.has(item.path)
                            return (
                              <div
                                key={`u:${item.path}`}
                                onClick={() =>
                                  setSelectedFile({ kind: 'worktree', path: item.path })
                                }
                                className={`group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                                  active
                                    ? 'bg-ios-blue/14 text-ios-blue'
                                    : 'hover:bg-ios-fill text-ios-label'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={item.conflicted || !!item.commitBlocked}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={() => toggleCheckedPath(item.path)}
                                    className="rounded border-ios-border accent-ios-blue cursor-pointer shrink-0"
                                    title="勾选后提交时将自动执行 svn add 并提交"
                                  />
                                  <span
                                    className={`w-5 h-5 rounded-md text-[10px] font-bold font-mono flex items-center justify-center shrink-0 ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="truncate font-mono">{item.path}</span>
                                </div>
                                <div className="hidden group-hover:flex group-focus-within:flex items-center gap-1 shrink-0">
                                  {ignoreButton(item)}
                                  {isRemoteSync && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleUploadPath(item.path)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-blue/15 text-ios-blue"
                                      title={`上传此文件到 ${targetProtoLabel}`}
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleAdd([item.path])
                                    }}
                                    disabled={busyOp !== null || item.conflicted}
                                    className="p-1 rounded-full hover:bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]"
                                    title="纳入 SVN 版本控制 (svn add)"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleRevert(item)
                                    }}
                                    className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                                    title="删除本地未跟踪文件"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Commit Form Box */}
              <div className="p-3 border-t border-ios-border bg-ios-bg/60 space-y-2.5 shrink-0">
                <CommitPrefixButtons
                  onSelect={(prefix) =>
                    setCommitMsg((prev) =>
                      prev.startsWith(prefix) ? prev : `${prefix} ${prev.replace(/^\w+:\s*/, '')}`
                    )
                  }
                />

                <textarea
                  rows={2}
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.ctrlKey && e.key === 'Enter') {
                      void handleCommit()
                    }
                  }}
                  placeholder="输入 SVN 提交说明 (Ctrl + Enter 快速提交)..."
                  className="w-full px-3 py-2 rounded-xl bg-ios-card border border-ios-border text-xs text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 resize-none"
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ios-secondary">
                    已勾选 <strong className="text-ios-label font-mono">{checkedPaths.size}</strong> 个文件
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleCommit()}
                    disabled={
                      checkedPaths.size === 0 || !commitMsg.trim() || busyOp !== null
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-40 transition"
                  >
                    {busyOp === 'commit' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3 h-3" />
                    )}
                    提交到 SVN ({checkedPaths.size})
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* SVN Revision History Tab */
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {historyLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-ios-secondary">
                  <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
                  正在加载 SVN 提交历史...
                </div>
              ) : historyError ? (
                <div className="py-8 px-4 text-center space-y-2">
                  <p className="text-xs text-ios-red">{historyError}</p>
                  <button
                    type="button"
                    onClick={() => void loadHistory()}
                    className="px-3 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs text-ios-label"
                  >
                    重试
                  </button>
                </div>
              ) : logs.length === 0 ? (
                <div className="py-10 text-center text-xs text-ios-tertiary">暂无提交记录</div>
              ) : (
                logs.map((entry) => {
                  const expanded = expandedRev === entry.revision
                  return (
                    <div
                      key={entry.revision}
                      className="rounded-xl bg-ios-bg/70 border border-ios-border overflow-hidden"
                    >
                      <div
                        onClick={() => handleToggleRevision(entry)}
                        className="px-3 py-2.5 hover:bg-ios-fill cursor-pointer transition space-y-1"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-ios-tertiary shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-ios-tertiary shrink-0" />
                            )}
                            <span className="text-xs font-medium text-ios-label truncate">
                              {entry.subject}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-[#c96a00] dark:text-[#ff9f0a] bg-ios-orange/15 px-1.5 py-0.5 rounded-md shrink-0">
                            r{entry.revision}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-ios-tertiary pl-5">
                          <span className="truncate">
                            {entry.author} · {entry.relativeTime}
                          </span>
                          <span className="text-[10px] font-mono shrink-0">
                            {entry.changedPaths.length} 项
                          </span>
                        </div>
                      </div>

                      {expanded && (
                        <div className="px-3 pb-2.5 pt-1.5 border-t border-ios-border bg-ios-card space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] text-ios-secondary">
                              改动路径 ({entry.changedPaths.length})
                            </span>
                            {isRemoteSync && (
                              <button
                                type="button"
                                onClick={() => void handleUploadRevision(entry)}
                                disabled={busyOp === `rev-sftp-${entry.revision}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium transition"
                              >
                                {busyOp === `rev-sftp-${entry.revision}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <UploadCloud className="w-3 h-3" />
                                )}
                                上传该修订对应的本地文件到 {targetProtoLabel}
                              </button>
                            )}
                          </div>

                          <div className="space-y-0.5 max-h-48 overflow-y-auto">
                            {entry.changedPaths.map((f) => {
                              const isSelectedRevFile =
                                selectedFile?.kind === 'revision' &&
                                selectedFile.revision === entry.revision &&
                                selectedFile.repoPath === f.repoPath
                              return (
                                <button
                                  type="button"
                                  key={`${f.action}:${f.repoPath}`}
                                  onClick={() =>
                                    setSelectedFile({
                                      kind: 'revision',
                                      revision: entry.revision,
                                      path: f.path,
                                      repoPath: f.repoPath,
                                      action: f.action,
                                      copyFromPath: f.copyFromPath,
                                      copyFromRev: f.copyFromRev,
                                      inWorkingCopy: f.inWorkingCopy
                                    })
                                  }
                                  className={`w-full text-left flex items-center gap-2 text-[11px] font-mono px-2 py-1 rounded-lg transition cursor-pointer ${
                                    isSelectedRevFile
                                      ? 'bg-ios-blue/14 text-ios-blue font-medium'
                                      : 'text-ios-label hover:bg-ios-fill'
                                  }`}
                                  title={`${f.repoPath}（点击查看该次修订差异）`}
                                >
                                  <span
                                    className={`w-4 text-center font-bold shrink-0 ${
                                      f.action === 'A'
                                        ? 'text-ios-green'
                                        : f.action === 'D'
                                          ? 'text-ios-red'
                                          : f.action === 'R'
                                            ? 'text-ios-blue'
                                            : 'text-ios-orange'
                                    }`}
                                  >
                                    {f.action}
                                  </span>
                                  <span className="truncate">{f.path}</span>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* RIGHT CARD: Live Side-by-Side SVN Diff */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
          {!selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-ios-tertiary space-y-2">
              <FileDiff className="w-9 h-9 opacity-40" />
              <p className="text-xs font-medium text-ios-secondary">
                点击左侧任意变更文件或提交历史中的改动文件查看实时 SVN Diff
              </p>
              <p className="text-[11px]">
                支持语法高亮，可对比工作副本与 BASE 或历史修订的差异
                {isRemoteSync && '，也可对比远程服务器版本'}
              </p>
            </div>
          ) : (
            <>
              <div className="px-4 py-2.5 border-b border-ios-border flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-mono font-medium text-ios-label truncate">
                    {selectedFile.path === '.' ? '项目根目录' : selectedFile.path}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary shrink-0 font-mono">
                    {selectedFile.kind === 'revision'
                      ? `修订 r${selectedFile.revision}`
                      : '工作副本 Diff'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-ios-secondary">
                    <span>仅看差异</span>
                    <IosSwitch size="sm" checked={onlyChanges} onChange={setOnlyChanges} />
                  </div>
                  {isRemoteSync &&
                    (selectedFile.kind === 'worktree' || selectedFile.inWorkingCopy) &&
                    selectedFile.path !== '.' && (
                      <>
                        {isConnected && (
                          <button
                            type="button"
                            onClick={() => void openDiffModal(project.id, selectedFile.path)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-label transition"
                            title={`与远程 ${targetProtoLabel} 文件对比`}
                          >
                            <ArrowLeftRight className="w-3 h-3 text-ios-blue" />
                            对比远程
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleUploadPath(selectedFile.path)}
                          disabled={!isConnected}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium disabled:opacity-35 transition"
                        >
                          <Upload className="w-3 h-3" />
                          上传本地文件
                        </button>
                      </>
                    )}
                </div>
              </div>

              {diffResult && !diffResult.isBinary && !diffResult.tooLarge && !diffResult.reason && (
                <div className="grid grid-cols-2 divide-x divide-ios-border bg-ios-bg border-b border-ios-border text-[11px] px-3 py-1.5 shrink-0 font-medium">
                  <div className="text-ios-secondary pr-2 truncate">{diffResult.oldLabel}</div>
                  <div className="text-ios-blue pl-2 truncate">{diffResult.newLabel}</div>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-hidden">
                {diffLoading ? (
                  <div className="h-full flex items-center justify-center gap-2 text-ios-secondary text-xs">
                    <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
                    正在生成差异对比...
                  </div>
                ) : !diffResult ? (
                  <div className="p-8 text-center text-ios-tertiary text-xs">暂无可展示的差异</div>
                ) : diffResult.isBinary || diffResult.tooLarge || diffResult.reason ? (
                  <div className="p-8 text-center text-ios-secondary text-xs">
                    {diffResult.reason}
                  </div>
                ) : (
                  <SideBySideDiffViewer
                    rows={diffResult.rows}
                    filePath={selectedFile.path}
                    onlyChanges={onlyChanges}
                    emptyMessage="无内容差异"
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
