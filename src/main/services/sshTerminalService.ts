import { EventEmitter } from 'events'
import fs from 'fs'
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2'
import type { ProjectConfig, SshTerminalState, SshTerminalStatus } from '../../shared/types'
import type { HostKeyStore } from './hostKeyStore'
import { normalizeRemotePath } from './pathUtils'

interface TerminalSession {
  projectId: string
  client: Client
  stream: ClientChannel | null
  state: SshTerminalState
  error?: string
  history: string
  intentionalClose: boolean
}

const MAX_HISTORY_CHARS = 60_000

function escapePosixSingleQuotes(str: string): string {
  return `'${str.replace(/'/g, `'\\''`)}'`
}

export class SshTerminalService extends EventEmitter {
  private sessions = new Map<string, TerminalSession>()
  private hostKeys?: HostKeyStore

  constructor(hostKeys?: HostKeyStore) {
    super()
    this.hostKeys = hostKeys
  }

  private buildConnectConfig(project: ProjectConfig): ConnectConfig {
    const sftp = project.sftp
    const config: ConnectConfig = {
      host: sftp.host,
      port: sftp.port || 22,
      username: sftp.username,
      readyTimeout: 15000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 4
    }

    if (this.hostKeys) {
      const store = this.hostKeys
      const host = sftp.host
      const port = sftp.port || 22
      config.hostVerifier = (key: Buffer) => store.verify(host, port, key)
    }

    if (sftp.authType === 'privateKey') {
      if (!sftp.privateKeyPath) {
        throw new Error('未配置 SSH 私钥文件路径')
      }
      if (!fs.existsSync(sftp.privateKeyPath)) {
        throw new Error(`找不到私钥文件: ${sftp.privateKeyPath}`)
      }
      config.privateKey = fs.readFileSync(sftp.privateKeyPath)
      if (sftp.secret) {
        config.passphrase = sftp.secret
      }
    } else {
      config.password = sftp.secret ?? ''
    }

    return config
  }

  private emitState(projectId: string, state: SshTerminalState, error?: string): void {
    const sess = this.sessions.get(projectId)
    if (sess) {
      sess.state = state
      sess.error = error
    }
    this.emit('state', { projectId, state, error })
  }

  private appendHistory(sess: TerminalSession, chunk: string): void {
    sess.history += chunk
    if (sess.history.length > MAX_HISTORY_CHARS) {
      sess.history = sess.history.slice(sess.history.length - MAX_HISTORY_CHARS)
    }
  }

  public getStatus(projectId: string): SshTerminalStatus {
    const sess = this.sessions.get(projectId)
    if (!sess) {
      return { projectId, state: 'disconnected', history: '' }
    }
    return {
      projectId,
      state: sess.state,
      error: sess.error,
      history: sess.history
    }
  }

  public async connect(
    project: ProjectConfig,
    cols = 100,
    rows = 28
  ): Promise<SshTerminalStatus> {
    const proto = project.sftp.protocol ?? 'sftp'
    if (proto !== 'sftp') throw new Error(`当前模式（${proto.toUpperCase()}）不支持 SSH 终端`)
    const existing = this.sessions.get(project.id)
    if (existing && (existing.state === 'connected' || existing.state === 'connecting')) {
      return this.getStatus(project.id)
    }

    if (existing) {
      this.disconnect(project.id)
    }

    const client = new Client()
    const session: TerminalSession = {
      projectId: project.id,
      client,
      stream: null,
      state: 'connecting',
      history: '',
      intentionalClose: false
    }
    this.sessions.set(project.id, session)
    this.emitState(project.id, 'connecting')

    const connectConfig = this.buildConnectConfig(project)

    return new Promise<SshTerminalStatus>((resolve, reject) => {
      let settled = false

      const fail = (err: Error) => {
        if (this.sessions.get(project.id) !== session) return
        const mismatch = this.hostKeys?.consumeMismatchMessage(
          project.sftp.host,
          project.sftp.port || 22
        )
        const msg = mismatch || err.message || 'SSH 连接失败'
        this.emitState(project.id, 'error', msg)
        try {
          client.end()
        } catch {
          // ignore
        }
        if (!settled) {
          settled = true
          reject(new Error(msg))
        }
      }

      client.on('error', (err) => {
        fail(err)
      })

      client.on('close', () => {
        if (this.sessions.get(project.id) !== session) return
        session.stream = null
        if (!session.intentionalClose && session.state === 'connected') {
          const notice = '\r\n\x1b[33m[SSH 连接已断开]\x1b[0m\r\n'
          this.appendHistory(session, notice)
          this.emit('data', { projectId: project.id, data: notice })
        }
        if (session.state !== 'error') {
          this.emitState(project.id, 'disconnected')
        }
      })

      client.on('ready', () => {
        if (this.sessions.get(project.id) !== session || session.intentionalClose) {
          client.end()
          return
        }

        client.shell(
          {
            term: 'xterm-256color',
            cols: Math.max(20, cols),
            rows: Math.max(5, rows)
          },
          (err, stream) => {
            if (err) {
              fail(err)
              return
            }

            session.stream = stream
            this.emitState(project.id, 'connected')

            const forwardData = (buf: Buffer | string) => {
              const str = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)
              this.appendHistory(session, str)
              this.emit('data', { projectId: project.id, data: str })
            }

            stream.on('data', forwardData)
            stream.stderr.on('data', forwardData)

            stream.on('close', () => {
              if (this.sessions.get(project.id) !== session) return
              session.stream = null
              try {
                client.end()
              } catch {
                // ignore
              }
              this.emitState(project.id, 'disconnected')
            })

            // Automatically cd into project remote directory if configured
            const normRemote = normalizeRemotePath(project.remotePath)
            if (normRemote && normRemote !== '/') {
              setTimeout(() => {
                if (session.stream && session.state === 'connected') {
                  session.stream.write(`cd ${escapePosixSingleQuotes(normRemote)} 2>/dev/null\n`)
                }
              }, 220)
            }

            if (!settled) {
              settled = true
              resolve(this.getStatus(project.id))
            }
          }
        )
      })

      try {
        client.connect(connectConfig)
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  public write(projectId: string, data: string): void {
    const sess = this.sessions.get(projectId)
    if (!sess?.stream || sess.state !== 'connected') return
    sess.stream.write(data)
  }

  public resize(projectId: string, cols: number, rows: number): void {
    const sess = this.sessions.get(projectId)
    if (!sess?.stream || sess.state !== 'connected') return
    try {
      sess.stream.setWindow(Math.max(5, rows), Math.max(20, cols), 0, 0)
    } catch {
      // ignore resize race errors
    }
  }

  public clearHistory(projectId: string): void {
    const sess = this.sessions.get(projectId)
    if (sess) {
      sess.history = ''
    }
  }

  public disconnect(projectId: string): void {
    const sess = this.sessions.get(projectId)
    if (!sess) return
    sess.intentionalClose = true
    try {
      sess.stream?.close()
    } catch {
      // ignore
    }
    try {
      sess.client.end()
    } catch {
      // ignore
    }
    sess.stream = null
    this.emitState(projectId, 'disconnected')
  }

  public disconnectAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.disconnect(id)
    }
    this.sessions.clear()
  }
}
