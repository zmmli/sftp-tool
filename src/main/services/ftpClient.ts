import { randomUUID } from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs/promises'
import path from 'path'
import { Writable } from 'stream'
import { Client, FTPError, type FileInfo } from 'basic-ftp'
import { defaultPort, type SftpConnectionConfig } from '../../shared/types'

function entry(file: FileInfo) {
  return {
    name: file.name,
    type: file.isDirectory ? 'd' : file.isSymbolicLink ? 'l' : '-',
    size: file.size,
    modifyTime: file.modifiedAt?.getTime() || 0
  }
}

/** One passive FTP connection. All caller paths are absolute, including after CWD/MKD. */
export class FtpClient extends EventEmitter {
  private client = new Client(15000)
  private pending = Promise.resolve()
  private ended = false

  async connect(config: SftpConnectionConfig): Promise<void> {
    if (config.authType !== 'password') throw new Error('FTP 仅支持用户名和密码登录')
    await this.client.access({
      host: config.host,
      port: config.port || defaultPort('ftp'),
      user: config.username,
      password: config.secret ?? '',
      secure: false
    })
    // basic-ftp removes socket listeners as soon as it processes a disconnect.
    const socket = this.client.ftp.socket
    for (const event of ['end', 'error', 'close', 'timeout']) {
      socket.prependOnceListener(event, () => this.notifyClosed())
    }
  }

  private notifyClosed(): void {
    if (this.ended) return
    this.ended = true
    this.emit('close')
  }

  async end(): Promise<void> {
    this.client.close()
    this.notifyClosed()
  }

  // FTP has one control channel. A tree refresh and an upload can arrive together
  // even when the upload queue itself is limited to a single worker.
  private run<T>(task: (client: Client) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      if (this.ended) throw new Error('FTP 连接已关闭')
      try {
        return await task(this.client)
      } finally {
        if (this.client.closed) this.notifyClosed()
      }
    })
    this.pending = result.then(() => undefined, () => undefined)
    return result
  }

  cwd() {
    return this.run((client) => client.pwd())
  }

  private async lookup(client: Client, remote: string) {
    try {
      await client.cd(path.posix.dirname(remote))
    } catch (err) {
      if (err instanceof FTPError && err.code === 550) return undefined
      throw err
    }
    const name = path.posix.basename(remote)
    return (await client.list()).find((file) => file.name === name)
  }

  exists(remote: string) {
    return this.run(async (client) => {
      try {
        await client.cd(remote)
        return 'd'
      } catch (err) {
        if (!(err instanceof FTPError && err.code === 550) || remote === '/') throw err
        const file = await this.lookup(client, remote)
        if (file?.isDirectory) throw err // Exists but not accessible.
        return file ? entry(file).type : false
      }
    })
  }

  list(remote: string) {
    return this.run(async (client) => {
      await client.cd(remote)
      return (await client.list()).map(entry)
    })
  }

  stat(remote: string) {
    return this.run(async (client) => {
      const file = await this.lookup(client, remote)
      if (!file || file.isDirectory) return undefined
      return entry(file)
    })
  }

  // Older LIST responses have no reliable timezone. Prefer MDTM for comparisons.
  lastModified(remote: string) {
    return this.run(async (client) => {
      try {
        return (await client.lastMod(remote)).getTime() || 0
      } catch (err) {
        if (err instanceof FTPError && err.code >= 500) return 0
        throw err
      }
    })
  }

  mkdir(remote: string) {
    return this.run((client) => client.ensureDir(remote))
  }

  rename(from: string, to: string) {
    return this.run((client) => client.rename(from, to))
  }

  delete(remote: string) {
    return this.run((client) => client.remove(remote))
  }

  rmdir(remote: string) {
    return this.run(async (client) => {
      if (remote === '/') throw new Error('不能删除 FTP 根目录')
      const file = await this.lookup(client, remote)
      if (!file?.isDirectory) throw new Error('不能递归删除非目录或符号链接')
      await client.removeDir(remote)
    })
  }

  fastPut(local: string, remote: string) {
    return this.run((client) => client.uploadFrom(local, remote))
  }

  fastGet(remote: string, local: string) {
    return this.run(async (client) => {
      // A missing remote file or a dropped transfer must not truncate a local edit.
      const temp = path.join(path.dirname(local), `.${randomUUID()}.part`)
      try {
        await client.downloadTo(temp, remote)
        await fs.rename(temp, local)
      } finally {
        await fs.rm(temp, { force: true })
      }
    })
  }

  readBuffer(remote: string, maxBytes: number) {
    return this.run(async (client) => {
      const chunks: Buffer[] = []
      let size = 0
      const target = new Writable({
        write(chunk: Buffer, _encoding, done) {
          size += chunk.length
          if (size > maxBytes) return done(new Error('FTP 文件超过预览大小限制'))
          chunks.push(chunk)
          done()
        }
      })
      await client.downloadTo(target, remote)
      return Buffer.concat(chunks)
    })
  }
}
