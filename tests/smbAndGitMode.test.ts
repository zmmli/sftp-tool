import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { IgnoreEngine } from '../src/main/services/ignoreEngine'
import { joinSmbPath, normalizeSmbPath } from '../src/main/services/pathUtils'
import { ProjectStore, type SecretCipher } from '../src/main/services/projectStore'
import {
  applyImportBundle,
  buildExportBundleJson,
  previewImportBundle
} from '../src/main/services/projectTransfer'
import { SftpManager } from '../src/main/services/sftpManager'
import { SyncOrchestrator } from '../src/main/services/syncOrchestrator'
import { DEFAULT_SYNC_CONFIG } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const mockCipher: SecretCipher = {
  encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decrypt: (cipher) => Buffer.from(cipher.slice(4), 'base64').toString('utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('SMB path helpers', () => {
  it('normalizes drive, UNC, and POSIX mount paths cleanly', () => {
    expect(normalizeSmbPath('Z:/projects/app/')).toBe('Z:\\projects\\app')
    expect(normalizeSmbPath('Z:\\')).toBe('Z:\\')
    expect(normalizeSmbPath('\\\\nas\\share\\app\\')).toBe('\\\\nas\\share\\app')
    expect(normalizeSmbPath('//nas/share/')).toBe('\\\\nas\\share\\')
    expect(normalizeSmbPath('/Volumes/nas/app/')).toBe('/Volumes/nas/app')
  })

  it('joins relative paths safely and blocks traversal', () => {
    expect(joinSmbPath('Z:\\projects\\app', 'src/index.ts')).toBe('Z:\\projects\\app\\src\\index.ts')
    expect(joinSmbPath('/Volumes/nas/app', 'src/index.ts')).toBe('/Volumes/nas/app/src/index.ts')
    expect(() => joinSmbPath('Z:\\projects\\app', '../escape.txt')).toThrow(/traversal blocked/i)
    expect(() => joinSmbPath('/Volumes/nas/app', 'a/../../escape.txt')).toThrow(/traversal blocked/i)
  })
})

describe('SMB sync, remote ignore, directory download, and decoupled watch', () => {
  it('transfers files over SMB, marks ignored remote items, and downloads recursively skipping ignored paths', async () => {
    const storeDir = makeTempDir('smb-store-')
    const localDir = makeTempDir('smb-local-')
    const shareDir = makeTempDir('smb-share-')

    const store = new ProjectStore(storeDir, mockCipher)
    const orchestrator = new SyncOrchestrator(store)

    const proj = orchestrator.saveProject({
      name: 'SMB Demo',
      localPath: localDir,
      remotePath: shareDir,
      sftp: {
        protocol: 'smb',
        host: '',
        port: 0,
        username: '',
        authType: 'password'
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        autoWatch: true,
        ignorePatterns: ['ignored.log', 'secret_dir/']
      }
    })

    // testConnection succeeds on mounted directory
    const testRes = await orchestrator.testConnection(proj.id, proj.sftp, shareDir)
    expect(testRes.ok).toBe(true)
    expect(testRes.remoteExists).toBe(true)

    // Manual connect MUST NOT auto-start watching even when autoWatch is true
    const connStatus = await orchestrator.connectProject(proj.id)
    expect(connStatus.connectionState).toBe('connected')
    expect(connStatus.watching).toBe(false)

    // Create remote files (including ignored file & directory)
    fs.writeFileSync(path.join(shareDir, 'keep.txt'), 'hello smb', 'utf8')
    fs.writeFileSync(path.join(shareDir, 'ignored.log'), 'skip me', 'utf8')
    fs.mkdirSync(path.join(shareDir, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(shareDir, 'sub', 'nested.ts'), 'export const a = 1', 'utf8')
    fs.mkdirSync(path.join(shareDir, 'secret_dir'), { recursive: true })
    fs.writeFileSync(path.join(shareDir, 'secret_dir', 'token.txt'), 'nope', 'utf8')

    // Remote listing marks ignored entries
    const remoteNodes = await orchestrator.listRemoteDir(proj.id, '')
    const ignoredLog = remoteNodes.find((n) => n.name === 'ignored.log')
    const secretDir = remoteNodes.find((n) => n.name === 'secret_dir')
    const keepTxt = remoteNodes.find((n) => n.name === 'keep.txt')
    expect(ignoredLog?.ignored).toBe(true)
    expect(ignoredLog?.syncBadge).toBe('ignored')
    expect(secretDir?.ignored).toBe(true)
    expect(keepTxt?.ignored).toBe(false)

    // Recursive download skips ignored file and directory, and emits progress events
    const progressEvents: Array<{ done: number; total: number }> = []
    orchestrator.on('download-progress', (p) => progressEvents.push({ done: p.done, total: p.total }))

    const dlRes = await orchestrator.downloadPaths(proj.id, [''])
    expect(dlRes.downloadedCount).toBe(2)
    expect(dlRes.skippedCount).toBe(2)
    expect(dlRes.failedCount).toBe(0)
    expect(progressEvents.length).toBeGreaterThanOrEqual(2)
    expect(progressEvents[progressEvents.length - 1]).toEqual({ done: 2, total: 2 })
    expect(fs.readFileSync(path.join(localDir, 'keep.txt'), 'utf8')).toBe('hello smb')
    expect(fs.readFileSync(path.join(localDir, 'sub', 'nested.ts'), 'utf8')).toBe('export const a = 1')
    expect(fs.existsSync(path.join(localDir, 'ignored.log'))).toBe(false)
    expect(fs.existsSync(path.join(localDir, 'secret_dir'))).toBe(false)

    // Reverse diff scan detects remote-only and modified files while respecting ignores
    fs.writeFileSync(path.join(shareDir, 'remote-only.md'), '# hi', 'utf8')
    fs.writeFileSync(path.join(shareDir, 'keep.txt'), 'updated on smb share', 'utf8')
    const reverseDiff = await orchestrator.scanRemoteSyncDiff(proj.id)
    expect(reverseDiff.find((d) => d.relPath === 'remote-only.md')?.reason).toBe('new')
    expect(reverseDiff.find((d) => d.relPath === 'keep.txt')?.reason).toBe('modified')
    expect(reverseDiff.some((d) => d.relPath === 'ignored.log')).toBe(false)
    expect(reverseDiff.some((d) => d.relPath.startsWith('secret_dir/'))).toBe(false)

    // removeIgnorePattern removes custom rules (including trailing-slash match)
    const rm1 = orchestrator.removeIgnorePattern(proj.id, 'secret_dir')
    expect(rm1.removed).toBe(true)
    expect(rm1.project.sync.ignorePatterns).not.toContain('secret_dir/')
    const rm2 = orchestrator.removeIgnorePattern(proj.id, 'nonexistent.rule')
    expect(rm2.removed).toBe(false)

    // Unmounted/missing SMB path returns clear mount guidance
    const badRes = await orchestrator.testConnection(
      proj.id,
      proj.sftp,
      path.join(shareDir, 'does-not-exist-mount')
    )
    expect(badRes.ok).toBe(false)
    expect(badRes.message).toMatch(/挂载|SMB/)

    // Selective Git upload helper uploads specified local files to SMB share
    fs.writeFileSync(path.join(localDir, 'picked.txt'), 'picked content', 'utf8')
    fs.writeFileSync(path.join(localDir, 'other.txt'), 'not picked', 'utf8')
    const selRes = await orchestrator.gitUploadSelectedToSftp(proj.id, ['picked.txt'])
    expect(selRes.queuedCount).toBe(1)

    await new Promise((r) => setTimeout(r, 200))
    expect(fs.readFileSync(path.join(shareDir, 'picked.txt'), 'utf8')).toBe('picked content')
    expect(fs.existsSync(path.join(shareDir, 'other.txt'))).toBe(false)

    // Check IgnoreEngine + SftpManager direct scanFullSyncDiff
    const sftp = new SftpManager()
    const ig = new IgnoreEngine(localDir, false, ['ignored.log', 'secret_dir/'])
    const diff = await sftp.scanFullSyncDiff(proj, ig)
    expect(diff.map((d) => d.relPath)).toContain('other.txt')
    await sftp.disconnectAll()

    await orchestrator.shutdown()
  })
})

describe('Pure Git mode store and import/export', () => {
  it('saves, exports, and imports pure Git and SMB projects cleanly', () => {
    const srcStore = new ProjectStore(makeTempDir('gitmode-src-'), mockCipher)
    const dstStore = new ProjectStore(makeTempDir('gitmode-dst-'), mockCipher)
    const gitDir = makeTempDir('gitmode-repo-')
    const smbDir = makeTempDir('gitmode-smb-')

    const gitProj = srcStore.saveProject({
      name: 'Local Git Only',
      localPath: gitDir,
      remotePath: '/should-be-cleared',
      sftp: {
        protocol: 'git',
        host: 'ignored.host',
        port: 22,
        username: 'root',
        authType: 'password',
        secret: 'ignored-secret'
      },
      sync: { ...DEFAULT_SYNC_CONFIG, autoWatch: true, autoConnectOnStartup: true }
    })

    expect(gitProj.sftp.protocol).toBe('git')
    expect(gitProj.sftp.host).toBe('')
    expect(gitProj.remotePath).toBe('')
    expect(gitProj.sftp.hasSecret).toBe(false)
    expect(gitProj.sync.autoWatch).toBe(false)
    expect(gitProj.sync.autoConnectOnStartup).toBe(false)

    const smbProj = srcStore.saveProject({
      name: 'NAS Share',
      localPath: gitDir,
      remotePath: smbDir,
      sftp: {
        protocol: 'smb',
        host: '',
        port: 0,
        username: '',
        authType: 'password'
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })

    const { json } = buildExportBundleJson(
      srcStore,
      {
        projectIds: [gitProj.id, smbProj.id],
        mode: 'sanitized',
        includeSettings: false,
        includeLocalPaths: true
      },
      '1.2.3'
    )

    const preview = previewImportBundle(dstStore, 'bundle.json', json)
    expect(preview.error).toBeUndefined()
    expect(preview.projects).toHaveLength(2)
    expect(preview.projects[0].protocol).toBe('git')
    expect(preview.projects[1].protocol).toBe('smb')

    const applied = applyImportBundle(
      dstStore,
      json,
      {
        filePath: 'bundle.json',
        selections: [
          { index: 0, strategy: 'duplicate' },
          { index: 1, strategy: 'duplicate' }
        ],
        importSettings: false
      },
      (input) => dstStore.saveProject(input),
      (patch) => dstStore.saveSettings(patch)
    )
    expect(applied.importedCount).toBe(2)
    expect(dstStore.listProjects().map((p) => p.sftp.protocol)).toEqual(['git', 'smb'])
  })
})
