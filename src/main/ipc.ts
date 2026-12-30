import fs from 'fs'
import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import type {
  AppSettings,
  CopyMarkdownImageRequest,
  GitResetMode,
  ImportApplyRequest,
  ProjectExportRequest,
  ProjectInput,
  SaveMarkdownImageRequest,
  SftpConnectionConfig,
  SvnCredentials,
  SvnResolveAccept
} from '../shared/types'
import { resolveLocalPath } from './services/pathUtils'
import type { SyncOrchestrator } from './services/syncOrchestrator'
import type { UpdaterService } from './services/updaterService'

export function registerIpcHandlers(
  orchestrator: SyncOrchestrator,
  updater: UpdaterService,
  getWindow: () => BrowserWindow | null
): void {
  const sendToRenderer = (channel: string, payload: unknown): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }

  // Forward orchestrator real-time events to renderer
  orchestrator.on('status-change', (status) => sendToRenderer('event:status-change', status))
  orchestrator.on('log', (entry) => sendToRenderer('event:log', entry))
  orchestrator.on('queue-update', (payload) => sendToRenderer('event:queue-update', payload))
  orchestrator.on('download-progress', (payload) =>
    sendToRenderer('event:download-progress', payload)
  )
  orchestrator.on('local-changed', (payload) => sendToRenderer('event:local-changed', payload))
  orchestrator.on('remote-changed', (payload) => sendToRenderer('event:remote-changed', payload))
  orchestrator.on('projects-changed', (list) => sendToRenderer('event:projects-changed', list))
  orchestrator.on('settings-changed', (settings) =>
    sendToRenderer('event:settings-changed', settings)
  )
  orchestrator.on('task-error', (payload) => sendToRenderer('event:task-error', payload))
  orchestrator.on('ssh-data', (payload) => sendToRenderer('event:ssh-data', payload))
  orchestrator.on('ssh-state', (payload) => sendToRenderer('event:ssh-state', payload))
  updater.on('state-change', (state) => sendToRenderer('event:update-state', state))

  // Projects & Settings
  ipcMain.handle('projects:list', () => orchestrator.listProjects())
  ipcMain.handle('projects:save', (_e, input: ProjectInput) => orchestrator.saveProject(input))
  ipcMain.handle('projects:delete', (_e, projectId: string) =>
    orchestrator.deleteProject(projectId)
  )
  ipcMain.handle('projects:statuses', () => orchestrator.getAllRuntimeStatuses())
  ipcMain.handle('settings:get', () => orchestrator.getSettings())
  ipcMain.handle('settings:save', (_e, patch: Partial<AppSettings>) =>
    orchestrator.saveSettings(patch)
  )
  ipcMain.handle('projects:export', async (_e, req: ProjectExportRequest) => {
    const { json, exportedProjectCount, includedSettings } = orchestrator.exportProjectsBundle(
      req,
      app.getVersion()
    )
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
    const prefix = req.mode === 'encrypted' ? 'sftp-autosync-backup' : 'sftp-autosync-config'
    const win = getWindow()
    const opts: Electron.SaveDialogOptions = {
      title: req.mode === 'encrypted' ? '保存加密项目备份文件' : '保存脱敏项目配置文件',
      defaultPath: `${prefix}-${stamp}.sftpsync.json`,
      filters: [
        { name: 'SFTP Auto-Sync 配置文件', extensions: ['sftpsync.json', 'json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) {
      return {
        canceled: true,
        exportedProjectCount: 0,
        includedSettings: false,
        mode: req.mode
      }
    }
    fs.writeFileSync(res.filePath, json, 'utf8')
    return {
      canceled: false,
      filePath: res.filePath,
      exportedProjectCount,
      includedSettings,
      mode: req.mode
    }
  })
  ipcMain.handle('projects:import-pick', async () => {
    const win = getWindow()
    const opts: Electron.OpenDialogOptions = {
      title: '选择要导入的 SFTP Auto-Sync 配置文件',
      properties: ['openFile'],
      filters: [
        { name: 'SFTP Auto-Sync 配置文件', extensions: ['json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle('projects:import-preview', (_e, filePath: string, passphrase?: string) =>
    orchestrator.previewImportBundleFile(filePath, passphrase)
  )
  ipcMain.handle('projects:import-apply', (_e, req: ImportApplyRequest) =>
    orchestrator.applyImportBundleFile(req)
  )

  // SFTP connection & watching
  ipcMain.handle(
    'sftp:test',
    (_e, projectId: string | undefined, sftp: SftpConnectionConfig, remotePath: string) =>
      orchestrator.testConnection(projectId, sftp, remotePath)
  )
  ipcMain.handle(
    'sftp:browse',
    (_e, projectId: string | undefined, sftp: SftpConnectionConfig, targetPath?: string) =>
      orchestrator.browseRemoteDirs(projectId, sftp, targetPath)
  )
  ipcMain.handle(
    'sftp:browse-mkdir',
    (_e, projectId: string | undefined, sftp: SftpConnectionConfig, remoteDirPath: string) =>
      orchestrator.browseRemoteMkdir(projectId, sftp, remoteDirPath)
  )
  ipcMain.handle('sftp:browse-close', () => orchestrator.closeBrowseSession())
  ipcMain.handle('sftp:host-key-get', (_e, host: string, port: number) =>
    orchestrator.getHostKeyFingerprint(host, port)
  )
  ipcMain.handle('sftp:host-key-reset', (_e, host: string, port: number) =>
    orchestrator.resetHostKey(host, port)
  )
  ipcMain.handle('projects:update-remote-path', (_e, projectId: string, remotePath: string) =>
    orchestrator.updateProjectRemotePath(projectId, remotePath)
  )
  ipcMain.handle('sftp:connect', (_e, projectId: string) => orchestrator.connectProject(projectId))
  ipcMain.handle('sftp:disconnect', (_e, projectId: string) =>
    orchestrator.disconnectProject(projectId)
  )
  ipcMain.handle('watch:toggle', (_e, projectId: string, enabled: boolean) =>
    orchestrator.setWatchEnabled(projectId, enabled)
  )
  ipcMain.handle('watch:pause', (_e, projectId: string, paused: boolean) =>
    orchestrator.setPaused(projectId, paused)
  )
  ipcMain.handle('watch:resolve-burst', (_e, projectId: string, decision: 'continue' | 'discard') =>
    orchestrator.resolveBurst(projectId, decision)
  )

  // File trees & actions
  ipcMain.handle('files:list-local', (_e, projectId: string, relDir: string) =>
    orchestrator.listLocalDir(projectId, relDir)
  )
  ipcMain.handle('files:list-remote', (_e, projectId: string, relDir: string) =>
    orchestrator.listRemoteDir(projectId, relDir)
  )
  ipcMain.handle('files:upload', (_e, projectId: string, relPaths: string[], force?: boolean) =>
    orchestrator.uploadPaths(projectId, relPaths, force ?? true)
  )
  ipcMain.handle('files:upload-now', (_e, projectId: string, relPath: string) =>
    orchestrator.uploadFileImmediate(projectId, relPath)
  )
  ipcMain.handle('files:download', (_e, projectId: string, relPath: string) =>
    orchestrator.downloadFile(projectId, relPath)
  )
  ipcMain.handle('files:download-paths', (_e, projectId: string, relPaths: string[]) =>
    orchestrator.downloadPaths(projectId, relPaths)
  )
  ipcMain.handle(
    'files:create-local',
    (_e, projectId: string, relPath: string, initialContent?: string) =>
      orchestrator.createLocalFile(projectId, relPath, initialContent)
  )
  ipcMain.handle('files:mkdir-local', (_e, projectId: string, relDir: string) =>
    orchestrator.createLocalDir(projectId, relDir)
  )
  ipcMain.handle(
    'files:rename-local',
    (_e, projectId: string, oldRelPath: string, newRelPath: string) =>
      orchestrator.renameLocal(projectId, oldRelPath, newRelPath)
  )
  ipcMain.handle('files:delete-local', (_e, projectId: string, relPath: string) =>
    orchestrator.deleteLocal(projectId, relPath)
  )
  ipcMain.handle('files:delete-remote', (_e, projectId: string, relPath: string, isDir: boolean) =>
    orchestrator.deleteRemote(projectId, relPath, isDir)
  )
  ipcMain.handle('files:mkdir-remote', (_e, projectId: string, relDir: string) =>
    orchestrator.mkdirRemote(projectId, relDir)
  )
  ipcMain.handle(
    'files:rename-remote',
    (_e, projectId: string, oldRelPath: string, newRelPath: string) =>
      orchestrator.renameRemote(projectId, oldRelPath, newRelPath)
  )
  ipcMain.handle('files:compare', (_e, projectId: string, relPath: string) =>
    orchestrator.compareFile(projectId, relPath)
  )
  ipcMain.handle('files:scan-diff', (_e, projectId: string) =>
    orchestrator.scanFullSyncDiff(projectId)
  )
  ipcMain.handle('files:scan-remote-diff', (_e, projectId: string) =>
    orchestrator.scanRemoteSyncDiff(projectId)
  )
  ipcMain.handle('files:add-ignore', (_e, projectId: string, pattern: string) =>
    orchestrator.addIgnorePattern(projectId, pattern)
  )
  ipcMain.handle('files:remove-ignore', (_e, projectId: string, pattern: string) =>
    orchestrator.removeIgnorePattern(projectId, pattern)
  )
  ipcMain.handle('files:open-in-explorer', (_e, projectId: string, relPath: string) => {
    const project = orchestrator.listProjects().find((p) => p.id === projectId)
    if (!project) return
    const target = relPath ? resolveLocalPath(project.localPath, relPath) : project.localPath
    shell.showItemInFolder(target)
  })

  // Markdown editor & local file read/write/image paste
  ipcMain.handle('md:list', (_e, projectId: string) => orchestrator.listMarkdownFiles(projectId))
  ipcMain.handle('md:read', (_e, projectId: string, relPath: string) =>
    orchestrator.readLocalTextFile(projectId, relPath)
  )
  ipcMain.handle('md:write', (_e, projectId: string, relPath: string, content: string) =>
    orchestrator.writeLocalTextFile(projectId, relPath, content)
  )
  ipcMain.handle(
    'md:create',
    (_e, projectId: string, relPath: string, initialContent?: string) =>
      orchestrator.createMarkdownFile(projectId, relPath, initialContent)
  )
  ipcMain.handle('md:save-image', (_e, projectId: string, req: SaveMarkdownImageRequest) =>
    orchestrator.saveMarkdownImage(projectId, req)
  )
  ipcMain.handle('md:copy-image', (_e, projectId: string, req: CopyMarkdownImageRequest) =>
    orchestrator.copyMarkdownImage(projectId, req)
  )

  // Queue & Logs
  ipcMain.handle('logs:get', (_e, projectId: string) => orchestrator.getLogs(projectId))
  ipcMain.handle('logs:clear', (_e, projectId: string) => orchestrator.clearLogs(projectId))
  ipcMain.handle('queue:get', (_e, projectId: string) => orchestrator.getQueue(projectId))
  ipcMain.handle('queue:badges', (_e, projectId: string) => orchestrator.getFileBadges(projectId))
  ipcMain.handle('queue:retry', (_e, projectId: string, taskId?: string) =>
    orchestrator.retryFailed(projectId, taskId)
  )
  ipcMain.handle('queue:clear-failed', (_e, projectId: string) =>
    orchestrator.clearFailed(projectId)
  )

  // Git Operations
  ipcMain.handle('git:set-ignored', (_e, projectId: string, paths: string[], ignored: boolean) =>
    orchestrator.gitSetIgnored(projectId, paths, ignored)
  )
  ipcMain.handle('git:status', (_e, projectId: string) => orchestrator.gitStatus(projectId))
  ipcMain.handle('git:init', (_e, projectId: string) => orchestrator.gitInit(projectId))
  ipcMain.handle('git:stage', (_e, projectId: string, paths?: string[]) =>
    orchestrator.gitStage(projectId, paths)
  )
  ipcMain.handle('git:unstage', (_e, projectId: string, paths?: string[]) =>
    orchestrator.gitUnstage(projectId, paths)
  )
  ipcMain.handle(
    'git:discard',
    (_e, projectId: string, items: Array<{ path: string; untracked?: boolean }>) =>
      orchestrator.gitDiscard(projectId, items)
  )
  ipcMain.handle(
    'git:commit',
    (_e, projectId: string, message: string, options?: { amend?: boolean; push?: boolean }) =>
      orchestrator.gitCommit(projectId, message, options)
  )
  ipcMain.handle('git:fetch', (_e, projectId: string) => orchestrator.gitFetch(projectId))
  ipcMain.handle('git:pull', (_e, projectId: string, options?: { rebase?: boolean }) =>
    orchestrator.gitPull(projectId, options)
  )
  ipcMain.handle(
    'git:push',
    (_e, projectId: string, options?: { forceWithLease?: boolean; tags?: boolean }) =>
      orchestrator.gitPush(projectId, options)
  )
  ipcMain.handle('git:branches', (_e, projectId: string) => orchestrator.gitListBranches(projectId))
  ipcMain.handle('git:checkout', (_e, projectId: string, branchName: string) =>
    orchestrator.gitCheckoutBranch(projectId, branchName)
  )
  ipcMain.handle('git:create-branch', (_e, projectId: string, newBranchName: string) =>
    orchestrator.gitCreateBranch(projectId, newBranchName)
  )
  ipcMain.handle('git:merge-branch', (_e, projectId: string, branchName: string) =>
    orchestrator.gitMergeBranch(projectId, branchName)
  )
  ipcMain.handle('git:abort-merge', (_e, projectId: string) => orchestrator.gitAbortMerge(projectId))
  ipcMain.handle('git:delete-branch', (_e, projectId: string, branchName: string, force?: boolean) =>
    orchestrator.gitDeleteBranch(projectId, branchName, force)
  )
  ipcMain.handle('git:stashes', (_e, projectId: string) => orchestrator.gitListStashes(projectId))
  ipcMain.handle(
    'git:stash-push',
    (_e, projectId: string, message?: string, includeUntracked?: boolean) =>
      orchestrator.gitPushStash(projectId, message, includeUntracked)
  )
  ipcMain.handle('git:stash-apply', (_e, projectId: string, ref: string) =>
    orchestrator.gitApplyStash(projectId, ref)
  )
  ipcMain.handle('git:stash-pop', (_e, projectId: string, ref: string) =>
    orchestrator.gitPopStash(projectId, ref)
  )
  ipcMain.handle('git:stash-drop', (_e, projectId: string, ref: string) =>
    orchestrator.gitDropStash(projectId, ref)
  )
  ipcMain.handle('git:stash-files', (_e, projectId: string, ref: string) =>
    orchestrator.gitStashFiles(projectId, ref)
  )
  ipcMain.handle('git:revert', (_e, projectId: string, commitHash: string) =>
    orchestrator.gitRevertCommit(projectId, commitHash)
  )
  ipcMain.handle('git:reset', (_e, projectId: string, commitHash: string, mode: GitResetMode) =>
    orchestrator.gitResetToCommit(projectId, commitHash, mode)
  )
  ipcMain.handle('git:cherry-pick', (_e, projectId: string, commitHash: string) =>
    orchestrator.gitCherryPick(projectId, commitHash)
  )
  ipcMain.handle('git:tags', (_e, projectId: string) => orchestrator.gitListTags(projectId))
  ipcMain.handle(
    'git:create-tag',
    (_e, projectId: string, tagName: string, commitHash?: string, message?: string) =>
      orchestrator.gitCreateTag(projectId, tagName, commitHash, message)
  )
  ipcMain.handle('git:delete-tag', (_e, projectId: string, tagName: string) =>
    orchestrator.gitDeleteTag(projectId, tagName)
  )
  ipcMain.handle('git:push-tag', (_e, projectId: string, tagName?: string) =>
    orchestrator.gitPushTag(projectId, tagName)
  )
  ipcMain.handle('git:remotes', (_e, projectId: string) => orchestrator.gitListRemotes(projectId))
  ipcMain.handle('git:add-remote', (_e, projectId: string, name: string, url: string) =>
    orchestrator.gitAddRemote(projectId, name, url)
  )
  ipcMain.handle('git:set-remote-url', (_e, projectId: string, name: string, url: string) =>
    orchestrator.gitSetRemoteUrl(projectId, name, url)
  )
  ipcMain.handle('git:remove-remote', (_e, projectId: string, name: string) =>
    orchestrator.gitRemoveRemote(projectId, name)
  )
  ipcMain.handle('git:user-config-get', (_e, projectId: string) =>
    orchestrator.gitGetUserConfig(projectId)
  )
  ipcMain.handle(
    'git:user-config-set',
    (_e, projectId: string, name: string, email: string, scope?: 'local' | 'global') =>
      orchestrator.gitSetUserConfig(projectId, name, email, scope)
  )
  ipcMain.handle('git:add-gitignore', (_e, projectId: string, pattern: string) =>
    orchestrator.gitAddToGitignore(projectId, pattern)
  )
  ipcMain.handle(
    'git:log',
    (_e, projectId: string, limit?: number, options?: { skip?: number; search?: string }) =>
      orchestrator.gitLog(projectId, limit, options)
  )
  ipcMain.handle('git:commit-files', (_e, projectId: string, commitHash: string) =>
    orchestrator.gitCommitFiles(projectId, commitHash)
  )
  ipcMain.handle(
    'git:commit-diff',
    (_e, projectId: string, commitHash: string, relPath: string, oldPath?: string) =>
      orchestrator.gitCommitFileDiff(projectId, commitHash, relPath, oldPath)
  )
  ipcMain.handle('git:diff', (_e, projectId: string, relPath: string, staged: boolean) =>
    orchestrator.gitFileDiff(projectId, relPath, staged)
  )
  ipcMain.handle('git:upload-changes', (_e, projectId: string) =>
    orchestrator.gitUploadChangesToSftp(projectId)
  )
  ipcMain.handle('git:upload-selected', (_e, projectId: string, relPaths: string[]) =>
    orchestrator.gitUploadSelectedToSftp(projectId, relPaths)
  )
  ipcMain.handle('git:upload-commit', (_e, projectId: string, commitHash: string) =>
    orchestrator.gitUploadCommitToSftp(projectId, commitHash)
  )

  // SVN Operations
  ipcMain.handle('svn:status', (_e, projectId: string) => orchestrator.svnStatus(projectId))
  ipcMain.handle(
    'svn:set-ignored',
    (_e, projectId: string, paths: string[], ignored: boolean) =>
      orchestrator.svnSetIgnored(projectId, paths, ignored)
  )
  ipcMain.handle(
    'svn:checkout',
    (_e, projectId: string, repoUrl: string, credentials?: SvnCredentials) =>
      orchestrator.svnCheckout(projectId, repoUrl, credentials)
  )
  ipcMain.handle('svn:update', (_e, projectId: string, credentials?: SvnCredentials) =>
    orchestrator.svnUpdate(projectId, credentials)
  )
  ipcMain.handle('svn:add', (_e, projectId: string, paths: string[]) =>
    orchestrator.svnAdd(projectId, paths)
  )
  ipcMain.handle(
    'svn:revert',
    (_e, projectId: string, items: Array<{ path: string; unversioned?: boolean }>) =>
      orchestrator.svnRevert(projectId, items)
  )
  ipcMain.handle(
    'svn:commit',
    (_e, projectId: string, message: string, paths?: string[], credentials?: SvnCredentials) =>
      orchestrator.svnCommit(projectId, message, paths, credentials)
  )
  ipcMain.handle('svn:cleanup', (_e, projectId: string) => orchestrator.svnCleanup(projectId))
  ipcMain.handle(
    'svn:resolve',
    (_e, projectId: string, relPath: string, accept: SvnResolveAccept) =>
      orchestrator.svnResolve(projectId, relPath, accept)
  )
  ipcMain.handle(
    'svn:log',
    (_e, projectId: string, limit?: number, credentials?: SvnCredentials) =>
      orchestrator.svnLog(projectId, limit, credentials)
  )
  ipcMain.handle('svn:diff', (_e, projectId: string, relPath: string) =>
    orchestrator.svnFileDiff(projectId, relPath)
  )
  ipcMain.handle(
    'svn:revision-diff',
    (
      _e,
      projectId: string,
      revision: string,
      repoPath: string,
      displayPath?: string,
      copyFromPath?: string,
      copyFromRev?: string
    ) =>
      orchestrator.svnRevisionFileDiff(
        projectId,
        revision,
        repoPath,
        displayPath,
        copyFromPath,
        copyFromRev
      )
  )
  ipcMain.handle('svn:upload-changes', (_e, projectId: string) =>
    orchestrator.svnUploadChangesToSftp(projectId)
  )
  ipcMain.handle('svn:upload-path', (_e, projectId: string, relPath: string) =>
    orchestrator.svnUploadPathToSftp(projectId, relPath)
  )
  ipcMain.handle(
    'svn:upload-revision',
    (_e, projectId: string, revision: string, relPaths: string[]) =>
      orchestrator.svnUploadRevisionToSftp(projectId, revision, relPaths)
  )

  // Built-in SSH Terminal
  ipcMain.handle('ssh:status', (_e, projectId: string) => orchestrator.getSshStatus(projectId))
  ipcMain.handle('ssh:connect', (_e, projectId: string, cols?: number, rows?: number) =>
    orchestrator.connectSshTerminal(projectId, cols, rows)
  )
  ipcMain.handle('ssh:write', (_e, projectId: string, data: string) =>
    orchestrator.writeSshTerminal(projectId, data)
  )
  ipcMain.handle('ssh:resize', (_e, projectId: string, cols: number, rows: number) =>
    orchestrator.resizeSshTerminal(projectId, cols, rows)
  )
  ipcMain.handle('ssh:clear-history', (_e, projectId: string) =>
    orchestrator.clearSshTerminalHistory(projectId)
  )
  ipcMain.handle('ssh:disconnect', (_e, projectId: string) =>
    orchestrator.disconnectSshTerminal(projectId)
  )

  // App Auto-Updater (GitHub Releases)
  ipcMain.handle('updater:state', () => updater.getState())
  ipcMain.handle('updater:check', (_e, manual?: boolean) =>
    updater.checkForUpdates(manual ?? true)
  )
  ipcMain.handle('updater:download', () => updater.downloadUpdate())
  ipcMain.handle('updater:install', () => updater.installUpdate())
  ipcMain.handle('updater:open-release', () => updater.openReleasePage())

  // Native Window Controls (for custom frameless Apple-style title bar)
  ipcMain.handle('window:minimize', () => {
    getWindow()?.minimize()
  })
  ipcMain.handle('window:toggle-maximize', () => {
    const win = getWindow()
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })
  ipcMain.handle('window:close', () => {
    getWindow()?.close()
  })
  ipcMain.handle('window:is-maximized', () => {
    return getWindow()?.isMaximized() ?? false
  })
  ipcMain.handle('window:is-fullscreen', () => {
    return getWindow()?.isFullScreen() ?? false
  })

  // Native Dialogs
  ipcMain.handle('dialog:pick-folder', async () => {
    const win = getWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
      title: '选择本地项目根目录'
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle('dialog:pick-key-file', async () => {
    const win = getWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      title: '选择 SSH 私钥文件'
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle('dialog:pick-image-files', async () => {
    const win = getWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      title: '选择要插入的图片文件（将自动复制到项目目录）',
      filters: [
        {
          name: '图片文件',
          extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']
        }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? [] : res.filePaths
  })
}
