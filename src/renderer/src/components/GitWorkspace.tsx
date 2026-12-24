import React, { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CheckSquare,
  Clock,
  CloudDownload,
  CloudUpload,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
  UploadCloud
} from 'lucide-react'
import {
  isRemoteSyncProtocol,
  protocolLabel,
  type GitBranchInfo,
  type GitChangeItem,
  type GitCommitFile,
  type GitCommitSummary,
  type GitDiffResult,
  type ProjectConfig,
  type ProjectRuntimeStatus
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { SideBySideDiffViewer } from './DiffViewer'
import { IosSwitch } from './IosSwitch'

type SelectedDiffTarget =
  | { kind: 'worktree'; path: string; staged: boolean }
  | { kind: 'commit'; commitHash: string; shortHash: string; path: string; oldPath?: string; status: string }

interface GitWorkspaceProps {
  project: ProjectConfig
  status: ProjectRuntimeStatus | undefined
}

const COMMIT_PREFIXES = ['feat:', 'fix:', 'refactor:', 'style:', 'chore:']

function getGitStatusBadge(item: GitChangeItem, isStagedSection: boolean) {
  const code = isStagedSection ? item.indexStatus : item.untracked ? 'U' : item.worktreeStatus
  switch (code) {
    case 'A':
    case 'U':
      return { label: code, cls: 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]' }
    case 'D':
      return { label: 'D', cls: 'bg-ios-red/15 text-ios-red' }
    case 'R':
      return { label: 'R', cls: 'bg-ios-blue/15 text-ios-blue' }
    default:
      return { label: 'M', cls: 'bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a]' }
  }
}

export const GitWorkspace: React.FC<GitWorkspaceProps> = ({ project, status }) => {
  const {
    gitStatusByProject,
    refreshGitStatus,
    setGitShieldBanner,
    openDiffModal,
    showToast,
    bumpLocalRefresh
  } = useAppStore()

  const gitStatus = gitStatusByProject[project.id]
  const isRemoteSync = isRemoteSyncProtocol(project.sftp.protocol)
  const isConnected = isRemoteSync && status?.connectionState === 'connected'

  const [leftTab, setLeftTab] = useState<'changes' | 'history'>('changes')
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [busyOp, setBusyOp] = useState<string | null>(null)

  // Multi-select upload state
  const [multiSelectMode, setMultiSelectMode] = useState(false)
  const [selectedUploadPaths, setSelectedUploadPaths] = useState<Set<string>>(new Set())
  const [selectedCommitPaths, setSelectedCommitPaths] = useState<Set<string>>(new Set())

  // Branch popover
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [branches, setBranches] = useState<GitBranchInfo[]>([])
  const [newBranchName, setNewBranchName] = useState('')

  // Selected diff (either working tree / staged, or a file from commit history)
  const [selectedFile, setSelectedFile] = useState<SelectedDiffTarget | null>(null)
  const [diffResult, setDiffResult] = useState<GitDiffResult | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [onlyChanges, setOnlyChanges] = useState(false)

  // Commit form
  const [commitMsg, setCommitMsg] = useState('')
  const [amend, setAmend] = useState(false)

  // History
  const [commits, setCommits] = useState<GitCommitSummary[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null)
  const [commitFilesMap, setCommitFilesMap] = useState<Record<string, GitCommitFile[]>>({})

  const reloadAll = useCallback(async () => {
    setLoadingStatus(true)
    try {
      const st = await refreshGitStatus(project.id)
      if (st?.isRepo) {
        const list = await window.sftpApi.gitListBranches(project.id)
        setBranches(list)
      }
    } finally {
      setLoadingStatus(false)
    }
  }, [project.id, refreshGitStatus])

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      const list = await window.sftpApi.gitLog(project.id, 50)
      setCommits(list)
    } catch {
      setCommits([])
    } finally {
      setHistoryLoading(false)
    }
  }, [project.id])

  useEffect(() => {
    setSelectedFile(null)
    setDiffResult(null)
    setExpandedCommit(null)
    setCommitFilesMap({})
    setMultiSelectMode(false)
    setSelectedUploadPaths(new Set())
    setSelectedCommitPaths(new Set())
    void reloadAll()
  }, [project.id, reloadAll])

  useEffect(() => {
    if (leftTab === 'history' && gitStatus?.isRepo) {
      void loadHistory()
    }
  }, [leftTab, gitStatus?.isRepo, loadHistory])

  // Load diff when selected file changes or gitStatus updates
  useEffect(() => {
    if (!selectedFile || !gitStatus?.isRepo) return
    let cancelled = false
    setDiffLoading(true)
    const promise =
      selectedFile.kind === 'commit'
        ? window.sftpApi.gitCommitFileDiff(
            project.id,
            selectedFile.commitHash,
            selectedFile.path,
            selectedFile.oldPath
          )
        : window.sftpApi.gitFileDiff(project.id, selectedFile.path, selectedFile.staged)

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
  }, [project.id, selectedFile, gitStatus?.totalChanges, gitStatus?.isRepo])

  const handleInitRepo = async () => {
    setBusyOp('init')
    try {
      await window.sftpApi.gitInit(project.id)
      showToast('success', '已初始化本地 Git 仓库')
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleStage = async (paths?: string[]) => {
    try {
      await window.sftpApi.gitStage(project.id, paths)
      await refreshGitStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleUnstage = async (paths?: string[]) => {
    try {
      await window.sftpApi.gitUnstage(project.id, paths)
      await refreshGitStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleDiscard = async (item: GitChangeItem) => {
    const desc = item.untracked
      ? `确定要永久删除未跟踪的新文件「${item.path}」吗？`
      : `确定要放弃「${item.path}」的本地修改并还原吗？（开启监听时会自动同步还原后的文件到服务器）`
    if (!window.confirm(desc)) return
    try {
      await window.sftpApi.gitDiscard(project.id, [{ path: item.path, untracked: item.untracked }])
      if (selectedFile?.path === item.path) {
        setSelectedFile(null)
        setDiffResult(null)
      }
      showToast('info', `已还原 ${item.path}`)
      bumpLocalRefresh()
      await refreshGitStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleCommit = async (andPush: boolean) => {
    if (!commitMsg.trim()) {
      showToast('error', '请先输入提交说明 (Commit Message)')
      return
    }
    setBusyOp(andPush ? 'commit-push' : 'commit')
    try {
      // Convenience for AI coding workflow: if nothing is staged yet, stage all changes first
      if ((gitStatus?.staged.length ?? 0) === 0 && (gitStatus?.unstaged.length ?? 0) > 0) {
        await window.sftpApi.gitStage(project.id)
      }
      const res = await window.sftpApi.gitCommit(project.id, commitMsg.trim(), {
        amend,
        push: andPush
      })
      setCommitMsg('')
      setAmend(false)
      setSelectedFile(null)
      setDiffResult(null)
      showToast('success', res.pushed ? '提交并推送成功' : '本地提交成功')
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleFetch = async () => {
    setBusyOp('fetch')
    try {
      await window.sftpApi.gitFetch(project.id)
      showToast('info', 'Git Fetch 完成')
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handlePull = async () => {
    setBusyOp('pull')
    try {
      const res = await window.sftpApi.gitPull(project.id)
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

  const handlePush = async () => {
    setBusyOp('push')
    try {
      await window.sftpApi.gitPush(project.id)
      showToast('success', '已推送到远程仓库')
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleCheckout = async (branchName: string) => {
    setBranchMenuOpen(false)
    setBusyOp('checkout')
    try {
      const res = await window.sftpApi.gitCheckoutBranch(project.id, branchName)
      if (res.sftpAutoPaused) {
        setGitShieldBanner(project.id, res.message)
      }
      showToast('success', res.message)
      setSelectedFile(null)
      setDiffResult(null)
      bumpLocalRefresh()
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newBranchName.trim()) return
    setBusyOp('create-branch')
    try {
      await window.sftpApi.gitCreateBranch(project.id, newBranchName.trim())
      showToast('success', `已创建并切换到新分支 ${newBranchName.trim()}`)
      setNewBranchName('')
      setBranchMenuOpen(false)
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const toggleUploadPath = (relPath: string) => {
    setSelectedUploadPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const toggleCommitUploadPath = (relPath: string) => {
    setSelectedCommitPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleUploadGitChanges = async () => {
    setBusyOp('sftp-git')
    try {
      const res = multiSelectMode
        ? await window.sftpApi.gitUploadSelectedToSftp(project.id, Array.from(selectedUploadPaths))
        : await window.sftpApi.gitUploadChangesToSftp(project.id)
      if (res.queuedCount === 0) {
        showToast('info', multiSelectMode ? '请先勾选要上传的文件' : '没有可上传的 Git 变更文件')
      } else {
        showToast(
          'success',
          `已将 ${res.queuedCount} 个${multiSelectMode ? '选中' : ' Git 变更'}文件加入上传队列`
        )
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleUploadSingleFile = async (relPath: string) => {
    try {
      await window.sftpApi.uploadPaths(project.id, [relPath], true)
      showToast('info', `已加入上传队列：${relPath}`)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleToggleCommit = async (commit: GitCommitSummary) => {
    const hash = commit.hash
    if (expandedCommit === hash) {
      setExpandedCommit(null)
      setSelectedCommitPaths(new Set())
      return
    }
    setExpandedCommit(hash)
    setSelectedCommitPaths(new Set())
    let files = commitFilesMap[hash]
    if (!files) {
      try {
        files = await window.sftpApi.gitCommitFiles(project.id, hash)
        setCommitFilesMap((prev) => ({ ...prev, [hash]: files }))
      } catch {
        files = []
        setCommitFilesMap((prev) => ({ ...prev, [hash]: [] }))
      }
    }
    if (files.length > 0) {
      const first = files[0]
      setSelectedFile({
        kind: 'commit',
        commitHash: hash,
        shortHash: commit.shortHash,
        path: first.path,
        oldPath: first.oldPath,
        status: first.status
      })
    }
  }

  const handleUploadCommit = async (hash: string) => {
    setBusyOp(`commit-sftp-${hash}`)
    try {
      const res =
        multiSelectMode && selectedCommitPaths.size > 0
          ? await window.sftpApi.gitUploadSelectedToSftp(project.id, Array.from(selectedCommitPaths))
          : await window.sftpApi.gitUploadCommitToSftp(project.id, hash)
      if (res.queuedCount === 0) {
        showToast('info', '该次提交中暂无存在于本地的可上传文件')
      } else {
        showToast(
          'success',
          `已将提交 ${hash.slice(0, 7)} 的 ${res.queuedCount} 个${
            multiSelectMode && selectedCommitPaths.size > 0 ? '选中' : ''
          }文件加入上传队列`
        )
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  // Non-Git repository state
  if (gitStatus && !gitStatus.isRepo) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center rounded-2xl bg-ios-card border border-ios-border shadow-ios-card p-8">
        <div className="max-w-sm text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-ios-blue/12 flex items-center justify-center mx-auto">
            <GitBranch className="w-7 h-7 text-ios-blue" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-ios-label">
              {gitStatus.gitAvailable ? '当前项目尚未初始化 Git 仓库' : '未检测到系统 Git'}
            </h2>
            <p className="text-xs text-ios-secondary leading-relaxed">
              {gitStatus.error ||
                '初始化后即可在本软件内直接查看代码变更 Diff、一键提交推送，并与自动同步联动。'}
            </p>
          </div>
          {gitStatus.gitAvailable && (
            <button
              onClick={() => void handleInitRepo()}
              disabled={busyOp === 'init'}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition"
            >
              {busyOp === 'init' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              初始化 Git 仓库 (git init)
            </button>
          )}
        </div>
      </div>
    )
  }

  const stagedList = gitStatus?.staged ?? []
  const unstagedList = gitStatus?.unstaged ?? []
  const hasAnyChanges = stagedList.length > 0 || unstagedList.length > 0
  const uploadablePaths = Array.from(
    new Set([...stagedList, ...unstagedList].filter((i) => !i.deleted).map((i) => i.path))
  )
  const validSelectedUploadCount = uploadablePaths.filter((p) => selectedUploadPaths.has(p)).length
  const expandedCommitFiles = expandedCommit ? (commitFilesMap[expandedCommit] ?? []) : []
  const uploadableCommitPaths = expandedCommitFiles
    .filter((f) => f.status !== 'D')
    .map((f) => f.path)
  const validSelectedCommitCount = uploadableCommitPaths.filter((p) =>
    selectedCommitPaths.has(p)
  ).length
  const isHistoryTab = leftTab === 'history'

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Top Git Toolbar Card */}
      <div className="shrink-0 px-4 py-2.5 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex items-center justify-between gap-3">
        {/* Left: Branch Dropdown + Ahead/Behind + Fetch/Pull/Push */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <button
              onClick={() => setBranchMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-semibold text-ios-label transition"
            >
              <GitBranch className="w-3.5 h-3.5 text-ios-blue" />
              <span className="font-mono">{gitStatus?.branch || 'loading...'}</span>
              {gitStatus && (gitStatus.ahead > 0 || gitStatus.behind > 0) && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-ios-secondary ml-0.5">
                  {gitStatus.ahead > 0 && (
                    <span className="text-ios-blue inline-flex items-center">
                      <ArrowUp className="w-2.5 h-2.5" />
                      {gitStatus.ahead}
                    </span>
                  )}
                  {gitStatus.behind > 0 && (
                    <span className="text-ios-orange inline-flex items-center">
                      <ArrowDown className="w-2.5 h-2.5" />
                      {gitStatus.behind}
                    </span>
                  )}
                </span>
              )}
              <ChevronDown className="w-3.5 h-3.5 text-ios-tertiary" />
            </button>

            {branchMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setBranchMenuOpen(false)} />
                <div className="absolute left-0 mt-2 w-72 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-3 z-40 space-y-2.5">
                  <form onSubmit={handleCreateBranch} className="flex gap-1.5">
                    <input
                      value={newBranchName}
                      onChange={(e) => setNewBranchName(e.target.value)}
                      placeholder="新建分支名，如 feat/ai-ui"
                      className="flex-1 px-2.5 py-1.5 text-xs rounded-xl bg-ios-bg border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 font-mono"
                    />
                    <button
                      type="submit"
                      disabled={!newBranchName.trim() || busyOp === 'create-branch'}
                      className="px-2.5 py-1.5 rounded-xl bg-ios-blue text-white text-xs font-medium disabled:opacity-40"
                    >
                      新建
                    </button>
                  </form>

                  <div className="max-h-56 overflow-y-auto space-y-0.5 pt-1 border-t border-ios-border">
                    {branches.map((b) => (
                      <button
                        key={`${b.remote ? 'r:' : 'l:'}${b.name}`}
                        onClick={() => !b.current && void handleCheckout(b.name)}
                        className={`w-full px-2.5 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition ${
                          b.current
                            ? 'bg-ios-blue/14 text-ios-blue font-semibold'
                            : 'hover:bg-ios-fill text-ios-label'
                        }`}
                      >
                        <span className="truncate font-mono">
                          {b.name}
                          {b.remote && (
                            <span className="ml-1.5 text-[10px] text-ios-tertiary font-sans">
                              远程
                            </span>
                          )}
                        </span>
                        {b.current && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="h-4 w-px bg-ios-border" />

          <button
            onClick={() => void handleFetch()}
            disabled={busyOp !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
            title="获取远程分支最新信息 (git fetch)"
          >
            {busyOp === 'fetch' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-ios-secondary" />
            )}
            获取
          </button>

          <button
            onClick={() => void handlePull()}
            disabled={busyOp !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
            title="拉取远程代码（若正在监听，将自动暂停上传）"
          >
            {busyOp === 'pull' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudDownload className="w-3.5 h-3.5 text-ios-blue" />
            )}
            拉取
            {(gitStatus?.behind ?? 0) > 0 && (
              <span className="px-1.5 rounded-full bg-ios-orange/20 text-[#c96a00] dark:text-[#ff9f0a] text-[10px] font-mono">
                {gitStatus?.behind}
              </span>
            )}
          </button>

          <button
            onClick={() => void handlePush()}
            disabled={busyOp !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
            title="推送本地提交到远程仓库 (git push)"
          >
            {busyOp === 'push' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5 text-ios-green" />
            )}
            推送
            {(gitStatus?.ahead ?? 0) > 0 && (
              <span className="px-1.5 rounded-full bg-ios-blue text-white text-[10px] font-mono">
                {gitStatus?.ahead}
              </span>
            )}
          </button>

          <button
            onClick={() => void reloadAll()}
            className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
            title="刷新 Git 状态"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Upload Git changes or expanded commit (with multi-select toggle synced to current tab) */}
        {isRemoteSync && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setMultiSelectMode((prev) => {
                  const next = !prev
                  if (next) {
                    if (!isHistoryTab && selectedUploadPaths.size === 0) {
                      setSelectedUploadPaths(new Set(uploadablePaths))
                    } else if (isHistoryTab && selectedCommitPaths.size === 0 && expandedCommit) {
                      setSelectedCommitPaths(new Set(uploadableCommitPaths))
                    }
                  }
                  return next
                })
              }}
              disabled={isHistoryTab ? uploadableCommitPaths.length === 0 : !hasAnyChanges}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium transition disabled:opacity-35 disabled:cursor-not-allowed ${
                multiSelectMode
                  ? 'bg-ios-blue/15 text-ios-blue ring-1 ring-ios-blue/35'
                  : 'bg-ios-fill hover:bg-ios-fill-strong text-ios-label'
              }`}
              title="切换多选模式，选择性上传部分文件"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              多选
            </button>
            {isHistoryTab ? (
              <button
                onClick={() => expandedCommit && void handleUploadCommit(expandedCommit)}
                disabled={
                  !expandedCommit ||
                  uploadableCommitPaths.length === 0 ||
                  busyOp === `commit-sftp-${expandedCommit}` ||
                  (multiSelectMode && validSelectedCommitCount === 0)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-35 disabled:cursor-not-allowed transition shrink-0"
                title={
                  expandedCommit
                    ? multiSelectMode
                      ? `仅上传当前展开提交中勾选的 ${validSelectedCommitCount} 个文件`
                      : `上传当前展开提交 ${expandedCommit.slice(0, 7)} 的改动文件`
                    : '请先在左侧展开一条提交记录'
                }
              >
                {expandedCommit && busyOp === `commit-sftp-${expandedCommit}` ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                {!expandedCommit
                  ? '展开提交以上传'
                  : multiSelectMode
                    ? `上传选中提交文件 (${validSelectedCommitCount})`
                    : `上传提交到 ${protocolLabel(project.sftp)} (${uploadableCommitPaths.length})`}
              </button>
            ) : (
              <button
                onClick={() => void handleUploadGitChanges()}
                disabled={
                  !hasAnyChanges ||
                  busyOp === 'sftp-git' ||
                  (multiSelectMode && validSelectedUploadCount === 0)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-35 disabled:cursor-not-allowed transition shrink-0"
                title={
                  multiSelectMode
                    ? `仅上传勾选的 ${validSelectedUploadCount} 个文件到 ${protocolLabel(project.sftp)}`
                    : `将当前 Git 修改和新增的文件快速推送到 ${protocolLabel(project.sftp)}`
                }
              >
                {busyOp === 'sftp-git' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                {multiSelectMode
                  ? `上传选中到 ${protocolLabel(project.sftp)} (${validSelectedUploadCount})`
                  : `上传 Git 变更到 ${protocolLabel(project.sftp)} (${gitStatus?.totalChanges ?? 0})`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Two-Column Apple Card Workspace */}
      <div className="flex-1 min-h-0 flex gap-3">
        {/* LEFT CARD: Changes & Commit / History */}
        <div className="w-[43%] min-w-[340px] flex flex-col min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-ios-border flex items-center justify-between shrink-0">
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
                变更 ({gitStatus?.totalChanges ?? 0})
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
          </div>

          {leftTab === 'changes' ? (
            <>
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {!hasAnyChanges ? (
                  <div className="py-12 text-center space-y-1.5">
                    <Check className="w-7 h-7 text-ios-green mx-auto" />
                    <p className="text-xs font-medium text-ios-label">工作区干净，暂无未提交修改</p>
                    <p className="text-[11px] text-ios-tertiary">
                      AI 修改本地代码后会自动出现在这里
                    </p>
                  </div>
                ) : (
                  <>
                    {isRemoteSync && multiSelectMode && (
                      <div className="px-2.5 py-1.5 rounded-xl bg-ios-blue/10 border border-ios-blue/20 flex items-center justify-between text-[11px]">
                        <span className="text-ios-blue font-medium">
                          已勾选 {validSelectedUploadCount} / {uploadablePaths.length} 个可上传文件
                        </span>
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedUploadPaths(new Set(uploadablePaths))}
                            className="text-ios-blue hover:underline font-medium"
                          >
                            全选
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedUploadPaths(new Set())}
                            className="text-ios-secondary hover:underline"
                          >
                            清空
                          </button>
                        </div>
                      </div>
                    )}
                    {/* Staged Section */}
                    {stagedList.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            已暂存 ({stagedList.length})
                          </span>
                          <button
                            onClick={() => void handleUnstage()}
                            className="text-[11px] text-ios-secondary hover:text-ios-label font-medium"
                          >
                            全部取消
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {stagedList.map((item) => {
                            const badge = getGitStatusBadge(item, true)
                            const active =
                              selectedFile?.kind === 'worktree' &&
                              selectedFile.path === item.path &&
                              selectedFile.staged === true
                            return (
                              <div
                                key={`s:${item.path}`}
                                onClick={() =>
                                  setSelectedFile({ kind: 'worktree', path: item.path, staged: true })
                                }
                                className={`group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                                  active
                                    ? 'bg-ios-blue/14 text-ios-blue'
                                    : 'hover:bg-ios-fill text-ios-label'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {isRemoteSync && multiSelectMode && (
                                    <input
                                      type="checkbox"
                                      disabled={item.deleted}
                                      checked={!item.deleted && selectedUploadPaths.has(item.path)}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleUploadPath(item.path)}
                                      className="rounded accent-[#007aff] shrink-0 disabled:opacity-30"
                                      title={item.deleted ? '已删除的文件无法上传' : '勾选以上传'}
                                    />
                                  )}
                                  <span
                                    className={`w-5 h-5 rounded-md text-[10px] font-bold font-mono flex items-center justify-center shrink-0 ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="truncate font-mono">{item.path}</span>
                                </div>
                                <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                                  {isRemoteSync && !item.deleted && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleUploadSingleFile(item.path)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-blue/15 text-ios-blue"
                                      title={`上传此文件到 ${protocolLabel(project.sftp)}`}
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleUnstage([item.path])
                                    }}
                                    className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                                    title="取消暂存"
                                  >
                                    <Minus className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Unstaged Section */}
                    {unstagedList.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            更改 ({unstagedList.length})
                          </span>
                          <button
                            onClick={() => void handleStage()}
                            className="text-[11px] text-ios-blue hover:underline font-medium"
                          >
                            全部暂存
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {unstagedList.map((item) => {
                            const badge = getGitStatusBadge(item, false)
                            const active =
                              selectedFile?.kind === 'worktree' &&
                              selectedFile.path === item.path &&
                              selectedFile.staged === false
                            return (
                              <div
                                key={`u:${item.path}`}
                                onClick={() =>
                                  setSelectedFile({ kind: 'worktree', path: item.path, staged: false })
                                }
                                className={`group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                                  active
                                    ? 'bg-ios-blue/14 text-ios-blue'
                                    : 'hover:bg-ios-fill text-ios-label'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {isRemoteSync && multiSelectMode && (
                                    <input
                                      type="checkbox"
                                      disabled={item.deleted}
                                      checked={!item.deleted && selectedUploadPaths.has(item.path)}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleUploadPath(item.path)}
                                      className="rounded accent-[#007aff] shrink-0 disabled:opacity-30"
                                      title={item.deleted ? '已删除的文件无法上传' : '勾选以上传'}
                                    />
                                  )}
                                  <span
                                    className={`w-5 h-5 rounded-md text-[10px] font-bold font-mono flex items-center justify-center shrink-0 ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="truncate font-mono">{item.path}</span>
                                </div>
                                <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                                  {isRemoteSync && !item.deleted && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void handleUploadSingleFile(item.path)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-blue/15 text-ios-blue"
                                      title={`上传此文件到 ${protocolLabel(project.sftp)}`}
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleStage([item.path])
                                    }}
                                    className="p-1 rounded-full hover:bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]"
                                    title="暂存修改"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleDiscard(item)
                                    }}
                                    className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                                    title="放弃修改（还原文件）"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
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
                <div className="flex items-center gap-1 flex-wrap">
                  {COMMIT_PREFIXES.map((prefix) => (
                    <button
                      key={prefix}
                      type="button"
                      onClick={() =>
                        setCommitMsg((prev) =>
                          prev.startsWith(prefix) ? prev : `${prefix} ${prev.replace(/^\w+:\s*/, '')}`
                        )
                      }
                      className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-ios-card border border-ios-border text-ios-secondary hover:text-ios-blue hover:border-ios-blue/40 transition"
                    >
                      {prefix}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={2}
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.ctrlKey && e.key === 'Enter') {
                      void handleCommit(false)
                    }
                  }}
                  placeholder="输入提交说明 (Ctrl + Enter 快速提交)..."
                  className="w-full px-3 py-2 rounded-xl bg-ios-card border border-ios-border text-xs text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 resize-none"
                />

                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-[11px] text-ios-secondary">
                    <IosSwitch size="sm" checked={amend} onChange={setAmend} />
                    <span>修正上次提交</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => void handleCommit(false)}
                      disabled={
                        (!hasAnyChanges && !amend) ||
                        !commitMsg.trim() ||
                        busyOp === 'commit' ||
                        busyOp === 'commit-push'
                      }
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ios-card border border-ios-border hover:bg-ios-fill text-xs font-medium text-ios-label disabled:opacity-40 transition"
                    >
                      {busyOp === 'commit' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <GitCommitHorizontal className="w-3.5 h-3.5 text-ios-blue" />
                      )}
                      {stagedList.length === 0 && unstagedList.length > 0 ? '暂存并提交' : '提交'}
                    </button>

                    <button
                      onClick={() => void handleCommit(true)}
                      disabled={
                        (!hasAnyChanges && !amend) ||
                        !commitMsg.trim() ||
                        busyOp === 'commit' ||
                        busyOp === 'commit-push'
                      }
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm disabled:opacity-40 transition"
                    >
                      {busyOp === 'commit-push' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3 h-3" />
                      )}
                      提交并推送
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Commit History Tab */
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {historyLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-ios-secondary">
                  <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
                  正在加载提交历史...
                </div>
              ) : commits.length === 0 ? (
                <div className="py-10 text-center text-xs text-ios-tertiary">暂无提交记录</div>
              ) : (
                commits.map((c) => {
                  const expanded = expandedCommit === c.hash
                  const files = commitFilesMap[c.hash] ?? []
                  return (
                    <div
                      key={c.hash}
                      className="rounded-xl bg-ios-bg/70 border border-ios-border overflow-hidden"
                    >
                      <div
                        onClick={() => void handleToggleCommit(c)}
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
                              {c.subject}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-ios-blue bg-ios-blue/10 px-1.5 py-0.5 rounded-md shrink-0">
                            {c.shortHash}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-ios-tertiary pl-5">
                          <span className="truncate">
                            {c.author} · {c.relativeTime}
                          </span>
                          {c.refs.length > 0 && (
                            <span className="px-1.5 py-0 rounded-full bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158] text-[10px] font-mono truncate max-w-[130px]">
                              {c.refs[0]}
                            </span>
                          )}
                        </div>
                      </div>

                      {expanded && (
                        <div className="px-3 pb-2.5 pt-1.5 border-t border-ios-border bg-ios-card space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-ios-secondary">
                              改动文件 ({files.length})
                            </span>
                            {isRemoteSync && (
                              <div className="flex items-center gap-2">
                                {multiSelectMode && (
                                  <div className="flex items-center gap-1.5 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedCommitPaths(new Set(uploadableCommitPaths))
                                      }
                                      className="text-ios-blue hover:underline font-medium"
                                    >
                                      全选
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setSelectedCommitPaths(new Set())}
                                      className="text-ios-secondary hover:underline"
                                    >
                                      清空
                                    </button>
                                  </div>
                                )}
                                <button
                                  onClick={() => void handleUploadCommit(c.hash)}
                                  disabled={
                                    busyOp === `commit-sftp-${c.hash}` ||
                                    (multiSelectMode && validSelectedCommitCount === 0)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium disabled:opacity-40 transition"
                                >
                                  {busyOp === `commit-sftp-${c.hash}` ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <UploadCloud className="w-3 h-3" />
                                  )}
                                  {multiSelectMode
                                    ? `上传选中 (${validSelectedCommitCount})`
                                    : `上传本次提交文件`}
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="space-y-0.5 max-h-48 overflow-y-auto">
                            {files.map((f) => {
                              const isSelectedCommitFile =
                                selectedFile?.kind === 'commit' &&
                                selectedFile.commitHash === c.hash &&
                                selectedFile.path === f.path
                              return (
                                <button
                                  type="button"
                                  key={`${f.status}:${f.path}`}
                                  onClick={() =>
                                    setSelectedFile({
                                      kind: 'commit',
                                      commitHash: c.hash,
                                      shortHash: c.shortHash,
                                      path: f.path,
                                      oldPath: f.oldPath,
                                      status: f.status
                                    })
                                  }
                                  className={`w-full text-left flex items-center gap-2 text-[11px] font-mono px-2 py-1 rounded-lg transition cursor-pointer ${
                                    isSelectedCommitFile
                                      ? 'bg-ios-blue/14 text-ios-blue font-medium'
                                      : 'text-ios-label hover:bg-ios-fill'
                                  }`}
                                  title={
                                    f.oldPath ? `${f.oldPath} → ${f.path}（点击查看该次提交差异）` : `${f.path}（点击查看该次提交差异）`
                                  }
                                >
                                  {isRemoteSync && multiSelectMode && (
                                    <input
                                      type="checkbox"
                                      disabled={f.status === 'D'}
                                      checked={f.status !== 'D' && selectedCommitPaths.has(f.path)}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleCommitUploadPath(f.path)}
                                      className="rounded accent-[#007aff] shrink-0 disabled:opacity-30"
                                    />
                                  )}
                                  <span
                                    className={`w-4 text-center font-bold shrink-0 ${
                                      f.status === 'A'
                                        ? 'text-ios-green'
                                        : f.status === 'D'
                                          ? 'text-ios-red'
                                          : f.status === 'R'
                                            ? 'text-ios-blue'
                                            : 'text-ios-orange'
                                    }`}
                                  >
                                    {f.status}
                                  </span>
                                  <span className="truncate">
                                    {f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                                  </span>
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

        {/* RIGHT CARD: Live Side-by-Side Git Diff */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
          {!selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-ios-tertiary space-y-2">
              <FileDiff className="w-9 h-9 opacity-40" />
              <p className="text-xs font-medium text-ios-secondary">
                点击左侧任意变更文件或提交历史中的改动文件查看实时 Git Diff
              </p>
              <p className="text-[11px]">支持语法高亮、对比暂存区/工作区/历史提交改动，也可一键对比远程服务器版本</p>
            </div>
          ) : (
            <>
              <div className="px-4 py-2.5 border-b border-ios-border flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-mono font-medium text-ios-label truncate">
                    {selectedFile.path}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary shrink-0 font-mono">
                    {selectedFile.kind === 'commit'
                      ? `提交 ${selectedFile.shortHash}`
                      : selectedFile.staged
                        ? '已暂存 Diff'
                        : '工作区 Diff'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-ios-secondary">
                    <span>仅看差异</span>
                    <IosSwitch size="sm" checked={onlyChanges} onChange={setOnlyChanges} />
                  </div>
                  {isConnected && (
                    <button
                      onClick={() => void openDiffModal(project.id, selectedFile.path)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-label transition"
                      title="与远程文件对比"
                    >
                      <ArrowLeftRight className="w-3 h-3 text-ios-blue" />
                      对比远程
                    </button>
                  )}
                  {isRemoteSync && (
                    <button
                      onClick={() => void handleUploadSingleFile(selectedFile.path)}
                      disabled={!isConnected}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium disabled:opacity-35 transition"
                    >
                      <Upload className="w-3 h-3" />
                      上传
                    </button>
                  )}
                </div>
              </div>

              {diffResult && !diffResult.isBinary && !diffResult.tooLarge && (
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
                ) : diffResult.isBinary || diffResult.tooLarge ? (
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
