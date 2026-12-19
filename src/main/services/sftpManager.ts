import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import SftpClient from 'ssh2-sftp-client'
import type {
  ConnectionState,
  FileTreeNode,
  FullSyncDiffItem,
  ProjectConfig,
  RemoteBrowseEntry,
  RemoteBrowseResult,
  SftpConnectionConfig
} from '../../shared/types'
import type { HostKeyStore } from './hostKeyStore'
import type { IgnoreEngine } from './ignoreEngine'
import { joinRemotePath, normalizeRemotePath, remoteDirname, resolveLocalPath } from './pathUtils'

interface SessionEntry {
  project: ProjectConfig
  client: SftpClient
  state: ConnectionState
  error?: string
  connectPromise?: Promise<void>
  reconnectTimer?: NodeJS.Timeout
  reconnectAttempt: number
  intentionalDisconnect: boolean
  ensuredDirs: Set<string>
  mkdirInFlight: Map<string, Promise<void>>
}

export interface RemoteFileReadResult {
  exists: boolean
  tooLarge: boolean
  size?: number
  mtimeMs?: number
  buffer?: Buffer
}

interface BrowseSessionEntry {
  fingerprint: string
  client: SftpClient
  homePath: string
  idleTimer?: NodeJS.Timeout
}

export class SftpManager extends EventEmitter {
  private sessions = new Map<string, SessionEntry>()
  private browseSession: BrowseSessionEntry | null = null
  private hostKeys?: HostKeyStore

  constructor(hostKeys?: HostKeyStore) {
    super()
    this.hostKeys = hostKeys
  }

  private enrichConnectError(sftp: SftpConnectionConfig, err: unknown): Error {
    const mismatch = this.hostKeys?.consumeMismatchMessage(sftp.host, sftp.port || 22)
    if (mismatch) {
      return new Error(mismatch)
    }
    return err instanceof Error ? err : new Error(String(err))
  }

  private buildConnectOptions(sftp: SftpConnectionConfig): Record<string, unknown> {
    const opts: Record<string, unknown> = {
      host: sftp.host,
      port: sftp.port || 22,
      username: sftp.username,
      readyTimeout: 15000,
      retries: 1,
      retry_minTimeout: 1000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 4
    }

    if (this.hostKeys) {
      const store = this.hostKeys
      const host = sftp.host
      const port = sftp.port || 22
      opts.hostVerifier = (key: Buffer | string) => store.verify(host, port, key)
    }

    if (sftp.authType === 'privateKey') {
      if (!sftp.privateKeyPath) {
        throw new Error('未配置 SSH 私钥文件路径')
      }
      if (!fs.existsSync(sftp.privateKeyPath)) {
        throw new Error(`找不到私钥文件: ${sftp.privateKeyPath}`)
      }
      opts.privateKey = fs.readFileSync(sftp.privateKeyPath)
      if (sftp.secret) {
        opts.passphrase = sftp.secret
      }
    } else {
      opts.password = sftp.secret ?? ''
    }

    return opts
  }

  private setState(projectId: string, state: ConnectionState, error?: string): void {
    const session = this.sessions.get(projectId)
    if (session) {
      session.state = state
      session.error = error
    }
    this.emit('connection-change', { projectId, state, error })
  }

  public getState(projectId: string): { state: ConnectionState; error?: string } {
    const session = this.sessions.get(projectId)
    if (!session) return { state: 'disconnected' }
    return { state: session.state, error: session.error }
  }

  public async testConnection(
    sftp: SftpConnectionConfig,
    remotePath: string
  ): Promise<{ ok: boolean; message: string; remoteExists?: boolean }> {
    const client = new SftpClient()
    try {
      const opts = this.buildConnectOptions(sftp)
      await client.connect(opts)
      const normRemote = normalizeRemotePath(remotePath)
      const exists = await client.exists(normRemote)
      await client.end()
      if (!exists) {
        return {
          ok: true,
          remoteExists: false,
          message: `连接成功，但远程目录 ${normRemote} 尚不存在（上传时可自动创建）。`
        }
      }
      if (exists !== 'd') {
        return {
          ok: false,
          remoteExists: true,
          message: `远程路径 ${normRemote} 已存在但不是目录。`
        }
      }
      return {
        ok: true,
        remoteExists: true,
        message: `连接成功，远程目录 ${normRemote} 可正常访问。`
      }
    } catch (err) {
      try {
        await client.end()
      } catch {
        // ignore cleanup error
      }
      const enriched = this.enrichConnectError(sftp, err)
      return {
        ok: false,
        message: enriched.message
      }
    }
  }

  public async connect(project: ProjectConfig): Promise<void> {
    let session = this.sessions.get(project.id)
    if (session) {
      session.project = project
      if (session.state === 'connected') return
      if (session.connectPromise) return session.connectPromise
      if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer)
        session.reconnectTimer = undefined
      }
    } else {
      session = {
        project,
        client: new SftpClient(),
        state: 'disconnected',
        reconnectAttempt: 0,
        intentionalDisconnect: false,
        ensuredDirs: new Set(),
        mkdirInFlight: new Map()
      }
      this.sessions.set(project.id, session)
    }

    session.intentionalDisconnect = false
    const currentSession = session

    currentSession.connectPromise = (async () => {
      this.setState(project.id, currentSession.reconnectAttempt > 0 ? 'reconnecting' : 'connecting')
      try {
        // Clean up any stale client before connecting
        try {
          await currentSession.client.end()
        } catch {
          // ignore
        }

        const client = new SftpClient()
        currentSession.client = client
        currentSession.ensuredDirs.clear()
        currentSession.mkdirInFlight.clear()

        const opts = this.buildConnectOptions(project.sftp)
        await client.connect(opts)

        const handleUnexpectedDrop = (reason: string): void => {
          if (currentSession.intentionalDisconnect) return
          if (currentSession.client !== client) return
          if (currentSession.state === 'reconnecting' || currentSession.state === 'connecting') return
          this.scheduleReconnect(project.id, reason)
        }

        client.on('end', () => handleUnexpectedDrop('服务器断开连接'))
        client.on('close', () => handleUnexpectedDrop('连接已关闭'))
        client.on('error', (err: Error) => handleUnexpectedDrop(err?.message || '连接错误'))

        currentSession.reconnectAttempt = 0
        this.setState(project.id, 'connected')
        this.emit('reconnected', { projectId: project.id })
      } catch (err) {
        const enriched = this.enrichConnectError(project.sftp, err)
        this.setState(project.id, 'error', enriched.message)
        throw enriched
      } finally {
        currentSession.connectPromise = undefined
      }
    })()

    return currentSession.connectPromise
  }

  private scheduleReconnect(projectId: string, reason: string): void {
    const session = this.sessions.get(projectId)
    if (!session || session.intentionalDisconnect) return
    if (session.reconnectTimer) return

    const delays = [1000, 2000, 5000, 10000, 15000]
    const delay = delays[Math.min(session.reconnectAttempt, delays.length - 1)]
    session.reconnectAttempt += 1
    this.setState(
      projectId,
      'reconnecting',
      `${reason}，${Math.round(delay / 1000)} 秒后尝试第 ${session.reconnectAttempt} 次重连...`
    )

    session.reconnectTimer = setTimeout(async () => {
      session.reconnectTimer = undefined
      if (session.intentionalDisconnect) return
      try {
        await this.connect(session.project)
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        if (session.reconnectAttempt < 8 && !session.intentionalDisconnect) {
          this.scheduleReconnect(projectId, errMsg)
        } else {
          this.setState(projectId, 'error', `重连失败: ${errMsg}`)
          this.emit('reconnect-exhausted', { projectId, error: errMsg })
        }
      }
    }, delay)
  }

  public async disconnect(projectId: string): Promise<void> {
    const session = this.sessions.get(projectId)
    if (!session) return
    session.intentionalDisconnect = true
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer)
      session.reconnectTimer = undefined
    }
    try {
      await session.client.end()
    } catch {
      // ignore
    }
    session.ensuredDirs.clear()
    session.mkdirInFlight.clear()
    this.setState(projectId, 'disconnected')
  }

  public async disconnectAll(): Promise<void> {
    await this.closeBrowseSession()
    const ids = Array.from(this.sessions.keys())
    await Promise.all(ids.map((id) => this.disconnect(id)))
  }

  private computeBrowseFingerprint(sftp: SftpConnectionConfig): string {
    const secretHash = sftp.secret
      ? crypto.createHash('sha256').update(sftp.secret).digest('hex').slice(0, 16)
      : ''
    return [
      sftp.host.trim(),
      String(sftp.port || 22),
      sftp.username.trim(),
      sftp.authType,
      sftp.privateKeyPath ?? '',
      secretHash
    ].join('|')
  }

  public async closeBrowseSession(): Promise<void> {
    const existing = this.browseSession
    this.browseSession = null
    if (!existing) return
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer)
    }
    try {
      await existing.client.end()
    } catch {
      // ignore cleanup error
    }
  }

  private async getOrCreateBrowseSession(sftp: SftpConnectionConfig): Promise<BrowseSessionEntry> {
    const fp = this.computeBrowseFingerprint(sftp)
    if (this.browseSession && this.browseSession.fingerprint === fp) {
      if (this.browseSession.idleTimer) {
        clearTimeout(this.browseSession.idleTimer)
      }
      this.browseSession.idleTimer = setTimeout(() => {
        void this.closeBrowseSession()
      }, 60000)
      return this.browseSession
    }

    await this.closeBrowseSession()

    const client = new SftpClient()
    const opts = this.buildConnectOptions(sftp)
    try {
      await client.connect(opts)
    } catch (err) {
      throw this.enrichConnectError(sftp, err)
    }

    let homePath = '/'
    try {
      const cwd = await client.cwd()
      if (cwd) {
        homePath = normalizeRemotePath(cwd)
      }
    } catch {
      homePath = '/'
    }

    const entry: BrowseSessionEntry = {
      fingerprint: fp,
      client,
      homePath,
      idleTimer: setTimeout(() => {
        void this.closeBrowseSession()
      }, 60000)
    }

    client.on('end', () => {
      if (this.browseSession === entry) {
        this.browseSession = null
      }
    })
    client.on('close', () => {
      if (this.browseSession === entry) {
        this.browseSession = null
      }
    })

    this.browseSession = entry
    return entry
  }

  public async browseRemoteDirs(
    sftp: SftpConnectionConfig,
    targetPath?: string
  ): Promise<RemoteBrowseResult> {
    const run = async (): Promise<RemoteBrowseResult> => {
      const session = await this.getOrCreateBrowseSession(sftp)
      let desired = targetPath && targetPath.trim() ? normalizeRemotePath(targetPath) : session.homePath

      // If requested path does not exist yet (e.g. default /var/www/app), walk up until an existing dir is found
      let resolved = desired
      for (let i = 0; i < 12; i++) {
        const exists = await session.client.exists(resolved)
        if (exists === 'd') break
        if (resolved === '/') break
        resolved = remoteDirname(resolved)
      }

      const finalExists = await session.client.exists(resolved)
      if (finalExists !== 'd') {
        resolved = session.homePath || '/'
      }

      const items = await session.client.list(resolved)
      const entries: RemoteBrowseEntry[] = items
        .filter((item) => item.name !== '.' && item.name !== '..')
        .map((item) => ({
          name: item.name,
          fullPath: joinRemotePath(resolved, item.name),
          isDirectory: item.type === 'd',
          size: item.size,
          mtimeMs: item.modifyTime
        }))

      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })

      return {
        currentPath: resolved,
        homePath: session.homePath,
        entries
      }
    }

    try {
      return await run()
    } catch {
      // Retry once with a fresh browse connection if cached session went stale
      await this.closeBrowseSession()
      return await run()
    }
  }

  public async browseMkdir(sftp: SftpConnectionConfig, remoteDirPath: string): Promise<string> {
    const norm = normalizeRemotePath(remoteDirPath)
    const run = async (): Promise<string> => {
      const session = await this.getOrCreateBrowseSession(sftp)
      const exists = await session.client.exists(norm)
      if (!exists) {
        await session.client.mkdir(norm, true)
      }
      return norm
    }
    try {
      return await run()
    } catch {
      await this.closeBrowseSession()
      return await run()
    }
  }

  private async getConnectedClient(project: ProjectConfig): Promise<SessionEntry> {
    const session = this.sessions.get(project.id)
    if (!session || session.state !== 'connected') {
      await this.connect(project)
    }
    const ready = this.sessions.get(project.id)
    if (!ready || ready.state !== 'connected') {
      throw new Error('SFTP 未连接')
    }
    ready.project = project
    return ready
  }

  public async ensureRemoteDir(project: ProjectConfig, remoteDir: string): Promise<void> {
    const session = await this.getConnectedClient(project)
    const norm = normalizeRemotePath(remoteDir)
    if (norm === '/' || session.ensuredDirs.has(norm)) return

    const existingPromise = session.mkdirInFlight.get(norm)
    if (existingPromise) {
      await existingPromise
      return
    }

    const promise = (async () => {
      try {
        const exists = await session.client.exists(norm)
        if (!exists) {
          await session.client.mkdir(norm, true)
        }
        session.ensuredDirs.add(norm)
      } finally {
        session.mkdirInFlight.delete(norm)
      }
    })()

    session.mkdirInFlight.set(norm, promise)
    await promise
  }

  public async uploadFile(
    project: ProjectConfig,
    localFullPath: string,
    relPath: string
  ): Promise<{ size: number; durationMs: number; remoteFullPath: string }> {
    const startedAt = Date.now()
    const session = await this.getConnectedClient(project)
    const remoteFullPath = joinRemotePath(project.remotePath, relPath)
    const parentDir = remoteDirname(remoteFullPath)

    const stat = await fsp.stat(localFullPath)
    await this.ensureRemoteDir(project, parentDir)
    await session.client.fastPut(localFullPath, remoteFullPath)

    return {
      size: stat.size,
      durationMs: Date.now() - startedAt,
      remoteFullPath
    }
  }

  public async downloadFile(
    project: ProjectConfig,
    relPath: string
  ): Promise<{ localFullPath: string; size: number; durationMs: number }> {
    const startedAt = Date.now()
    const session = await this.getConnectedClient(project)
    const remoteFullPath = joinRemotePath(project.remotePath, relPath)
    const localFullPath = resolveLocalPath(project.localPath, relPath)

    await fsp.mkdir(path.dirname(localFullPath), { recursive: true })
    await session.client.fastGet(remoteFullPath, localFullPath)
    const stat = await fsp.stat(localFullPath)

    return {
      localFullPath,
      size: stat.size,
      durationMs: Date.now() - startedAt
    }
  }

  public async deleteRemotePath(
    project: ProjectConfig,
    relPath: string,
    isDirectory = false
  ): Promise<boolean> {
    const session = await this.getConnectedClient(project)
    const remoteFullPath = joinRemotePath(project.remotePath, relPath)
    const exists = await session.client.exists(remoteFullPath)
    if (!exists) return false

    if (exists === 'd' || isDirectory) {
      await session.client.rmdir(remoteFullPath, true)
      session.ensuredDirs.delete(remoteFullPath)
    } else {
      await session.client.delete(remoteFullPath, true)
    }
    return true
  }

  public async mkdirRemote(project: ProjectConfig, relDir: string): Promise<string> {
    const remoteFullPath = joinRemotePath(project.remotePath, relDir)
    await this.ensureRemoteDir(project, remoteFullPath)
    return remoteFullPath
  }

  public async renameRemote(
    project: ProjectConfig,
    oldRelPath: string,
    newRelPath: string
  ): Promise<void> {
    const session = await this.getConnectedClient(project)
    const from = joinRemotePath(project.remotePath, oldRelPath)
    const to = joinRemotePath(project.remotePath, newRelPath)
    await session.client.rename(from, to)
    session.ensuredDirs.clear()
  }

  public async listRemoteDir(project: ProjectConfig, relDir = ''): Promise<FileTreeNode[]> {
    const session = await this.getConnectedClient(project)
    const targetRemoteDir = joinRemotePath(project.remotePath, relDir)
    const exists = await session.client.exists(targetRemoteDir)
    if (!exists) {
      return []
    }
    const items = await session.client.list(targetRemoteDir)
    const cleanRelDir = relDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')

    const nodes: FileTreeNode[] = items
      .filter((item) => item.name !== '.' && item.name !== '..')
      .map((item) => {
        const relPath = cleanRelDir ? `${cleanRelDir}/${item.name}` : item.name
        return {
          name: item.name,
          relPath,
          fullPath: joinRemotePath(project.remotePath, relPath),
          isDirectory: item.type === 'd',
          size: item.size,
          mtimeMs: item.modifyTime
        }
      })

    nodes.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })

    return nodes
  }

  public async readRemoteFile(
    project: ProjectConfig,
    relPath: string,
    maxBytes: number
  ): Promise<RemoteFileReadResult> {
    const session = await this.getConnectedClient(project)
    const remoteFullPath = joinRemotePath(project.remotePath, relPath)
    const exists = await session.client.exists(remoteFullPath)
    if (!exists || exists === 'd') {
      return { exists: false, tooLarge: false }
    }
    const stat = await session.client.stat(remoteFullPath)
    if (stat.size > maxBytes) {
      return {
        exists: true,
        tooLarge: true,
        size: stat.size,
        mtimeMs: stat.modifyTime
      }
    }
    const content = await session.client.get(remoteFullPath)
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content))
    return {
      exists: true,
      tooLarge: false,
      size: stat.size,
      mtimeMs: stat.modifyTime,
      buffer
    }
  }

  /**
   * Compare all non-ignored local files against remote files by existence & size/mtime
   * for manual "Full Sync Preview".
   */
  public async scanFullSyncDiff(
    project: ProjectConfig,
    ignoreEngine: IgnoreEngine
  ): Promise<FullSyncDiffItem[]> {
    const session = await this.getConnectedClient(project)
    const diffItems: FullSyncDiffItem[] = []
    const remoteDirCache = new Map<string, Map<string, { size: number; modifyTime: number; isDir: boolean }>>()

    const getRemoteDirMap = async (relDir: string) => {
      if (remoteDirCache.has(relDir)) {
        return remoteDirCache.get(relDir)!
      }
      const map = new Map<string, { size: number; modifyTime: number; isDir: boolean }>()
      const remoteDirPath = joinRemotePath(project.remotePath, relDir)
      try {
        const exists = await session.client.exists(remoteDirPath)
        if (exists === 'd') {
          const list = await session.client.list(remoteDirPath)
          for (const item of list) {
            map.set(item.name, {
              size: item.size,
              modifyTime: item.modifyTime,
              isDir: item.type === 'd'
            })
          }
        }
      } catch {
        // treat missing or unreadable remote dir as empty
      }
      remoteDirCache.set(relDir, map)
      return map
    }

    const walkLocal = async (currentAbsDir: string, relDir: string): Promise<void> => {
      const entries = await fsp.readdir(currentAbsDir, { withFileTypes: true })
      const remoteEntries = await getRemoteDirMap(relDir)

      for (const entry of entries) {
        const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
        const isDir = entry.isDirectory()
        if (ignoreEngine.isIgnored(relPath, isDir)) continue

        const absPath = path.join(currentAbsDir, entry.name)
        if (isDir) {
          await walkLocal(absPath, relPath)
        } else if (entry.isFile()) {
          const localStat = await fsp.stat(absPath)
          const remoteInfo = remoteEntries.get(entry.name)
          if (!remoteInfo || remoteInfo.isDir) {
            diffItems.push({
              relPath,
              localSize: localStat.size,
              reason: 'new'
            })
          } else if (
            remoteInfo.size !== localStat.size ||
            localStat.mtimeMs - remoteInfo.modifyTime > 2000
          ) {
            diffItems.push({
              relPath,
              localSize: localStat.size,
              remoteSize: remoteInfo.size,
              reason: 'modified'
            })
          }
        }
      }
    }

    await walkLocal(project.localPath, '')
    return diffItems
  }
}
