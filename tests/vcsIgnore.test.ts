import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectStore } from '../src/main/services/projectStore'
import { SyncOrchestrator } from '../src/main/services/syncOrchestrator'
import { DEFAULT_SYNC_CONFIG } from '../src/shared/types'

const cipher = { encrypt: (s: string) => s, decrypt: (s: string) => s }
const dirs: string[] = []
function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vcs-ignore-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function input(localPath: string, remotePath = '') {
  return {
    name: remotePath ? 'share' : 'local', localPath, remotePath,
    sftp: { protocol: remotePath ? 'smb' : 'git', host: '', port: 0, username: '', authType: 'password' },
    sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: false }
  } as const
}

it('merges legacy rules once and keeps protocols, directories and exports isolated', () => {
  const dir = temp()
  const root = temp()
  const old = new ProjectStore(dir, cipher)
  const a = old.saveProject(input(root))
  const b = old.saveProject(input((process.platform === 'win32' ? root.toUpperCase() : root) + '/', temp()))
  const config = path.join(dir, 'sftp-autosync-config.json')
  const raw = JSON.parse(fs.readFileSync(config, 'utf8'))
  delete raw.vcsIgnoredPathsByDirectory
  raw.projects[0].svnIgnoredPaths = ['a', 'shared']
  raw.projects[1].svnIgnoredPaths = ['shared', 'b']
  fs.writeFileSync(config, JSON.stringify(raw))
  const store = new ProjectStore(dir, cipher)
  expect(store.getSvnIgnoredPaths(a.id)).toEqual(['a', 'shared', 'b'])
  expect(store.getSvnIgnoredPaths(b.id)).toEqual(['a', 'shared', 'b'])
  store.setIgnoredPaths(b.id, 'git', ['private'])
  store.setSvnIgnoredPaths(a.id, [])
  expect(store.getIgnoredPaths(a.id, 'git')).toEqual(['private'])
  expect(JSON.stringify(store.listProjects())).not.toContain('private')
  store.deleteProject(a.id)
  const reopened = new ProjectStore(dir, cipher)
  expect(reopened.getSvnIgnoredPaths(b.id)).toEqual([])
  expect(reopened.getIgnoredPaths(b.id, 'git')).toEqual(['private'])
  reopened.saveProject({ ...b, localPath: temp() })
  expect(reopened.getIgnoredPaths(b.id, 'git')).toEqual([])
  expect(reopened.getIgnoredPaths(reopened.saveProject(input(root)).id, 'git')).toEqual(['private'])
})

it('shares Git rules, protects staging, actual commits, renamed paths and all Git uploads', async () => {
  const root = temp()
  const share = temp()
  const store = new ProjectStore(temp(), cipher)
  const sync = new SyncOrchestrator(store)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
  const write = (file: string, content = 'new') => fs.writeFileSync(path.join(root, file), content)
  try {
    git('init', '-q')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.com')
    git('config', 'commit.gpgsign', 'false')
    fs.mkdirSync(path.join(root, 'private'))
    write('private/local.txt', 'old')
    git('add', '-A')
    git('commit', '-qm', 'initial')
    const hash = git('rev-parse', 'HEAD')
    const { id } = sync.saveProject(input(root))
    const smb = sync.saveProject(input(root, share))
    write('private/local.txt')
    write('private/extra.txt')
    write('secret.txt')
    await sync.gitSetIgnored(smb.id, ['private', 'secret.txt'], true)
    expect((await sync.gitStatus(id)).totalChanges).toBe(0)
    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
    await expect(sync.gitStage(id, ['private/local.txt'])).rejects.toThrow(/忽略/)
    expect((await sync.gitUploadChangesToSftp(smb.id)).queuedCount).toBe(0)
    expect((await sync.gitUploadSelectedToSftp(smb.id, ['a/../secret.txt'])).queuedCount).toBe(0)
    expect((await sync.gitUploadCommitToSftp(smb.id, hash)).queuedCount).toBe(0)
    write('private2.txt')
    write('file[0].txt')
    await sync.gitStage(id)
    expect(git('diff', '--cached', '--name-only')).toBe('file[0].txt\nprivate2.txt')
    git('add', 'private/local.txt')
    expect((await sync.gitStatus(smb.id)).ignoredStaged).toEqual(['private/local.txt'])
    await expect(sync.gitCommit(id, 'blocked', { push: true })).rejects.toThrow(/忽略/)
    expect(git('rev-parse', 'HEAD')).toBe(hash)
    expect(git('show', ':private/local.txt')).toBe('new')
    await sync.gitUnstage(id, ['private/local.txt'])
    await sync.gitCommit(id, 'visible only')
    expect(git('show', 'HEAD:private/local.txt')).toBe('old')
    expect(git('show', 'HEAD:private2.txt')).toBe('new')
    write('private/local.txt', 'old')
    git('mv', 'private/local.txt', 'moved.txt')
    await expect(sync.gitCommit(id, 'rename')).rejects.toThrow(/忽略/)
    await sync.gitUnstage(id, ['moved.txt'])
    expect(git('diff', '--cached', '--name-only')).toBe('')
    await sync.gitSetIgnored(id, ['private', 'secret.txt'], false)
    expect((await sync.gitStatus(smb.id)).ignoredPaths).toEqual([])
    const notified = vi.fn()
    sync.on('local-changed', notified)
    await sync.gitAddToGitignore(id, 'secret.txt')
    expect(notified).toHaveBeenCalledWith({ projectId: smb.id })
    expect((await sync.gitStatus(smb.id)).unstaged.map((i) => i.path)).not.toContain('secret.txt')
    notified.mockClear()
    write('.gitignore', 'private/extra.txt')
    await vi.waitFor(() => expect(notified).toHaveBeenCalledWith({ projectId: id }), { timeout: 4000 })
    notified.mockClear()
    fs.unlinkSync(path.join(root, '.gitignore'))
    await vi.waitFor(() => expect(notified).toHaveBeenCalledWith({ projectId: smb.id }), { timeout: 4000 })
  } finally {
    await sync.shutdown()
  }
})

it('keeps ignored paths out of large literal staging lists and shows conflicts inside ignored folders', async () => {
  const root = temp()
  const sync = new SyncOrchestrator(new ProjectStore(temp(), cipher))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
  try {
    git('init', '-q')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.com')
    git('config', 'commit.gpgsign', 'false')
    const { id } = sync.saveProject(input(root))
    fs.mkdirSync(path.join(root, 'private'))
    const secret = path.join(root, 'private/conflict.txt')
    fs.writeFileSync(secret, 'base')
    git('add', '-A')
    git('commit', '-qm', 'base')
    const main = git('branch', '--show-current')
    git('checkout', '-qb', 'other-branch')
    fs.writeFileSync(secret, 'other')
    git('commit', '-qam', 'other')
    git('checkout', '-q', main)
    fs.writeFileSync(secret, 'main')
    await sync.gitSetIgnored(id, ['private'], true)
    for (let i = 0; i < 240; i++) {
      fs.writeFileSync(path.join(root, 'test [file] ' + 'long'.repeat(22) + i + '.txt'), 'data')
    }
    const staged = await sync.gitStage(id)
    expect(staged.ignoredStaged).toEqual([])
    expect(staged.staged).toHaveLength(240)
    git('commit', '-qam', 'main')
    expect(() => git('merge', 'other-branch')).toThrow()
    const status = await sync.gitStatus(id)
    expect(status.conflicted.map((c) => c.path)).toEqual(['private/conflict.txt'])
    expect(status.totalChanges).toBe(1)
    await expect(sync.gitCommit(id, 'blocked')).rejects.toThrow(/冲突/)
  } finally {
    await sync.shutdown()
  }
})
