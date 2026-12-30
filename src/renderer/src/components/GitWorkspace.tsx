import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudDownload,
  CloudUpload,
  Copy,
  EyeOff,
  FileDiff,
  FilePlus2,
  FilePenLine,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestDraft,
  History,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  Tag,
  Trash2,
  Undo2,
  Upload,
  UploadCloud,
  X
} from 'lucide-react'
import {
  isRemoteSyncProtocol,
  protocolLabel,
  type GitBranchInfo,
  type GitChangeItem,
  type GitCommitFile,
  type GitCommitSummary,
  type GitDiffResult,
  type GitResetMode,
  type GitStashItem,
  type ProjectConfig,
  type ProjectRuntimeStatus
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { SideBySideDiffViewer } from './DiffViewer'
import { GitRepoSettingsModal } from './GitRepoSettingsModal'
import { IgnoredPaths } from './IgnoredPaths'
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
  if (item.conflicted) {
    return { label: '!', cls: 'bg-ios-red/20 text-ios-red' }
  }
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
    svnStatusByProject,
    openEditProjectModal,
    refreshGitStatus,
    setGitIgnored,
    setGitShieldBanner,
    openDiffModal,
    openFileInEditor,
    showToast,
    bumpLocalRefresh
  } = useAppStore()

  const gitStatus = gitStatusByProject[project.id]
  const isRemoteSync = isRemoteSyncProtocol(project.sftp.protocol)
  const isConnected = isRemoteSync && status?.connectionState === 'connected'

  const [leftTab, setLeftTab] = useState<'changes' | 'stash' | 'history'>('changes')
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [busyOp, setBusyOp] = useState<string | null>(null)

  // Multi-select upload state
  const [ignoreSelection, setIgnoreSelection] = useState<Set<string> | null>(null)
  const [multiSelectMode, setMultiSelectMode] = useState(false)
  const [selectedUploadPaths, setSelectedUploadPaths] = useState<Set<string>>(new Set())
  const [selectedCommitPaths, setSelectedCommitPaths] = useState<Set<string>>(new Set())

  // Toolbar dropdown menus & modals
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [pullMenuOpen, setPullMenuOpen] = useState(false)
  const [pushMenuOpen, setPushMenuOpen] = useState(false)
  const [repoSettingsOpen, setRepoSettingsOpen] = useState(false)
  const [branches, setBranches] = useState<GitBranchInfo[]>([])
  const [newBranchName, setNewBranchName] = useState('')

  // Changes filter
  const [changesQuery, setChangesQuery] = useState('')

  // Stash state
  const [stashes, setStashes] = useState<GitStashItem[]>([])
  const [stashLoading, setStashLoading] = useState(false)
  const [stashMessage, setStashMessage] = useState('')
  const [stashIncludeUntracked, setStashIncludeUntracked] = useState(true)
  const [expandedStash, setExpandedStash] = useState<string | null>(null)
  const [stashFilesMap, setStashFilesMap] = useState<Record<string, GitCommitFile[]>>({})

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
  const [historyLimit, setHistoryLimit] = useState(50)
  const [historySearch, setHistorySearch] = useState('')
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null)
  const [commitFilesMap, setCommitFilesMap] = useState<Record<string, GitCommitFile[]>>({})
  const [resetTargetHash, setResetTargetHash] = useState<string | null>(null)

  const loadStashes = useCallback(async () => {
    setStashLoading(true)
    try {
      const list = await window.sftpApi.gitListStashes(project.id)
      setStashes(list)
    } catch {
      setStashes([])
    } finally {
      setStashLoading(false)
    }
  }, [project.id])

  const reloadAll = useCallback(async () => {
    setLoadingStatus(true)
    try {
      const st = await refreshGitStatus(project.id)
      if (st?.isRepo) {
        const [branchList, stashList] = await Promise.all([
          window.sftpApi.gitListBranches(project.id),
          window.sftpApi.gitListStashes(project.id).catch(() => [])
        ])
        setBranches(branchList)
        setStashes(stashList)
      }
    } finally {
      setLoadingStatus(false)
    }
  }, [project.id, refreshGitStatus])

  const loadHistory = useCallback(
    async (limitOverride?: number, searchOverride?: string) => {
      setHistoryLoading(true)
      try {
        const lim = limitOverride ?? historyLimit
        const q = searchOverride ?? historySearch
        const list = await window.sftpApi.gitLog(project.id, lim, q.trim() ? { search: q } : undefined)
        setCommits(list)
      } catch {
        setCommits([])
      } finally {
        setHistoryLoading(false)
      }
    },
    [project.id, historyLimit, historySearch]
  )

  useEffect(() => {
    setSelectedFile(null)
    setDiffResult(null)
    setExpandedCommit(null)
    setExpandedStash(null)
    setCommitFilesMap({})
    setStashFilesMap({})
    setMultiSelectMode(false)
    setSelectedUploadPaths(new Set())
    setSelectedCommitPaths(new Set())
    setIgnoreSelection(null)
    setChangesQuery('')
    setHistorySearch('')
    setHistoryLimit(50)
    setResetTargetHash(null)
    void reloadAll()
  }, [project.id, reloadAll])

  useEffect(() => {
    if (leftTab === 'history' && gitStatus?.isRepo) {
      const timer = setTimeout(() => {
        void loadHistory()
      }, historySearch ? 220 : 0)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [leftTab, gitStatus?.isRepo, loadHistory, historySearch, historyLimit])

  useEffect(() => {
    if (leftTab === 'stash' && gitStatus?.isRepo) {
      void loadStashes()
    }
  }, [leftTab, gitStatus?.isRepo, loadStashes])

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
      : `确定要放弃「${item.path}」的本地修改并还原吗？`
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

  const handleDiscardAllUnstaged = async () => {
    if (unstagedList.length === 0) return
    if (
      !window.confirm(
        `确定要放弃全部 ${unstagedList.length} 个未暂存文件的本地修改吗？（包含未跟踪的新文件将被永久删除，不可撤销）`
      )
    ) {
      return
    }
    setBusyOp('discard-all')
    try {
      await window.sftpApi.gitDiscard(
        project.id,
        unstagedList.map((i) => ({ path: i.path, untracked: i.untracked }))
      )
      setSelectedFile(null)
      setDiffResult(null)
      showToast('info', `已放弃全部 ${unstagedList.length} 个未暂存修改`)
      bumpLocalRefresh()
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
      (ignored ? '忽略选中的 ' : '取消忽略 ') + paths.length + ' 个路径？本机同目录的项目将共享此更改。'
    )) return
    setBusyOp('ignore')
    try {
      const result = await setGitIgnored(project.id, paths, ignored)
      setIgnoreSelection(null)
      setSelectedUploadPaths(new Set())
      setSelectedCommitPaths(new Set())
      if (selectedFile?.kind === 'worktree' &&
          ![...result.staged, ...result.unstaged, ...result.conflicted].some((i) => i.path === selectedFile.path)) {
        setSelectedFile(null)
        setDiffResult(null)
        setDiffLoading(false)
      }
      showToast('success', ignored ? '已在本机忽略，同目录项目共享' : '已取消忽略')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleAddToGitignore = async (relPath: string) => {
    try {
      const added = await window.sftpApi.gitAddToGitignore(project.id, relPath)
      showToast('success', `已将 ${added} 加入 .gitignore`)
      bumpLocalRefresh()
      await refreshGitStatus(project.id)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleCommit = async (andPush: boolean) => {
    if (busyOp || !gitStatus?.isRepo || gitStatus.conflicted.length) return
    if (gitStatus.ignoredStaged?.length) {
      showToast('error', '有已忽略的文件仍在暂存区，请先取消暂存或取消忽略')
      return
    }
    if (!commitMsg.trim()) {
      showToast('error', '请先输入提交说明 (Commit Message)')
      return
    }
    setBusyOp(andPush ? 'commit-push' : 'commit')
    try {
      if (!gitStatus.staged.length && gitStatus.unstaged.length) {
        const paths = gitStatus.unstaged.map((item) => item.path).filter((path) => !/(^|\/)\.gitignore$/.test(path))
        if (!paths.length) {
          showToast('info', '如需提交 .gitignore，请先手动暂存该文件')
          return
        }
        await window.sftpApi.gitStage(project.id, paths)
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
      await refreshGitStatus(project.id)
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

  const handlePull = async (rebase = false) => {
    setPullMenuOpen(false)
    setBusyOp('pull')
    try {
      const res = await window.sftpApi.gitPull(project.id, rebase ? { rebase: true } : undefined)
      if (res.sftpAutoPaused) {
        setGitShieldBanner(project.id, res.message)
      }
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
      await reloadAll()
    } finally {
      setBusyOp(null)
    }
  }

  const handlePush = async (options?: { forceWithLease?: boolean; tags?: boolean }) => {
    setPushMenuOpen(false)
    if (
      options?.forceWithLease &&
      !window.confirm('确定使用 --force-with-lease 强制推送到远程分支吗？仅建议在个人变基/回退分支后使用。')
    ) {
      return
    }
    setBusyOp('push')
    try {
      await window.sftpApi.gitPush(project.id, options)
      showToast(
        'success',
        options?.tags
          ? '已推送全部标签到远程'
          : options?.forceWithLease
            ? '安全强推 (--force-with-lease) 成功'
            : '已推送到远程仓库'
      )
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

  const handleMergeBranch = async (branchName: string) => {
    setBranchMenuOpen(false)
    if (!window.confirm(`确定将分支「${branchName}」合并到当前分支「${gitStatus?.branch}」吗？`)) {
      return
    }
    setBusyOp('merge')
    try {
      const res = await window.sftpApi.gitMergeBranch(project.id, branchName)
      if (res.sftpAutoPaused) {
        setGitShieldBanner(project.id, res.message)
      }
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
      if (leftTab === 'history') await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
      await reloadAll()
    } finally {
      setBusyOp(null)
    }
  }

  const handleAbortMerge = async () => {
    if (!window.confirm('确定中止当前合并并恢复合并前的状态吗？')) return
    setBusyOp('abort-merge')
    try {
      await window.sftpApi.gitAbortMerge(project.id)
      showToast('info', '已中止合并')
      bumpLocalRefresh()
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleDeleteBranch = async (branchName: string) => {
    if (!window.confirm(`确定删除本地分支「${branchName}」吗？`)) return
    setBusyOp('delete-branch')
    try {
      await window.sftpApi.gitDeleteBranch(project.id, branchName, false)
      showToast('info', `已删除分支 ${branchName}`)
      await reloadAll()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (
        msg.includes('not fully merged') &&
        window.confirm(`分支「${branchName}」包含未合并的提交，是否强制删除 (git branch -D)？`)
      ) {
        try {
          await window.sftpApi.gitDeleteBranch(project.id, branchName, true)
          showToast('info', `已强制删除分支 ${branchName}`)
          await reloadAll()
        } catch (err2) {
          showToast('error', err2 instanceof Error ? err2.message : String(err2))
        }
      } else {
        showToast('error', msg)
      }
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

  // ==================== Stash Handlers ====================

  const handlePushStash = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setBusyOp('stash-push')
    try {
      await window.sftpApi.gitPushStash(project.id, stashMessage.trim() || undefined, stashIncludeUntracked)
      setStashMessage('')
      setSelectedFile(null)
      setDiffResult(null)
      showToast('success', '已储藏当前工作区改动')
      bumpLocalRefresh()
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleApplyStash = async (ref: string, pop: boolean) => {
    setBusyOp(`stash-${ref}`)
    try {
      const res = pop
        ? await window.sftpApi.gitPopStash(project.id, ref)
        : await window.sftpApi.gitApplyStash(project.id, ref)
      if (res.sftpAutoPaused) setGitShieldBanner(project.id, res.message)
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
      await reloadAll()
    } finally {
      setBusyOp(null)
    }
  }

  const handleDropStash = async (ref: string) => {
    if (!window.confirm(`确定要永久删除储藏「${ref}」吗？`)) return
    setBusyOp(`stash-drop-${ref}`)
    try {
      await window.sftpApi.gitDropStash(project.id, ref)
      showToast('info', `已删除储藏 ${ref}`)
      if (expandedStash === ref) setExpandedStash(null)
      await loadStashes()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleToggleStash = async (ref: string) => {
    if (expandedStash === ref) {
      setExpandedStash(null)
      return
    }
    setExpandedStash(ref)
    if (!stashFilesMap[ref]) {
      try {
        const files = await window.sftpApi.gitStashFiles(project.id, ref)
        setStashFilesMap((prev) => ({ ...prev, [ref]: files }))
      } catch {
        setStashFilesMap((prev) => ({ ...prev, [ref]: [] }))
      }
    }
  }

  // ==================== History Advanced Ops ====================

  const handleCopyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash)
      showToast('info', `已复制提交哈希 ${hash.slice(0, 7)}`)
    } catch {
      showToast('error', '复制失败')
    }
  }

  const handleRevertCommit = async (c: GitCommitSummary) => {
    if (!window.confirm(`确定生成反向提交以撤销 ${c.shortHash}（${c.subject}）吗？`)) return
    setBusyOp(`revert-${c.hash}`)
    try {
      const res = await window.sftpApi.gitRevertCommit(project.id, c.hash)
      if (res.sftpAutoPaused) setGitShieldBanner(project.id, res.message)
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
      await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
      await reloadAll()
    } finally {
      setBusyOp(null)
    }
  }

  const handleCherryPick = async (c: GitCommitSummary) => {
    if (!window.confirm(`确定将提交 ${c.shortHash}（${c.subject}）应用到当前分支吗？`)) return
    setBusyOp(`cp-${c.hash}`)
    try {
      const res = await window.sftpApi.gitCherryPick(project.id, c.hash)
      if (res.sftpAutoPaused) setGitShieldBanner(project.id, res.message)
      showToast('success', res.message)
      bumpLocalRefresh()
      await reloadAll()
      await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
      await reloadAll()
    } finally {
      setBusyOp(null)
    }
  }

  const handleResetCommit = async (c: GitCommitSummary, mode: GitResetMode) => {
    const modeDesc =
      mode === 'soft'
        ? 'Soft（仅移动 HEAD，保留暂存区和工作区修改）'
        : mode === 'mixed'
          ? 'Mixed（移动 HEAD 并清空暂存区，保留工作区文件修改）'
          : 'Hard（⚠️ 彻底丢弃该提交之后的所有本地修改，不可恢复！）'
    if (!window.confirm(`确定将当前分支回退到 ${c.shortHash}？\n模式：${modeDesc}`)) return
    setResetTargetHash(null)
    setBusyOp(`reset-${c.hash}`)
    try {
      const res = await window.sftpApi.gitResetToCommit(project.id, c.hash, mode)
      if (res.sftpAutoPaused) setGitShieldBanner(project.id, res.message)
      showToast('success', res.message)
      setSelectedFile(null)
      setDiffResult(null)
      bumpLocalRefresh()
      await reloadAll()
      await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const handleTagCommit = async (c: GitCommitSummary) => {
    const tagName = window.prompt(`为提交 ${c.shortHash} 创建标签（如 v1.2.5）：`)
    if (!tagName || !tagName.trim()) return
    const msg = window.prompt('附注说明（可选，留空创建轻量标签）：') ?? ''
    setBusyOp(`tag-${c.hash}`)
    try {
      await window.sftpApi.gitCreateTag(
        project.id,
        tagName.trim(),
        c.hash,
        msg.trim() || undefined
      )
      showToast('success', `已在 ${c.shortHash} 创建标签 ${tagName.trim()}`)
      await loadHistory()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  // ==================== Remote Upload Handlers ====================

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
      const result = await window.sftpApi.gitUploadSelectedToSftp(project.id, [relPath])
      showToast('info', result.queuedCount ? '已加入上传队列：' + relPath : '文件已忽略或不可上传')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const handleToggleCommit = async (commit: GitCommitSummary) => {
    const hash = commit.hash
    if (expandedCommit === hash) {
      setExpandedCommit(null)
      setSelectedCommitPaths(new Set())
      setResetTargetHash(null)
      return
    }
    setExpandedCommit(hash)
    setSelectedCommitPaths(new Set())
    setResetTargetHash(null)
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

  const stagedList = gitStatus?.staged ?? []
  const unstagedList = gitStatus?.unstaged ?? []
  const conflictedList = gitStatus?.conflicted ?? []
  const isMerging = Boolean(gitStatus?.isMerging || conflictedList.length > 0)
  const hasAnyChanges = stagedList.length > 0 || unstagedList.length > 0 || conflictedList.length > 0

  const filteredStaged = useMemo(() => {
    const q = changesQuery.trim().toLowerCase()
    return q ? stagedList.filter((i) => i.path.toLowerCase().includes(q)) : stagedList
  }, [stagedList, changesQuery])

  const filteredUnstaged = useMemo(() => {
    const q = changesQuery.trim().toLowerCase()
    return q ? unstagedList.filter((i) => i.path.toLowerCase().includes(q)) : unstagedList
  }, [unstagedList, changesQuery])

  const ignoredStaged = gitStatus?.ignoredStaged ?? []
  const visiblePaths = [...new Set([...filteredStaged, ...filteredUnstaged].map((i) => i.path))]
  const ignoreTargets = visiblePaths.filter((p) => ignoreSelection?.has(p))
  const directories = new Set<string>()
  if (ignoreSelection) {
    for (const path of visiblePaths) {
      for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) directories.add(path.slice(0, i))
    }
  }
  const ignoreCheckbox = (path: string) => ignoreSelection && (
    <input type="checkbox" className="rounded accent-[#007aff] shrink-0" title="勾选以在本机忽略"
      checked={ignoreSelection.has(path)} onClick={(e) => e.stopPropagation()}
      onChange={() => {
        const next = new Set(ignoreSelection)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        setIgnoreSelection(next)
      }} />
  )
  const ignoreButton = (path: string) => (
    <button type="button" disabled={busyOp !== null}
      onClick={(e) => { e.stopPropagation(); void handleIgnore([path], true) }}
      className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
      title="仅本机忽略，同目录项目共享，跳过 Git 暂存、提交和上传">
      <EyeOff className="w-3.5 h-3.5" />
    </button>
  )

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
                '初始化后即可在本软件内直接查看代码变更 Diff、管理分支/储藏/远程仓库并提交推送。'}
            </p>
          </div>
          {project.sftp.protocol === 'git' && gitStatus.gitAvailable && svnStatusByProject[project.id]?.isWorkingCopy && (
            <div className="rounded-xl bg-ios-blue/10 p-3 text-xs text-ios-label">
              检测到 SVN 工作副本。可在编辑项目时将工作模式改为 SVN。
              <button
                onClick={() => openEditProjectModal(project)}
                className="ml-1 font-medium text-ios-blue hover:underline"
              >
                编辑项目
              </button>
            </div>
          )}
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

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Merge Conflict Banner */}
      {isMerging && (
        <div className="shrink-0 px-4 py-2.5 rounded-2xl bg-ios-red/12 border border-ios-red/30 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-ios-label">
            <AlertTriangle className="w-4 h-4 text-ios-red shrink-0" />
            <span>
              <strong>合并进行中{conflictedList.length > 0 ? `（存在 ${conflictedList.length} 个冲突文件）` : ''}：</strong>
              {conflictedList.length > 0
                ? '请在编辑器中解决冲突后点击「标记已解决」，全部解决后再提交合并。'
                : '所有冲突已解决，现在可以输入提交说明完成合并提交。'}
            </span>
          </div>
          <button
            onClick={() => void handleAbortMerge()}
            disabled={busyOp === 'abort-merge'}
            className="px-3 py-1 rounded-full bg-ios-red text-white font-medium hover:brightness-110 shrink-0 transition"
          >
            中止合并
          </button>
        </div>
      )}

      {/* Top Git Toolbar Card */}
      <div className="shrink-0 px-4 py-2.5 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex items-center justify-between gap-3">
        {/* Left: Branch Dropdown + Fetch/Pull/Push + Repo Settings */}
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
                <div className="absolute left-0 mt-2 w-80 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-3 z-40 space-y-2.5">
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

                  <div className="max-h-64 overflow-y-auto space-y-0.5 pt-1 border-t border-ios-border">
                    {branches.map((b) => (
                      <div
                        key={`${b.remote ? 'r:' : 'l:'}${b.name}`}
                        onClick={() => !b.current && void handleCheckout(b.name)}
                        className={`group w-full px-2.5 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                          b.current
                            ? 'bg-ios-blue/14 text-ios-blue font-semibold'
                            : 'hover:bg-ios-fill text-ios-label'
                        }`}
                      >
                        <span className="truncate font-mono min-w-0 flex-1">
                          {b.name}
                          {b.remote && (
                            <span className="ml-1.5 text-[10px] text-ios-tertiary font-sans">
                              远程
                            </span>
                          )}
                        </span>
                        {b.current ? (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <div className="hidden group-hover:flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleMergeBranch(b.name)
                              }}
                              className="p-1 rounded-lg hover:bg-ios-blue/15 text-ios-blue"
                              title={`将 ${b.name} 合并到当前分支`}
                            >
                              <GitMerge className="w-3.5 h-3.5" />
                            </button>
                            {!b.remote && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleDeleteBranch(b.name)
                                }}
                                className="p-1 rounded-lg hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                                title={`删除本地分支 ${b.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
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
            title="获取远程分支最新信息 (git fetch --all --prune)"
          >
            {busyOp === 'fetch' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-ios-secondary" />
            )}
            获取
          </button>

          {/* Pull Split Button (Pull / Pull --rebase) */}
          <div className="relative inline-flex items-center">
            <button
              onClick={() => void handlePull(false)}
              disabled={busyOp !== null}
              className="inline-flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-l-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
              title="拉取远程代码 (git pull)"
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
              type="button"
              disabled={busyOp !== null}
              onClick={() => setPullMenuOpen((v) => !v)}
              className="px-1.5 py-1.5 rounded-r-full bg-ios-fill hover:bg-ios-fill-strong border-l border-ios-border/60 text-ios-secondary hover:text-ios-label disabled:opacity-45 transition"
              title="更多拉取选项"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            {pullMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setPullMenuOpen(false)} />
                <div className="absolute left-0 top-full mt-1.5 w-48 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-1.5 z-40 text-xs">
                  <button
                    type="button"
                    onClick={() => void handlePull(false)}
                    className="w-full px-3 py-1.5 rounded-xl hover:bg-ios-fill text-left text-ios-label"
                  >
                    标准拉取 (git pull)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePull(true)}
                    className="w-full px-3 py-1.5 rounded-xl hover:bg-ios-fill text-left text-ios-label"
                  >
                    拉取并变基 (--rebase)
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Push Split Button (Push / Force-with-lease / Tags) */}
          <div className="relative inline-flex items-center">
            <button
              onClick={() => void handlePush()}
              disabled={busyOp !== null}
              className="inline-flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-l-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-label disabled:opacity-45 transition"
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
              type="button"
              disabled={busyOp !== null}
              onClick={() => setPushMenuOpen((v) => !v)}
              className="px-1.5 py-1.5 rounded-r-full bg-ios-fill hover:bg-ios-fill-strong border-l border-ios-border/60 text-ios-secondary hover:text-ios-label disabled:opacity-45 transition"
              title="更多推送选项"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            {pushMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setPushMenuOpen(false)} />
                <div className="absolute left-0 top-full mt-1.5 w-52 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-1.5 z-40 text-xs">
                  <button
                    type="button"
                    onClick={() => void handlePush()}
                    className="w-full px-3 py-1.5 rounded-xl hover:bg-ios-fill text-left text-ios-label"
                  >
                    普通推送 (git push)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePush({ tags: true })}
                    className="w-full px-3 py-1.5 rounded-xl hover:bg-ios-fill text-left text-ios-label"
                  >
                    推送全部标签 (--tags)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePush({ forceWithLease: true })}
                    className="w-full px-3 py-1.5 rounded-xl hover:bg-ios-orange/15 text-left text-[#c96a00] dark:text-[#ff9f0a]"
                  >
                    安全强推 (--force-with-lease)
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            onClick={() => setRepoSettingsOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-secondary hover:text-ios-label transition"
            title="管理远程仓库 (origin)、标签与提交者身份"
          >
            <Settings2 className="w-3.5 h-3.5" />
            仓库设置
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
        {isRemoteSync && leftTab !== 'stash' && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setIgnoreSelection(null)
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
        {/* LEFT CARD: Changes / Stash / History */}
        <div className="w-[43%] min-w-[350px] flex flex-col min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-ios-border flex items-center justify-between gap-2 shrink-0">
            <div className="inline-flex p-0.5 rounded-xl bg-ios-fill">
              <button
                onClick={() => setLeftTab('changes')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] text-xs font-medium transition ${
                  leftTab === 'changes'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <FileDiff className="w-3.5 h-3.5" />
                变更 ({gitStatus?.totalChanges ?? 0})
              </button>
              <button
                onClick={() => setLeftTab('stash')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] text-xs font-medium transition ${
                  leftTab === 'stash'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                储藏 ({stashes.length})
              </button>
              <button
                onClick={() => setLeftTab('history')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] text-xs font-medium transition ${
                  leftTab === 'history'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                历史
              </button>
            </div>

            {leftTab === 'changes' && hasAnyChanges && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePushStash()}
                  disabled={busyOp !== null}
                  className="px-2 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-secondary hover:text-ios-label inline-flex items-center gap-1 transition"
                  title="快速储藏当前所有工作区改动 (git stash push -u)"
                >
                  <Archive className="w-3 h-3" />
                  储藏
                </button>
                {unstagedList.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleDiscardAllUnstaged()}
                    disabled={busyOp !== null}
                    className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red transition"
                    title="放弃全部未暂存修改"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {leftTab === 'changes' ? (
            <>
              {hasAnyChanges && (
                <div className="px-3 pt-2.5 pb-0 shrink-0">
                  <div className="relative">
                    <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={changesQuery}
                      onChange={(e) => setChangesQuery(e.target.value)}
                      placeholder="筛选变更文件路径..."
                      className="w-full pl-7 pr-6 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                    />
                    {changesQuery && (
                      <button
                        type="button"
                        onClick={() => setChangesQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-ios-tertiary hover:text-ios-label"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {ignoredStaged.length > 0 && (
                  <div className="rounded-xl bg-ios-orange/10 p-2.5 text-[11px] text-ios-label space-y-1">
                    <p>已忽略的文件仍在暂存区，提交已暂停。请取消暂存或取消忽略。</p>
                    {ignoredStaged.map((path) => (
                      <div key={path} className="flex items-center justify-between gap-2">
                        <span className="break-all font-mono">{path}</span>
                        <button className="text-ios-blue shrink-0" onClick={() => void handleUnstage([path])}>
                          取消暂存
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <IgnoredPaths vcs="Git" ignoredPaths={gitStatus?.ignoredPaths ?? []} busy={busyOp !== null}
                  onRestore={(paths) => void handleIgnore(paths, false)} />
                {(visiblePaths.length > 0 || ignoreSelection) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-ios-blue">
                    {ignoreSelection ? (
                      <>
                        <button disabled={!ignoreTargets.length || busyOp !== null} className="disabled:opacity-40"
                          onClick={() => void handleIgnore(ignoreTargets, true)}>
                          忽略选中 ({ignoreTargets.length})
                        </button>
                        <button onClick={() => setIgnoreSelection(new Set(visiblePaths))}>全选</button>
                        {directories.size > 0 && (
                          <select value="" className="max-w-[45%] bg-ios-fill rounded-md text-ios-label"
                            aria-label="忽略目录及其子项"
                            onChange={(e) => {
                              const dir = e.target.value
                              if (dir && window.confirm('本机同目录的项目将忽略「' + dir + '」及所有子项，是否继续？')) {
                                void handleIgnore([dir], true)
                              }
                            }}>
                            <option value="">忽略目录…</option>
                            {[...directories].map((dir) => <option key={dir} value={dir}>{dir}/</option>)}
                          </select>
                        )}
                        <button className="text-ios-secondary ml-auto" onClick={() => setIgnoreSelection(null)}>取消</button>
                      </>
                    ) : (
                      <button className="inline-flex items-center gap-1 text-ios-secondary hover:text-ios-blue"
                        onClick={() => { setMultiSelectMode(false); setIgnoreSelection(new Set()) }}>
                        <EyeOff className="w-3 h-3" /> 批量忽略文件或目录
                      </button>
                    )}
                  </div>
                )}
                {!hasAnyChanges ? (
                  <div className="py-12 text-center space-y-1.5">
                    <Check className="w-7 h-7 text-ios-green mx-auto" />
                    <p className="text-xs font-medium text-ios-label">{gitStatus?.ignoredPaths?.length ? '暂无未忽略的变更' : '工作区干净，暂无未提交修改'}</p>
                    <p className="text-[11px] text-ios-tertiary">
                      本地代码修改后会自动出现在这里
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

                    {/* Conflicted Section */}
                    {conflictedList.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-red">
                            合并冲突 ({conflictedList.length})
                          </span>
                        </div>
                        <div className="space-y-0.5">
                          {conflictedList.map((item) => (
                            <div
                              key={`c:${item.path}`}
                              onClick={() =>
                                setSelectedFile({ kind: 'worktree', path: item.path, staged: false })
                              }
                              className="group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer bg-ios-red/8 hover:bg-ios-red/14 text-ios-label transition"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="w-5 h-5 rounded-md text-[10px] font-bold font-mono flex items-center justify-center shrink-0 bg-ios-red/20 text-ios-red">
                                  !
                                </span>
                                <span className="truncate font-mono">{item.path}</span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    openFileInEditor(project.id, item.path)
                                  }}
                                  className="px-2 py-0.5 rounded-full bg-ios-blue/14 text-ios-blue text-[10px] font-medium hover:bg-ios-blue/24"
                                  title="在内置编辑器中打开并解决冲突"
                                >
                                  编辑解决
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void handleStage([item.path])
                                  }}
                                  className="px-2 py-0.5 rounded-full bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158] text-[10px] font-medium hover:bg-ios-green/25"
                                  title="标记冲突已解决并暂存"
                                >
                                  已解决
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Staged Section */}
                    {filteredStaged.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            已暂存 ({filteredStaged.length})
                          </span>
                          <button
                            onClick={() => void handleUnstage(ignoredStaged.length ? stagedList.map((i) => i.path) : undefined)}
                            className="text-[11px] text-ios-secondary hover:text-ios-label font-medium"
                          >
                            全部取消
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {filteredStaged.map((item) => {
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
                                  {ignoreCheckbox(item.path)}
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
                                <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                  {ignoreButton(item.path)}
                                  {!item.deleted && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        openFileInEditor(project.id, item.path)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                                      title="在编辑器中打开"
                                    >
                                      <FilePenLine className="w-3.5 h-3.5" />
                                    </button>
                                  )}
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
                    {filteredUnstaged.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-1.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
                            更改 ({filteredUnstaged.length})
                          </span>
                          <button
                            onClick={() => void handleStage()}
                            className="text-[11px] text-ios-blue hover:underline font-medium"
                          >
                            全部暂存
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {filteredUnstaged.map((item) => {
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
                                  {ignoreCheckbox(item.path)}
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
                                <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                  {ignoreButton(item.path)}
                                  {!item.deleted && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        openFileInEditor(project.id, item.path)
                                      }}
                                      className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                                      title="在编辑器中打开"
                                    >
                                      <FilePenLine className="w-3.5 h-3.5" />
                                    </button>
                                  )}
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
                                      void handleAddToGitignore(item.path)
                                    }}
                                    className="p-1 rounded-full hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-orange"
                                    title="添加到 .gitignore（仓库规则，仅作用于未跟踪文件）"
                                  >
                                    <FilePlus2 className="w-3.5 h-3.5" />
                                  </button>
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
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      void handleCommit(false)
                    }
                  }}
                  placeholder="输入提交说明 (Ctrl/Cmd + Enter 快速提交)..."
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
                        conflictedList.length > 0 || ignoredStaged.length > 0 ||
                        !commitMsg.trim() ||
                        busyOp !== null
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
                        conflictedList.length > 0 || ignoredStaged.length > 0 ||
                        !commitMsg.trim() ||
                        busyOp !== null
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
          ) : leftTab === 'stash' ? (
            /* Stash Tab */
            <div className="flex-1 flex flex-col min-h-0">
              <form
                onSubmit={handlePushStash}
                className="p-3 border-b border-ios-border bg-ios-bg/50 space-y-2 shrink-0"
              >
                <div className="flex gap-1.5">
                  <input
                    value={stashMessage}
                    onChange={(e) => setStashMessage(e.target.value)}
                    placeholder="储藏备注（可选），如 WIP: 表单样式"
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-xl bg-ios-card border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                  />
                  <button
                    type="submit"
                    disabled={!hasAnyChanges || busyOp === 'stash-push'}
                    className="px-3 py-1.5 rounded-xl bg-ios-blue hover:brightness-110 text-white text-xs font-medium disabled:opacity-40 shrink-0 inline-flex items-center gap-1"
                  >
                    {busyOp === 'stash-push' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Archive className="w-3 h-3" />
                    )}
                    储藏改动
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-ios-secondary">
                  <div className="inline-flex items-center gap-2">
                    <IosSwitch
                      size="sm"
                      checked={stashIncludeUntracked}
                      onChange={setStashIncludeUntracked}
                    />
                    <span>包含未跟踪的新文件 (-u)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadStashes()}
                    className="text-ios-blue hover:underline"
                  >
                    刷新
                  </button>
                </div>
              </form>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                {stashLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-ios-secondary">
                    <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
                    正在读取储藏列表...
                  </div>
                ) : stashes.length === 0 ? (
                  <div className="py-12 text-center text-xs text-ios-tertiary space-y-1">
                    <Archive className="w-7 h-7 mx-auto opacity-35" />
                    <p>暂无储藏记录</p>
                    <p className="text-[11px]">切分支或 Pull 前可先临时储藏未提交改动</p>
                  </div>
                ) : (
                  stashes.map((s) => {
                    const expanded = expandedStash === s.ref
                    const files = stashFilesMap[s.ref] ?? []
                    return (
                      <div
                        key={s.ref}
                        className="rounded-xl bg-ios-bg/70 border border-ios-border overflow-hidden"
                      >
                        <div
                          onClick={() => void handleToggleStash(s.ref)}
                          className="px-3 py-2.5 hover:bg-ios-fill cursor-pointer transition space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {expanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-ios-tertiary shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-ios-tertiary shrink-0" />
                              )}
                              <span className="text-xs font-medium text-ios-label truncate">
                                {s.message || s.ref}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-ios-blue bg-ios-blue/10 px-1.5 py-0.5 rounded-md shrink-0">
                              {s.ref}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pl-5 text-[11px]">
                            <span className="text-ios-tertiary">{s.relativeTime}</span>
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={busyOp !== null}
                                onClick={() => void handleApplyStash(s.ref, false)}
                                className="px-2 py-0.5 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue font-medium"
                                title="应用储藏并保留该条记录"
                              >
                                应用
                              </button>
                              <button
                                type="button"
                                disabled={busyOp !== null}
                                onClick={() => void handleApplyStash(s.ref, true)}
                                className="px-2 py-0.5 rounded-full bg-ios-green/14 hover:bg-ios-green/22 text-[#1e8e3e] dark:text-[#30d158] font-medium"
                                title="弹出应用并删除该条储藏"
                              >
                                弹出
                              </button>
                              <button
                                type="button"
                                disabled={busyOp !== null}
                                onClick={() => void handleDropStash(s.ref)}
                                className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                                title="删除该条储藏"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>

                        {expanded && (
                          <div className="px-3 pb-2.5 pt-1.5 border-t border-ios-border bg-ios-card space-y-1">
                            <div className="text-[11px] text-ios-secondary">
                              包含文件 ({files.length})
                            </div>
                            <div className="space-y-0.5 max-h-36 overflow-y-auto">
                              {files.map((f) => (
                                <div
                                  key={`${f.status}:${f.path}`}
                                  className="flex items-center gap-2 text-[11px] font-mono px-1.5 py-0.5 text-ios-label"
                                >
                                  <span
                                    className={`w-4 text-center font-bold shrink-0 ${
                                      f.status === 'A'
                                        ? 'text-ios-green'
                                        : f.status === 'D'
                                          ? 'text-ios-red'
                                          : 'text-ios-orange'
                                    }`}
                                  >
                                    {f.status}
                                  </span>
                                  <span className="truncate">{f.path}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          ) : (
            /* Commit History Tab */
            <div className="flex-1 flex flex-col min-h-0">
              <div className="px-3 pt-2.5 pb-1 shrink-0">
                <div className="relative">
                  <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="搜索提交信息、作者、Hash 或标签..."
                    className="w-full pl-7 pr-6 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                  />
                  {historySearch && (
                    <button
                      type="button"
                      onClick={() => setHistorySearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-ios-tertiary hover:text-ios-label"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                {historyLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-ios-secondary">
                    <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
                    正在加载提交历史...
                  </div>
                ) : commits.length === 0 ? (
                  <div className="py-10 text-center text-xs text-ios-tertiary">
                    {historySearch ? '没有匹配的提交记录' : '暂无提交记录'}
                  </div>
                ) : (
                  <>
                    {commits.map((c) => {
                      const expanded = expandedCommit === c.hash
                      const files = commitFilesMap[c.hash] ?? []
                      const showResetPicker = resetTargetHash === c.hash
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
                                <span className="px-1.5 py-0 rounded-full bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158] text-[10px] font-mono truncate max-w-[140px]">
                                  {c.refs[0]}
                                </span>
                              )}
                            </div>
                          </div>

                          {expanded && (
                            <div className="px-3 pb-2.5 pt-2 border-t border-ios-border bg-ios-card space-y-2">
                              {/* Commit Action Chips */}
                              <div className="flex items-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => void handleCopyHash(c.hash)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[10px] font-medium text-ios-secondary hover:text-ios-label"
                                >
                                  <Copy className="w-2.5 h-2.5" />
                                  复制 Hash
                                </button>
                                <button
                                  type="button"
                                  disabled={busyOp !== null}
                                  onClick={() => void handleRevertCommit(c)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[10px] font-medium text-ios-secondary hover:text-ios-label"
                                  title="安全撤销此提交（生成反向提交）"
                                >
                                  <Undo2 className="w-2.5 h-2.5" />
                                  Revert
                                </button>
                                <button
                                  type="button"
                                  disabled={busyOp !== null}
                                  onClick={() =>
                                    setResetTargetHash(showResetPicker ? null : c.hash)
                                  }
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                    showResetPicker
                                      ? 'bg-ios-orange/20 text-[#c96a00] dark:text-[#ff9f0a]'
                                      : 'bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label'
                                  }`}
                                  title="回退分支 HEAD 到此提交"
                                >
                                  <History className="w-2.5 h-2.5" />
                                  Reset
                                </button>
                                <button
                                  type="button"
                                  disabled={busyOp !== null}
                                  onClick={() => void handleCherryPick(c)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[10px] font-medium text-ios-secondary hover:text-ios-label"
                                  title="将此提交摘取应用到当前分支"
                                >
                                  <GitPullRequestDraft className="w-2.5 h-2.5" />
                                  Cherry-pick
                                </button>
                                <button
                                  type="button"
                                  disabled={busyOp !== null}
                                  onClick={() => void handleTagCommit(c)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[10px] font-medium text-ios-secondary hover:text-ios-label"
                                  title="在此提交创建标签"
                                >
                                  <Tag className="w-2.5 h-2.5" />
                                  打标签
                                </button>
                              </div>

                              {/* Inline Reset Mode Picker */}
                              {showResetPicker && (
                                <div className="p-2 rounded-xl bg-ios-orange/10 border border-ios-orange/25 flex items-center justify-between gap-2 text-[10px]">
                                  <span className="text-[#c96a00] dark:text-[#ff9f0a] font-medium">
                                    选择 Reset 模式：
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void handleResetCommit(c, 'soft')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border text-ios-label hover:bg-ios-fill"
                                    >
                                      Soft
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleResetCommit(c, 'mixed')}
                                      className="px-2 py-0.5 rounded-full bg-ios-card border border-ios-border text-ios-label hover:bg-ios-fill"
                                    >
                                      Mixed
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleResetCommit(c, 'hard')}
                                      className="px-2 py-0.5 rounded-full bg-ios-red text-white hover:brightness-110 font-medium"
                                    >
                                      Hard
                                    </button>
                                  </div>
                                </div>
                              )}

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
                                        f.oldPath
                                          ? `${f.oldPath} → ${f.path}（点击查看该次提交差异）`
                                          : `${f.path}（点击查看该次提交差异）`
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
                    })}

                    {commits.length >= historyLimit && (
                      <div className="pt-1 pb-2 text-center">
                        <button
                          type="button"
                          onClick={() => setHistoryLimit((n) => n + 50)}
                          className="px-4 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-xs font-medium text-ios-secondary hover:text-ios-label transition"
                        >
                          加载更多历史记录（当前 {commits.length} 条）
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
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
              <p className="text-[11px]">支持语法高亮、对比暂存区/工作区/历史提交改动，以及储藏、合并、回退与标签管理</p>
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
                  <button
                    onClick={() => openFileInEditor(project.id, selectedFile.path)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-label transition"
                    title="在内置编辑器中打开"
                  >
                    <FilePenLine className="w-3 h-3 text-ios-blue" />
                    编辑
                  </button>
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

      <GitRepoSettingsModal
        open={repoSettingsOpen}
        projectId={project.id}
        projectName={project.name}
        onClose={() => setRepoSettingsOpen(false)}
        onChanged={() => {
          void reloadAll()
          if (leftTab === 'history') void loadHistory()
        }}
      />
    </div>
  )
}
