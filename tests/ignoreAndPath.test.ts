import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildSideBySideDiff } from '../src/main/services/diffService'
import { IgnoreEngine } from '../src/main/services/ignoreEngine'
import {
  joinRemotePath,
  normalizeRemotePath,
  resolveLocalPath,
  toPosixRelPath
} from '../src/main/services/pathUtils'
import { ProjectStore, type SecretCipher } from '../src/main/services/projectStore'
import { DEFAULT_SYNC_CONFIG } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('pathUtils', () => {
  it('normalizes remote paths and joins cleanly', () => {
    expect(normalizeRemotePath('/var/www/app/')).toBe('/var/www/app')
    expect(normalizeRemotePath('var/www//app')).toBe('/var/www/app')
    expect(normalizeRemotePath('/')).toBe('/')
    expect(joinRemotePath('/var/www/app/', 'src/index.ts')).toBe('/var/www/app/src/index.ts')
    expect(joinRemotePath('/', 'src/index.ts')).toBe('/src/index.ts')
  })

  it('converts local paths to POSIX relative paths and blocks traversal', () => {
    const root = makeTempDir('sftp-path-')
    const nested = path.join(root, 'src', 'app.ts')
    expect(toPosixRelPath(root, nested)).toBe('src/app.ts')
    expect(toPosixRelPath(root, path.join(root, '..', 'outside.txt'))).toBeNull()
    expect(() => resolveLocalPath(root, '../escape.txt')).toThrow(/Unsafe relative path/)
  })
})

describe('IgnoreEngine', () => {
  it('respects hardcoded safety ignores, .gitignore, and custom patterns', () => {
    const root = makeTempDir('sftp-ignore-')
    fs.writeFileSync(path.join(root, '.gitignore'), 'ignored-dir/\n*.secret\n', 'utf8')

    const engine = new IgnoreEngine(root, true, ['dist/', '*.log'])
    expect(engine.isGitignoreLoaded()).toBe(true)

    // Hardcoded ignores
    expect(engine.isIgnored('.git/HEAD')).toBe(true)
    expect(engine.isIgnored('.svn/wc.db')).toBe(true)
    expect(engine.isIgnored('.svn/pristine/ab/abc.svn-base')).toBe(true)
    expect(engine.isIgnored('src/app.ts.tmp')).toBe(true)
    expect(engine.isIgnored('src/app.ts.tmp.12345')).toBe(true)
    expect(engine.isIgnored('src/.#app.ts')).toBe(true)

    // .gitignore rules
    expect(engine.isIgnored('ignored-dir/a.txt')).toBe(true)
    expect(engine.isIgnored('config.secret')).toBe(true)

    // Custom patterns
    expect(engine.isIgnored('dist/bundle.js')).toBe(true)
    expect(engine.isIgnored('server.log')).toBe(true)

    // Allowed source files
    expect(engine.isIgnored('src/index.ts')).toBe(false)
    expect(engine.isIgnored('README.md')).toBe(false)
  })
})

describe('ProjectStore with encrypted credentials', () => {
  const testCipher: SecretCipher = {
    encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => Buffer.from(cipher.slice(4), 'base64').toString('utf8')
  }

  it('encrypts secrets on disk and preserves them across edits when omitted', () => {
    const storeDir = makeTempDir('sftp-store-')
    const localDir = makeTempDir('sftp-proj-')
    const store = new ProjectStore(storeDir, testCipher)

    const created = store.saveProject({
      name: 'Demo',
      localPath: localDir,
      remotePath: '/srv/demo',
      sftp: {
        host: '127.0.0.1',
        port: 2222,
        username: 'tester',
        authType: 'password',
        secret: 'super-secret-pass'
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })

    // Public view never exposes plaintext secret
    expect(created.sftp.secret).toBeUndefined()
    expect(created.sftp.hasSecret).toBe(true)

    // Disk JSON never contains plaintext secret
    const rawJson = fs.readFileSync(path.join(storeDir, 'sftp-autosync-config.json'), 'utf8')
    expect(rawJson).not.toContain('super-secret-pass')

    // Internal view decrypts cleanly
    const withSecret = store.getProjectWithSecret(created.id)
    expect(withSecret?.sftp.secret).toBe('super-secret-pass')

    // Editing project without resending secret keeps existing encrypted secret
    store.saveProject({
      id: created.id,
      name: 'Demo Renamed',
      localPath: localDir,
      remotePath: '/srv/demo2',
      sftp: {
        host: '127.0.0.1',
        port: 2222,
        username: 'tester',
        authType: 'password',
        hasSecret: true
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })

    const afterEdit = store.getProjectWithSecret(created.id)
    expect(afterEdit?.name).toBe('Demo Renamed')
    expect(afterEdit?.sftp.secret).toBe('super-secret-pass')
  })
})

describe('buildSideBySideDiff', () => {
  it('identifies identical and modified lines cleanly', () => {
    const same = buildSideBySideDiff('a\nb\n', 'a\nb\n')
    expect(same.identical).toBe(true)
    expect(same.rows).toHaveLength(2)

    const diff = buildSideBySideDiff('line1\nlocal-line\nline3\n', 'line1\nremote-line\nline3\n')
    expect(diff.identical).toBe(false)
    const changed = diff.rows.filter((r) => r.type !== 'equal')
    expect(changed).toHaveLength(1)
    expect(changed[0].leftText).toBe('local-line')
    expect(changed[0].rightText).toBe('remote-line')
  })
})
