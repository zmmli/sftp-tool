import { spawn, spawnSync } from 'child_process'
import { once } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createInterface } from 'readline'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectStore } from '../src/main/services/projectStore'
import { SyncOrchestrator } from '../src/main/services/syncOrchestrator'
import { DEFAULT_SYNC_CONFIG, type ProjectInput } from '../src/shared/types'

const python = process.env.FTP_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const hasFtpServer = spawnSync(python, ['-c', 'import pyftpdlib'], { windowsHide: true }).status === 0
const serverScript = `
import sys
from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import FTPHandler
from pyftpdlib.servers import FTPServer
auth = DummyAuthorizer()
auth.add_user("dev", "ftp-test", sys.argv[1], perm="elradfmwMT")
FTPHandler.authorizer = auth
FTPHandler.auth_failed_timeout = 0
FTPHandler.timeout = 3
if sys.argv[2] == "LIST":
    FTPHandler.proto_cmds.pop("MLST", None)
    FTPHandler.proto_cmds.pop("MLSD", None)
server = FTPServer(("127.0.0.1", 0), FTPHandler)
print(server.socket.getsockname()[1], flush=True)
server.serve_forever()
`

const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!()
})

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ftp-sync-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const local = path.join(dir, 'local')
  const remote = path.join(dir, 'remote')
  fs.mkdirSync(local)
  fs.mkdirSync(remote)
  const store = new ProjectStore(dir, {
    encrypt: (value) => Buffer.from(value).toString('base64'),
    decrypt: (value) => Buffer.from(value, 'base64').toString()
  })
  const app = new SyncOrchestrator(store)
  cleanup.push(() => app.shutdown())
  const input: ProjectInput = {
    name: 'FTP test',
    localPath: local,
    remotePath: '/site',
    sftp: {
      protocol: 'ftp', host: '127.0.0.1', port: 0, username: 'dev',
      authType: 'password', secret: 'ftp-test'
    },
    sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: false, debounceMs: 100 }
  }
  return { dir, local, remote, app, input, store }
}

async function startServer(listMode = 'MLSD') {
  const env = fixture()
  const proc = spawn(python, ['-c', serverScript, env.remote, listMode], { windowsHide: true })
  const exited = once(proc, 'exit')
  cleanup.push(async () => {
    proc.kill()
    await exited
  })
  let errors = ''
  proc.stderr.on('data', (chunk) => { errors += chunk })
  const output = createInterface({ input: proc.stdout })
  const first = await output[Symbol.asyncIterator]().next()
  if (first.done) throw new Error(errors || 'FTP test server did not start')
  env.input.sftp.port = Number(first.value)
  return env
}

describe('FTP project settings', () => {
  it('uses port 21, keeps the protocol across edits and rejects SSH access', async () => {
    const { app, input, store } = fixture()
    const saved = app.saveProject(input)
    expect(saved.sftp).toMatchObject({ protocol: 'ftp', port: 21, hasSecret: true })
    expect(saved.sftp.secret).toBeUndefined()
    expect(saved.sync.concurrency).toBe(1)
    app.updateProjectRemotePath(saved.id, '/new')
    app.addIgnorePattern(saved.id, '*.bak')
    expect(store.getProjectWithSecret(saved.id)?.sftp).toMatchObject({
      protocol: 'ftp', port: 21, secret: 'ftp-test'
    })
    await expect(app.connectSshTerminal(saved.id)).rejects.toThrow(/FTP/)
    expect(() => app.saveProject({
      ...input, sftp: { ...input.sftp, authType: 'privateKey' }
    })).toThrow(/FTP/)
  })

  it('reads a legacy project as SFTP and clears the stored secret on a protocol change', () => {
    const { dir, input, store } = fixture()
    const saved = store.saveProject({ ...input, sftp: { ...input.sftp, protocol: undefined } })
    const configPath = path.join(dir, 'sftp-autosync-config.json')
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    delete config.projects[0].sftp.protocol
    fs.writeFileSync(configPath, JSON.stringify(config))
    const reloaded = new ProjectStore(dir, { encrypt: String, decrypt: String })
    const old = reloaded.getProjectPublic(saved.id)!
    expect(old.sftp).toMatchObject({ protocol: 'sftp', port: 22, hasSecret: true })
    const ftp = reloaded.saveProject({ ...old, sftp: { ...old.sftp, protocol: 'ftp' } })
    expect(ftp.sftp.hasSecret).toBe(false)
    expect(reloaded.getProjectWithSecret(saved.id)?.sftp.secret).toBeUndefined()
  })
})

// These tests start a real server bound only to loopback when pyftpdlib is available.
describe.skipIf(!hasFtpServer)('Passive FTP integration', () => {
  it('checks passwords, isolates SFTP secrets, browses and creates folders', async () => {
    const { app, input, remote } = await startServer()
    const saved = app.saveProject({ ...input, sftp: { ...input.sftp, protocol: 'sftp' } })
    const ftp = { ...saved.sftp, protocol: 'ftp' as const }
    expect((await app.testConnection(saved.id, ftp, '/')).ok).toBe(false)
    const edited = app.saveProject({ ...input, id: saved.id })
    expect(await app.testConnection(saved.id, edited.sftp, '/')).toMatchObject({ ok: true, remoteExists: true })
    expect(await app.testConnection(saved.id, edited.sftp, '/site')).toMatchObject({ ok: true, remoteExists: false })
    await app.browseRemoteMkdir(saved.id, edited.sftp, '/site/中文 目录')
    const result = await app.browseRemoteDirs(saved.id, edited.sftp, '/site/missing')
    expect(result.currentPath).toBe('/site')
    expect(result.entries[0]).toMatchObject({ name: '中文 目录', isDirectory: true })
    expect(fs.existsSync(path.join(remote, 'site/中文 目录'))).toBe(true)
  })

  it.each(['MLSD', 'LIST'])('handles simultaneous operations, diff and file management using %s', async (mode) => {
    const { app, input, local, remote } = await startServer(mode)
    const { id } = app.saveProject(input)
    const rel = '目录/hello world.txt'
    fs.mkdirSync(path.join(local, '目录'))
    fs.writeFileSync(path.join(local, rel), '文件内容')
    fs.writeFileSync(path.join(local, 'demo.bin'), Buffer.from([0, 1, 2, 255]))
    await app.connectProject(id)
    await Promise.all([
      app.uploadFileImmediate(id, rel), app.uploadFileImmediate(id, 'demo.bin'), app.listRemoteDir(id)
    ])
    expect((await app.listRemoteDir(id, '目录'))[0].relPath).toBe(rel)
    expect(await app.compareFile(id, rel)).toMatchObject({ identical: true, remoteContent: '文件内容' })
    expect(await app.compareFile(id, 'demo.bin')).toMatchObject({ identical: true, isBinary: true })
    expect(await app.scanFullSyncDiff(id)).toEqual([])
    fs.writeFileSync(path.join(local, rel), 'changed')
    expect((await app.scanFullSyncDiff(id))[0]).toMatchObject({ reason: 'modified', relPath: rel })
    await app.downloadFile(id, rel)
    expect(fs.readFileSync(path.join(local, rel), 'utf8')).toBe('文件内容')
    await app.renameRemote(id, rel, '目录/moved.txt')
    await expect(app.downloadFile(id, rel)).rejects.toThrow()
    expect(fs.readFileSync(path.join(local, rel), 'utf8')).toBe('文件内容')
    await app.deleteRemote(id, 'demo.bin', false)
    await app.deleteRemote(id, '目录', true)
    expect(fs.readdirSync(path.join(remote, 'site'))).toEqual([])
    await expect(app.deleteRemote(id, '', true)).rejects.toThrow(/根目录/)
  })

  it('reconnects after idle timeout, watches changes and detaches on a switch to SFTP', async () => {
    const { app, input, local, remote } = await startServer()
    const project = app.saveProject({ ...input, sync: { ...input.sync, autoWatch: true } })
    const { id } = project
    await app.connectProject(id)
    await vi.waitFor(() => expect(app.getRuntimeStatus(id).connectionState).toBe('reconnecting'), { timeout: 7500 })
    await vi.waitFor(() => expect(app.getRuntimeStatus(id).connectionState).toBe('connected'), { timeout: 5000 })
    fs.writeFileSync(path.join(local, 'watch.txt'), 'sync')
    await vi.waitFor(() => {
      expect(fs.readFileSync(path.join(remote, 'site/watch.txt'), 'utf8')).toBe('sync')
    }, { timeout: 5000 })
    app.saveProject({ ...project, sftp: { ...project.sftp, protocol: 'sftp', port: 22 } })
    expect(app.getRuntimeStatus(id)).toMatchObject({ connectionState: 'disconnected', watching: false })
    expect(app.listProjects()[0].sftp.hasSecret).toBe(false)
  })

  it('sends Git changes to FTP and keeps paused uploads off a replacement target', async () => {
    const { app, input, local, remote } = await startServer()
    const project = app.saveProject(input)
    const { id } = project
    await app.gitInit(id)
    fs.writeFileSync(path.join(local, 'index.txt'), 'Git change')
    fs.writeFileSync(path.join(local, 'ignored.log'), 'ignored')
    expect(await app.gitUploadChangesToSftp(id)).toEqual({ queuedCount: 1 })
    await vi.waitFor(() => {
      expect(fs.readFileSync(path.join(remote, 'site/index.txt'), 'utf8')).toBe('Git change')
      expect(app.getQueue(id)).toHaveLength(0)
    }, { timeout: 5000 })
    expect(fs.existsSync(path.join(remote, 'site/ignored.log'))).toBe(false)
    app.setPaused(id, true)
    await app.uploadPaths(id, ['index.txt'])
    expect(app.getQueue(id)).toHaveLength(1)
    app.saveProject({ ...project, sftp: { ...project.sftp, protocol: 'sftp', port: 22 } })
    expect(app.getQueue(id)).toHaveLength(0)
    expect(app.getRuntimeStatus(id).connectionState).toBe('disconnected')
  })
})
