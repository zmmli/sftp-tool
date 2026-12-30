import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  CopyMarkdownImageRequest,
  DownloadPathsResult,
  DownloadProgressPayload,
  FileDiffResult,
  FileSyncBadge,
  FileTreeNode,
  FullSyncDiffItem,
  GitBranchInfo,
  GitCommitFile,
  GitCommitSummary,
  GitDiffResult,
  GitRemoteInfo,
  GitResetMode,
  GitSafeOpResult,
  GitStashItem,
  GitStatusResult,
  GitTagInfo,
  GitUserConfig,
  ImportApplyRequest,
  ImportApplyResult,
  ImportPreviewResult,
  LocalTextFileContent,
  MarkdownFileItem,
  ProjectConfig,
  ProjectExportRequest,
  ProjectExportResult,
  ProjectInput,
  ProjectRuntimeStatus,
  QueueTaskSnapshot,
  RemoteBrowseResult,
  RemoteSyncDiffItem,
  SavedMarkdownImageResult,
  SaveMarkdownImageRequest,
  SftpConnectionConfig,
  SshTerminalState,
  SshTerminalStatus,
  SvnCredentials,
  SvnDiffResult,
  SvnLogEntry,
  SvnResolveAccept,
  SvnSafeOpResult,
  SvnStatusResult,
  SyncLogEntry,
  UpdateState
} from '../shared/types'

type Unsubscribe = () => void

function subscribe<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

export const api = {
  platform: process.platform,
  // Projects & Settings
  listProjects: (): Promise<ProjectConfig[]> => ipcRenderer.invoke('projects:list'),
  saveProject: (input: ProjectInput): Promise<ProjectConfig> =>
    ipcRenderer.invoke('projects:save', input),
  deleteProject: (projectId: string): Promise<boolean> =>
    ipcRenderer.invoke('projects:delete', projectId),
  getAllStatuses: (): Promise<Record<string, ProjectRuntimeStatus>> =>
    ipcRenderer.invoke('projects:statuses'),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:save', patch),
  exportProjects: (req: ProjectExportRequest): Promise<ProjectExportResult> =>
    ipcRenderer.invoke('projects:export', req),
  pickImportFile: (): Promise<string | null> => ipcRenderer.invoke('projects:import-pick'),
  previewImportFile: (filePath: string, passphrase?: string): Promise<ImportPreviewResult> =>
    ipcRenderer.invoke('projects:import-preview', filePath, passphrase),
  applyImport: (req: ImportApplyRequest): Promise<ImportApplyResult> =>
    ipcRenderer.invoke('projects:import-apply', req),

  // SFTP & Watch
  testConnection: (
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    remotePath: string
  ): Promise<{ ok: boolean; message: string; remoteExists?: boolean }> =>
    ipcRenderer.invoke('sftp:test', projectId, sftp, remotePath),
  browseRemoteDirs: (
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    targetPath?: string
  ): Promise<RemoteBrowseResult> => ipcRenderer.invoke('sftp:browse', projectId, sftp, targetPath),
  browseRemoteMkdir: (
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    remoteDirPath: string
  ): Promise<string> => ipcRenderer.invoke('sftp:browse-mkdir', projectId, sftp, remoteDirPath),
  closeBrowseSession: (): Promise<void> => ipcRenderer.invoke('sftp:browse-close'),
  getHostKeyFingerprint: (host: string, port: number): Promise<string | null> =>
    ipcRenderer.invoke('sftp:host-key-get', host, port),
  resetHostKey: (host: string, port: number): Promise<boolean> =>
    ipcRenderer.invoke('sftp:host-key-reset', host, port),
  updateProjectRemotePath: (projectId: string, remotePath: string): Promise<ProjectConfig> =>
    ipcRenderer.invoke('projects:update-remote-path', projectId, remotePath),
  connectProject: (projectId: string): Promise<ProjectRuntimeStatus> =>
    ipcRenderer.invoke('sftp:connect', projectId),
  disconnectProject: (projectId: string): Promise<ProjectRuntimeStatus> =>
    ipcRenderer.invoke('sftp:disconnect', projectId),
  toggleWatch: (projectId: string, enabled: boolean): Promise<ProjectRuntimeStatus> =>
    ipcRenderer.invoke('watch:toggle', projectId, enabled),
  setPaused: (projectId: string, paused: boolean): Promise<ProjectRuntimeStatus> =>
    ipcRenderer.invoke('watch:pause', projectId, paused),
  resolveBurst: (
    projectId: string,
    decision: 'continue' | 'discard'
  ): Promise<ProjectRuntimeStatus> => ipcRenderer.invoke('watch:resolve-burst', projectId, decision),

  // File Operations
  listLocalDir: (projectId: string, relDir: string): Promise<FileTreeNode[]> =>
    ipcRenderer.invoke('files:list-local', projectId, relDir),
  listRemoteDir: (projectId: string, relDir: string): Promise<FileTreeNode[]> =>
    ipcRenderer.invoke('files:list-remote', projectId, relDir),
  uploadPaths: (
    projectId: string,
    relPaths: string[],
    force = true
  ): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('files:upload', projectId, relPaths, force),
  uploadFileNow: (projectId: string, relPath: string): Promise<void> =>
    ipcRenderer.invoke('files:upload-now', projectId, relPath),
  downloadFile: (projectId: string, relPath: string): Promise<void> =>
    ipcRenderer.invoke('files:download', projectId, relPath),
  downloadPaths: (projectId: string, relPaths: string[]): Promise<DownloadPathsResult> =>
    ipcRenderer.invoke('files:download-paths', projectId, relPaths),
  createLocalFile: (
    projectId: string,
    relPath: string,
    initialContent?: string
  ): Promise<string> => ipcRenderer.invoke('files:create-local', projectId, relPath, initialContent),
  createLocalDir: (projectId: string, relDir: string): Promise<string> =>
    ipcRenderer.invoke('files:mkdir-local', projectId, relDir),
  renameLocal: (projectId: string, oldRelPath: string, newRelPath: string): Promise<string> =>
    ipcRenderer.invoke('files:rename-local', projectId, oldRelPath, newRelPath),
  deleteLocal: (projectId: string, relPath: string): Promise<void> =>
    ipcRenderer.invoke('files:delete-local', projectId, relPath),
  deleteRemote: (projectId: string, relPath: string, isDir: boolean): Promise<void> =>
    ipcRenderer.invoke('files:delete-remote', projectId, relPath, isDir),
  mkdirRemote: (projectId: string, relDir: string): Promise<void> =>
    ipcRenderer.invoke('files:mkdir-remote', projectId, relDir),
  renameRemote: (projectId: string, oldRelPath: string, newRelPath: string): Promise<void> =>
    ipcRenderer.invoke('files:rename-remote', projectId, oldRelPath, newRelPath),
  compareFile: (projectId: string, relPath: string): Promise<FileDiffResult> =>
    ipcRenderer.invoke('files:compare', projectId, relPath),
  scanFullSyncDiff: (projectId: string): Promise<FullSyncDiffItem[]> =>
    ipcRenderer.invoke('files:scan-diff', projectId),
  scanRemoteSyncDiff: (projectId: string): Promise<RemoteSyncDiffItem[]> =>
    ipcRenderer.invoke('files:scan-remote-diff', projectId),
  addIgnorePattern: (projectId: string, pattern: string): Promise<ProjectConfig> =>
    ipcRenderer.invoke('files:add-ignore', projectId, pattern),
  removeIgnorePattern: (
    projectId: string,
    pattern: string
  ): Promise<{ project: ProjectConfig; removed: boolean }> =>
    ipcRenderer.invoke('files:remove-ignore', projectId, pattern),
  openInExplorer: (projectId: string, relPath: string): Promise<void> =>
    ipcRenderer.invoke('files:open-in-explorer', projectId, relPath),

  // Markdown Editor & Image Auto-Copy
  listMarkdownFiles: (projectId: string): Promise<MarkdownFileItem[]> =>
    ipcRenderer.invoke('md:list', projectId),
  readLocalTextFile: (projectId: string, relPath: string): Promise<LocalTextFileContent> =>
    ipcRenderer.invoke('md:read', projectId, relPath),
  writeLocalTextFile: (
    projectId: string,
    relPath: string,
    content: string
  ): Promise<{ size: number; mtimeMs: number }> =>
    ipcRenderer.invoke('md:write', projectId, relPath, content),
  createMarkdownFile: (
    projectId: string,
    relPath: string,
    initialContent?: string
  ): Promise<string> => ipcRenderer.invoke('md:create', projectId, relPath, initialContent),
  saveMarkdownImage: (
    projectId: string,
    req: SaveMarkdownImageRequest
  ): Promise<SavedMarkdownImageResult> => ipcRenderer.invoke('md:save-image', projectId, req),
  copyMarkdownImage: (
    projectId: string,
    req: CopyMarkdownImageRequest
  ): Promise<SavedMarkdownImageResult> => ipcRenderer.invoke('md:copy-image', projectId, req),

  // Logs & Queue
  getLogs: (projectId: string): Promise<SyncLogEntry[]> =>
    ipcRenderer.invoke('logs:get', projectId),
  clearLogs: (projectId: string): Promise<void> => ipcRenderer.invoke('logs:clear', projectId),
  getQueue: (projectId: string): Promise<QueueTaskSnapshot[]> =>
    ipcRenderer.invoke('queue:get', projectId),
  getFileBadges: (projectId: string): Promise<Record<string, FileSyncBadge>> =>
    ipcRenderer.invoke('queue:badges', projectId),
  retryFailed: (projectId: string, taskId?: string): Promise<void> =>
    ipcRenderer.invoke('queue:retry', projectId, taskId),
  clearFailed: (projectId: string): Promise<void> =>
    ipcRenderer.invoke('queue:clear-failed', projectId),

  // Git Operations
  gitSetIgnored: (projectId: string, paths: string[], ignored: boolean): Promise<GitStatusResult> =>
    ipcRenderer.invoke('git:set-ignored', projectId, paths, ignored),
  gitStatus: (projectId: string): Promise<GitStatusResult> =>
    ipcRenderer.invoke('git:status', projectId),
  gitInit: (projectId: string): Promise<string> => ipcRenderer.invoke('git:init', projectId),
  gitStage: (projectId: string, paths?: string[]): Promise<GitStatusResult> =>
    ipcRenderer.invoke('git:stage', projectId, paths),
  gitUnstage: (projectId: string, paths?: string[]): Promise<GitStatusResult> =>
    ipcRenderer.invoke('git:unstage', projectId, paths),
  gitDiscard: (
    projectId: string,
    items: Array<{ path: string; untracked?: boolean }>
  ): Promise<GitStatusResult> => ipcRenderer.invoke('git:discard', projectId, items),
  gitCommit: (
    projectId: string,
    message: string,
    options?: { amend?: boolean; push?: boolean }
  ): Promise<{ output: string; pushed: boolean }> =>
    ipcRenderer.invoke('git:commit', projectId, message, options),
  gitFetch: (projectId: string): Promise<string> => ipcRenderer.invoke('git:fetch', projectId),
  gitPull: (projectId: string, options?: { rebase?: boolean }): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:pull', projectId, options),
  gitPush: (
    projectId: string,
    options?: { forceWithLease?: boolean; tags?: boolean }
  ): Promise<string> => ipcRenderer.invoke('git:push', projectId, options),
  gitListBranches: (projectId: string): Promise<GitBranchInfo[]> =>
    ipcRenderer.invoke('git:branches', projectId),
  gitCheckoutBranch: (projectId: string, branchName: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:checkout', projectId, branchName),
  gitCreateBranch: (projectId: string, newBranchName: string): Promise<string> =>
    ipcRenderer.invoke('git:create-branch', projectId, newBranchName),
  gitMergeBranch: (projectId: string, branchName: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:merge-branch', projectId, branchName),
  gitAbortMerge: (projectId: string): Promise<string> =>
    ipcRenderer.invoke('git:abort-merge', projectId),
  gitDeleteBranch: (projectId: string, branchName: string, force?: boolean): Promise<string> =>
    ipcRenderer.invoke('git:delete-branch', projectId, branchName, force),
  gitListStashes: (projectId: string): Promise<GitStashItem[]> =>
    ipcRenderer.invoke('git:stashes', projectId),
  gitPushStash: (
    projectId: string,
    message?: string,
    includeUntracked?: boolean
  ): Promise<string> => ipcRenderer.invoke('git:stash-push', projectId, message, includeUntracked),
  gitApplyStash: (projectId: string, ref: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:stash-apply', projectId, ref),
  gitPopStash: (projectId: string, ref: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:stash-pop', projectId, ref),
  gitDropStash: (projectId: string, ref: string): Promise<string> =>
    ipcRenderer.invoke('git:stash-drop', projectId, ref),
  gitStashFiles: (projectId: string, ref: string): Promise<GitCommitFile[]> =>
    ipcRenderer.invoke('git:stash-files', projectId, ref),
  gitRevertCommit: (projectId: string, commitHash: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:revert', projectId, commitHash),
  gitResetToCommit: (
    projectId: string,
    commitHash: string,
    mode: GitResetMode
  ): Promise<GitSafeOpResult> => ipcRenderer.invoke('git:reset', projectId, commitHash, mode),
  gitCherryPick: (projectId: string, commitHash: string): Promise<GitSafeOpResult> =>
    ipcRenderer.invoke('git:cherry-pick', projectId, commitHash),
  gitListTags: (projectId: string): Promise<GitTagInfo[]> =>
    ipcRenderer.invoke('git:tags', projectId),
  gitCreateTag: (
    projectId: string,
    tagName: string,
    commitHash?: string,
    message?: string
  ): Promise<string> => ipcRenderer.invoke('git:create-tag', projectId, tagName, commitHash, message),
  gitDeleteTag: (projectId: string, tagName: string): Promise<string> =>
    ipcRenderer.invoke('git:delete-tag', projectId, tagName),
  gitPushTag: (projectId: string, tagName?: string): Promise<string> =>
    ipcRenderer.invoke('git:push-tag', projectId, tagName),
  gitListRemotes: (projectId: string): Promise<GitRemoteInfo[]> =>
    ipcRenderer.invoke('git:remotes', projectId),
  gitAddRemote: (projectId: string, name: string, url: string): Promise<string> =>
    ipcRenderer.invoke('git:add-remote', projectId, name, url),
  gitSetRemoteUrl: (projectId: string, name: string, url: string): Promise<string> =>
    ipcRenderer.invoke('git:set-remote-url', projectId, name, url),
  gitRemoveRemote: (projectId: string, name: string): Promise<string> =>
    ipcRenderer.invoke('git:remove-remote', projectId, name),
  gitGetUserConfig: (projectId: string): Promise<GitUserConfig> =>
    ipcRenderer.invoke('git:user-config-get', projectId),
  gitSetUserConfig: (
    projectId: string,
    name: string,
    email: string,
    scope?: 'local' | 'global'
  ): Promise<GitUserConfig> =>
    ipcRenderer.invoke('git:user-config-set', projectId, name, email, scope),
  gitAddToGitignore: (projectId: string, pattern: string): Promise<string> =>
    ipcRenderer.invoke('git:add-gitignore', projectId, pattern),
  gitLog: (
    projectId: string,
    limit?: number,
    options?: { skip?: number; search?: string }
  ): Promise<GitCommitSummary[]> => ipcRenderer.invoke('git:log', projectId, limit, options),
  gitCommitFiles: (projectId: string, commitHash: string): Promise<GitCommitFile[]> =>
    ipcRenderer.invoke('git:commit-files', projectId, commitHash),
  gitCommitFileDiff: (
    projectId: string,
    commitHash: string,
    relPath: string,
    oldPath?: string
  ): Promise<GitDiffResult> =>
    ipcRenderer.invoke('git:commit-diff', projectId, commitHash, relPath, oldPath),
  gitFileDiff: (projectId: string, relPath: string, staged: boolean): Promise<GitDiffResult> =>
    ipcRenderer.invoke('git:diff', projectId, relPath, staged),
  gitUploadChangesToSftp: (projectId: string): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('git:upload-changes', projectId),
  gitUploadSelectedToSftp: (
    projectId: string,
    relPaths: string[]
  ): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('git:upload-selected', projectId, relPaths),
  gitUploadCommitToSftp: (projectId: string, commitHash: string): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('git:upload-commit', projectId, commitHash),

  // SVN Operations
  svnStatus: (projectId: string): Promise<SvnStatusResult> =>
    ipcRenderer.invoke('svn:status', projectId),
  svnSetIgnored: (projectId: string, paths: string[], ignored: boolean): Promise<SvnStatusResult> =>
    ipcRenderer.invoke('svn:set-ignored', projectId, paths, ignored),
  svnCheckout: (
    projectId: string,
    repoUrl: string,
    credentials?: SvnCredentials
  ): Promise<SvnSafeOpResult> => ipcRenderer.invoke('svn:checkout', projectId, repoUrl, credentials),
  svnUpdate: (projectId: string, credentials?: SvnCredentials): Promise<SvnSafeOpResult> =>
    ipcRenderer.invoke('svn:update', projectId, credentials),
  svnAdd: (projectId: string, paths: string[]): Promise<SvnStatusResult> =>
    ipcRenderer.invoke('svn:add', projectId, paths),
  svnRevert: (
    projectId: string,
    items: Array<{ path: string; unversioned?: boolean }>
  ): Promise<SvnStatusResult> => ipcRenderer.invoke('svn:revert', projectId, items),
  svnCommit: (
    projectId: string,
    message: string,
    paths?: string[],
    credentials?: SvnCredentials
  ): Promise<{ output: string }> =>
    ipcRenderer.invoke('svn:commit', projectId, message, paths, credentials),
  svnCleanup: (projectId: string): Promise<string> => ipcRenderer.invoke('svn:cleanup', projectId),
  svnResolve: (
    projectId: string,
    relPath: string,
    accept: SvnResolveAccept
  ): Promise<SvnStatusResult> => ipcRenderer.invoke('svn:resolve', projectId, relPath, accept),
  svnLog: (
    projectId: string,
    limit?: number,
    credentials?: SvnCredentials
  ): Promise<SvnLogEntry[]> => ipcRenderer.invoke('svn:log', projectId, limit, credentials),
  svnFileDiff: (projectId: string, relPath: string): Promise<SvnDiffResult> =>
    ipcRenderer.invoke('svn:diff', projectId, relPath),
  svnRevisionFileDiff: (
    projectId: string,
    revision: string,
    repoPath: string,
    displayPath?: string,
    copyFromPath?: string,
    copyFromRev?: string
  ): Promise<SvnDiffResult> =>
    ipcRenderer.invoke(
      'svn:revision-diff',
      projectId,
      revision,
      repoPath,
      displayPath,
      copyFromPath,
      copyFromRev
    ),
  svnUploadChangesToSftp: (projectId: string): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('svn:upload-changes', projectId),
  svnUploadPathToSftp: (projectId: string, relPath: string): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('svn:upload-path', projectId, relPath),
  svnUploadRevisionToSftp: (
    projectId: string,
    revision: string,
    relPaths: string[]
  ): Promise<{ queuedCount: number }> =>
    ipcRenderer.invoke('svn:upload-revision', projectId, revision, relPaths),

  // Built-in SSH Terminal
  sshStatus: (projectId: string): Promise<SshTerminalStatus> =>
    ipcRenderer.invoke('ssh:status', projectId),
  sshConnect: (projectId: string, cols?: number, rows?: number): Promise<SshTerminalStatus> =>
    ipcRenderer.invoke('ssh:connect', projectId, cols, rows),
  sshWrite: (projectId: string, data: string): Promise<void> =>
    ipcRenderer.invoke('ssh:write', projectId, data),
  sshResize: (projectId: string, cols: number, rows: number): Promise<void> =>
    ipcRenderer.invoke('ssh:resize', projectId, cols, rows),
  sshClearHistory: (projectId: string): Promise<void> =>
    ipcRenderer.invoke('ssh:clear-history', projectId),
  sshDisconnect: (projectId: string): Promise<void> =>
    ipcRenderer.invoke('ssh:disconnect', projectId),
  onSshData: (cb: (payload: { projectId: string; data: string }) => void): Unsubscribe =>
    subscribe('event:ssh-data', cb),
  onSshState: (
    cb: (payload: { projectId: string; state: SshTerminalState; error?: string }) => void
  ): Unsubscribe => subscribe('event:ssh-state', cb),

  // Auto-Updater (GitHub Releases)
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('updater:state'),
  checkForUpdates: (manual = true): Promise<UpdateState> =>
    ipcRenderer.invoke('updater:check', manual),
  downloadUpdate: (): Promise<UpdateState> => ipcRenderer.invoke('updater:download'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('updater:install'),
  openReleasePage: (): Promise<void> => ipcRenderer.invoke('updater:open-release'),
  onUpdateState: (cb: (state: UpdateState) => void): Unsubscribe =>
    subscribe('event:update-state', cb),

  // Window Controls (frameless custom titlebar)
  windowMinimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('window:toggle-maximize'),
  windowClose: (): Promise<void> => ipcRenderer.invoke('window:close'),
  windowIsMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
  windowIsFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:is-fullscreen'),
  onWindowMaximized: (cb: (maximized: boolean) => void): Unsubscribe =>
    subscribe('event:window-maximized', cb),
  onWindowFullscreen: (cb: (fullscreen: boolean) => void): Unsubscribe =>
    subscribe('event:window-fullscreen', cb),

  // Dialogs
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-folder'),
  pickKeyFile: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-key-file'),
  pickImageFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pick-image-files'),

  // Real-time event subscriptions
  onStatusChange: (cb: (status: ProjectRuntimeStatus) => void): Unsubscribe =>
    subscribe('event:status-change', cb),
  onLog: (cb: (entry: SyncLogEntry) => void): Unsubscribe => subscribe('event:log', cb),
  onQueueUpdate: (
    cb: (payload: {
      projectId: string
      tasks: QueueTaskSnapshot[]
      badges: Record<string, FileSyncBadge>
    }) => void
  ): Unsubscribe => subscribe('event:queue-update', cb),
  onDownloadProgress: (cb: (payload: DownloadProgressPayload) => void): Unsubscribe =>
    subscribe('event:download-progress', cb),
  onLocalChanged: (cb: (payload: { projectId: string }) => void): Unsubscribe =>
    subscribe('event:local-changed', cb),
  onRemoteChanged: (cb: (payload: { projectId: string; relPath: string }) => void): Unsubscribe =>
    subscribe('event:remote-changed', cb),
  onProjectsChanged: (cb: (projects: ProjectConfig[]) => void): Unsubscribe =>
    subscribe('event:projects-changed', cb),
  onSettingsChanged: (cb: (settings: AppSettings) => void): Unsubscribe =>
    subscribe('event:settings-changed', cb),
  onTaskError: (
    cb: (payload: {
      projectId: string
      projectName: string
      relPath: string
      error: string
      attempts?: number
    }) => void
  ): Unsubscribe => subscribe('event:task-error', cb)
}

export type ElectronApi = typeof api

contextBridge.exposeInMainWorld('sftpApi', api)
