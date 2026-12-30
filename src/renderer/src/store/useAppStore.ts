import { create } from 'zustand'
import { isLocalOnlyProtocol } from '@shared/types'
import type {
  AppSettings,
  DownloadProgressPayload,
  FileDiffResult,
  FileSyncBadge,
  FullSyncDiffItem,
  GitStatusResult,
  ProjectConfig,
  ProjectInput,
  ProjectRuntimeStatus,
  QueueTaskSnapshot,
  RemoteSyncDiffItem,
  SvnStatusResult,
  SyncLogEntry,
  UpdateState
} from '@shared/types'

interface ToastMessage {
  id: number
  type: 'info' | 'success' | 'error'
  text: string
}

interface AppStore {
  initialized: boolean
  projects: ProjectConfig[]
  selectedProjectId: string | null
  statuses: Record<string, ProjectRuntimeStatus>
  settings: AppSettings
  logsByProject: Record<string, SyncLogEntry[]>
  queueByProject: Record<string, QueueTaskSnapshot[]>
  badgesByProject: Record<string, Record<string, FileSyncBadge>>
  downloadProgressByProject: Record<string, DownloadProgressPayload | null>
  localRefreshTick: number
  remoteRefreshTick: number
  activeView: 'files' | 'editor' | 'git' | 'svn' | 'terminal'
  activeEditorPathByProject: Record<string, string | null>
  gitStatusByProject: Record<string, GitStatusResult>
  svnStatusByProject: Record<string, SvnStatusResult>
  gitShieldBannerByProject: Record<string, string | null>
  updateState: UpdateState | null
  updateModalOpen: boolean

  // Modals
  projectModalOpen: boolean
  editingProject: ProjectConfig | null
  transferModal: {
    open: boolean
    mode: 'export' | 'import'
  }
  diffModal: {
    open: boolean
    loading: boolean
    relPath: string
    result: FileDiffResult | null
    error?: string
  }
  fullSyncModal: {
    open: boolean
    direction: 'upload' | 'download'
    loading: boolean
    items: FullSyncDiffItem[]
    remoteItems: RemoteSyncDiffItem[]
    error?: string
  }
  toast: ToastMessage | null

  // Actions
  init: () => Promise<() => void>
  selectProject: (projectId: string) => Promise<void>
  openNewProjectModal: () => void
  openEditProjectModal: (project: ProjectConfig) => void
  closeProjectModal: () => void
  openExportModal: () => void
  openImportModal: () => void
  closeTransferModal: () => void
  saveProject: (input: ProjectInput) => Promise<ProjectConfig>
  deleteProject: (projectId: string) => Promise<void>
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  connectProject: (projectId: string) => Promise<void>
  disconnectProject: (projectId: string) => Promise<void>
  toggleWatch: (projectId: string, enabled: boolean) => Promise<void>
  setPaused: (projectId: string, paused: boolean) => Promise<void>
  resolveBurst: (projectId: string, decision: 'continue' | 'discard') => Promise<void>
  openDiffModal: (projectId: string, relPath: string) => Promise<void>
  closeDiffModal: () => void
  openFullSyncModal: (projectId: string, direction?: 'upload' | 'download') => Promise<void>
  closeFullSyncModal: () => void
  clearLogs: (projectId: string) => Promise<void>
  retryFailed: (projectId: string, taskId?: string) => Promise<void>
  clearFailed: (projectId: string) => Promise<void>
  showToast: (type: ToastMessage['type'], text: string) => void
  bumpLocalRefresh: () => void
  bumpRemoteRefresh: () => void
  setActiveView: (view: 'files' | 'editor' | 'git' | 'svn' | 'terminal') => void
  openFileInEditor: (projectId: string, relPath: string | null) => void
  updateProjectRemotePath: (projectId: string, remotePath: string) => Promise<void>
  refreshGitStatus: (projectId: string) => Promise<GitStatusResult | null>
  refreshSvnStatus: (projectId: string) => Promise<SvnStatusResult | null>
  setGitIgnored: (projectId: string, paths: string[], ignored: boolean) => Promise<GitStatusResult>
  setSvnIgnored: (projectId: string, paths: string[], ignored: boolean) => Promise<SvnStatusResult>
  setGitShieldBanner: (projectId: string, message: string | null) => void
  openUpdateModal: () => void
  closeUpdateModal: () => void
  checkForUpdates: (manual?: boolean) => Promise<void>
}

let toastTimer: ReturnType<typeof setTimeout> | undefined

// Keep manual workspace choices across list refreshes, but open each new project in its own mode.
function projectSelection(state: AppStore, projects: ProjectConfig[], id: string | null) {
  const previous = state.projects.find((p) => p.id === state.selectedProjectId)
  const project = projects.find((p) => p.id === id)
  const protocol = project?.sftp.protocol ?? 'sftp'
  const sameDirectory = previous && previous.id === id && previous.localPath === project?.localPath
  // Every mode supports the editor. Keep the active tab and its undo history.
  const keepView = sameDirectory &&
    (state.activeView === 'editor' || (previous.sftp.protocol ?? 'sftp') === protocol)
  const defaultView = isLocalOnlyProtocol(protocol) ? protocol : 'files'
  const activeView: AppStore['activeView'] = keepView ? state.activeView : defaultView
  const selection = { projects, selectedProjectId: id, activeView }
  if (projects === state.projects) return selection

  const roots = new Map(projects.map((p) => [p.id, p.localPath]))
  const changed = state.projects.filter((p) => roots.get(p.id) !== p.localPath)
  if (!changed.length) return selection
  const gitStatusByProject = { ...state.gitStatusByProject }
  const svnStatusByProject = { ...state.svnStatusByProject }
  const activeEditorPathByProject = { ...state.activeEditorPathByProject }
  for (const p of changed) {
    delete gitStatusByProject[p.id]
    delete svnStatusByProject[p.id]
    delete activeEditorPathByProject[p.id]
  }
  return { ...selection, gitStatusByProject, svnStatusByProject, activeEditorPathByProject }
}

// ProjectStore supplies resolved roots. A single status snapshot belongs to every
// project with that root, even if the protocol and upload settings differ.
function rootKey(project: ProjectConfig): string {
  return window.sftpApi.platform === 'win32' ? project.localPath.toLowerCase() : project.localPath
}

const requests = new Map<string, number>()

function statusRequest(state: AppStore, id: string, vcs: 'git' | 'svn') {
  const project = state.projects.find((p) => p.id === id)
  const root = project && rootKey(project)
  const key = vcs + ':' + root
  const version = (requests.get(key) ?? 0) + 1
  requests.set(key, version)
  return function update<T>(projects: ProjectConfig[], cache: Record<string, T>, result: T, mutation = false) {
    if (!root || !projects.some((p) => p.id === id && rootKey(p) === root)) return cache
    // A completed rule edit supersedes reads started while the edit was pending.
    if (mutation) requests.set(key, (requests.get(key) ?? 0) + 1)
    else if (requests.get(key) !== version) return cache
    const next = { ...cache }
    for (const p of projects) if (rootKey(p) === root) next[p.id] = result
    return next
  }
}

export const useAppStore = create<AppStore>((set, get) => ({
  initialized: false,
  projects: [],
  selectedProjectId: null,
  statuses: {},
  settings: {
    minimizeToTray: true,
    autoLaunch: false,
    notifyOnError: true,
    linkPaneNavigation: true,
    theme: 'light',
    markdownImageDirMode: 'relative-assets',
    markdownCustomImageDir: 'assets/images',
    markdownImageNamePattern: '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
  },
  logsByProject: {},
  queueByProject: {},
  badgesByProject: {},
  downloadProgressByProject: {},
  localRefreshTick: 0,
  remoteRefreshTick: 0,
  activeView: 'files',
  activeEditorPathByProject: {},
  gitStatusByProject: {},
  svnStatusByProject: {},
  gitShieldBannerByProject: {},
  updateState: null,
  updateModalOpen: false,

  projectModalOpen: false,
  editingProject: null,
  transferModal: {
    open: false,
    mode: 'export'
  },
  diffModal: {
    open: false,
    loading: false,
    relPath: '',
    result: null
  },
  fullSyncModal: {
    open: false,
    direction: 'upload',
    loading: false,
    items: [],
    remoteItems: []
  },
  toast: null,

  showToast: (type, text) => {
    if (toastTimer) clearTimeout(toastTimer)
    const id = Date.now()
    set({ toast: { id, type, text } })
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null })
      }
    }, 3500)
  },

  bumpLocalRefresh: () => set((s) => ({ localRefreshTick: s.localRefreshTick + 1 })),
  bumpRemoteRefresh: () => set((s) => ({ remoteRefreshTick: s.remoteRefreshTick + 1 })),
  setActiveView: (view) => set({ activeView: view }),
  openFileInEditor: (projectId, relPath) =>
    set((s) => ({
      activeView: 'editor',
      activeEditorPathByProject: { ...s.activeEditorPathByProject, [projectId]: relPath }
    })),
  updateProjectRemotePath: async (projectId, remotePath) => {
    const updated = await window.sftpApi.updateProjectRemotePath(projectId, remotePath)
    const projects = await window.sftpApi.listProjects()
    set((s) => ({
      projects,
      remoteRefreshTick: s.remoteRefreshTick + 1
    }))
    get().showToast('success', `已更新远程目标目录：${updated.remotePath}`)
  },
  refreshGitStatus: async (projectId) => {
    try {
      const update = statusRequest(get(), projectId, 'git')
      const st = await window.sftpApi.gitStatus(projectId)
      set((s) => ({
        gitStatusByProject: update(s.projects, s.gitStatusByProject, st)
      }))
      return st
    } catch {
      return null
    }
  },
  refreshSvnStatus: async (projectId) => {
    try {
      const update = statusRequest(get(), projectId, 'svn')
      const st = await window.sftpApi.svnStatus(projectId)
      set((s) => ({
        svnStatusByProject: update(s.projects, s.svnStatusByProject, st)
      }))
      return st
    } catch {
      return null
    }
  },
  setGitIgnored: async (projectId, paths, ignored) => {
    const update = statusRequest(get(), projectId, 'git')
    const status = await window.sftpApi.gitSetIgnored(projectId, paths, ignored)
    set((s) => ({ gitStatusByProject: update(s.projects, s.gitStatusByProject, status, true) }))
    return status
  },
  setSvnIgnored: async (projectId, paths, ignored) => {
    const update = statusRequest(get(), projectId, 'svn')
    const status = await window.sftpApi.svnSetIgnored(projectId, paths, ignored)
    set((s) => ({ svnStatusByProject: update(s.projects, s.svnStatusByProject, status, true) }))
    return status
  },
  setGitShieldBanner: (projectId, message) =>
    set((s) => ({
      gitShieldBannerByProject: { ...s.gitShieldBannerByProject, [projectId]: message }
    })),
  openUpdateModal: () => set({ updateModalOpen: true }),
  closeUpdateModal: () => set({ updateModalOpen: false }),
  checkForUpdates: async (manual = true) => {
    const state = await window.sftpApi.checkForUpdates(manual)
    set({ updateState: state })
  },

  init: async () => {
    const api = window.sftpApi
    const [projects, statuses, settings, updateState] = await Promise.all([
      api.listProjects(),
      api.getAllStatuses(),
      api.getSettings(),
      api.getUpdateState()
    ])

    const initialSelected = projects[0]?.id ?? null
    set({
      initialized: true,
      ...projectSelection(get(), projects, initialSelected),
      statuses,
      settings,
      updateState
    })

    if (initialSelected) {
      await get().selectProject(initialSelected)
    }

    const unsubs = [
      api.onStatusChange((status) => {
        set((s) => ({
          statuses: { ...s.statuses, [status.projectId]: status }
        }))
      }),
      api.onLog((entry) => {
        set((s) => {
          const prev = s.logsByProject[entry.projectId] ?? []
          const next = [...prev, entry].slice(-500)
          return {
            logsByProject: { ...s.logsByProject, [entry.projectId]: next }
          }
        })
      }),
      api.onQueueUpdate(({ projectId, tasks, badges }) => {
        set((s) => ({
          queueByProject: { ...s.queueByProject, [projectId]: tasks },
          badgesByProject: { ...s.badgesByProject, [projectId]: badges }
        }))
      }),
      api.onDownloadProgress((payload) => {
        set((s) => ({
          downloadProgressByProject: {
            ...s.downloadProgressByProject,
            [payload.projectId]: payload.total > 0 && payload.done >= payload.total ? null : payload
          }
        }))
      }),
      api.onLocalChanged(({ projectId }) => {
        if (get().selectedProjectId === projectId) {
          set((s) => ({ localRefreshTick: s.localRefreshTick + 1 }))
          void get().refreshGitStatus(projectId)
          void get().refreshSvnStatus(projectId)
        }
      }),
      api.onRemoteChanged(({ projectId }) => {
        if (get().selectedProjectId === projectId) {
          set((s) => ({ remoteRefreshTick: s.remoteRefreshTick + 1 }))
        }
      }),
      api.onProjectsChanged((list) => {
        set((s) => {
          const exists = list.some((p) => p.id === s.selectedProjectId)
          return projectSelection(s, list, exists ? s.selectedProjectId : (list[0]?.id ?? null))
        })
      }),
      api.onSettingsChanged((settings) => {
        set({ settings })
      }),
      api.onUpdateState((updateState) => {
        set({ updateState })
      }),
      api.onTaskError(({ projectName, relPath, error }) => {
        get().showToast('error', `上传失败（${projectName}）${relPath}：${error}`)
      })
    ]

    return () => {
      for (const fn of unsubs) fn()
    }
  },

  selectProject: async (projectId) => {
    set((s) => projectSelection(s, s.projects, projectId))
    const api = window.sftpApi
    const [logs, queue, badges] = await Promise.all([
      api.getLogs(projectId),
      api.getQueue(projectId),
      api.getFileBadges(projectId)
    ])
    set((s) => ({
      logsByProject: { ...s.logsByProject, [projectId]: logs },
      queueByProject: { ...s.queueByProject, [projectId]: queue },
      badgesByProject: { ...s.badgesByProject, [projectId]: badges }
    }))
    void get().refreshGitStatus(projectId)
    void get().refreshSvnStatus(projectId)
  },

  openNewProjectModal: () => set({ projectModalOpen: true, editingProject: null }),
  openEditProjectModal: (project) => set({ projectModalOpen: true, editingProject: project }),
  closeProjectModal: () => set({ projectModalOpen: false, editingProject: null }),
  openExportModal: () => set({ transferModal: { open: true, mode: 'export' } }),
  openImportModal: () => set({ transferModal: { open: true, mode: 'import' } }),
  closeTransferModal: () => set((s) => ({ transferModal: { ...s.transferModal, open: false } })),

  saveProject: async (input) => {
    const saved = await window.sftpApi.saveProject(input)
    const projects = await window.sftpApi.listProjects()
    set({
      ...projectSelection(get(), projects, saved.id),
      projectModalOpen: false,
      editingProject: null
    })
    await get().selectProject(saved.id)
    get().showToast('success', input.id ? `已更新项目「${saved.name}」` : `已创建项目「${saved.name}」`)
    return saved
  },

  deleteProject: async (projectId) => {
    const target = get().projects.find((p) => p.id === projectId)
    await window.sftpApi.deleteProject(projectId)
    const projects = await window.sftpApi.listProjects()
    const nextSelected =
      get().selectedProjectId === projectId ? (projects[0]?.id ?? null) : get().selectedProjectId
    set(projectSelection(get(), projects, nextSelected))
    if (nextSelected) {
      await get().selectProject(nextSelected)
    }
    get().showToast('info', `已删除项目「${target?.name ?? ''}」`)
  },

  updateSettings: async (patch) => {
    const settings = await window.sftpApi.saveSettings(patch)
    set({ settings })
  },

  connectProject: async (projectId) => {
    try {
      const status = await window.sftpApi.connectProject(projectId)
      set((s) => ({
        statuses: { ...s.statuses, [projectId]: status },
        remoteRefreshTick: s.remoteRefreshTick + 1
      }))
      get().showToast('success', '连接成功')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      get().showToast('error', `连接失败: ${msg}`)
    }
  },

  disconnectProject: async (projectId) => {
    const status = await window.sftpApi.disconnectProject(projectId)
    set((s) => ({
      statuses: { ...s.statuses, [projectId]: status }
    }))
    get().showToast('info', '已断开连接')
  },

  toggleWatch: async (projectId, enabled) => {
    try {
      const status = await window.sftpApi.toggleWatch(projectId, enabled)
      set((s) => ({ statuses: { ...s.statuses, [projectId]: status } }))
      get().showToast('info', enabled ? '已开启本地外部修改自动同步' : '已停止本地文件监听')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      get().showToast('error', `切换监听失败: ${msg}`)
    }
  },

  setPaused: async (projectId, paused) => {
    const status = await window.sftpApi.setPaused(projectId, paused)
    set((s) => ({ statuses: { ...s.statuses, [projectId]: status } }))
  },

  resolveBurst: async (projectId, decision) => {
    const status = await window.sftpApi.resolveBurst(projectId, decision)
    set((s) => ({ statuses: { ...s.statuses, [projectId]: status } }))
  },

  openDiffModal: async (projectId, relPath) => {
    set({
      diffModal: { open: true, loading: true, relPath, result: null, error: undefined }
    })
    try {
      const result = await window.sftpApi.compareFile(projectId, relPath)
      set({
        diffModal: { open: true, loading: false, relPath, result }
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      set({
        diffModal: { open: true, loading: false, relPath, result: null, error: msg }
      })
    }
  },

  closeDiffModal: () =>
    set({
      diffModal: { open: false, loading: false, relPath: '', result: null }
    }),

  openFullSyncModal: async (projectId, direction = 'upload') => {
    set({
      fullSyncModal: {
        open: true,
        direction,
        loading: true,
        items: [],
        remoteItems: [],
        error: undefined
      }
    })
    try {
      if (direction === 'download') {
        const remoteItems = await window.sftpApi.scanRemoteSyncDiff(projectId)
        set({
          fullSyncModal: {
            open: true,
            direction,
            loading: false,
            items: [],
            remoteItems
          }
        })
      } else {
        const items = await window.sftpApi.scanFullSyncDiff(projectId)
        set({
          fullSyncModal: {
            open: true,
            direction,
            loading: false,
            items,
            remoteItems: []
          }
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      set({
        fullSyncModal: {
          open: true,
          direction,
          loading: false,
          items: [],
          remoteItems: [],
          error: msg
        }
      })
    }
  },

  closeFullSyncModal: () =>
    set({
      fullSyncModal: {
        open: false,
        direction: 'upload',
        loading: false,
        items: [],
        remoteItems: []
      }
    }),

  clearLogs: async (projectId) => {
    await window.sftpApi.clearLogs(projectId)
    set((s) => ({
      logsByProject: { ...s.logsByProject, [projectId]: [] }
    }))
  },

  retryFailed: async (projectId, taskId) => {
    await window.sftpApi.retryFailed(projectId, taskId)
  },

  clearFailed: async (projectId) => {
    await window.sftpApi.clearFailed(projectId)
  }
}))
