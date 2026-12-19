import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { GitService } from '../src/main/services/gitService'
import { HostKeyStore } from '../src/main/services/hostKeyStore'
import { copyMarkdownImage } from '../src/main/services/localFiles'
import { joinRemotePath, resolveLocalPath } from '../src/main/services/pathUtils'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Security hardening checks', () => {
  it('blocks remote path traversal and control character injection in joinRemotePath', () => {
    expect(joinRemotePath('/var/www/app', 'src/index.ts')).toBe('/var/www/app/src/index.ts')
    expect(() => joinRemotePath('/var/www/app', '../../etc/passwd')).toThrow(/traversal blocked/i)
    expect(() => joinRemotePath('/var/www/app', 'sub/../../secret')).toThrow(/traversal blocked/i)
    expect(() => joinRemotePath('/var/www/app', 'bad\npath')).toThrow(/Unsafe remote relative path/i)
  })

  it('blocks local traversal & null bytes while allowing safe double-dot filenames', () => {
    const root = makeTempDir('sftp-sec-path-')
    expect(() => resolveLocalPath(root, '../escape.txt')).toThrow(/Unsafe relative path/)
    expect(() => resolveLocalPath(root, 'a\0b.txt')).toThrow(/Unsafe relative path/)
    expect(resolveLocalPath(root, '..notes.md')).toBe(path.join(root, '..notes.md'))
  })

  it('blocks Git flag injection on branch names and commit hashes', async () => {
    const repo = makeTempDir('sftp-sec-git-')
    const git = new GitService()

    await expect(git.checkoutBranch(repo, '--orphan')).rejects.toThrow(/非法的分支名称/)
    await expect(git.createBranch(repo, '-evil')).rejects.toThrow(/非法的分支名称/)
    await expect(git.getCommitFiles(repo, '--all')).rejects.toThrow(/非法的 Git 提交哈希/)
    await expect(git.getCommitFileDiff(repo, '--exec=calc', 'a.ts')).rejects.toThrow(/非法的 Git 提交哈希/)
  })

  it('rejects non-image files in copyMarkdownImage', async () => {
    const proj = makeTempDir('sftp-sec-img-')
    const secretFile = path.join(proj, 'id_rsa.pem')
    fs.writeFileSync(secretFile, 'PRIVATE KEY DATA', 'utf8')

    await expect(
      copyMarkdownImage(proj, {
        mdRelPath: 'README.md',
        sourceFilePath: secretFile
      })
    ).rejects.toThrow(/仅支持复制图片文件/)
  })

  it('enforces TOFU SSH host key verification and blocks unexpected key changes until reset', () => {
    const storeDir = makeTempDir('sftp-sec-hostkey-')
    const store = new HostKeyStore(storeDir)

    const keyA = Buffer.from('ssh-rsa-server-public-key-A')
    const keyB = Buffer.from('ssh-rsa-mitm-attacker-key-B')

    // First connection trusts and persists keyA
    expect(store.verify('192.168.1.10', 22, keyA)).toBe(true)
    const fpA = store.getFingerprint('192.168.1.10', 22)
    expect(fpA).toMatch(/^SHA256:/)

    // Reloading from disk keeps the trusted key
    const reloaded = new HostKeyStore(storeDir)
    expect(reloaded.verify('192.168.1.10', 22, keyA)).toBe(true)

    // Key change (MITM or rebuilt host) is blocked with an informative warning
    expect(reloaded.verify('192.168.1.10', 22, keyB)).toBe(false)
    const msg = reloaded.consumeMismatchMessage('192.168.1.10', 22)
    expect(msg).toContain('SSH 主机指纹校验失败')
    expect(msg).toContain(fpA!)

    // After user explicitly resets host key, new key is accepted
    expect(reloaded.resetHost('192.168.1.10', 22)).toBe(true)
    expect(reloaded.verify('192.168.1.10', 22, keyB)).toBe(true)
  })
})
