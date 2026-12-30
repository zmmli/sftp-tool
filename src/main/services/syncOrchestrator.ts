import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import { isRemoteSyncProtocol, protocolLabel, sameLogin } from '../../shared/types'
import type {
  AppSettings,
  CopyMarkdownImageRequest,
  DownloadPathsResult,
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
  ProjectInput,
  ProjectRuntimeStatus,
  QueueTaskSnapshot,
  RemoteBrowseResult,
  RemoteSyncDiffItem,
  SavedMarkdownImageResult,
  SaveMarkdownImageRequest,
  SftpConnectionConfig,
  SshTerminalStatus,
  SvnCredentials,
  SvnDiffResult,
  SvnLogEntry,
  SvnResolveAccept,
  SvnSafeOpResult,
  SvnStatusResult,
  SyncLogEntry
} from '../../shared/types'
import { compareLocalAndRemoteFile } from './diffService'
import { GitService } from './gitService'
import { HostKeyStore } from './hostKeyStore'
import { IgnoreEngine } from './ignoreEngine'
import {
  collectLocalFilesRecursive,
  copyMarkdownImage,
  createLocalDir,
  createLocalFile,
  createMarkdownFile,
  deleteLocalPath,
  listLocalDir,
  listMarkdownFiles,
  readLocalTextFile,
  renameLocalPath,
  saveMarkdownImage,
  writeLocalTextFile
} from './localFiles'
import { assertRealPathInsideRoot, resolveLocalPath, toPosixRelPath } from './pathUtils'
import type { ProjectStore } from './projectStore'
import {
  applyImportBundle,
  buildExportBundleJson,
  previewImportBundle
} from './projectTransfer'
import { SftpManager } from './sftpManager'
import { SshTerminalService } from './sshTerminalService'
import { SvnIgnore } from './svnIgnore'
import { GitIgnore, pathKey } from './vcsIgnore'
import { SvnService } from './svnService'
import { UploadQueue } from './uploadQueue'
import { WatchEngine } from './watchEngine'

interface ProjectRuntime {
  ignoreEngine: IgnoreEngine
  queue: UploadQueue
  watcher: WatchEngine
  logs: SyncLogEntry[]
}

const MAX_LOGS_PER_PROJECT = 500

export class SyncOrchestrator extends EventEmitter {
  private store: ProjectStore
  private sftp: SftpManager
  private git: GitService
  private svn: SvnService
  private ssh: SshTerminalService
  private hostKeys: HostKeyStore
  private runtimes = new Map<string, ProjectRuntime>()
  private gitignoreWatches = new Map<string, () => void>()

  constructor(
    store: ProjectStore,
    sftp?: SftpManager,
    git?: GitService,
    ssh?: SshTerminalService,
    hostKeys?: HostKeyStore,
    svn?: SvnService
  ) {
    super()
    this.store = store
    this.hostKeys = hostKeys ?? new HostKeyStore()
    this.sftp = sftp ?? new SftpManager(this.hostKeys)
    this.git = git ?? new GitService()
    this.svn = svn ?? new SvnService()
    this.ssh = ssh ?? new SshTerminalService(this.hostKeys)

    this.ssh.on('data', (payload) => this.emit('ssh-data', payload))
    this.ssh.on('state', (payload) => this.emit('ssh-state', payload))

    this.sftp.on('connection-change', ({ projectId, state, error }) => {
      this.emitStatus(projectId)
      const config = this.store.getProjectPublic(projectId)?.sftp
      const label = config ? protocolLabel(config) : '服务器'
      if (state === 'reconnecting' && error) {
        this.pushLog(projectId, {
          direction: 'system',
          level: 'warn',
          message: error
        })
      } else if (state === 'connected') {
        this.pushLog(projectId, {
          direction: 'system',
          level: 'success',
          message: `${label} 已连接`
        })
      } else if (state === 'error' && error) {
        this.pushLog(projectId, {
          direction: 'system',
          level: 'error',
          message: `${label} 连接错误: ${error}`,
          error
        })
      }
    })

    this.sftp.on('reconnected', ({ projectId }) => {
      const rt = this.runtimes.get(projectId)
      if (rt) {
        rt.queue.onReconnected()
      }
    })

    this.sftp.on('reconnect-exhausted', ({ projectId, error }) => {
      const proj = this.store.getProjectPublic(projectId)
      this.emit('notify-error', {
        title: `${proj ? protocolLabel(proj.sftp) : '服务器'} 重连失败 - ${proj?.name ?? projectId}`,
        body: error
      })
    })
  }

  private ensureRuntime(project: ProjectConfig): ProjectRuntime {
    let rt = this.runtimes.get(project.id)
    if (rt) {
      rt.ignoreEngine.updateConfig(
        project.localPath,
        project.sync.useGitignore,
        project.sync.ignorePatterns
      )
      rt.queue.updateProject(project)
      rt.watcher.updateProject(project)
      return rt
    }

    const ignoreEngine = new IgnoreEngine(
      project.localPath,
      project.sync.useGitignore,
      project.sync.ignorePatterns
    )
    const queue = new UploadQueue(project, this.sftp)
    const watcher = new WatchEngine(project, ignoreEngine, queue)
    rt = { ignoreEngine, queue, watcher, logs: [] }

    queue.on('log', (entry: SyncLogEntry) => this.recordLog(entry))
    queue.on('update', (payload) => {
      this.emit('queue-update', payload)
      this.emitStatus(project.id)
    })
    queue.on('remote-changed', (payload) => this.emit('remote-changed', payload))
    queue.on('task-error', (payload: { projectId: string; projectName: string; relPath: string; error: string; attempts?: number }) => {
      this.emit('task-error', payload)
      if (this.store.getSettings().notifyOnError) {
        this.emit('notify-error', {
          title: `同步失败 - ${payload.projectName}`,
          body: `${payload.relPath}: ${payload.error}`
        })
      }
    })

    watcher.on('log', (entry: SyncLogEntry) => this.recordLog(entry))
    watcher.on('watch-change', () => this.emitStatus(project.id))
    watcher.on('local-changed', (payload) => this.emit('local-changed', payload))

    this.runtimes.set(project.id, rt)
    return rt
  }

  private recordLog(entry: SyncLogEntry): void {
    const rt = this.runtimes.get(entry.projectId)
    if (rt) {
      rt.logs.push(entry)
      if (rt.logs.length > MAX_LOGS_PER_PROJECT) {
        rt.logs.splice(0, rt.logs.length - MAX_LOGS_PER_PROJECT)
      }
    }
    this.emit('log', entry)
  }

  private pushLog(
    projectId: string,
    partial: Omit<SyncLogEntry, 'id' | 'projectId' | 'timestamp'>
  ): void {
    this.recordLog({
      id: crypto.randomUUID(),
      projectId,
      timestamp: new Date().toISOString(),
      ...partial
    })
  }

  private requirePublicProject(projectId: string): ProjectConfig {
    const project = this.store.getProjectPublic(projectId)
    if (!project) throw new Error(`项目不存在: ${projectId}`)
    return project
  }

  private requireProjectWithSecret(projectId: string): ProjectConfig {
    const project = this.store.getProjectWithSecret(projectId)
    if (!project) {
      throw new Error(`项目不存在: ${projectId}`)
    }
    return project
  }

  public listProjects(): ProjectConfig[] {
    return this.store.listProjects()
  }

  public saveProject(input: ProjectInput): ProjectConfig {
    const previous = input.id ? this.store.getProjectPublic(input.id) : undefined
    const saved = this.store.saveProject(input)
    if (previous && previous.localPath !== saved.localPath) this.releaseUnusedWatches()
    const smbTargetChanged =
      saved.sftp.protocol === 'smb' && previous && previous.remotePath !== saved.remotePath
    if (previous && (!sameLogin(previous.sftp, saved.sftp) || smbTargetChanged)) {
      // Detach the old transport synchronously so no queued work can cross targets.
      this.ssh.disconnect(saved.id)
      this.ssh.clearHistory(saved.id)
      void this.sftp.disconnect(saved.id)
      const rt = this.runtimes.get(saved.id)
      if (rt) {
        this.runtimes.delete(saved.id)
        rt.queue.cancelAll()
        void rt.watcher.stop().catch((err) => this.emit('notify-error', {
          title: '停止原项目监听失败',
          body: String(err)
        }))
      }
    }
    const withSecret = this.store.getProjectWithSecret(saved.id)
    if (withSecret && this.runtimes.has(saved.id)) {
      this.ensureRuntime(withSecret)
    }
    this.emit('projects-changed', this.store.listProjects())
    this.emitStatus(saved.id)
    return saved
  }

  public async deleteProject(projectId: string): Promise<boolean> {
    this.ssh.disconnect(projectId)
    await this.disconnectProject(projectId)
    this.runtimes.delete(projectId)
    const deleted = this.store.deleteProject(projectId)
    this.releaseUnusedWatches()
    this.emit('projects-changed', this.store.listProjects())
    return deleted
  }

  public async connectStartupProjects(): Promise<void> {
    const projects = this.store
      .listProjects()
      .filter((p) => isRemoteSyncProtocol(p.sftp.protocol) && p.sync.autoConnectOnStartup)
    if (projects.length === 0) return

    await Promise.allSettled(
      projects.map(async (proj) => {
        try {
          await this.connectProject(proj.id, { startWatch: proj.sync.autoWatch })
          this.pushLog(proj.id, {
            direction: 'system',
            level: 'info',
            message: proj.sync.autoWatch
              ? '启动时已自动连接并开启同步监听'
              : '启动时已自动连接'
          })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          this.pushLog(proj.id, {
            direction: 'system',
            level: 'error',
            message: `启动自动连接失败: ${msg}`,
            error: msg
          })
        }
      })
    )
  }

  public getSettings(): AppSettings {
    return this.store.getSettings()
  }

  public saveSettings(patch: Partial<AppSettings>): AppSettings {
    const settings = this.store.saveSettings(patch)
    this.emit('settings-changed', settings)
    return settings
  }

  public exportProjectsBundle(
    req: ProjectExportRequest,
    appVersion: string
  ): { json: string; exportedProjectCount: number; includedSettings: boolean } {
    return buildExportBundleJson(this.store, req, appVersion)
  }

  private readBundleFileSafe(filePath: string): string {
    const MAX_BUNDLE_BYTES = 5 * 1024 * 1024
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) {
      throw new Error('所选路径不是有效文件')
    }
    if (stat.size > MAX_BUNDLE_BYTES) {
      throw new Error('配置文件体积超过 5 MB，不是有效的项目配置文件')
    }
    return fs.readFileSync(filePath, 'utf8')
  }

  public previewImportBundleFile(filePath: string, passphrase?: string): ImportPreviewResult {
    try {
      const rawJson = this.readBundleFileSafe(filePath)
      return previewImportBundle(this.store, filePath, rawJson, passphrase)
    } catch (err) {
      return {
        filePath,
        requiresPassphrase: false,
        error: err instanceof Error ? err.message : String(err),
        projects: [],
        hasSettings: false
      }
    }
  }

  public applyImportBundleFile(req: ImportApplyRequest): ImportApplyResult {
    const rawJson = this.readBundleFileSafe(req.filePath)
    return applyImportBundle(
      this.store,
      rawJson,
      req,
      (input) => this.saveProject(input),
      (patch) => this.saveSettings(patch)
    )
  }

  private resolveEffectiveSftpConfig(
    projectId: string | undefined,
    sftp: SftpConnectionConfig
  ): SftpConnectionConfig {
    const effectiveSftp: SftpConnectionConfig = { ...sftp }
    // Reuse stored encrypted secret if editing an existing project without retyping password
    if (!effectiveSftp.secret && effectiveSftp.hasSecret !== false && projectId) {
      const existing = this.store.getProjectWithSecret(projectId)
      if (existing?.sftp.secret && sameLogin(existing.sftp, effectiveSftp)) {
        effectiveSftp.secret = existing.sftp.secret
      }
    }
    return effectiveSftp
  }

  public async testConnection(
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    remotePath: string
  ): Promise<{ ok: boolean; message: string; remoteExists?: boolean }> {
    const effectiveSftp = this.resolveEffectiveSftpConfig(projectId, sftp)
    return this.sftp.testConnection(effectiveSftp, remotePath)
  }

  public async browseRemoteDirs(
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    targetPath?: string
  ): Promise<RemoteBrowseResult> {
    const effectiveSftp = this.resolveEffectiveSftpConfig(projectId, sftp)
    return this.sftp.browseRemoteDirs(effectiveSftp, targetPath)
  }

  public async browseRemoteMkdir(
    projectId: string | undefined,
    sftp: SftpConnectionConfig,
    remoteDirPath: string
  ): Promise<string> {
    const effectiveSftp = this.resolveEffectiveSftpConfig(projectId, sftp)
    return this.sftp.browseMkdir(effectiveSftp, remoteDirPath)
  }

  public async closeBrowseSession(): Promise<void> {
    await this.sftp.closeBrowseSession()
  }

  public getHostKeyFingerprint(host: string, port: number): string | null {
    return this.hostKeys.getFingerprint(host, port)
  }

  public resetHostKey(host: string, port: number): boolean {
    return this.hostKeys.resetHost(host, port)
  }

  public updateProjectRemotePath(projectId: string, remotePath: string): ProjectConfig {
    return this.saveProject({ ...this.requirePublicProject(projectId), remotePath })
  }

  public getRuntimeStatus(projectId: string): ProjectRuntimeStatus {
    const conn = this.sftp.getState(projectId)
    const rt = this.runtimes.get(projectId)
    const q = rt?.queue.getStatus() ?? {
      paused: false,
      burstPaused: false,
      burstPendingCount: 0,
      pendingCount: 0,
      activeCount: 0,
      failedCount: 0,
      lastSyncAt: undefined
    }
    return {
      projectId,
      connectionState: conn.state,
      connectionError: conn.error,
      watching: rt?.watcher.isWatching() ?? false,
      ...q
    }
  }

  public getAllRuntimeStatuses(): Record<string, ProjectRuntimeStatus> {
    const result: Record<string, ProjectRuntimeStatus> = {}
    for (const proj of this.store.listProjects()) {
      result[proj.id] = this.getRuntimeStatus(proj.id)
    }
    return result
  }

  private emitStatus(projectId: string): void {
    const status = this.getRuntimeStatus(projectId)
    this.emit('status-change', status)
    this.emit('tray-refresh')
  }

  public async connectProject(
    projectId: string,
    options?: { startWatch?: boolean }
  ): Promise<ProjectRuntimeStatus> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目无需连接同步服务器')
    }
    const rt = this.ensureRuntime(project)
    await this.sftp.connect(project)
    if (options?.startWatch && !rt.watcher.isWatching()) {
      await rt.watcher.start()
    }
    rt.queue.drain()
    const status = this.getRuntimeStatus(projectId)
    this.emitStatus(projectId)
    return status
  }

  public async disconnectProject(projectId: string): Promise<ProjectRuntimeStatus> {
    const rt = this.runtimes.get(projectId)
    if (rt) {
      rt.queue.dispose()
      await rt.watcher.stop()
    }
    await this.sftp.disconnect(projectId)
    const status = this.getRuntimeStatus(projectId)
    this.emitStatus(projectId)
    return status
  }

  public async setWatchEnabled(projectId: string, enabled: boolean): Promise<ProjectRuntimeStatus> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目无需开启同步监听')
    }
    const rt = this.ensureRuntime(project)
    if (enabled) {
      if (this.sftp.getState(projectId).state !== 'connected') {
        await this.sftp.connect(project)
      }
      await rt.watcher.start()
    } else {
      await rt.watcher.stop()
    }
    const status = this.getRuntimeStatus(projectId)
    this.emitStatus(projectId)
    return status
  }

  public setPaused(projectId: string, paused: boolean): ProjectRuntimeStatus {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    rt.queue.setPaused(paused)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: paused ? '已暂停自动上传队列' : '已恢复自动上传队列'
    })
    const status = this.getRuntimeStatus(projectId)
    this.emitStatus(projectId)
    return status
  }

  public setAllPaused(paused: boolean): void {
    for (const proj of this.store.listProjects()) {
      if (this.runtimes.has(proj.id)) {
        this.setPaused(proj.id, paused)
      }
    }
  }

  public resolveBurst(projectId: string, decision: 'continue' | 'discard'): ProjectRuntimeStatus {
    const rt = this.runtimes.get(projectId)
    if (rt) {
      rt.queue.resolveBurst(decision)
    }
    return this.getRuntimeStatus(projectId)
  }

  public async listLocalDir(projectId: string, relDir = ''): Promise<FileTreeNode[]> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    return listLocalDir(project.localPath, relDir, rt.ignoreEngine, rt.queue.getFileBadges())
  }

  public async listRemoteDir(projectId: string, relDir = ''): Promise<FileTreeNode[]> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    return this.sftp.listRemoteDir(project, relDir, rt.ignoreEngine)
  }

  // ==================== Markdown Editor & Local Text/Image Operations ====================

  public async listMarkdownFiles(projectId: string): Promise<MarkdownFileItem[]> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    return listMarkdownFiles(project.localPath, rt.ignoreEngine)
  }

  public async readLocalTextFile(
    projectId: string,
    relPath: string
  ): Promise<LocalTextFileContent> {
    const project = this.requireProjectWithSecret(projectId)
    return readLocalTextFile(project.localPath, relPath)
  }

  public async writeLocalTextFile(
    projectId: string,
    relPath: string,
    content: string
  ): Promise<{ size: number; mtimeMs: number }> {
    const project = this.requireProjectWithSecret(projectId)
    const res = await writeLocalTextFile(project.localPath, relPath, content)
    this.emit('local-changed', { projectId })
    return res
  }

  public async createLocalFile(
    projectId: string,
    relPath: string,
    initialContent?: string
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const createdRel = await createLocalFile(project.localPath, relPath, initialContent)
    this.emit('local-changed', { projectId })
    return createdRel
  }

  public async createLocalDir(projectId: string, relDir: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const createdRel = await createLocalDir(project.localPath, relDir)
    this.emit('local-changed', { projectId })
    return createdRel
  }

  public async renameLocal(
    projectId: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const renamed = await renameLocalPath(project.localPath, oldRelPath, newRelPath)
    this.emit('local-changed', { projectId })
    return renamed
  }

  public async deleteLocal(projectId: string, relPath: string): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    await deleteLocalPath(project.localPath, relPath)
    this.emit('local-changed', { projectId })
  }

  // ==================== Built-in SSH Terminal ====================

  public getSshStatus(projectId: string): SshTerminalStatus {
    return this.ssh.getStatus(projectId)
  }

  public async connectSshTerminal(
    projectId: string,
    cols?: number,
    rows?: number
  ): Promise<SshTerminalStatus> {
    const project = this.requireProjectWithSecret(projectId)
    return this.ssh.connect(project, cols, rows)
  }

  public writeSshTerminal(projectId: string, data: string): void {
    this.ssh.write(projectId, data)
  }

  public resizeSshTerminal(projectId: string, cols: number, rows: number): void {
    this.ssh.resize(projectId, cols, rows)
  }

  public clearSshTerminalHistory(projectId: string): void {
    this.ssh.clearHistory(projectId)
  }

  public disconnectSshTerminal(projectId: string): void {
    this.ssh.disconnect(projectId)
  }

  public async createMarkdownFile(
    projectId: string,
    relPath: string,
    initialContent?: string
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const createdRel = await createMarkdownFile(project.localPath, relPath, initialContent)
    this.emit('local-changed', { projectId })
    return createdRel
  }

  public async saveMarkdownImage(
    projectId: string,
    req: SaveMarkdownImageRequest
  ): Promise<SavedMarkdownImageResult> {
    const project = this.requireProjectWithSecret(projectId)
    const settings = this.store.getSettings()
    const res = await saveMarkdownImage(project.localPath, {
      ...req,
      imageDirMode: req.imageDirMode ?? settings.markdownImageDirMode,
      customImageDir: req.customImageDir ?? settings.markdownCustomImageDir,
      imageNamePattern: req.imageNamePattern ?? settings.markdownImageNamePattern
    })
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      relPath: res.savedRelPath,
      size: res.size,
      message: `Markdown 图片已自动保存到项目目录`
    })
    this.emit('local-changed', { projectId })
    return res
  }

  public async copyMarkdownImage(
    projectId: string,
    req: CopyMarkdownImageRequest
  ): Promise<SavedMarkdownImageResult> {
    const project = this.requireProjectWithSecret(projectId)
    const settings = this.store.getSettings()
    const res = await copyMarkdownImage(project.localPath, {
      ...req,
      imageDirMode: req.imageDirMode ?? settings.markdownImageDirMode,
      customImageDir: req.customImageDir ?? settings.markdownCustomImageDir,
      imageNamePattern: req.imageNamePattern ?? settings.markdownImageNamePattern
    })
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      relPath: res.savedRelPath,
      size: res.size,
      message: `Markdown 图片已复制到项目目录`
    })
    this.emit('local-changed', { projectId })
    return res
  }

  public async uploadPaths(
    projectId: string,
    relPaths: string[],
    force = true
  ): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    if (this.sftp.getState(projectId).state !== 'connected') {
      await this.sftp.connect(project)
    }

    const filesToUpload = new Set<string>()
    for (const rel of relPaths) {
      const collected = await collectLocalFilesRecursive(project.localPath, rel, rt.ignoreEngine)
      for (const f of collected) {
        filesToUpload.add(f)
      }
    }

    for (const f of filesToUpload) {
      rt.queue.enqueue(f, 'upload', { force, bypassBurstCheck: true })
    }

    return { queuedCount: filesToUpload.size }
  }

  public async uploadFileImmediate(projectId: string, relPath: string): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    if (this.sftp.getState(projectId).state !== 'connected') {
      await this.sftp.connect(project)
    }
    const localFullPath = resolveLocalPath(project.localPath, relPath)
    const res = await this.sftp.uploadFile(project, localFullPath, relPath)
    rt.queue.invalidateHash(relPath)
    this.pushLog(projectId, {
      direction: 'upload',
      level: 'success',
      relPath,
      size: res.size,
      durationMs: res.durationMs,
      message: `上传成功 -> ${res.remoteFullPath}`
    })
    this.emit('remote-changed', { projectId, relPath })
  }

  public async downloadFile(projectId: string, relPath: string): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    rt.watcher.suppressPath(relPath, 3000)
    const res = await this.sftp.downloadFile(project, relPath)
    rt.queue.invalidateHash(relPath)
    this.pushLog(projectId, {
      direction: 'download',
      level: 'success',
      relPath,
      size: res.size,
      durationMs: res.durationMs,
      message: `已从远程拉取到本地`
    })
    this.emit('local-changed', { projectId })
  }

  public async downloadPaths(
    projectId: string,
    relPaths: string[]
  ): Promise<DownloadPathsResult> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    if (this.sftp.getState(projectId).state !== 'connected') {
      await this.sftp.connect(project)
    }

    const targets = new Set<string>()
    let skippedCount = 0
    for (const rel of relPaths) {
      const collected = await this.sftp.collectRemoteFilesRecursive(project, rel, rt.ignoreEngine)
      skippedCount += collected.skippedCount
      for (const f of collected.files) {
        targets.add(f)
      }
    }

    let downloadedCount = 0
    let failedCount = 0
    let done = 0
    const errors: string[] = []
    const files = Array.from(targets)
    const total = files.length

    this.emit('download-progress', { projectId, done: 0, total })

    const concurrency =
      project.sftp.protocol === 'ftp'
        ? 1
        : Math.min(10, Math.max(1, project.sync.concurrency || 3))

    let nextIndex = 0
    const runWorker = async (): Promise<void> => {
      while (nextIndex < total) {
        const relPath = files[nextIndex++]
        try {
          rt.watcher.suppressPath(relPath, 3000)
          const res = await this.sftp.downloadFile(project, relPath)
          rt.queue.invalidateHash(relPath)
          downloadedCount += 1
          this.pushLog(projectId, {
            direction: 'download',
            level: 'success',
            relPath,
            size: res.size,
            durationMs: res.durationMs,
            message: `已从远程下载到本地`
          })
        } catch (err) {
          failedCount += 1
          const msg = err instanceof Error ? err.message : String(err)
          errors.push(`${relPath}: ${msg}`)
          this.pushLog(projectId, {
            direction: 'download',
            level: 'error',
            relPath,
            message: `从远程下载失败`,
            error: msg
          })
        } finally {
          done += 1
          this.emit('download-progress', { projectId, done, total, currentRelPath: relPath })
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () =>
      runWorker()
    )
    await Promise.all(workers)

    this.pushLog(projectId, {
      direction: 'system',
      level: failedCount > 0 ? 'warn' : 'info',
      message: `批量下载完成：成功 ${downloadedCount} 个${skippedCount > 0 ? `，已跳过忽略项 ${skippedCount} 个` : ''}${failedCount > 0 ? `，失败 ${failedCount} 个` : ''}`
    })

    if (downloadedCount > 0) {
      this.emit('local-changed', { projectId })
    }

    return { downloadedCount, skippedCount, failedCount, errors }
  }

  public async deleteRemote(
    projectId: string,
    relPath: string,
    isDirectory: boolean
  ): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    await this.sftp.deleteRemotePath(project, relPath, isDirectory)
    rt.queue.invalidateHash(relPath)
    rt.queue.clearBadge(relPath)
    this.pushLog(projectId, {
      direction: 'delete',
      level: 'warn',
      relPath,
      message: `已手动删除远程${isDirectory ? '目录' : '文件'}`
    })
    this.emit('remote-changed', { projectId, relPath })
  }

  public async mkdirRemote(projectId: string, relDir: string): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    await this.sftp.mkdirRemote(project, relDir)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      relPath: relDir,
      message: `已新建远程目录`
    })
    this.emit('remote-changed', { projectId, relPath: relDir })
  }

  public async renameRemote(
    projectId: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<void> {
    const project = this.requireProjectWithSecret(projectId)
    await this.sftp.renameRemote(project, oldRelPath, newRelPath)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      relPath: newRelPath,
      message: `已将远程 ${oldRelPath} 重命名为 ${newRelPath}`
    })
    this.emit('remote-changed', { projectId, relPath: newRelPath })
  }

  public async compareFile(projectId: string, relPath: string): Promise<FileDiffResult> {
    const project = this.requireProjectWithSecret(projectId)
    return compareLocalAndRemoteFile(project, relPath, this.sftp)
  }

  public async scanFullSyncDiff(projectId: string): Promise<FullSyncDiffItem[]> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    return this.sftp.scanFullSyncDiff(project, rt.ignoreEngine)
  }

  public async scanRemoteSyncDiff(projectId: string): Promise<RemoteSyncDiffItem[]> {
    const project = this.requireProjectWithSecret(projectId)
    const rt = this.ensureRuntime(project)
    return this.sftp.scanRemoteSyncDiff(project, rt.ignoreEngine)
  }

  public addIgnorePattern(projectId: string, pattern: string): ProjectConfig {
    const project = this.requirePublicProject(projectId)
    const trimmed = pattern.trim()
    const patterns = [...project.sync.ignorePatterns]
    if (trimmed && !patterns.includes(trimmed)) {
      patterns.push(trimmed)
    }
    return this.saveProject({
      ...project,
      sync: {
        ...project.sync,
        ignorePatterns: patterns
      }
    })
  }

  public removeIgnorePattern(projectId: string, pattern: string): { project: ProjectConfig; removed: boolean } {
    const project = this.requirePublicProject(projectId)
    const norm = pattern.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    const normNoSlash = norm.replace(/\/+$/, '')
    const nextPatterns = project.sync.ignorePatterns.filter((p) => {
      const cleaned = p.trim().replace(/\\/g, '/').replace(/^\/+/, '')
      const cleanedNoSlash = cleaned.replace(/\/+$/, '')
      return cleaned !== norm && cleanedNoSlash !== normNoSlash
    })
    const removed = nextPatterns.length !== project.sync.ignorePatterns.length
    if (!removed) {
      return { project, removed: false }
    }
    const saved = this.saveProject({
      ...project,
      sync: {
        ...project.sync,
        ignorePatterns: nextPatterns
      }
    })
    return { project: saved, removed: true }
  }

  public getLogs(projectId: string): SyncLogEntry[] {
    return [...(this.runtimes.get(projectId)?.logs ?? [])]
  }

  public clearLogs(projectId: string): void {
    const rt = this.runtimes.get(projectId)
    if (rt) {
      rt.logs = []
    }
  }

  public getQueue(projectId: string): QueueTaskSnapshot[] {
    return this.runtimes.get(projectId)?.queue.getTasksSnapshot() ?? []
  }

  public getFileBadges(projectId: string): Record<string, FileSyncBadge> {
    return this.runtimes.get(projectId)?.queue.getFileBadges() ?? {}
  }

  public retryFailed(projectId: string, taskId?: string): void {
    this.runtimes.get(projectId)?.queue.retryFailed(taskId)
  }

  public clearFailed(projectId: string): void {
    this.runtimes.get(projectId)?.queue.clearFailed()
  }

  // ==================== Git Operations ====================

  private autoPauseSftpBeforeGitOp(projectId: string, opName: string): boolean {
    const rt = this.runtimes.get(projectId)
    if (!rt) return false
    const status = this.getRuntimeStatus(projectId)
    if (status.watching && !status.paused) {
      rt.queue.setPaused(true)
      this.pushLog(projectId, {
        direction: 'system',
        level: 'warn',
        message: `执行 ${opName} 前已自动暂停上传（防切分支/拉取误刷服务器）`
      })
      this.emitStatus(projectId)
      return true
    }
    return false
  }

  private gitIgnoreFor(project: ProjectConfig): GitIgnore {
    if (this.requirePublicProject(project.id).localPath !== project.localPath) {
      throw new Error('项目目录已更改，请刷新 Git 变更')
    }
    return new GitIgnore(this.store.getIgnoredPaths(project.id, 'git'))
  }

  public async gitStatus(projectId: string): Promise<GitStatusResult> {
    const project = this.requirePublicProject(projectId)
    this.watchGitignore(project.localPath)
    const status = await this.git.getStatus(project.localPath)
    return this.gitIgnoreFor(project).filter(status)
  }

  public async gitSetIgnored(projectId: string, paths: string[], ignored: boolean): Promise<GitStatusResult> {
    if (!Array.isArray(paths) || !paths.length || typeof ignored !== 'boolean') {
      throw new Error('请选择 Git 路径')
    }
    const project = this.requirePublicProject(projectId)
    const status = await this.git.getStatus(project.localPath)
    const next = new Map(this.gitIgnoreFor(project).paths.map((p) => [pathKey(p), p]))
    const entries = new Set<string>()
    for (const { path } of [...status.staged, ...status.unstaged]) {
      entries.add(path)
      for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) entries.add(path.slice(0, i))
    }
    for (const path of paths) {
      if (!ignored) {
        next.delete(pathKey(path))
        continue
      }
      if (!entries.has(path) || !path || path === '.' || path.startsWith('/') ||
          path.split('/').includes('..') || status.conflicted.some((c) => c.path === path)) {
        throw new Error('仅可忽略当前无冲突的文件或子目录，请刷新 Git 变更')
      }
      resolveLocalPath(project.localPath, path)
      next.set(pathKey(path), path)
    }
    const rules = new GitIgnore([...next.values()])
    this.store.setIgnoredPaths(projectId, 'git', rules.paths)
    return rules.filter(status)
  }

  public async gitInit(projectId: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const msg = await this.git.initRepo(project.localPath)
    this.pushLog(projectId, { direction: 'system', level: 'success', message: `Git: ${msg}` })
    return msg
  }

  public async gitStage(projectId: string, paths?: string[]): Promise<GitStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    const status = await this.git.getStatus(project.localPath)
    const rules = this.gitIgnoreFor(project)
    const candidates = [...status.unstaged, ...status.conflicted]
    const byPath = new Map(candidates.map((item) => [item.path, item]))
    if (paths?.length) {
      for (const path of paths) {
        const item = byPath.get(path)
        if (!item || rules.matchesChange(item) || rules.contains(path)) {
          throw new Error('所选路径已被忽略或状态已变化，请刷新 Git 变更')
        }
      }
    }
    const targets = paths?.length ? paths : candidates
      .filter((item) => !rules.matchesChange(item) && !rules.contains(item.path))
      .map((item) => item.path)
    await this.git.stageExact(project.localPath, targets)
    return this.gitStatus(projectId)
  }

  public async gitUnstage(projectId: string, paths?: string[]): Promise<GitStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    if (paths?.length) {
      // Both sides of a staged rename must leave the index together.
      const status = await this.git.getStatus(project.localPath)
      const targets = new Set(paths)
      for (const item of status.staged) {
        if (item.indexStatus === 'R' && item.origPath && targets.has(item.path)) targets.add(item.origPath)
      }
      if (this.requirePublicProject(projectId).localPath !== project.localPath) {
        throw new Error('项目目录已更改，请刷新 Git 变更')
      }
      paths = [...targets]
    }
    await this.git.unstage(project.localPath, paths)
    return this.gitStatus(projectId)
  }

  public async gitDiscard(
    projectId: string,
    items: Array<{ path: string; untracked?: boolean }>
  ): Promise<GitStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    await this.git.discard(project.localPath, items)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'warn',
      message: `Git: 已放弃 ${items.length} 个文件的本地修改`
    })
    this.emit('local-changed', { projectId })
    return this.gitStatus(projectId)
  }

  public async gitCommit(
    projectId: string,
    message: string,
    options?: { amend?: boolean; push?: boolean }
  ): Promise<{ output: string; pushed: boolean }> {
    const project = this.requireProjectWithSecret(projectId)
    // Check the real index even when a different Git client staged an ignored path.
    const rawStatus = await this.git.getStatus(project.localPath)
    const status = this.gitIgnoreFor(project).filter(rawStatus)
    if (!status.isRepo) throw new Error('无法确认 Git 暂存区状态，请刷新后重试')
    if (status.conflicted.length) throw new Error('请先解决 Git 冲突')
    if (status.ignoredStaged?.length) {
      throw new Error('暂存区包含已忽略的路径，请先取消暂存或取消忽略：' + status.ignoredStaged.join('、'))
    }
    const commitOut = await this.git.commit(project.localPath, message, { amend: options?.amend })
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `Git 提交成功: ${message.trim().split(/\r?\n/)[0]}`
    })

    let pushed = false
    let output = commitOut
    if (options?.push) {
      const pushOut = await this.git.push(project.localPath)
      pushed = true
      output = `${commitOut}\n${pushOut}`.trim()
      this.pushLog(projectId, {
        direction: 'system',
        level: 'success',
        message: 'Git 已推送到远程仓库'
      })
    }
    return { output, pushed }
  }

  public async gitFetch(projectId: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.fetch(project.localPath)
    this.pushLog(projectId, { direction: 'system', level: 'info', message: 'Git Fetch 完成' })
    return out
  }

  public async gitPush(
    projectId: string,
    options?: { forceWithLease?: boolean; tags?: boolean }
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.push(project.localPath, options)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: options?.tags
        ? 'Git 标签已推送到远程仓库'
        : options?.forceWithLease
          ? 'Git Push (--force-with-lease) 推送成功'
          : 'Git Push 推送成功'
    })
    return out
  }

  public async gitPull(
    projectId: string,
    options?: { rebase?: boolean }
  ): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const opName = options?.rebase ? 'Git Pull --rebase' : 'Git Pull'
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, opName)
    const output = await this.git.pull(project.localPath, options)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `${opName} 完成`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `${opName} 完成（自动上传已暂停，可一键恢复监听或同步差异）`
        : `${opName} 完成`
    }
  }

  public async gitListBranches(projectId: string): Promise<GitBranchInfo[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.listBranches(project.localPath)
  }

  public async gitCheckoutBranch(projectId: string, branchName: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `切换分支 ${branchName}`)
    const output = await this.git.checkoutBranch(project.localPath, branchName)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `Git 已切换到分支 ${branchName}`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `已切换到分支 ${branchName}（自动上传已暂停以防误刷）`
        : `已切换到分支 ${branchName}`
    }
  }

  public async gitCreateBranch(projectId: string, newBranchName: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.createBranch(project.localPath, newBranchName)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `Git 已创建并切换到新分支 ${newBranchName}`
    })
    return out
  }

  public async gitMergeBranch(projectId: string, branchName: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `合并分支 ${branchName}`)
    const output = await this.git.mergeBranch(project.localPath, branchName)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `Git 已将分支 ${branchName} 合并到当前分支`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `已合并分支 ${branchName}（自动上传已暂停以防误刷）`
        : `已合并分支 ${branchName}`
    }
  }

  public async gitAbortMerge(projectId: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.abortMerge(project.localPath)
    this.pushLog(projectId, { direction: 'system', level: 'warn', message: 'Git 已中止当前合并' })
    this.emit('local-changed', { projectId })
    return out
  }

  public async gitDeleteBranch(
    projectId: string,
    branchName: string,
    force = false
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.deleteBranch(project.localPath, branchName, force)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'warn',
      message: `Git 已删除分支 ${branchName}`
    })
    return out
  }

  public async gitListStashes(projectId: string): Promise<GitStashItem[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.listStashes(project.localPath)
  }

  public async gitPushStash(
    projectId: string,
    message?: string,
    includeUntracked = true
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.pushStash(project.localPath, message, includeUntracked)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `Git 已储藏工作区改动${message ? `: ${message}` : ''}`
    })
    this.emit('local-changed', { projectId })
    return out
  }

  public async gitApplyStash(projectId: string, ref: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `应用储藏 ${ref}`)
    const output = await this.git.applyStash(project.localPath, ref)
    this.pushLog(projectId, { direction: 'system', level: 'success', message: `Git 已应用储藏 ${ref}` })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused ? `已应用储藏 ${ref}（自动上传已暂停）` : `已应用储藏 ${ref}`
    }
  }

  public async gitPopStash(projectId: string, ref: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `弹出储藏 ${ref}`)
    const output = await this.git.popStash(project.localPath, ref)
    this.pushLog(projectId, { direction: 'system', level: 'success', message: `Git 已弹出储藏 ${ref}` })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused ? `已弹出储藏 ${ref}（自动上传已暂停）` : `已弹出储藏 ${ref}`
    }
  }

  public async gitDropStash(projectId: string, ref: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.dropStash(project.localPath, ref)
    this.pushLog(projectId, { direction: 'system', level: 'warn', message: `Git 已删除储藏 ${ref}` })
    return out
  }

  public async gitStashFiles(projectId: string, ref: string): Promise<GitCommitFile[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getStashFiles(project.localPath, ref)
  }

  public async gitRevertCommit(projectId: string, commitHash: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `撤销提交 ${commitHash.slice(0, 7)}`)
    const output = await this.git.revertCommit(project.localPath, commitHash)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `Git 已撤销提交 ${commitHash.slice(0, 7)}`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `已撤销提交 ${commitHash.slice(0, 7)}（自动上传已暂停）`
        : `已撤销提交 ${commitHash.slice(0, 7)}`
    }
  }

  public async gitResetToCommit(
    projectId: string,
    commitHash: string,
    mode: GitResetMode
  ): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(
      projectId,
      `Reset (${mode}) 到 ${commitHash.slice(0, 7)}`
    )
    const output = await this.git.resetToCommit(project.localPath, commitHash, mode)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'warn',
      message: `Git 已回退 (${mode}) 到 ${commitHash.slice(0, 7)}`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `已回退 (${mode}) 到 ${commitHash.slice(0, 7)}（自动上传已暂停以防误刷）`
        : `已回退 (${mode}) 到 ${commitHash.slice(0, 7)}`
    }
  }

  public async gitCherryPick(projectId: string, commitHash: string): Promise<GitSafeOpResult> {
    const project = this.requireProjectWithSecret(projectId)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, `Cherry-pick ${commitHash.slice(0, 7)}`)
    const output = await this.git.cherryPick(project.localPath, commitHash)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `Git Cherry-pick ${commitHash.slice(0, 7)} 成功`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? `已应用提交 ${commitHash.slice(0, 7)}（自动上传已暂停）`
        : `已应用提交 ${commitHash.slice(0, 7)}`
    }
  }

  public async gitListTags(projectId: string): Promise<GitTagInfo[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.listTags(project.localPath)
  }

  public async gitCreateTag(
    projectId: string,
    tagName: string,
    commitHash?: string,
    message?: string
  ): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.createTag(project.localPath, tagName, commitHash, message)
    this.pushLog(projectId, { direction: 'system', level: 'success', message: `Git 已创建标签 ${tagName}` })
    return out
  }

  public async gitDeleteTag(projectId: string, tagName: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.deleteTag(project.localPath, tagName)
    this.pushLog(projectId, { direction: 'system', level: 'warn', message: `Git 已删除标签 ${tagName}` })
    return out
  }

  public async gitPushTag(projectId: string, tagName?: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.pushTag(project.localPath, tagName)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: tagName ? `Git 已推送标签 ${tagName}` : 'Git 已推送全部标签'
    })
    return out
  }

  public async gitListRemotes(projectId: string): Promise<GitRemoteInfo[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.listRemotes(project.localPath)
  }

  public async gitAddRemote(projectId: string, name: string, url: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.addRemote(project.localPath, name, url)
    this.pushLog(projectId, { direction: 'system', level: 'info', message: `Git 已添加远程 ${name} (${url})` })
    return out
  }

  public async gitSetRemoteUrl(projectId: string, name: string, url: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.setRemoteUrl(project.localPath, name, url)
    this.pushLog(projectId, { direction: 'system', level: 'info', message: `Git 已更新远程 ${name} 地址` })
    return out
  }

  public async gitRemoveRemote(projectId: string, name: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.git.removeRemote(project.localPath, name)
    this.pushLog(projectId, { direction: 'system', level: 'warn', message: `Git 已移除远程 ${name}` })
    return out
  }

  public async gitGetUserConfig(projectId: string): Promise<GitUserConfig> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getUserConfig(project.localPath)
  }

  public async gitSetUserConfig(
    projectId: string,
    name: string,
    email: string,
    scope: 'local' | 'global' = 'local'
  ): Promise<GitUserConfig> {
    const project = this.requireProjectWithSecret(projectId)
    const cfg = await this.git.setUserConfig(project.localPath, name, email, scope)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `Git 已更新提交者配置 (${scope})`
    })
    return cfg
  }

  // Local-only projects have no upload watcher. Watch just the root rules file
  // (including creation and atomic replacement), once per opened directory.
  private watchGitignore(localPath: string): void {
    const key = pathKey(localPath)
    if (this.gitignoreWatches.has(key)) return
    const file = resolveLocalPath(localPath, '.gitignore')
    const changed = (current: fs.Stats, previous: fs.Stats) => {
      if (!current.nlink && !previous.nlink) return
      this.reloadGitignore(localPath)
    }
    fs.watchFile(file, { persistent: false, interval: 1000 }, changed)
    this.gitignoreWatches.set(key, () => fs.unwatchFile(file, changed))
  }

  private releaseUnusedWatches(): void {
    const roots = new Set(this.store.listProjects().map((p) => pathKey(p.localPath)))
    for (const [key, stop] of this.gitignoreWatches) {
      if (roots.has(key)) continue
      stop()
      this.gitignoreWatches.delete(key)
    }
  }

  private reloadGitignore(localPath: string): void {
    for (const project of this.store.listProjects()) {
      if (pathKey(project.localPath) !== pathKey(localPath)) continue
      if (project.sync.useGitignore) this.runtimes.get(project.id)?.ignoreEngine.reload()
      this.emit('local-changed', { projectId: project.id })
    }
  }

  public async gitAddToGitignore(projectId: string, pattern: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const added = await this.git.addToGitignore(project.localPath, pattern)
    this.reloadGitignore(project.localPath)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `已将 ${added} 添加到 .gitignore`
    })
    return added
  }

  public async gitLog(
    projectId: string,
    limit = 50,
    options?: { skip?: number; search?: string }
  ): Promise<GitCommitSummary[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getLog(project.localPath, limit, options)
  }

  public async gitCommitFiles(projectId: string, commitHash: string): Promise<GitCommitFile[]> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getCommitFiles(project.localPath, commitHash)
  }

  public async gitCommitFileDiff(
    projectId: string,
    commitHash: string,
    relPath: string,
    oldPath?: string
  ): Promise<GitDiffResult> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getCommitFileDiff(project.localPath, commitHash, relPath, oldPath)
  }

  public async gitFileDiff(
    projectId: string,
    relPath: string,
    staged: boolean
  ): Promise<GitDiffResult> {
    const project = this.requireProjectWithSecret(projectId)
    return this.git.getFileDiff(project.localPath, relPath, staged)
  }

  public async gitUploadChangesToSftp(projectId: string): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    const rt = this.ensureRuntime(project)
    const status = await this.gitStatus(projectId)
    if (this.runtimes.get(projectId) !== rt) throw new Error('项目连接已更改，请重新上传')
    if (!status.isRepo) {
      throw new Error('当前项目不是 Git 仓库')
    }

    const paths = [...status.staged, ...status.unstaged].filter((item) => !item.deleted).map((item) => item.path)
    return this.queueVcsFiles(project, rt, paths, 'git', 'Git 变更')
  }

  public async gitUploadSelectedToSftp(
    projectId: string,
    relPaths: string[]
  ): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    const rt = this.ensureRuntime(project)
    return this.queueVcsFiles(project, rt, relPaths, 'git', 'Git 选择性上传')
  }

  public async gitUploadCommitToSftp(
    projectId: string,
    commitHash: string
  ): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    const rt = this.ensureRuntime(project)
    const files = await this.git.getCommitFiles(project.localPath, commitHash)
    if (this.runtimes.get(projectId) !== rt) throw new Error('项目连接已更改，请重新上传')

    const paths = files.filter((file) => file.status !== 'D').map((file) => file.path)
    return this.queueVcsFiles(project, rt, paths, 'git', 'Git Commit (' + commitHash.slice(0, 7) + ')')
  }

  // ==================== SVN Operations ====================

  private svnProject(projectId: string, credentials?: SvnCredentials): ProjectConfig {
    const project = this.requirePublicProject(projectId)
    if (credentials && credentials.localPath !== project.localPath) {
      throw new Error('工作副本已更改，请重新输入 SVN 会话凭证')
    }
    return project
  }

  private svnIgnoreFor(project: ProjectConfig): SvnIgnore {
    if (this.requirePublicProject(project.id).localPath !== project.localPath) {
      throw new Error('项目目录已更改，请刷新 SVN 变更')
    }
    return new SvnIgnore(this.store.getSvnIgnoredPaths(project.id))
  }

  public async svnStatus(projectId: string): Promise<SvnStatusResult> {
    const project = this.requirePublicProject(projectId)
    const status = await this.svn.getStatus(project.localPath)
    return this.svnIgnoreFor(project).filter(status)
  }

  public async svnSetIgnored(projectId: string, paths: string[], ignored: boolean): Promise<SvnStatusResult> {
    if (!Array.isArray(paths) || !paths.length || typeof ignored !== 'boolean') {
      throw new Error('请选择 SVN 路径')
    }
    const project = this.requirePublicProject(projectId)
    const status = await this.svn.getStatus(project.localPath)
    const next = new Map(this.svnIgnoreFor(project).paths.map((p) => [pathKey(p), p]))
    const entries = new Map([...status.changes, ...status.unversioned].map((item) => [item.path, item]))
    for (const path of paths) {
      if (!ignored) {
        next.delete(pathKey(path))
        continue
      }
      const entry = entries.get(path)
      if (!entry || entry.conflicted || path === '.' || path.startsWith('/') || /^[a-z]:/i.test(path)) {
        throw new Error('仅可忽略当前无冲突的文件或子目录，请刷新 SVN 变更')
      }
      resolveLocalPath(project.localPath, path)
      next.set(pathKey(path), path)
    }
    const rules = new SvnIgnore([...next.values()])
    this.store.setSvnIgnoredPaths(projectId, rules.paths)
    return rules.filter(status)
  }

  public async svnCheckout(
    projectId: string,
    repoUrl: string,
    credentials?: SvnCredentials
  ): Promise<SvnSafeOpResult> {
    const project = this.svnProject(projectId, credentials)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, 'SVN Checkout')
    const output = await this.svn.checkout(project.localPath, repoUrl, credentials)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `SVN Checkout 检出完成`
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? 'SVN Checkout 完成（SFTP 已自动暂停以防误刷，可一键恢复监听或同步差异）'
        : 'SVN Checkout 完成'
    }
  }

  public async svnUpdate(
    projectId: string,
    credentials?: SvnCredentials
  ): Promise<SvnSafeOpResult> {
    const project = this.svnProject(projectId, credentials)
    const sftpAutoPaused = this.autoPauseSftpBeforeGitOp(projectId, 'SVN Update')
    const output = await this.svn.update(project.localPath, credentials)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: 'SVN Update 更新完成'
    })
    this.emit('local-changed', { projectId })
    return {
      ok: true,
      output,
      sftpAutoPaused,
      message: sftpAutoPaused
        ? 'SVN Update 完成（SFTP 已自动暂停以防误刷，可一键恢复监听或同步差异）'
        : 'SVN Update 完成'
    }
  }

  public async svnAdd(projectId: string, paths: string[]): Promise<SvnStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    if (this.store.getSvnIgnoredPaths(projectId).length) {
      const status = await this.svn.getStatus(project.localPath)
      this.svnIgnoreFor(project).checkTargets(status, paths, 'add')
    }
    await this.svn.add(project.localPath, paths)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `SVN: 已将 ${paths.length} 个文件加入版本控制`
    })
    return this.svnStatus(projectId)
  }

  public async svnRevert(
    projectId: string,
    items: Array<{ path: string; unversioned?: boolean }>
  ): Promise<SvnStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    await this.svn.revert(project.localPath, items)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'warn',
      message: `SVN: 已还原 ${items.length} 个文件的本地修改`
    })
    this.emit('local-changed', { projectId })
    return this.svnStatus(projectId)
  }

  public async svnCommit(
    projectId: string,
    message: string,
    paths?: string[],
    credentials?: SvnCredentials
  ): Promise<{ output: string }> {
    const project = this.svnProject(projectId, credentials)
    if (!paths?.length) throw new Error('请勾选至少一个要提交的 SVN 变更')
    if (!message.trim()) throw new Error('提交说明不能为空')
    const status = await this.svn.getStatus(project.localPath)
    const rules = this.svnIgnoreFor(project)
    rules.checkTargets(status, paths, 'commit')
    const unversionedSet = new Set(status.unversioned.map((u) => u.path))
    const toAdd = paths.filter((p) => unversionedSet.has(p))
    const targets = new Set(paths)
    if (toAdd.length > 0) {
      await this.svn.add(project.localPath, toAdd)
      // SVN initially lists an unversioned directory as one row. Only expand
      // newly added directories, never tracked parents with unchecked children.
      const newDirs = toAdd.filter((p) => fs.lstatSync(resolveLocalPath(project.localPath, p)).isDirectory())
      const added = await this.svn.getStatus(project.localPath)
      if (newDirs.length) {
        for (const item of added.changes) {
          if (item.status === 'A' && newDirs.some((p) => item.path.startsWith(p + '/'))) {
            targets.add(item.path)
          }
        }
      }
      this.svnIgnoreFor(project).checkTargets(added, [...targets], 'commit')
    }
    const output = await this.svn.commit(project.localPath, message, [...targets], credentials)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `SVN 提交成功: ${message.trim().split(/\r?\n/)[0]}`
    })
    return { output }
  }

  public async svnCleanup(projectId: string): Promise<string> {
    const project = this.requireProjectWithSecret(projectId)
    const out = await this.svn.cleanup(project.localPath)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: 'SVN Cleanup 清理完成'
    })
    return out
  }

  public async svnResolve(
    projectId: string,
    relPath: string,
    accept: SvnResolveAccept
  ): Promise<SvnStatusResult> {
    const project = this.requireProjectWithSecret(projectId)
    await this.svn.resolve(project.localPath, relPath, accept)
    this.pushLog(projectId, {
      direction: 'system',
      level: 'success',
      message: `SVN: 已解决冲突 ${relPath} (${accept})`
    })
    this.emit('local-changed', { projectId })
    return this.svnStatus(projectId)
  }

  public async svnLog(
    projectId: string,
    limit = 50,
    credentials?: SvnCredentials
  ): Promise<SvnLogEntry[]> {
    const project = this.svnProject(projectId, credentials)
    return this.svn.getLog(project.localPath, limit, credentials)
  }

  public async svnFileDiff(projectId: string, relPath: string): Promise<SvnDiffResult> {
    const project = this.requireProjectWithSecret(projectId)
    return this.svn.getFileDiff(project.localPath, relPath)
  }

  public async svnRevisionFileDiff(
    projectId: string,
    revision: string,
    repoPath: string,
    displayPath?: string,
    copyFromPath?: string,
    copyFromRev?: string
  ): Promise<SvnDiffResult> {
    const project = this.requireProjectWithSecret(projectId)
    return this.svn.getRevisionFileDiff(
      project.localPath,
      revision,
      repoPath,
      displayPath,
      copyFromPath,
      copyFromRev
    )
  }

  public async svnUploadChangesToSftp(projectId: string): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    const rt = this.ensureRuntime(project)
    const status = await this.svn.getStatus(project.localPath)
    if (this.runtimes.get(projectId) !== rt) throw new Error('项目连接已更改，请重新上传')
    if (!status.isWorkingCopy) {
      throw new Error('当前项目不是 SVN 工作副本')
    }

    const paths = [...status.changes, ...status.unversioned]
      .filter((item) => !item.deleted)
      .map((item) => item.path)
    return this.queueVcsFiles(project, rt, paths, 'svn', 'SVN 变更')
  }

  public async svnUploadPathToSftp(
    projectId: string,
    relPath: string
  ): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    const rt = this.ensureRuntime(project)
    const abs = resolveLocalPath(project.localPath, relPath)
    const rel = toPosixRelPath(project.localPath, abs)
    if (!rel || this.svnIgnoreFor(project).matches(rel)) return { queuedCount: 0 }
    assertRealPathInsideRoot(project.localPath, abs)
    const files = await collectLocalFilesRecursive(project.localPath, rel, rt.ignoreEngine)
    return this.queueVcsFiles(project, rt, files, 'svn', 'SVN 工作副本')
  }

  public async svnUploadRevisionToSftp(
    projectId: string,
    revision: string,
    relPaths: string[]
  ): Promise<{ queuedCount: number }> {
    const project = this.requireProjectWithSecret(projectId)
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('本地项目未配置远程同步目标')
    }
    return this.queueVcsFiles(project, this.ensureRuntime(project), relPaths, 'svn', `SVN r${revision}`)
  }

  // All VCS upload entry points share this filter. The regular file sync queue
  // and editor still use only the project's file sync rules.
  private async queueVcsFiles(
    project: ProjectConfig,
    rt: ProjectRuntime,
    paths: string[],
    vcs: 'git' | 'svn',
    source: string
  ): Promise<{ queuedCount: number }> {
    const projectId = project.id
    if (this.runtimes.get(projectId) !== rt) throw new Error('项目连接已更改，请重新上传')
    const getRules = () => vcs === 'git' ? this.gitIgnoreFor(project) : this.svnIgnoreFor(project)
    const rules = getRules()
    const candidates = new Set<string>()
    for (const raw of paths) {
      try {
        const abs = resolveLocalPath(project.localPath, raw)
        const rel = toPosixRelPath(project.localPath, abs)
        if (!rel || rules.matches(rel) || rt.ignoreEngine.isIgnored(rel, false)) continue
        if (fs.lstatSync(abs).isFile()) candidates.add(rel)
      } catch {
        // Missing files and paths outside the working copy are not uploadable.
      }
    }
    if (!candidates.size) return { queuedCount: 0 }

    if (this.sftp.getState(projectId).state !== 'connected') {
      await this.sftp.connect(project)
      if (this.runtimes.get(projectId) !== rt) throw new Error('项目连接已更改，请重新上传')
      const current = getRules()
      for (const rel of candidates) {
        if (current.matches(rel) || rt.ignoreEngine.isIgnored(rel, false)) candidates.delete(rel)
      }
      if (!candidates.size) return { queuedCount: 0 }
    }
    if (rt.queue.getStatus().paused) rt.queue.setPaused(false)
    for (const rel of candidates) {
      rt.queue.enqueue(rel, 'upload', { force: true, bypassBurstCheck: true })
    }
    this.pushLog(projectId, {
      direction: 'system',
      level: 'info',
      message: `${source} → ${protocolLabel(project.sftp)}：已将 ${candidates.size} 个文件加入上传队列`
    })
    return { queuedCount: candidates.size }
  }

  public async shutdown(): Promise<void> {
    for (const stop of this.gitignoreWatches.values()) stop()
    this.gitignoreWatches.clear()
    this.ssh.disconnectAll()
    for (const rt of this.runtimes.values()) {
      rt.queue.dispose()
    }
    const stops = Array.from(this.runtimes.values()).map((rt) => rt.watcher.stop())
    await Promise.allSettled(stops)
    await this.sftp.disconnectAll()
  }
}
