import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import {
  DEFAULT_SYNC_CONFIG,
  type AppSettings,
  type ProjectConfig,
  type ProjectInput
} from '../../shared/types'
import { normalizeRemotePath } from './pathUtils'

export interface SecretCipher {
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

interface StoredProjectRecord extends Omit<ProjectConfig, 'sftp'> {
  sftp: {
    host: string
    port: number
    username: string
    authType: 'password' | 'privateKey'
    encryptedSecret?: string
    privateKeyPath?: string
  }
}

interface StoreFileSchema {
  version: number
  settings: AppSettings
  projects: StoredProjectRecord[]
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
  }

  private load(): StoreFileSchema {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8')
        const parsed = JSON.parse(raw) as Partial<StoreFileSchema>
        return {
          version: parsed.version ?? 1,
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
          projects: Array.isArray(parsed.projects) ? parsed.projects : []
        }
      }
    } catch {
      // Fallback to empty config if corrupted
    }
    return {
      version: 1,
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
    return {
      ...record,
      sftp: {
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
    return {
      ...this.toPublicProject(rec),
      sftp: {
        host: rec.sftp.host,
        port: rec.sftp.port,
        username: rec.sftp.username,
        authType: rec.sftp.authType,
        privateKeyPath: rec.sftp.privateKeyPath,
        hasSecret: Boolean(rec.sftp.encryptedSecret),
        secret: decryptedSecret
      }
    }
  }

  public saveProject(input: ProjectInput): ProjectConfig {
    const now = new Date().toISOString()
    const existingIdx = input.id
      ? this.data.projects.findIndex((p) => p.id === input.id)
      : -1
    const existing = existingIdx >= 0 ? this.data.projects[existingIdx] : undefined

    let encryptedSecret = existing?.sftp.encryptedSecret
    if (typeof input.sftp.secret === 'string' && input.sftp.secret.length > 0) {
      encryptedSecret = this.cipher.encrypt(input.sftp.secret)
    } else if (input.sftp.hasSecret === false) {
      encryptedSecret = undefined
    }

    const record: StoredProjectRecord = {
      id: existing?.id ?? input.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      localPath: path.resolve(input.localPath.trim()),
      remotePath: normalizeRemotePath(input.remotePath),
      sftp: {
        host: input.sftp.host.trim(),
        port: Number(input.sftp.port) || 22,
        username: input.sftp.username.trim(),
        authType: input.sftp.authType,
        privateKeyPath: input.sftp.privateKeyPath?.trim() || undefined,
        encryptedSecret
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        ...input.sync,
        debounceMs: Math.max(100, Number(input.sync.debounceMs) || 350),
        concurrency: Math.min(10, Math.max(1, Number(input.sync.concurrency) || 3)),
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
