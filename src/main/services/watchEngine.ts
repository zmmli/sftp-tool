import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import chokidar, { type FSWatcher } from 'chokidar'
import type { ProjectConfig, SyncLogEntry } from '../../shared/types'
import { IgnoreEngine } from './ignoreEngine'
import { toPosixRelPath } from './pathUtils'
import type { UploadQueue } from './uploadQueue'

export class WatchEngine extends EventEmitter {
  private project: ProjectConfig
  private ignoreEngine: IgnoreEngine
  private uploadQueue: UploadQueue
  private watcher: FSWatcher | null = null
  private debounceTimers = new Map<string, NodeJS.Timeout>()
  private localTreeNotifyTimer?: NodeJS.Timeout
  private suppressedPaths = new Map<string, number>()

  constructor(project: ProjectConfig, ignoreEngine: IgnoreEngine, uploadQueue: UploadQueue) {
    super()
    this.project = project
    this.ignoreEngine = ignoreEngine
    this.uploadQueue = uploadQueue
  }

  public isWatching(): boolean {
    return this.watcher !== null
  }

  public updateProject(project: ProjectConfig): void {
    const rootChanged = this.project.localPath !== project.localPath
    this.project = project
    this.ignoreEngine.updateConfig(
      project.localPath,
      project.sync.useGitignore,
      project.sync.ignorePatterns
    )
    if (this.watcher && rootChanged) {
      void this.restart()
    }
  }

  /**
   * Temporarily suppress watch events for a path (e.g. when downloading a remote file to local)
   * so pulling from server doesn't immediately bounce back as an upload!
   */
  public suppressPath(relPath: string, durationMs = 2000): void {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    this.suppressedPaths.set(cleanRel, Date.now() + durationMs)
  }

  private isSuppressed(relPath: string): boolean {
    const until = this.suppressedPaths.get(relPath)
    if (!until) return false
    if (Date.now() > until) {
      this.suppressedPaths.delete(relPath)
      return false
    }
    return true
  }

  public async start(): Promise<void> {
    if (this.watcher) return
    if (!fs.existsSync(this.project.localPath)) {
      throw new Error(`本地目录不存在: ${this.project.localPath}`)
    }

    const ignoredMatcher = (filePath: string, stats?: fs.Stats): boolean => {
      const rel = toPosixRelPath(this.project.localPath, filePath)
      if (rel === null) return true
      if (rel === '') return false // never ignore the root folder itself
      const isDir = stats ? stats.isDirectory() : false
      // Always allow watching .gitignore itself so we can hot-reload ignore rules
      if (rel === '.gitignore') return false
      return this.ignoreEngine.isIgnored(rel, isDir)
    }

    this.watcher = chokidar.watch(this.project.localPath, {
      ignored: ignoredMatcher,
      persistent: true,
      ignoreInitial: true,
      atomic: 200,
      awaitWriteFinish: {
        stabilityThreshold: 250,
        pollInterval: 50
      }
    })

    this.watcher.on('add', (fullPath) => this.handleFileChange(fullPath))
    this.watcher.on('change', (fullPath) => this.handleFileChange(fullPath))
    this.watcher.on('unlink', (fullPath) => this.handleFileDelete(fullPath))
    this.watcher.on('addDir', () => this.scheduleLocalTreeNotify())
    this.watcher.on('unlinkDir', () => this.scheduleLocalTreeNotify())
    this.watcher.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String(err)
      this.emitLog('error', `文件监听异常: ${msg}`)
    })

    await new Promise<void>((resolve) => {
      this.watcher?.once('ready', () => resolve())
    })

    this.emitLog(
      'info',
      `已开启本地监听（防抖 ${this.project.sync.debounceMs}ms，${
        this.ignoreEngine.isGitignoreLoaded() ? '已加载 .gitignore' : '使用自定义忽略规则'
      }）`
    )
    this.emit('watch-change', { projectId: this.project.id, watching: true })
  }

  public async stop(): Promise<void> {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()
    if (this.localTreeNotifyTimer) {
      clearTimeout(this.localTreeNotifyTimer)
      this.localTreeNotifyTimer = undefined
    }
    if (this.watcher) {
      const w = this.watcher
      this.watcher = null
      await w.close()
      this.emitLog('info', '已停止本地文件监听')
      this.emit('watch-change', { projectId: this.project.id, watching: false })
    }
  }

  public async restart(): Promise<void> {
    await this.stop()
    await this.start()
  }

  private handleFileChange(fullPath: string): void {
    const rel = toPosixRelPath(this.project.localPath, fullPath)
    if (!rel) return

    this.scheduleLocalTreeNotify()

    if (rel === '.gitignore' && this.project.sync.useGitignore) {
      this.ignoreEngine.reload()
      this.emitLog('info', '检测到 .gitignore 变动，已热重载忽略规则')
    }

    if (this.ignoreEngine.isIgnored(rel, false)) return
    if (this.isSuppressed(rel)) return

    const existing = this.debounceTimers.get(rel)
    if (existing) clearTimeout(existing)

    const delay = Math.max(100, this.project.sync.debounceMs || 350)
    const timer = setTimeout(() => {
      this.debounceTimers.delete(rel)
      if (!this.ignoreEngine.isIgnored(rel, false)) this.uploadQueue.enqueue(rel, 'upload')
    }, delay)

    this.debounceTimers.set(rel, timer)
  }

  private handleFileDelete(fullPath: string): void {
    const rel = toPosixRelPath(this.project.localPath, fullPath)
    if (!rel) return

    this.scheduleLocalTreeNotify()
    if (rel === '.gitignore' && this.project.sync.useGitignore) {
      this.ignoreEngine.reload()
      this.emitLog('info', '检测到 .gitignore 变动，已热重载忽略规则')
    }
    if (this.ignoreEngine.isIgnored(rel, false)) return
    if (this.isSuppressed(rel)) return

    const pendingUpload = this.debounceTimers.get(rel)
    if (pendingUpload) {
      clearTimeout(pendingUpload)
      this.debounceTimers.delete(rel)
    }

    if (!this.project.sync.deleteRemote) {
      this.uploadQueue.clearBadge(rel)
      this.emitLog(
        'warn',
        `本地已删除文件（安全模式已开启，未删除远程文件）`,
        rel
      )
      return
    }

    this.uploadQueue.enqueue(rel, 'delete')
  }

  private scheduleLocalTreeNotify(): void {
    if (this.localTreeNotifyTimer) return
    this.localTreeNotifyTimer = setTimeout(() => {
      this.localTreeNotifyTimer = undefined
      this.emit('local-changed', { projectId: this.project.id })
    }, 300)
  }

  private emitLog(level: SyncLogEntry['level'], message: string, relPath?: string): void {
    const entry: SyncLogEntry = {
      id: crypto.randomUUID(),
      projectId: this.project.id,
      timestamp: new Date().toISOString(),
      direction: 'system',
      level,
      relPath,
      message
    }
    this.emit('log', entry)
  }
}
