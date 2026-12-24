import { randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs/promises'
import path from 'path'
import { normalizeSmbPath } from './pathUtils'

export interface SmbListEntry {
  name: string
  type: 'd' | 'l' | '-'
  size: number
  modifyTime: number
}

function wrapSmbError(target: string, err: unknown, action = '访问'): Error {
  const code = (err as NodeJS.ErrnoException)?.code
  if (code === 'ENOENT') {
    return new Error(`无法${action} SMB 目录（路径不存在、已断开挂载或网络盘休眠未恢复）：${target}`)
  }
  if (code === 'ENODEV' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
    return new Error(`SMB 共享盘连接中断或不可达（${code}），请确认网络并重新挂载：${target}`)
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new Error(`没有权限${action} SMB 路径（请检查系统挂载凭证或只读设置）：${target}`)
  }
  if (code === 'UNKNOWN') {
    return new Error(`SMB 挂载盘读写异常（可能已掉线或需要重新输入凭据）：${target}`)
  }
  return err instanceof Error ? err : new Error(String(err))
}

/**
 * Adapter for transferring files to/from a mounted SMB share (drive letter, UNC path, or /Volumes/*).
 * Matches the surface used by SftpManager so upload, download, diff, and directory browsing share one path.
 */
export class SmbClient extends EventEmitter {
  private rootPath = ''
  private closed = false

  async connect(targetRoot: string): Promise<void> {
    const normalized = normalizeSmbPath(targetRoot)
    if (!normalized) {
      throw new Error('请填写 SMB 挂载盘目标目录')
    }
    try {
      const stat = await fs.stat(normalized)
      if (!stat.isDirectory()) {
        throw new Error(`目标路径存在但不是目录：${normalized}`)
      }
    } catch (err) {
      throw wrapSmbError(normalized, err, '访问')
    }
    this.rootPath = normalized
    this.closed = false
  }

  async end(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.emit('close')
  }

  cwd(): Promise<string> {
    return Promise.resolve(this.rootPath || '/')
  }

  async exists(fullPath: string): Promise<'d' | 'l' | '-' | false> {
    try {
      const stat = await fs.lstat(fullPath)
      if (stat.isDirectory()) return 'd'
      if (stat.isSymbolicLink()) {
        try {
          const real = await fs.stat(fullPath)
          if (real.isDirectory()) return 'd'
        } catch {
          // broken symlink
        }
        return 'l'
      }
      return '-'
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT' || code === 'ENOTDIR') return false
      throw err
    }
  }

  async list(dirPath: string): Promise<SmbListEntry[]> {
    let entries: import('fs').Dirent[]
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true })
    } catch (err) {
      throw wrapSmbError(dirPath, err, '读取')
    }
    const results: SmbListEntry[] = []
    for (const entry of entries) {
      if (entry.name === '.' || entry.name === '..') continue
      const full = path.join(dirPath, entry.name)
      try {
        const stat = await fs.stat(full)
        results.push({
          name: entry.name,
          type: stat.isDirectory() ? 'd' : entry.isSymbolicLink() ? 'l' : '-',
          size: stat.size,
          modifyTime: stat.mtimeMs
        })
      } catch {
        // Fallback when stat fails on a restricted or broken entry
        results.push({
          name: entry.name,
          type: entry.isDirectory() ? 'd' : entry.isSymbolicLink() ? 'l' : '-',
          size: 0,
          modifyTime: 0
        })
      }
    }
    return results
  }

  async stat(fullPath: string): Promise<SmbListEntry | undefined> {
    try {
      const stat = await fs.stat(fullPath)
      if (stat.isDirectory()) return undefined
      return {
        name: path.basename(fullPath),
        type: stat.isSymbolicLink() ? 'l' : '-',
        size: stat.size,
        modifyTime: stat.mtimeMs
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
      throw err
    }
  }

  async mkdir(dirPath: string): Promise<void> {
    await fs.mkdir(dirPath, { recursive: true })
  }

  async rename(from: string, to: string): Promise<void> {
    await fs.rename(from, to)
  }

  async delete(fullPath: string): Promise<void> {
    await fs.rm(fullPath, { force: true })
  }

  async rmdir(dirPath: string): Promise<void> {
    await fs.rm(dirPath, { recursive: true, force: true })
  }

  private async copyAtomic(src: string, dest: string): Promise<void> {
    const destDir = path.dirname(dest)
    try {
      await fs.mkdir(destDir, { recursive: true })
    } catch (err) {
      throw wrapSmbError(destDir, err, '创建')
    }
    const temp = path.join(destDir, `.${randomUUID()}.part`)
    try {
      await fs.copyFile(src, temp)
      await fs.rename(temp, dest)
    } catch (err) {
      await fs.rm(temp, { force: true }).catch(() => undefined)
      // Some SMB mounts reject atomic rename over an existing file
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'EEXIST' || code === 'EPERM' || code === 'EXDEV') {
        try {
          await fs.copyFile(src, dest)
          return
        } catch (copyErr) {
          throw wrapSmbError(dest, copyErr, '写入')
        }
      }
      throw wrapSmbError(dest, err, '写入')
    }
  }

  async fastPut(localPath: string, targetPath: string): Promise<void> {
    await this.copyAtomic(localPath, targetPath)
  }

  async fastGet(targetPath: string, localPath: string): Promise<void> {
    await this.copyAtomic(targetPath, localPath)
  }

  async readBuffer(fullPath: string, maxBytes: number): Promise<Buffer> {
    const stat = await fs.stat(fullPath)
    if (stat.size > maxBytes) {
      throw new Error('SMB 文件超过预览大小限制')
    }
    return fs.readFile(fullPath)
  }
}
