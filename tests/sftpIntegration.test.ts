import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import ssh2, { utils as sshUtils } from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ProjectStore, type SecretCipher } from '../src/main/services/projectStore'
import { SyncOrchestrator } from '../src/main/services/syncOrchestrator'
import { DEFAULT_SYNC_CONFIG } from '../src/shared/types'

const { Server } = ssh2
const { OPEN_MODE, STATUS_CODE } = sshUtils.sftp

interface MockSftpHandle {
  server: InstanceType<typeof Server>
  port: number
  rootDir: string
  close: () => Promise<void>
}

async function startLocalSftpServer(rootDir: string, expectedUser: string, expectedPass: string): Promise<MockSftpHandle> {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' }
  })

  const resolveFs = (remotePath: string): string => {
    const clean = remotePath.replace(/\\/g, '/').replace(/^\/+/, '')
    return path.resolve(rootDir, clean)
  }

  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (
        ctx.method === 'password' &&
        ctx.username === expectedUser &&
        ctx.password === expectedPass
      ) {
        ctx.accept()
      } else {
        ctx.reject(['password'])
      }
    })

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp()
          const openFiles = new Map<number, number>()
          const openDirs = new Map<number, { dirPath: string; read: boolean }>()
          let nextHandleId = 1

          const toHandle = (id: number): Buffer => {
            const b = Buffer.alloc(4)
            b.writeUInt32BE(id, 0)
            return b
          }
          const fromHandle = (buf: Buffer): number => buf.readUInt32BE(0)

          const toAttrs = (st: fs.Stats) => ({
            mode: st.mode,
            uid: st.uid || 0,
            gid: st.gid || 0,
            size: st.size,
            atime: Math.floor(st.atimeMs / 1000),
            mtime: Math.floor(st.mtimeMs / 1000)
          })

          sftp.on('REALPATH', (reqid, reqPath) => {
            const clean = '/' + reqPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
            sftp.name(reqid, [{ filename: clean || '/', longname: clean || '/', attrs: {} as never }])
          })

          const handleStat = (reqid: number, reqPath: string) => {
            try {
              const st = fs.statSync(resolveFs(reqPath))
              sftp.attrs(reqid, toAttrs(st))
            } catch {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            }
          }
          sftp.on('STAT', handleStat)
          sftp.on('LSTAT', handleStat)

          sftp.on('OPENDIR', (reqid, reqPath) => {
            const full = resolveFs(reqPath)
            if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
              return
            }
            const id = nextHandleId++
            openDirs.set(id, { dirPath: full, read: false })
            sftp.handle(reqid, toHandle(id))
          })

          sftp.on('READDIR', (reqid, handleBuf) => {
            const entry = openDirs.get(fromHandle(handleBuf))
            if (!entry || entry.read) {
              sftp.status(reqid, STATUS_CODE.EOF)
              return
            }
            entry.read = true
            const names = fs.readdirSync(entry.dirPath)
            const list = names.map((name) => {
              const st = fs.statSync(path.join(entry.dirPath, name))
              const prefix = st.isDirectory() ? 'd' : '-'
              return {
                filename: name,
                longname: `${prefix}rwxr-xr-x 1 user group ${st.size} Jan 01 00:00 ${name}`,
                attrs: toAttrs(st)
              }
            })
            if (list.length === 0) {
              sftp.status(reqid, STATUS_CODE.EOF)
            } else {
              sftp.name(reqid, list)
            }
          })

          sftp.on('OPEN', (reqid, reqPath, flags) => {
            try {
              const full = resolveFs(reqPath)
              let nodeFlags = 0
              const isWrite = (flags & OPEN_MODE.WRITE) !== 0
              const isRead = (flags & OPEN_MODE.READ) !== 0
              if (isRead && isWrite) nodeFlags |= fs.constants.O_RDWR
              else if (isWrite) nodeFlags |= fs.constants.O_WRONLY
              else nodeFlags |= fs.constants.O_RDONLY

              if (flags & OPEN_MODE.CREAT) nodeFlags |= fs.constants.O_CREAT
              if (flags & OPEN_MODE.TRUNC) nodeFlags |= fs.constants.O_TRUNC
              if (flags & OPEN_MODE.APPEND) nodeFlags |= fs.constants.O_APPEND

              const fd = fs.openSync(full, nodeFlags, 0o666)
              const id = nextHandleId++
              openFiles.set(id, fd)
              sftp.handle(reqid, toHandle(id))
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE)
            }
          })

          sftp.on('FSTAT', (reqid, handleBuf) => {
            const fd = openFiles.get(fromHandle(handleBuf))
            if (fd === undefined) {
              sftp.status(reqid, STATUS_CODE.FAILURE)
              return
            }
            sftp.attrs(reqid, toAttrs(fs.fstatSync(fd)))
          })

          sftp.on('READ', (reqid, handleBuf, offset, length) => {
            const fd = openFiles.get(fromHandle(handleBuf))
            if (fd === undefined) {
              sftp.status(reqid, STATUS_CODE.FAILURE)
              return
            }
            const buf = Buffer.alloc(length)
            const bytesRead = fs.readSync(fd, buf, 0, length, offset)
            if (bytesRead === 0) {
              sftp.status(reqid, STATUS_CODE.EOF)
            } else {
              sftp.data(reqid, buf.subarray(0, bytesRead))
            }
          })

          sftp.on('WRITE', (reqid, handleBuf, offset, data) => {
            const fd = openFiles.get(fromHandle(handleBuf))
            if (fd === undefined) {
              sftp.status(reqid, STATUS_CODE.FAILURE)
              return
            }
            fs.writeSync(fd, data, 0, data.length, offset)
            sftp.status(reqid, STATUS_CODE.OK)
          })

          sftp.on('CLOSE', (reqid, handleBuf) => {
            const id = fromHandle(handleBuf)
            const fd = openFiles.get(id)
            if (fd !== undefined) {
              fs.closeSync(fd)
              openFiles.delete(id)
            }
            openDirs.delete(id)
            sftp.status(reqid, STATUS_CODE.OK)
          })

          sftp.on('MKDIR', (reqid, reqPath) => {
            try {
              fs.mkdirSync(resolveFs(reqPath), { recursive: true })
              sftp.status(reqid, STATUS_CODE.OK)
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE)
            }
          })

          sftp.on('REMOVE', (reqid, reqPath) => {
            try {
              fs.unlinkSync(resolveFs(reqPath))
              sftp.status(reqid, STATUS_CODE.OK)
            } catch {
              sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE)
            }
          })

          sftp.on('RMDIR', (reqid, reqPath) => {
            try {
              fs.rmSync(resolveFs(reqPath), { recursive: true, force: true })
              sftp.status(reqid, STATUS_CODE.OK)
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE)
            }
          })

          sftp.on('RENAME', (reqid, oldPath, newPath) => {
            try {
              fs.renameSync(resolveFs(oldPath), resolveFs(newPath))
              sftp.status(reqid, STATUS_CODE.OK)
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE)
            }
          })
        })
      })
    })
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const addr = server.address() as { port: number }
  return {
    server,
    port: addr.port,
    rootDir,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
  }
}

async function waitForCondition(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`)
}

describe('End-to-End SFTP Auto-Sync Integration', () => {
  let tmpBase: string
  let localProjDir: string
  let remoteRootDir: string
  let storeDir: string
  let mockSftp: MockSftpHandle
  let orchestrator: SyncOrchestrator
  let projectId: string

  const testCipher: SecretCipher = {
    encrypt: (p) => `test:${Buffer.from(p).toString('base64')}`,
    decrypt: (c) => Buffer.from(c.slice(5), 'base64').toString('utf8')
  }

  beforeAll(async () => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'sftp-e2e-'))
    localProjDir = path.join(tmpBase, 'local-app')
    remoteRootDir = path.join(tmpBase, 'remote-srv')
    storeDir = path.join(tmpBase, 'store')

    fs.mkdirSync(localProjDir, { recursive: true })
    fs.mkdirSync(path.join(remoteRootDir, 'app'), { recursive: true })
    fs.mkdirSync(storeDir, { recursive: true })
    fs.writeFileSync(path.join(localProjDir, '.gitignore'), 'secret.env\n', 'utf8')

    mockSftp = await startLocalSftpServer(remoteRootDir, 'devuser', 'devpass123')
    const store = new ProjectStore(storeDir, testCipher)
    orchestrator = new SyncOrchestrator(store)

    const saved = orchestrator.saveProject({
      name: 'AI Test App',
      localPath: localProjDir,
      remotePath: '/app',
      sftp: {
        host: '127.0.0.1',
        port: mockSftp.port,
        username: 'devuser',
        authType: 'password',
        secret: 'devpass123'
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        autoWatch: true,
        debounceMs: 150,
        deleteRemote: false,
        useGitignore: true,
        burstThreshold: 15
      }
    })
    projectId = saved.id
  })

  afterAll(async () => {
    await orchestrator.shutdown()
    await mockSftp.close()
    fs.rmSync(tmpBase, { recursive: true, force: true })
  })

  it('tests SFTP connection with valid and invalid credentials', async () => {
    const okRes = await orchestrator.testConnection(
      projectId,
      {
        host: '127.0.0.1',
        port: mockSftp.port,
        username: 'devuser',
        authType: 'password'
      },
      '/app'
    )
    expect(okRes.ok).toBe(true)
    expect(okRes.remoteExists).toBe(true)

    const badRes = await orchestrator.testConnection(
      undefined,
      {
        host: '127.0.0.1',
        port: mockSftp.port,
        username: 'devuser',
        authType: 'password',
        secret: 'wrong-pass'
      },
      '/app'
    )
    expect(badRes.ok).toBe(false)
  })

  it('auto-uploads external AI file edits, handles atomic rename, and respects .gitignore', async () => {
    const status = await orchestrator.connectProject(projectId)
    expect(status.connectionState).toBe('connected')
    expect(status.watching).toBe(false)

    const watchStatus = await orchestrator.setWatchEnabled(projectId, true)
    expect(watchStatus.watching).toBe(true)

    // 1. Simulate AI writing a new nested file
    const nestedDir = path.join(localProjDir, 'src', 'ai')
    fs.mkdirSync(nestedDir, { recursive: true })
    const aiFileLocal = path.join(nestedDir, 'agent.ts')
    fs.writeFileSync(aiFileLocal, 'export const version = 1;\n', 'utf8')

    // 2. Simulate an ignored file (from .gitignore)
    fs.writeFileSync(path.join(localProjDir, 'secret.env'), 'API_KEY=123', 'utf8')

    const aiFileRemote = path.join(remoteRootDir, 'app', 'src', 'ai', 'agent.ts')
    await waitForCondition(
      () => fs.existsSync(aiFileRemote) && fs.readFileSync(aiFileRemote, 'utf8').includes('version = 1')
    )

    // Ignored file must NOT appear remotely
    expect(fs.existsSync(path.join(remoteRootDir, 'app', 'secret.env'))).toBe(false)

    // 3. Simulate atomic save by external editor (.tmp -> rename)
    const tmpSave = path.join(nestedDir, 'agent.ts.tmp.9988')
    fs.writeFileSync(tmpSave, 'export const version = 2;\n', 'utf8')
    fs.renameSync(tmpSave, aiFileLocal)

    await waitForCondition(() => fs.readFileSync(aiFileRemote, 'utf8').includes('version = 2'))
    expect(fs.existsSync(path.join(remoteRootDir, 'app', 'src', 'ai', 'agent.ts.tmp.9988'))).toBe(false)

    // 4. Verify dual-pane remote listing sees the uploaded directory/file
    const remoteList = await orchestrator.listRemoteDir(projectId, 'src/ai')
    expect(remoteList.some((n) => n.name === 'agent.ts')).toBe(true)
  })

  it('protects remote files in safe delete mode and compares/downloads remote edits cleanly', async () => {
    const safeLocal = path.join(localProjDir, 'keep-safe.txt')
    const safeRemote = path.join(remoteRootDir, 'app', 'keep-safe.txt')
    fs.writeFileSync(safeLocal, 'hello safe', 'utf8')
    await waitForCondition(() => fs.existsSync(safeRemote))

    // Delete locally while deleteRemote = false -> remote MUST stay intact
    fs.unlinkSync(safeLocal)
    await new Promise((r) => setTimeout(r, 700))
    expect(fs.existsSync(safeRemote)).toBe(true)

    // Modify remote directly and check Diff + Download
    fs.writeFileSync(safeRemote, 'hello from remote server\nline 2\n', 'utf8')
    fs.writeFileSync(safeLocal, 'hello from local\nline 2\n', 'utf8')
    // Pause auto-watch briefly so we can assert Diff before auto-upload overwrites remote
    orchestrator.setPaused(projectId, true)
    const diff = await orchestrator.compareFile(projectId, 'keep-safe.txt')
    expect(diff.identical).toBe(false)
    expect(diff.localContent).toContain('hello from local')
    expect(diff.remoteContent).toContain('hello from remote server')

    // Pull remote back to local
    await orchestrator.downloadFile(projectId, 'keep-safe.txt')
    expect(fs.readFileSync(safeLocal, 'utf8')).toContain('hello from remote server')
    orchestrator.setPaused(projectId, false)
  })

  it('browses remote SFTP directories, creates new folders, and falls back smoothly for nonexistent paths', async () => {
    const project = orchestrator.listProjects().find((p) => p.id === projectId)!
    const browseRoot = await orchestrator.browseRemoteDirs(projectId, project.sftp, '/')
    expect(browseRoot.currentPath).toBe('/')
    expect(browseRoot.entries.some((e) => e.name === 'app' && e.isDirectory)).toBe(true)

    const createdPath = await orchestrator.browseRemoteMkdir(
      projectId,
      project.sftp,
      '/deploy/target-v2'
    )
    expect(createdPath).toBe('/deploy/target-v2')

    const browseCreated = await orchestrator.browseRemoteDirs(
      projectId,
      project.sftp,
      '/deploy/target-v2/nonexistent-sub'
    )
    expect(browseCreated.currentPath).toBe('/deploy/target-v2')

    await orchestrator.closeBrowseSession()
  })
})
