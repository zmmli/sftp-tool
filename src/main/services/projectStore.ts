import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import {
  DEFAULT_SYNC_CONFIG,
  defaultPort,
  isLocalOnlyProtocol,
  isNetworkProtocol,
  isTransferProtocol,
  sameLogin,
  type AppSettings,
  type ProjectConfig,
  type ProjectInput,
  type SftpConnectionConfig
} from '../../shared/types'
import { normalizeRemotePath, normalizeSmbPath } from './pathUtils'
import { pathKey } from './vcsIgnore'

type Vcs = 'svn' | 'git'
type DirectoryRules = Partial<Record<Vcs, string[]>>

function directoryKey(localPath: string): string {
  return pathKey(path.resolve(localPath).split(path.sep).join('/'))
}

function uniquePaths(paths: string[]): string[] {
  const unique = new Map<string, string>()
  for (const p of paths) {
    if (typeof p === 'string' && p) unique.set(pathKey(p), p)
  }
  return [...unique.values()]
}

export interface SecretCipher {
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

interface StoredProjectRecord extends Omit<ProjectConfig, 'sftp'> {
  svnIgnoredPaths?: string[]
  sftp: Omit<SftpConnectionConfig, 'secret' | 'hasSecret'> & {
    encryptedSecret?: string
  }
}

interface StoreFileSchema {
  version: number
  settings: AppSettings
  projects: StoredProjectRecord[]
  vcsIgnoredPathsByDirectory: Record<string, DirectoryRules>
}

const DEFAULT_SETTINGS: AppSettings = {
  minimizeToTray: true,
  autoLaunch: false,
  notifyOnError: true,
  linkPaneNavigation: true,
  theme: 'light',
  markdownImageDirMode: 'relative-assets',
  markdownCustomImageDir: 'assets/images',
  markdownImageNamePattern: '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
}

export class ProjectStore {
  private filePath: string
  private cipher: SecretCipher
  private data: StoreFileSchema

  constructor(storageDir: string, cipher: SecretCipher) {
    this.filePath = path.join(storageDir, 'sftp-autosync-config.json')
    this.cipher = cipher
    this.data = this.load()
    // Migrate all projects before the first edit so removing a shared rule is permanent.
    let migrated = false
    for (const project of this.data.projects) {
      if (!Array.isArray(project.svnIgnoredPaths) || !project.localPath) continue
      const key = directoryKey(project.localPath)
      const rules = this.data.vcsIgnoredPathsByDirectory[key] ??= {}
      rules.svn = uniquePaths([...(rules.svn ?? []), ...project.svnIgnoredPaths])
      delete project.svnIgnoredPaths
      migrated = true
    }
    if (migrated) this.persist()
  }

  private load(): StoreFileSchema {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8')
        const parsed = JSON.parse(raw) as Partial<StoreFileSchema>
        return {
          version: parsed.version ?? 1,
          vcsIgnoredPathsByDirectory: parsed.vcsIgnoredPathsByDirectory ?? {},
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
          projects: Array.isArray(parsed.projects) ? parsed.projects : []
        }
      }
    } catch {
      // Fallback to empty config if corrupted
    }
    return {
      version: 1,
      vcsIgnoredPathsByDirectory: {},
      settings: { ...DEFAULT_SETTINGS },
      projects: []
    }
  }

  private persist(): void {
    const dir = path.dirname(this.filePath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const tmpPath = `${this.filePath}.tmp`
    fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8')
    fs.renameSync(tmpPath, this.filePath)
  }

  private toPublicProject(record: StoredProjectRecord): ProjectConfig {
    const { svnIgnoredPaths: _localRules, ...project } = record
    return {
      ...project,
      sftp: {
        protocol: record.sftp.protocol ?? 'sftp',
        host: record.sftp.host,
        port: record.sftp.port,
        username: record.sftp.username,
        authType: record.sftp.authType,
        privateKeyPath: record.sftp.privateKeyPath,
        hasSecret: Boolean(record.sftp.encryptedSecret)
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        ...record.sync,
        ignorePatterns: Array.isArray(record.sync?.ignorePatterns)
          ? record.sync.ignorePatterns
          : [...DEFAULT_SYNC_CONFIG.ignorePatterns]
      }
    }
  }

  public listProjects(): ProjectConfig[] {
    return this.data.projects.map((p) => this.toPublicProject(p))
  }

  public getProjectPublic(id: string): ProjectConfig | undefined {
    const rec = this.data.projects.find((p) => p.id === id)
    return rec ? this.toPublicProject(rec) : undefined
  }

  public getProjectWithSecret(id: string): ProjectConfig | undefined {
    const rec = this.data.projects.find((p) => p.id === id)
    if (!rec) return undefined
    let decryptedSecret: string | undefined
    if (rec.sftp.encryptedSecret) {
      try {
        decryptedSecret = this.cipher.decrypt(rec.sftp.encryptedSecret)
      } catch {
        decryptedSecret = undefined
      }
    }
    const project = this.toPublicProject(rec)
    project.sftp.secret = decryptedSecret
    return project
  }

  public saveProject(input: ProjectInput): ProjectConfig {
    const now = new Date().toISOString()
    const existingIdx = input.id
      ? this.data.projects.findIndex((p) => p.id === input.id)
      : -1
    const existing = existingIdx >= 0 ? this.data.projects[existingIdx] : undefined

    const protocol = input.sftp.protocol ?? 'sftp'
    if (!isTransferProtocol(protocol)) {
      throw new Error('不支持的传输协议')
    }
    if (protocol === 'ftp' && input.sftp.authType !== 'password') {
      throw new Error('FTP 仅支持用户名和密码登录')
    }
    const isNet = isNetworkProtocol(protocol)
    let encryptedSecret = isNet && existing && sameLogin(existing.sftp, input.sftp)
      ? existing.sftp.encryptedSecret
      : undefined
    if (isNet && typeof input.sftp.secret === 'string' && input.sftp.secret.length > 0) {
      encryptedSecret = this.cipher.encrypt(input.sftp.secret)
    } else if (!isNet || input.sftp.hasSecret === false) {
      encryptedSecret = undefined
    }

    const isLocal = isLocalOnlyProtocol(protocol)
    const normalizedRemotePath = isLocal
      ? ''
      : protocol === 'smb'
        ? normalizeSmbPath(input.remotePath)
        : normalizeRemotePath(input.remotePath)

    const requestedPath = path.resolve(input.localPath.trim())
    // Keep the working copy identity stable for case-only edits on Windows.
    const sameDirectory = existing && path.relative(existing.localPath, requestedPath) === ''
    const localPath = sameDirectory ? existing.localPath : requestedPath
    const record: StoredProjectRecord = {
      id: existing?.id ?? input.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      localPath,
      remotePath: normalizedRemotePath,
      sftp: {
        protocol,
        host: isNet ? input.sftp.host.trim() : '',
        port: isNet ? Number(input.sftp.port) || defaultPort(protocol) : 0,
        username: isNet ? input.sftp.username.trim() : '',
        authType: isNet ? input.sftp.authType : 'password',
        privateKeyPath: isNet && input.sftp.authType === 'privateKey'
          ? input.sftp.privateKeyPath?.trim() || undefined
          : undefined,
        encryptedSecret
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        ...input.sync,
        autoWatch: !isLocal && Boolean(input.sync.autoWatch),
        autoConnectOnStartup: !isLocal && Boolean(input.sync.autoConnectOnStartup),
        deleteRemote: !isLocal && Boolean(input.sync.deleteRemote),
        debounceMs: Math.max(100, Number(input.sync.debounceMs) || 350),
        concurrency: protocol === 'ftp' ? 1 : Math.min(10, Math.max(1, Number(input.sync.concurrency) || 3)),
        burstThreshold: Math.max(10, Number(input.sync.burstThreshold) || 50)
      },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }

    if (existingIdx >= 0) {
      this.data.projects[existingIdx] = record
    } else {
      this.data.projects.push(record)
    }

    this.persist()
    return this.toPublicProject(record)
  }

  public getIgnoredPaths(id: string, vcs: Vcs): string[] {
    const project = this.data.projects.find((p) => p.id === id)
    if (!project) return []
    const paths = this.data.vcsIgnoredPathsByDirectory[directoryKey(project.localPath)]?.[vcs]
    return Array.isArray(paths) ? [...paths] : []
  }

  public setIgnoredPaths(id: string, vcs: Vcs, paths: string[]): void {
    const project = this.data.projects.find((p) => p.id === id)
    if (!project) throw new Error('项目不存在')
    const key = directoryKey(project.localPath)
    const all = this.data.vcsIgnoredPathsByDirectory
    const previous = all[key]
    const next = { ...previous }
    if (paths.length) next[vcs] = uniquePaths(paths)
    else delete next[vcs]
    if (next.git || next.svn) all[key] = next
    else delete all[key]
    try {
      this.persist()
    } catch (err) {
      if (previous) all[key] = previous
      else delete all[key]
      throw err
    }
  }

  public getSvnIgnoredPaths(id: string): string[] {
    return this.getIgnoredPaths(id, 'svn')
  }

  public setSvnIgnoredPaths(id: string, paths: string[]): void {
    this.setIgnoredPaths(id, 'svn', paths)
  }

  public deleteProject(id: string): boolean {
    const before = this.data.projects.length
    this.data.projects = this.data.projects.filter((p) => p.id !== id)
    if (this.data.projects.length !== before) {
      this.persist()
      return true
    }
    return false
  }

  public getSettings(): AppSettings {
    return { ...this.data.settings }
  }

  public saveSettings(patch: Partial<AppSettings>): AppSettings {
    this.data.settings = { ...this.data.settings, ...patch }
    this.persist()
    return { ...this.data.settings }
  }
}
