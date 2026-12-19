import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

export interface KnownHostRecord {
  fingerprint: string
  firstSeenAt: string
  lastSeenAt: string
}

interface HostKeyFileSchema {
  version: number
  hosts: Record<string, KnownHostRecord>
}

interface MismatchInfo {
  expected: string
  actual: string
}

export function computeHostKeyFingerprint(keyOrHash: Buffer | string): string {
  if (Buffer.isBuffer(keyOrHash)) {
    const hash = crypto.createHash('sha256').update(keyOrHash).digest('base64').replace(/=+$/, '')
    return `SHA256:${hash}`
  }
  const str = String(keyOrHash).trim()
  return str.startsWith('SHA256:') ? str : `SHA256:${str}`
}

export class HostKeyStore {
  private filePath: string | null
  private hosts: Record<string, KnownHostRecord> = {}
  private lastMismatches = new Map<string, MismatchInfo>()

  constructor(storageDir?: string) {
    this.filePath = storageDir ? path.join(storageDir, 'known-hosts.json') : null
    this.load()
  }

  private hostId(host: string, port: number): string {
    return `${host.trim().toLowerCase()}:${port || 22}`
  }

  private load(): void {
    if (!this.filePath) return
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8')
        const parsed = JSON.parse(raw) as Partial<HostKeyFileSchema>
        if (parsed.hosts && typeof parsed.hosts === 'object') {
          this.hosts = parsed.hosts
        }
      }
    } catch {
      this.hosts = {}
    }
  }

  private persist(): void {
    if (!this.filePath) return
    try {
      const dir = path.dirname(this.filePath)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      const payload: HostKeyFileSchema = { version: 1, hosts: this.hosts }
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
      fs.renameSync(tmp, this.filePath)
    } catch {
      // non-fatal persist error
    }
  }

  /**
   * Trust-On-First-Use (TOFU) host key verifier for ssh2.
   * Records fingerprint on first connection; blocks subsequent connections if fingerprint changes.
   */
  public verify(host: string, port: number, keyOrHash: Buffer | string): boolean {
    const id = this.hostId(host, port)
    const actual = computeHostKeyFingerprint(keyOrHash)
    const now = new Date().toISOString()
    const existing = this.hosts[id]

    if (!existing) {
      this.hosts[id] = {
        fingerprint: actual,
        firstSeenAt: now,
        lastSeenAt: now
      }
      this.lastMismatches.delete(id)
      this.persist()
      return true
    }

    if (existing.fingerprint === actual) {
      existing.lastSeenAt = now
      this.lastMismatches.delete(id)
      this.persist()
      return true
    }

    this.lastMismatches.set(id, { expected: existing.fingerprint, actual })
    return false
  }

  public consumeMismatchMessage(host: string, port: number): string | null {
    const id = this.hostId(host, port)
    const mismatch = this.lastMismatches.get(id)
    if (!mismatch) return null
    this.lastMismatches.delete(id)
    return (
      `SSH 主机指纹校验失败 (${id})！服务器指纹已发生变化，可能存在中间人攻击或服务器重装系统。` +
      `已信任：${mismatch.expected}，当前收到：${mismatch.actual}。` +
      `如确认是服务器合法变更，请在项目设置中点击「重置信任指纹」后重试。`
    )
  }

  public getFingerprint(host: string, port: number): string | null {
    const id = this.hostId(host, port)
    return this.hosts[id]?.fingerprint ?? null
  }

  public resetHost(host: string, port: number): boolean {
    const id = this.hostId(host, port)
    this.lastMismatches.delete(id)
    if (this.hosts[id]) {
      delete this.hosts[id]
      this.persist()
      return true
    }
    return false
  }
}
