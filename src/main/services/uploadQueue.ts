import crypto from 'crypto'
import { EventEmitter } from 'events'
import fsp from 'fs/promises'
import type {
  FileSyncBadge,
  ProjectConfig,
  QueueTaskSnapshot,
  SyncLogEntry
} from '../../shared/types'
import { resolveLocalPath } from './pathUtils'
import type { SftpManager } from './sftpManager'

interface InternalTask {
  id: string
  projectId: string
  relPath: string
  action: 'upload' | 'delete'
  force: boolean
  status: 'queued' | 'running' | 'failed'
  attempts: number
  autoRetries: number
  retryAt?: number
  retryTimer?: NodeJS.Timeout
  enqueuedAt: string
  error?: string
  dirtyAfterRun?: boolean
}

const DEFAULT_AUTO_RETRY_DELAYS = [1500, 3000, 6000]

export class UploadQueue extends EventEmitter {
  private project: ProjectConfig
  private sftpManager: SftpManager
  private autoRetryDelays: number[]
  private tasks = new Map<string, InternalTask>()
  private activeCount = 0
  private cancelled = false
  private paused = false
  private burstPaused = false
  private burstTimestamps: number[] = []
  private lastUploadedHashes = new Map<string, string>()
  private fileBadges = new Map<string, FileSyncBadge>()
  private lastSyncAt?: string

  constructor(
    project: ProjectConfig,
    sftpManager: SftpManager,
    options?: { autoRetryDelays?: number[] }
  ) {
    super()
    this.project = project
    this.sftpManager = sftpManager
    this.autoRetryDelays = options?.autoRetryDelays ?? DEFAULT_AUTO_RETRY_DELAYS
  }

  public updateProject(project: ProjectConfig): void {
    this.project = project
    this.drain()
  }

  public getStatus() {
    let pendingCount = 0
    let failedCount = 0
    for (const task of this.tasks.values()) {
      if (task.status === 'queued') pendingCount++
      if (task.status === 'failed') failedCount++
    }
    return {
      paused: this.paused,
      burstPaused: this.burstPaused,
      burstPendingCount: this.burstPaused ? pendingCount : 0,
      pendingCount,
      activeCount: this.activeCount,
      failedCount,
      lastSyncAt: this.lastSyncAt
    }
  }

  public getTasksSnapshot(): QueueTaskSnapshot[] {
    return Array.from(this.tasks.values()).map((t) => ({
      id: t.id,
      projectId: t.projectId,
      relPath: t.relPath,
      action: t.action,
      status: t.status,
      attempts: t.attempts,
      enqueuedAt: t.enqueuedAt,
      error: t.error
    }))
  }

  public getFileBadges(): Record<string, FileSyncBadge> {
    return Object.fromEntries(this.fileBadges.entries())
  }

  public clearBadge(relPath: string): void {
    this.fileBadges.delete(relPath)
    this.emitUpdate()
  }

  public invalidateHash(relPath: string): void {
    this.lastUploadedHashes.delete(relPath)
  }

  public setPaused(paused: boolean): void {
    this.paused = paused
    this.emitUpdate()
    if (!paused && !this.burstPaused) {
      this.drain()
    }
  }

  public resolveBurst(decision: 'continue' | 'discard'): void {
    if (!this.burstPaused) return
    this.burstPaused = false
    this.burstTimestamps = []

    if (decision === 'discard') {
      for (const [key, task] of this.tasks.entries()) {
        if (task.status === 'queued') {
          this.tasks.delete(key)
          this.fileBadges.delete(task.relPath)
        }
      }
      this.emitLog({
        direction: 'system',
        level: 'warn',
        message: '已丢弃触发批量熔断的待上传队列'
      })
    } else {
      this.emitLog({
        direction: 'system',
        level: 'info',
        message: '已确认继续执行批量上传队列'
      })
    }
    this.emitUpdate()
    this.drain()
  }

  public enqueue(
    relPath: string,
    action: 'upload' | 'delete',
    options?: { force?: boolean; bypassBurstCheck?: boolean }
  ): void {
    if (this.cancelled) return
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleanRel) return

    const force = Boolean(options?.force)

    // Burst protection sliding window (2 seconds)
    if (!options?.bypassBurstCheck && !force) {
      const now = Date.now()
      this.burstTimestamps.push(now)
      const cutoff = now - 2000
      this.burstTimestamps = this.burstTimestamps.filter((ts) => ts >= cutoff)
      if (!this.burstPaused && this.burstTimestamps.length > this.project.sync.burstThreshold) {
        this.burstPaused = true
        this.emitLog({
          direction: 'system',
          level: 'warn',
          message: `检测到 2 秒内超过 ${this.project.sync.burstThreshold} 个文件变更，已自动暂停上传等待确认（防切分支/装包误刷）。`
        })
      }
    }

    const existing = this.tasks.get(cleanRel)
    if (existing) {
      if (existing.retryTimer) {
        clearTimeout(existing.retryTimer)
        existing.retryTimer = undefined
      }
      existing.retryAt = undefined
      if (existing.status === 'running') {
        existing.dirtyAfterRun = true
        existing.action = action
        existing.force = existing.force || force
      } else {
        existing.action = action
        existing.force = existing.force || force
        existing.status = 'queued'
        existing.autoRetries = 0
        existing.error = undefined
        existing.enqueuedAt = new Date().toISOString()
      }
    } else {
      this.tasks.set(cleanRel, {
        id: crypto.randomUUID(),
        projectId: this.project.id,
        relPath: cleanRel,
        action,
        force,
        status: 'queued',
        attempts: 0,
        autoRetries: 0,
        enqueuedAt: new Date().toISOString()
      })
    }

    this.fileBadges.set(cleanRel, 'queued')
    this.emitUpdate()
    this.drain()
  }

  public retryFailed(taskId?: string): void {
    let retried = 0
    for (const task of this.tasks.values()) {
      if ((task.status === 'failed' || task.retryTimer) && (!taskId || task.id === taskId)) {
        if (task.retryTimer) {
          clearTimeout(task.retryTimer)
          task.retryTimer = undefined
        }
        task.retryAt = undefined
        task.autoRetries = 0
        task.status = 'queued'
        task.error = undefined
        this.fileBadges.set(task.relPath, 'queued')
        retried++
      }
    }
    if (retried > 0) {
      this.emitUpdate()
      this.drain()
    }
  }

  public clearFailed(): void {
    for (const [key, task] of this.tasks.entries()) {
      if (task.status === 'failed') {
        if (task.retryTimer) {
          clearTimeout(task.retryTimer)
          task.retryTimer = undefined
        }
        this.tasks.delete(key)
        this.fileBadges.delete(task.relPath)
      }
    }
    this.emitUpdate()
  }

  public cancelAll(): void {
    this.cancelled = true
    this.dispose()
    this.tasks.clear()
    this.fileBadges.clear()
    this.emitUpdate()
    this.removeAllListeners()
  }

  public dispose(): void {
    for (const task of this.tasks.values()) {
      if (task.retryTimer) {
        clearTimeout(task.retryTimer)
        task.retryTimer = undefined
      }
      task.retryAt = undefined
    }
  }

  public onReconnected(): void {
    // Automatically re-queue failed or backoff-waiting tasks on reconnect
    let count = 0
    for (const task of this.tasks.values()) {
      if (task.status === 'failed' || task.retryTimer) {
        if (task.retryTimer) {
          clearTimeout(task.retryTimer)
          task.retryTimer = undefined
        }
        task.retryAt = undefined
        task.autoRetries = 0
        task.status = 'queued'
        task.error = undefined
        this.fileBadges.set(task.relPath, 'queued')
        count++
      }
    }
    if (count > 0) {
      this.emitLog({
        direction: 'system',
        level: 'info',
        message: `连接恢复，自动重试 ${count} 个失败任务`
      })
    }
    this.emitUpdate()
    this.drain()
  }

  public drain(): void {
    if (this.paused || this.burstPaused) return
    const concurrency = Math.max(1, this.project.sync.concurrency || 3)

    while (this.activeCount < concurrency) {
      const next = this.findNextQueued()
      if (!next) break
      this.runTask(next)
    }
  }

  private findNextQueued(): InternalTask | undefined {
    const now = Date.now()
    for (const task of this.tasks.values()) {
      if (task.status === 'queued' && (!task.retryAt || task.retryAt <= now)) {
        return task
      }
    }
    return undefined
  }

  private async computeFileHash(absPath: string): Promise<string> {
    const buf = await fsp.readFile(absPath)
    return crypto.createHash('md5').update(buf).digest('hex')
  }

  private runTask(task: InternalTask): void {
    task.status = 'running'
    task.attempts += 1
    task.dirtyAfterRun = false
    this.activeCount += 1
    this.fileBadges.set(task.relPath, 'uploading')
    this.emitUpdate()

    void this.executeTask(task)
  }

  private async executeTask(task: InternalTask): Promise<void> {
    try {
      if (task.action === 'upload') {
        const localFullPath = resolveLocalPath(this.project.localPath, task.relPath)
        let stat
        try {
          stat = await fsp.stat(localFullPath)
        } catch {
          // File disappeared before upload
          this.tasks.delete(task.relPath)
          this.fileBadges.delete(task.relPath)
          return
        }

        if (!stat.isFile()) {
          this.tasks.delete(task.relPath)
          return
        }

        const hash = await this.computeFileHash(localFullPath)
        if (this.cancelled) return
        if (!task.force && this.lastUploadedHashes.get(task.relPath) === hash) {
          this.tasks.delete(task.relPath)
          this.fileBadges.set(task.relPath, 'synced')
          this.emitLog({
            direction: 'upload',
            level: 'info',
            relPath: task.relPath,
            message: '内容无变化，已跳过重复上传'
          })
          return
        }

        const res = await this.sftpManager.uploadFile(this.project, localFullPath, task.relPath)
        this.lastUploadedHashes.set(task.relPath, hash)
        this.lastSyncAt = new Date().toISOString()

        if (task.dirtyAfterRun) {
          task.status = 'queued'
          task.dirtyAfterRun = false
          this.fileBadges.set(task.relPath, 'queued')
        } else {
          this.tasks.delete(task.relPath)
          this.fileBadges.set(task.relPath, 'synced')
        }

        this.emitLog({
          direction: 'upload',
          level: 'success',
          relPath: task.relPath,
          size: res.size,
          durationMs: res.durationMs,
          message: `上传成功 -> ${res.remoteFullPath}`
        })
        this.emit('remote-changed', { projectId: this.project.id, relPath: task.relPath })
      } else {
        const deleted = await this.sftpManager.deleteRemotePath(this.project, task.relPath, false)
        this.lastUploadedHashes.delete(task.relPath)
        this.lastSyncAt = new Date().toISOString()
        this.tasks.delete(task.relPath)
        this.fileBadges.delete(task.relPath)

        this.emitLog({
          direction: 'delete',
          level: 'success',
          relPath: task.relPath,
          message: deleted ? '已同步删除远程文件' : '远程文件不存在，无需删除'
        })
        this.emit('remote-changed', { projectId: this.project.id, relPath: task.relPath })
      }
    } catch (err) {
      if (this.cancelled) return
      const errMsg = err instanceof Error ? err.message : String(err)
      const actionLabel = task.action === 'upload' ? '上传' : '删除'
      const maxAutoRetries = this.autoRetryDelays.length

      if (task.autoRetries < maxAutoRetries) {
        const delayMs = this.autoRetryDelays[task.autoRetries]
        task.autoRetries += 1
        task.status = 'queued'
        task.retryAt = Date.now() + delayMs
        const delaySec = (delayMs / 1000).toFixed(delayMs % 1000 === 0 ? 0 : 1)
        task.error = `${errMsg}（${delaySec}s 后自动第 ${task.autoRetries}/${maxAutoRetries} 次重试）`
        this.fileBadges.set(task.relPath, 'queued')
        this.emitLog({
          direction: task.action,
          level: 'warn',
          relPath: task.relPath,
          message: `${actionLabel}失败，${delaySec} 秒后自动第 ${task.autoRetries}/${maxAutoRetries} 次重试`,
          error: errMsg
        })
        if (task.retryTimer) clearTimeout(task.retryTimer)
        task.retryTimer = setTimeout(() => {
          task.retryTimer = undefined
          task.retryAt = undefined
          this.drain()
        }, delayMs)
      } else {
        task.status = 'failed'
        task.retryAt = undefined
        task.error = errMsg
        this.fileBadges.set(task.relPath, 'failed')
        this.emitLog({
          direction: task.action,
          level: 'error',
          relPath: task.relPath,
          message:
            maxAutoRetries > 0
              ? `${actionLabel}失败（已自动重试 ${maxAutoRetries} 次）`
              : `${actionLabel}失败`,
          error: errMsg
        })
        this.emit('task-error', {
          projectId: this.project.id,
          projectName: this.project.name,
          relPath: task.relPath,
          error: errMsg,
          attempts: task.attempts
        })
      }
    } finally {
      this.activeCount -= 1
      this.emitUpdate()
      this.drain()
    }
  }

  private emitLog(
    partial: Omit<SyncLogEntry, 'id' | 'projectId' | 'timestamp'>
  ): void {
    const entry: SyncLogEntry = {
      id: crypto.randomUUID(),
      projectId: this.project.id,
      timestamp: new Date().toISOString(),
      ...partial
    }
    this.emit('log', entry)
  }

  private emitUpdate(): void {
    this.emit('update', {
      projectId: this.project.id,
      status: this.getStatus(),
      tasks: this.getTasksSnapshot(),
      badges: this.getFileBadges()
    })
  }
}
