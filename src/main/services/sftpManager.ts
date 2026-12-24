import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import SftpClient from 'ssh2-sftp-client'
import { defaultPort, isRemoteSyncProtocol, protocolLabel, sameLogin } from '../../shared/types'
import { FtpClient } from './ftpClient'
import { SmbClient } from './smbClient'
import type {
  ConnectionState,
  FileTreeNode,
  FullSyncDiffItem,
  ProjectConfig,
  RemoteBrowseEntry,
  RemoteBrowseResult,
  RemoteSyncDiffItem,
  SftpConnectionConfig
} from '../../shared/types'
import type { HostKeyStore } from './hostKeyStore'
import type { IgnoreEngine } from './ignoreEngine'
import {
  joinRemotePath,
  joinSmbPath,
  normalizeRemotePath,
  normalizeSmbPath,
  remoteDirname,
  resolveLocalPath,
  smbDirname
} from './pathUtils'

type TransferClient = SftpClient | FtpClient | SmbClient

function createClient(config: SftpConnectionConfig): TransferClient {
  if (config.protocol === 'ftp') return new FtpClient()
  if (config.protocol === 'smb') return new SmbClient()
  return new SftpClient()
}

function normalizeTargetPath(config: SftpConnectionConfig, targetPath: string): string {
  return config.protocol === 'smb' ? normalizeSmbPath(targetPath) : normalizeRemotePath(targetPath)
}

function joinTargetPath(config: SftpConnectionConfig, basePath: string, relPath: string): string {
  return config.protocol === 'smb' ? joinSmbPath(basePath, relPath) : joinRemotePath(basePath, relPath)
}

function targetDirname(config: SftpConnectionConfig, fullPath: string): string {
  return config.protocol === 'smb' ? smbDirname(fullPath) : remoteDirname(fullPath)
}

interface SessionEntry {
  project: ProjectConfig
  client: TransferClient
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
  client: TransferClient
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
    const mismatch =
      (sftp.protocol ?? 'sftp') === 'sftp' &&
      this.hostKeys?.consumeMismatchMessage(sftp.host, sftp.port || 22)
    if (mismatch) {
      return new Error(mismatch)
    }
    return err instanceof Error ? err : new Error(String(err))
  }

  private async openClient(
    client: TransferClient,
    config: SftpConnectionConfig,
    remotePath?: string
  ): Promise<void> {
    try {
      if (client instanceof SmbClient) {
        await client.connect(remotePath ?? '')
      } else if (client instanceof FtpClient) {
        await client.connect(config)
      } else {
        await client.connect(this.buildConnectOptions(config))
      }
    } catch (err) {
      await client.end().catch(() => undefined)
      throw this.enrichConnectError(config, err)
    }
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
    if (!isRemoteSyncProtocol(sftp.protocol)) {
      return { ok: true, remoteExists: false, message: '纯 Git 项目无需远程连接。' }
    }
    const client = createClient(sftp)
    try {
      await this.openClient(client, sftp, remotePath)
      const normRemote = normalizeTargetPath(sftp, remotePath)
      const exists = await client.exists(normRemote)
      if (!exists) {
        return {
          ok: true,
          remoteExists: false,
          message: `连接成功，但目标目录 ${normRemote} 尚不存在（上传时可自动创建）。`
        }
      }
      if (exists !== 'd') {
        return {
          ok: false,
          remoteExists: true,
          message: `目标路径 ${normRemote} 已存在但不是目录。`
        }
      }
      // Verify passive data connections (FTP) or share readability (SMB).
      if (client instanceof FtpClient || client instanceof SmbClient) await client.list(normRemote)
      return {
        ok: true,
        remoteExists: true,
        message: `${protocolLabel(sftp)} 可用，目标目录 ${normRemote} 可正常访问。`
      }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    } finally {
      await client.end().catch(() => undefined)
    }
  }

  public async connect(project: ProjectConfig): Promise<void> {
    if (!isRemoteSyncProtocol(project.sftp.protocol)) {
      throw new Error('纯 Git 项目无需连接远程服务器')
    }
    let session = this.sessions.get(project.id)
    const oldClient = session?.client
    if (session) {
      if (!sameLogin(session.project.sftp, project.sftp)) throw new Error('项目连接已更改，请重新连接')
      if (session.state === 'connected') return
      if (session.connectPromise) return session.connectPromise
      session.project = project
      session.client = createClient(project.sftp)
      if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer)
        session.reconnectTimer = undefined
      }
    } else {
      session = {
        project,
        client: createClient(project.sftp),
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
    const client = currentSession.client

    currentSession.connectPromise = (async () => {
      this.setState(project.id, currentSession.reconnectAttempt > 0 ? 'reconnecting' : 'connecting')
      try {
        if (oldClient) await oldClient.end().catch(() => undefined)
        if (currentSession.intentionalDisconnect) throw new Error('连接已取消')
        currentSession.ensuredDirs.clear()
        currentSession.mkdirInFlight.clear()

        await this.openClient(client, project.sftp, project.remotePath)
        if (currentSession.intentionalDisconnect) {
          await client.end()
          throw new Error('连接已取消')
        }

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
        if (!currentSession.intentionalDisconnect) {
          this.setState(project.id, 'error', err instanceof Error ? err.message : String(err))
        }
        throw err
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
        if (session.intentionalDisconnect) return
        const errMsg = err instanceof Error ? err.message : String(err)
        if (session.reconnectAttempt < 8) {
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
    this.sessions.delete(projectId)
    this.setState(projectId, 'disconnected')
    try {
      await session.client.end()
    } catch {
      // ignore
    }
    session.ensuredDirs.clear()
    session.mkdirInFlight.clear()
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
      sftp.protocol ?? 'sftp',
      sftp.host.trim(),
      String(sftp.port || defaultPort(sftp.protocol)),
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

  private async getOrCreateBrowseSession(
    sftp: SftpConnectionConfig,
    initialPath?: string
  ): Promise<BrowseSessionEntry> {
    const fp = this.computeBrowseFingerprint(sftp) + (sftp.protocol === 'smb' ? `|${normalizeSmbPath(initialPath ?? '')}` : '')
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

    const client = createClient(sftp)
    await this.openClient(client, sftp, initialPath)

    let homePath = sftp.protocol === 'smb' ? normalizeSmbPath(initialPath ?? '') || '/' : '/'
    try {
      const cwd = await client.cwd()
      if (cwd) {
        homePath = normalizeTargetPath(sftp, cwd)
      }
    } catch {
      // keep fallback homePath
    }

    const entry: BrowseSessionEntry = {
      fingerprint: fp,
      client,
      homePath,
      idleTimer: setTimeout(() => {
        void this.closeBrowseSession()
      }, 60000)
    }

    const close = () => {
      clearTimeout(entry.idleTimer)
      if (this.browseSession === entry) this.browseSession = null
    }
    client.on('end', close)
    client.on('close', close)

    this.browseSession = entry
    return entry
  }

  public async browseRemoteDirs(
    sftp: SftpConnectionConfig,
    targetPath?: string
  ): Promise<RemoteBrowseResult> {
    const run = async (): Promise<RemoteBrowseResult> => {
      const session = await this.getOrCreateBrowseSession(sftp, targetPath)
      const desired =
        targetPath && targetPath.trim()
          ? normalizeTargetPath(sftp, targetPath)
          : session.homePath

      // If requested path does not exist yet (e.g. default /var/www/app), walk up until an existing dir is found
      let resolved = desired
      for (let i = 0; i < 12; i++) {
        const exists = await session.client.exists(resolved)
        if (exists === 'd') break
        const parent = targetDirname(sftp, resolved)
        if (resolved === '/' || parent === resolved) break
        resolved = parent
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
          fullPath: joinTargetPath(sftp, resolved, item.name),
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
    const norm = normalizeTargetPath(sftp, remoteDirPath)
    const run = async (): Promise<string> => {
      const parent = targetDirname(sftp, norm)
      const session = await this.getOrCreateBrowseSession(
        sftp,
        sftp.protocol === 'smb' ? parent : undefined
      )
      const exists = await session.client.exists(norm)
      if (!exists) {
        await session.client.mkdir(norm, true)
      } else if (exists !== 'd') {
        throw new Error('同名文件已存在，无法创建目录')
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
      throw new Error(`${protocolLabel(project.sftp)} 未连接`)
    }
    if (!sameLogin(ready.project.sftp, project.sftp)) throw new Error('项目连接已更改，请重新连接')
    ready.project = project
    return ready
  }

  public async ensureRemoteDir(project: ProjectConfig, remoteDir: string): Promise<void> {
    const session = await this.getConnectedClient(project)
    await this.ensureSessionDir(session, remoteDir)
  }

  private async ensureSessionDir(session: SessionEntry, remoteDir: string): Promise<void> {
    const norm = normalizeTargetPath(session.project.sftp, remoteDir)
    const isRoot =
      norm === '/' ||
      /^[a-zA-Z]:\\$/.test(norm) ||
      /^\\\\[^\\]+\\[^\\]+\\?$/.test(norm)
    if (isRoot || session.ensuredDirs.has(norm)) return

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
        } else if (exists !== 'd') {
          throw new Error(`目标路径不是目录：${norm}`)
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
    const remoteFullPath = joinTargetPath(project.sftp, project.remotePath, relPath)
    const parentDir = targetDirname(project.sftp, remoteFullPath)

    const stat = await fsp.stat(localFullPath)
    await this.ensureSessionDir(session, parentDir)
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
    const remoteFullPath = joinTargetPath(project.sftp, project.remotePath, relPath)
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
    const remoteFullPath = joinTargetPath(project.sftp, project.remotePath, relPath)
    if (remoteFullPath === normalizeTargetPath(project.sftp, project.remotePath)) {
      throw new Error('不能删除项目的目标根目录')
    }
    const exists = await session.client.exists(remoteFullPath)
    if (!exists) return false

    if (exists === 'd' || isDirectory) {
      await session.client.rmdir(remoteFullPath, true)
      session.ensuredDirs.clear()
    } else {
      await session.client.delete(remoteFullPath, true)
    }
    return true
  }

  public async mkdirRemote(project: ProjectConfig, relDir: string): Promise<string> {
    const remoteFullPath = joinTargetPath(project.sftp, project.remotePath, relDir)
    await this.ensureRemoteDir(project, remoteFullPath)
    return remoteFullPath
  }

  public async renameRemote(
    project: ProjectConfig,
    oldRelPath: string,
    newRelPath: string
  ): Promise<void> {
    const session = await this.getConnectedClient(project)
    const from = joinTargetPath(project.sftp, project.remotePath, oldRelPath)
    const to = joinTargetPath(project.sftp, project.remotePath, newRelPath)
    await session.client.rename(from, to)
    session.ensuredDirs.clear()
  }

  public async listRemoteDir(
    project: ProjectConfig,
    relDir = '',
    ignoreEngine?: IgnoreEngine
  ): Promise<FileTreeNode[]> {
    const session = await this.getConnectedClient(project)
    const targetRemoteDir = joinTargetPath(project.sftp, project.remotePath, relDir)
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
        const isDirectory = item.type === 'd'
        const ignored = ignoreEngine ? ignoreEngine.isIgnored(relPath, isDirectory) : false
        return {
          name: item.name,
          relPath,
          fullPath: joinTargetPath(project.sftp, project.remotePath, relPath),
          isDirectory,
          size: item.size,
          mtimeMs: item.modifyTime,
          ignored,
          syncBadge: ignored ? 'ignored' : undefined
        }
      })

    nodes.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })

    return nodes
  }

  /**
   * Recursively collect all non-ignored remote file relative paths under relTarget.
   */
  public async collectRemoteFilesRecursive(
    project: ProjectConfig,
    relTarget: string,
    ignoreEngine: IgnoreEngine
  ): Promise<{ files: string[]; skippedCount: number }> {
    const session = await this.getConnectedClient(project)
    const cleanRel = relTarget.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const targetFull = joinTargetPath(project.sftp, project.remotePath, cleanRel)
    const exists = await session.client.exists(targetFull)
    if (!exists) {
      return { files: [], skippedCount: 0 }
    }
    if (exists !== 'd') {
      if (cleanRel && ignoreEngine.isIgnored(cleanRel, false)) {
        return { files: [], skippedCount: 1 }
      }
      return { files: cleanRel ? [cleanRel] : [], skippedCount: 0 }
    }

    const files: string[] = []
    let skippedCount = 0

    const walk = async (relDir: string): Promise<void> => {
      const remoteDir = joinTargetPath(project.sftp, project.remotePath, relDir)
      const list = await session.client.list(remoteDir)
      for (const item of list) {
        if (item.name === '.' || item.name === '..') continue
        const relPath = relDir ? `${relDir}/${item.name}` : item.name
        const isDir = item.type === 'd'
        if (ignoreEngine.isIgnored(relPath, isDir)) {
          skippedCount += 1
          continue
        }
        if (isDir) {
          await walk(relPath)
        } else {
          files.push(relPath)
        }
      }
    }

    await walk(cleanRel)
    return { files, skippedCount }
  }

  public async readRemoteFile(
    project: ProjectConfig,
    relPath: string,
    maxBytes: number
  ): Promise<RemoteFileReadResult> {
    const session = await this.getConnectedClient(project)
    const remoteFullPath = joinTargetPath(project.sftp, project.remotePath, relPath)
    const { client } = session
    if (!(client instanceof FtpClient)) {
      const exists = await client.exists(remoteFullPath)
      if (!exists || exists === 'd') return { exists: false, tooLarge: false }
    }
    const stat = await client.stat(remoteFullPath)
    if (!stat) return { exists: false, tooLarge: false }
    const mtimeMs = !stat.modifyTime && client instanceof FtpClient
      ? await client.lastModified(remoteFullPath)
      : stat.modifyTime
    if (stat.size > maxBytes) {
      return {
        exists: true,
        tooLarge: true,
        size: stat.size,
        mtimeMs
      }
    }
    const content =
      client instanceof FtpClient || client instanceof SmbClient
        ? await client.readBuffer(remoteFullPath, maxBytes)
        : await client.get(remoteFullPath)
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content))
    return {
      exists: true,
      tooLarge: false,
      size: stat.size,
      mtimeMs,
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
      const remoteDirPath = joinTargetPath(project.sftp, project.remotePath, relDir)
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
      } catch (err) {
        if (session.client instanceof FtpClient) throw err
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
          if (
            remoteInfo && !remoteInfo.isDir && !remoteInfo.modifyTime &&
            remoteInfo.size === localStat.size && session.client instanceof FtpClient
          ) {
            const remotePath = joinTargetPath(project.sftp, project.remotePath, relPath)
            remoteInfo.modifyTime = await session.client.lastModified(remotePath)
          }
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

  /**
   * Compare all non-ignored remote files against local files by existence & size/mtime
   * for manual "Reverse Sync Preview" (Remote / SMB -> Local).
   */
  public async scanRemoteSyncDiff(
    project: ProjectConfig,
    ignoreEngine: IgnoreEngine
  ): Promise<RemoteSyncDiffItem[]> {
    const session = await this.getConnectedClient(project)
    const diffItems: RemoteSyncDiffItem[] = []

    const walkRemote = async (relDir: string): Promise<void> => {
      const remoteDirPath = joinTargetPath(project.sftp, project.remotePath, relDir)
      const exists = await session.client.exists(remoteDirPath)
      if (exists !== 'd') return

      const list = await session.client.list(remoteDirPath)
      for (const item of list) {
        if (item.name === '.' || item.name === '..') continue
        const relPath = relDir ? `${relDir}/${item.name}` : item.name
        const isDir = item.type === 'd'
        if (ignoreEngine.isIgnored(relPath, isDir)) continue

        if (isDir) {
          await walkRemote(relPath)
          continue
        }

        const localFullPath = resolveLocalPath(project.localPath, relPath)
        let localStat: import('fs').Stats | null = null
        try {
          const st = await fsp.stat(localFullPath)
          if (st.isFile()) localStat = st
        } catch {
          localStat = null
        }

        if (!localStat) {
          diffItems.push({
            relPath,
            remoteSize: item.size,
            reason: 'new'
          })
          continue
        }

        let remoteMtime = item.modifyTime
        if (
          !remoteMtime &&
          item.size === localStat.size &&
          session.client instanceof FtpClient
        ) {
          const remoteFilePath = joinTargetPath(project.sftp, project.remotePath, relPath)
          remoteMtime = await session.client.lastModified(remoteFilePath)
        }

        if (
          item.size !== localStat.size ||
          remoteMtime - localStat.mtimeMs > 2000
        ) {
          diffItems.push({
            relPath,
            remoteSize: item.size,
            localSize: localStat.size,
            reason: 'modified'
          })
        }
      }
    }

    await walkRemote('')
    return diffItems
  }
}
