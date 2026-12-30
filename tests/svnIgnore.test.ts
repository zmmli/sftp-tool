import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectStore } from '../src/main/services/projectStore'
import { SvnIgnore } from '../src/main/services/svnIgnore'
import { parseSvnStatusXml } from '../src/main/services/svnService'
import { SyncOrchestrator } from '../src/main/services/syncOrchestrator'
import { DEFAULT_SYNC_CONFIG, type SvnStatusResult } from '../src/shared/types'

const cipher = { encrypt: (s: string) => s, decrypt: (s: string) => s }
const tempDirs: string[] = []
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svn-ignore-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const hasSvn = ['svn', 'svnadmin'].every(
  (cmd) => spawnSync(cmd, ['--version', '--quiet'], { windowsHide: true }).status === 0
)

describe('local SVN ignores', () => {
  it('matches whole path segments, keeps conflicts visible and protects recursive targets', () => {
    const status: SvnStatusResult = {
      ...parseSvnStatusXml(`
        <entry path="."><wc-status item="normal" props="modified"/></entry>
        <entry path="tmp/x"><wc-status item="modified"/></entry>
        <entry path="tmp/y"><wc-status item="normal" props="conflicted"/></entry>
        <entry path="tmp2/x"><wc-status item="modified"/></entry>
        <entry path="new"><wc-status item="unversioned"/></entry>
        <entry path="gone"><wc-status item="deleted"/></entry>
      `),
      isWorkingCopy: true, svnAvailable: true, branchLabel: 'trunk', totalChanges: 6
    }
    const rules = new SvnIgnore(['tmp', 'new/hidden', 'gone/hidden'])
    const filtered = rules.filter(status)
    expect(filtered.changes.map((item) => item.path)).toEqual(['.', 'tmp/y', 'tmp2/x', 'gone'])
    expect(filtered.totalChanges).toBe(5)
    expect(filtered.hasConflicts).toBe(true)
    expect(() => rules.checkTargets(status, ['.'], 'commit')).not.toThrow()
    expect(() => rules.checkTargets(status, ['tmp/y'], 'commit')).toThrow()
    expect(() => rules.checkTargets(status, ['new'], 'add')).toThrow()
    expect(() => rules.checkTargets(status, ['gone'], 'commit')).toThrow()
  })

  it('shares rules in the same directory across restarts and edits', () => {
    const dir = tempDir()
    const store = new ProjectStore(dir, cipher)
    const input = {
      name: 'local', localPath: tempDir(), remotePath: '',
      sftp: { protocol: 'svn', host: '', port: 0, username: '', authType: 'password' },
      sync: { ...DEFAULT_SYNC_CONFIG }
    } as const
    const project = store.saveProject(input)
    store.setSvnIgnoredPaths(project.id, ['local.ini'])
    store.saveProject({ ...project, name: 'renamed' })
    const reopened = new ProjectStore(dir, cipher)
    expect(reopened.getSvnIgnoredPaths(project.id)).toEqual(['local.ini'])
    expect(reopened.getProjectPublic(project.id)).not.toHaveProperty('svnIgnoredPaths')
    expect(reopened.getSvnIgnoredPaths(reopened.saveProject(input).id)).toEqual(['local.ini'])
    if (process.platform === 'win32') {
      reopened.saveProject({ ...project, localPath: project.localPath.toUpperCase() })
      expect(reopened.getSvnIgnoredPaths(project.id)).toEqual(['local.ini'])
    }
    reopened.saveProject({ ...project, localPath: tempDir() })
    expect(reopened.getSvnIgnoredPaths(project.id)).toEqual([])
  })

  it('filters SVN row, directory and revision uploads without changing ordinary sync', async () => {
    const store = new ProjectStore(tempDir(), cipher)
    const sync = new SyncOrchestrator(store)
    const wc = tempDir()
    const share = tempDir()
    const remote = (p: string) => path.join(share, 'src', p)
    fs.mkdirSync(path.join(wc, 'src', 'private'), { recursive: true })
    for (const p of ['config.ini', 'private/key.txt', 'code.txt', 'sync-only.log']) {
      fs.writeFileSync(path.join(wc, 'src', p), p)
    }
    try {
      const { id } = sync.saveProject({
        name: 'test', localPath: wc, remotePath: share,
        sftp: { protocol: 'smb', host: '', port: 0, username: '', authType: 'password' },
        sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: false, ignorePatterns: ['*.log'] }
      })
      store.setSvnIgnoredPaths(id, ['src/config.ini', 'src/private'])
      expect(await sync.svnUploadPathToSftp(id, './src/config.ini')).toEqual({ queuedCount: 0 })
      expect(await sync.svnUploadPathToSftp(id, 'src/private')).toEqual({ queuedCount: 0 })
      expect(await sync.svnUploadPathToSftp(id, 'src')).toEqual({ queuedCount: 1 })
      await vi.waitFor(() => expect(fs.readFileSync(remote('code.txt'), 'utf8')).toBe('code.txt'))
      const paths = ['./src/config.ini', 'src\\private\\key.txt', 'src/code.txt', 'src/sync-only.log']
      fs.writeFileSync(path.join(wc, 'src', 'code.txt'), 'updated')
      expect(await sync.svnUploadRevisionToSftp(id, '1', paths)).toEqual({ queuedCount: 1 })
      await vi.waitFor(() => expect(fs.readFileSync(remote('code.txt'), 'utf8')).toBe('updated'))
      expect(fs.readdirSync(path.join(share, 'src'))).toEqual(['code.txt'])
      expect(await sync.uploadPaths(id, ['src/config.ini'])).toEqual({ queuedCount: 1 })
      await vi.waitFor(() => expect(fs.existsSync(remote('config.ini'))).toBe(true))
    } finally {
      await sync.shutdown()
    }
  })

  it('rejects stale session credentials before operating on a new working copy', async () => {
    const sync = new SyncOrchestrator(new ProjectStore(tempDir(), cipher))
    try {
      const project = sync.saveProject({
        name: 'local', localPath: tempDir(), remotePath: '',
        sftp: { protocol: 'svn', host: '', port: 0, username: '', authType: 'password' },
        sync: { ...DEFAULT_SYNC_CONFIG }
      })
      const old = { localPath: project.localPath, username: 'old-user', password: 'test-only' }
      sync.saveProject({ ...project, localPath: tempDir() })
      await expect(sync.svnLog(project.id, 10, old)).rejects.toThrow(/会话凭证/)
      await expect(sync.svnUpdate(project.id, old)).rejects.toThrow(/会话凭证/)
      await expect(sync.svnCommit(project.id, 'test', ['src'], old)).rejects.toThrow(/会话凭证/)
      await expect(sync.svnCheckout(project.id, 'file:///unused', old)).rejects.toThrow(/会话凭证/)
    } finally {
      await sync.shutdown()
    }
  })

  it.runIf(hasSvn)('leaves unchecked tracked children alone and commits a large new tree atomically', async () => {
    const repo = tempDir()
    const wc = tempDir()
    execFileSync('svnadmin', ['create', repo], { windowsHide: true })
    const svn = (...args: string[]) => execFileSync('svn', ['--non-interactive', ...args], {
      cwd: wc, encoding: 'utf8', windowsHide: true
    })
    const sync = new SyncOrchestrator(new ProjectStore(tempDir(), cipher))
    try {
      const { id } = sync.saveProject({
        name: 'local', localPath: wc, remotePath: '',
        sftp: { protocol: 'svn', host: '', port: 0, username: '', authType: 'password' },
        sync: { ...DEFAULT_SYNC_CONFIG }
      })
      await sync.svnCheckout(id, pathToFileURL(repo).href)
      fs.mkdirSync(path.join(wc, 'src'))
      fs.writeFileSync(path.join(wc, 'src/local.ini'), 'original')
      await sync.svnCommit(id, 'initial', ['src'])
      fs.writeFileSync(path.join(wc, 'src/local.ini'), 'private')
      svn('propset', 'test:flag', 'first', 'src')
      await sync.svnCommit(id, 'properties only', ['src'])
      expect(svn('cat', '^/src/local.ini')).toBe('original')
      expect((await sync.svnStatus(id)).changes.map((c) => c.path)).toEqual(['src/local.ini'])
      await sync.svnSetIgnored(id, ['src/local.ini'], true)
      svn('propset', 'test:flag', 'second', 'src')
      fs.mkdirSync(path.join(wc, 'new dir', 'nested'), { recursive: true })
      for (let i = 0; i < 400; i++) {
        const name = `new dir/nested/${'long-name-'.repeat(7)}${i}.txt`
        fs.writeFileSync(path.join(wc, name), 'ok')
      }
      // Some Windows installations have an ANSI code page without CJK support.
      const supportsChinese = process.platform !== 'win32' || /REG_SZ\s+(936|65001)\b/.test(
        execFileSync('reg.exe', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'],
          { windowsHide: true, encoding: 'utf8' })
      )
      const pegFile = `new dir/nested/${supportsChinese ? '配置' : 'config'}@dev.txt`
      fs.writeFileSync(path.join(wc, pegFile), 'ok')
      await sync.svnCommit(id, 'bulk import', ['src', 'new dir'])
      expect(svn('info', '--show-item', 'revision', '^/').trim()).toBe('3')
      expect(svn('cat', pegFile + '@')).toBe('ok')
      expect(svn('cat', '^/src/local.ini')).toBe('original')
      expect((await sync.svnStatus(id)).totalChanges).toBe(0)
    } finally {
      await sync.shutdown()
    }
  })

  it.runIf(hasSvn)('protects root and nested ignore properties without hiding normal edits', async () => {
    const wc = tempDir()
    const repo = tempDir()
    execFileSync('svnadmin', ['create', repo], { windowsHide: true })
    const svn = (...args: string[]) => execFileSync('svn', ['--non-interactive', ...args], {
      cwd: wc, encoding: 'utf8', windowsHide: true
    })
    const sync = new SyncOrchestrator(new ProjectStore(tempDir(), cipher))
    try {
      const project = sync.saveProject({
        name: 'svn', localPath: wc, remotePath: '',
        sftp: { protocol: 'svn', host: '', port: 0, username: '', authType: 'password' },
        sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: false }
      })
      const { id } = project
      const smb = sync.saveProject({ ...project, id: undefined, name: 'smb', remotePath: tempDir(),
        sftp: { ...project.sftp, protocol: 'smb' } })
      await sync.svnCheckout(id, pathToFileURL(repo).href)
      svn('mkdir', 'src')
      svn('propset', 'svn:ignore', '*.old', 'src')
      svn('ci', '-m', 'initial', 'src')
      svn('propset', 'svn:global-ignores', '*.log', '.')
      svn('propdel', 'svn:ignore', 'src')
      fs.writeFileSync(path.join(wc, 'src/code.txt'), 'content')
      const result = await sync.svnStatus(id)
      expect(result.totalChanges).toBe(1)
      expect(result.changes).toEqual([])
      await expect(sync.svnCommit(id, 'stale', ['.'])).rejects.toThrow()
      await expect(sync.svnCommit(id, 'stale', ['src'])).rejects.toThrow()
      await sync.svnSetIgnored(smb.id, ['src/code.txt'], true)
      expect((await sync.svnStatus(id)).totalChanges).toBe(0)
      await sync.svnSetIgnored(id, ['src/code.txt'], false)
      expect((await sync.svnStatus(smb.id)).ignoredPaths).toEqual([])
      svn('propset', 'test:flag', 'yes', 'src')
      const mixed = await sync.svnStatus(id)
      expect(mixed.changes).toMatchObject([{ path: 'src', commitBlocked: expect.stringMatching(/忽略/) }])
      await expect(sync.svnCommit(id, 'mixed', ['src'])).rejects.toThrow(/忽略/)
      await sync.svnCommit(id, 'only file', ['src/code.txt'])
      expect(svn('cat', '^/src/code.txt')).toBe('content')
      expect(svn('propget', 'svn:ignore', '^/src').trim()).toBe('*.old')
      expect(svn('proplist', '^/')).not.toContain('svn:global-ignores')
      expect(svn('propget', 'svn:global-ignores', '.').trim()).toBe('*.log')
      svn('propset', 'svn:ignore', '*.old', 'src')
      svn('update', 'src') // The child commit advanced the directory revision in the repository.
      await sync.svnCommit(id, 'custom only', ['src'])
      expect(svn('propget', 'test:flag', '^/src').trim()).toBe('yes')
      expect((await sync.svnStatus(id)).totalChanges).toBe(0)
    } finally {
      await sync.shutdown()
    }
  })

  it.runIf(hasSvn)('excludes ignored files from SVN add, parent commits and change uploads until restored', async () => {
    const repo = tempDir()
    execFileSync('svnadmin', ['create', repo], { windowsHide: true })
    const store = new ProjectStore(tempDir(), cipher)
    const sync = new SyncOrchestrator(store)
    const wc = tempDir()
    const svn = (...args: string[]) => execFileSync('svn', ['--non-interactive', ...args], {
      cwd: wc, encoding: 'utf8', windowsHide: true
    })
    try {
      const { id } = sync.saveProject({
        name: 'test', localPath: wc, remotePath: tempDir(),
        sftp: { protocol: 'smb', host: '', port: 0, username: '', authType: 'password' },
        sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: false }
      })
      await sync.svnCheckout(id, pathToFileURL(repo).href)
      fs.mkdirSync(path.join(wc, 'src'))
      const tracked = 'src/config@dev.txt'
      const scratch = 'temp file.txt'
      fs.writeFileSync(path.join(wc, tracked), 'original')
      await sync.svnCommit(id, 'initial', ['src'])
      fs.writeFileSync(path.join(wc, tracked), 'private')
      fs.writeFileSync(path.join(wc, scratch), 'scratch')
      const paths = [tracked, scratch]
      await expect(sync.svnSetIgnored(id, [tracked, '../escape'], true)).rejects.toThrow()
      expect(store.getSvnIgnoredPaths(id)).toEqual([])
      const result = await sync.svnSetIgnored(id, paths, true)
      expect(result.totalChanges).toBe(0)
      expect(result.ignoredPaths).toEqual(paths)
      expect((await sync.svnStatus(id)).totalChanges).toBe(0)
      expect(await sync.svnUploadChangesToSftp(id)).toEqual({ queuedCount: 0 })
      await expect(sync.svnAdd(id, [scratch])).rejects.toThrow(/忽略/)
      await expect(sync.svnCommit(id, 'stale', paths)).rejects.toThrow(/忽略/)
      await expect(sync.svnCommit(id, 'empty', [])).rejects.toThrow()
      svn('propset', 'test:flag', 'yes', 'src')
      fs.mkdirSync(path.join(wc, 'new'))
      fs.writeFileSync(path.join(wc, 'new', 'file.txt'), 'ok')
      await sync.svnCommit(id, 'properties and new files', ['src', 'new'])
      expect(svn('cat', '-r', 'BASE', tracked + '@')).toBe('original')
      expect(svn('cat', '-r', 'BASE', 'new/file.txt')).toBe('ok')
      expect(fs.readFileSync(path.join(wc, tracked), 'utf8')).toBe('private')
      expect((await sync.svnStatus(id)).totalChanges).toBe(0)
      fs.unlinkSync(path.join(wc, scratch))
      expect((await sync.svnStatus(id)).ignoredPaths).toEqual(paths)
      const restored = await sync.svnSetIgnored(id, paths, false)
      expect(restored.changes.map((item) => item.path)).toEqual([tracked])
      expect(restored.ignoredPaths).toEqual([])
      await sync.svnCommit(id, 'restored', [tracked])
      expect(svn('cat', '-r', 'BASE', tracked + '@')).toBe('private')
    } finally {
      await sync.shutdown()
    }
  })
})
