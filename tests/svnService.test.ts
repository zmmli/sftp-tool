import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SvnService,
  decodeXmlEntities,
  deriveSvnBranchLabel,
  mapRepoPathToWcRelPath,
  parseSvnInfoXml,
  parseSvnLogXml,
  parseSvnStatusXml,
  type SvnCommandExecutor
} from '../src/main/services/svnService'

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

const SAMPLE_INFO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<info>
  <entry kind="dir" path="." revision="128">
    <url>https://svn.example.com/repo/branches/feat-ai</url>
    <relative-url>^/branches/feat-ai</relative-url>
    <repository>
      <root>https://svn.example.com/repo</root>
      <uuid>12345678-1234-1234-1234-123456789abc</uuid>
    </repository>
    <commit revision="127">
      <author>alice</author>
      <date>2026-12-20T08:00:00.000000Z</date>
    </commit>
  </entry>
</info>`

const SAMPLE_STATUS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<status>
  <target path=".">
    <entry path="src\\app.ts">
      <wc-status item="modified" props="none" revision="128"></wc-status>
    </entry>
    <entry path="src\\conflict.ts">
      <wc-status item="conflicted" props="none" revision="128"></wc-status>
    </entry>
    <entry path="docs\\说明 &amp; 笔记.md">
      <wc-status item="unversioned" props="none"></wc-status>
    </entry>
    <entry path="removed.txt">
      <wc-status item="deleted" props="none" revision="128"></wc-status>
    </entry>
    <entry path="ignored.log">
      <wc-status item="ignored" props="none"></wc-status>
    </entry>
  </target>
</status>`

const SAMPLE_LOG_XML = `<?xml version="1.0" encoding="UTF-8"?>
<log>
  <logentry revision="128">
    <author>alice</author>
    <date>2026-12-25T10:00:00.000000Z</date>
    <paths>
      <path kind="file" action="M">/branches/feat-ai/src/app.ts</path>
      <path kind="file" action="A" copyfrom-path="/branches/feat-ai/src/old.ts" copyfrom-rev="120">/branches/feat-ai/src/new.ts</path>
      <path kind="file" action="M">/trunk/other.ts</path>
    </paths>
    <msg>feat: support &lt;SVN&gt; diff\n\nSecond line details</msg>
  </logentry>
</log>`

describe('SVN XML parsers & helpers', () => {
  it('decodes XML entities and derives clean branch labels', () => {
    expect(decodeXmlEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#65; &#x42;')).toBe(
      'a & b <c> "d" A B'
    )
    expect(deriveSvnBranchLabel('^/trunk')).toBe('trunk')
    expect(deriveSvnBranchLabel('^/branches/release-2.0/sub')).toBe('branches/release-2.0')
    expect(deriveSvnBranchLabel('^/tags/v1.2.3')).toBe('tags/v1.2.3')
    expect(deriveSvnBranchLabel('^/branches/%E6%B5%8B%E8%AF%95')).toBe('branches/测试')
  })

  it('parses svn info --xml, status --xml, and log --xml cleanly', () => {
    const info = parseSvnInfoXml(SAMPLE_INFO_XML)
    expect(info.revision).toBe('128')
    expect(info.lastChangedRev).toBe('127')
    expect(info.lastChangedAuthor).toBe('alice')
    expect(info.repositoryRoot).toBe('https://svn.example.com/repo')
    expect(info.branchLabel).toBe('branches/feat-ai')

    const status = parseSvnStatusXml(SAMPLE_STATUS_XML)
    expect(status.hasConflicts).toBe(true)
    expect(status.changes).toHaveLength(3)
    expect(status.changes[0]).toMatchObject({ path: 'src/app.ts', status: 'M', deleted: false })
    expect(status.changes[1]).toMatchObject({
      path: 'src/conflict.ts',
      status: 'C',
      conflicted: true
    })
    expect(status.changes[2]).toMatchObject({ path: 'removed.txt', status: 'D', deleted: true })
    expect(status.unversioned).toHaveLength(1)
    expect(status.unversioned[0]).toMatchObject({
      path: 'docs/说明 & 笔记.md',
      status: '?',
      unversioned: true
    })

    const logs = parseSvnLogXml(SAMPLE_LOG_XML, '^/branches/feat-ai', Date.parse('2026-12-25T12:00:00Z'))
    expect(logs).toHaveLength(1)
    expect(logs[0].revision).toBe('128')
    expect(logs[0].subject).toBe('feat: support <SVN> diff')
    expect(logs[0].relativeTime).toBe('2 小时前')
    expect(logs[0].changedPaths).toEqual([
      expect.objectContaining({ action: 'M', path: 'src/app.ts', inWorkingCopy: true }),
      expect.objectContaining({
        action: 'A',
        path: 'src/new.ts',
        copyFromPath: '/branches/feat-ai/src/old.ts',
        copyFromRev: '120',
        inWorkingCopy: true
      }),
      expect.objectContaining({ action: 'M', path: 'trunk/other.ts', inWorkingCopy: false })
    ])

    expect(mapRepoPathToWcRelPath('/trunk/a.ts', '^/trunk')).toEqual({
      relPath: 'a.ts',
      inWorkingCopy: true
    })
  })
})

describe('SvnService operations & security', () => {
  it('blocks unverified SVN properties while keeping conflicts and ordinary changes visible', async () => {
    const dir = makeTempDir('sftp-svn-properties-')
    const svn = new SvnService({
      execText: async (_cwd, args) => {
        if (args[0] === 'info') return { stdout: SAMPLE_INFO_XML, stderr: '' }
        if (args[0] === 'status') return { stdout: [
          '<entry path="."><wc-status item="normal" props="modified"/></entry>',
          '<entry path="src"><wc-status item="normal" props="conflicted"/></entry>',
          '<entry path="src/app.ts"><wc-status item="modified" props="none"/></entry>'
        ].join(''), stderr: '' }
        throw new Error('cannot read properties')
      },
      execBuffer: vi.fn()
    })
    const result = await svn.getStatus(dir)
    expect(result.changes[0].commitBlocked).toMatch(/读取/)
    expect(result.changes[1].conflicted).toBe(true)
    expect(result.changes[2].commitBlocked).toBeUndefined()
  })

  it('detects missing svn CLI gracefully', async () => {
    const dir = makeTempDir('sftp-svn-missing-')
    const executor: SvnCommandExecutor = {
      execText: vi.fn().mockRejectedValue(Object.assign(new Error('spawn svn ENOENT'), { code: 'ENOENT' })),
      execBuffer: vi.fn().mockResolvedValue(null)
    }
    const svn = new SvnService(executor)
    const status = await svn.getStatus(dir)
    expect(status.isWorkingCopy).toBe(false)
    expect(status.svnAvailable).toBe(false)
    expect(status.error).toContain('未检测到系统 SVN')
  })

  it('handles status, diff, revision diff, revert, and peg-revision filenames', async () => {
    const dir = makeTempDir('sftp-svn-ops-')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const v = 2;\n', 'utf8')
    fs.writeFileSync(path.join(dir, 'temp-unversioned.txt'), 'scratch', 'utf8')
    fs.writeFileSync(path.join(dir, 'icon@2x.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]))

    const execText = vi.fn(async (_cwd: string, args: string[]) => {
      if (args[0] === 'info') return { stdout: SAMPLE_INFO_XML, stderr: '' }
      if (args[0] === 'status') return { stdout: SAMPLE_STATUS_XML, stderr: '' }
      if (args[0] === 'log') return { stdout: SAMPLE_LOG_XML, stderr: '' }
      return { stdout: 'OK', stderr: '' }
    })

    const execBuffer = vi.fn(async (_cwd: string, args: string[]) => {
      if (args[0] === 'cat' && args[2] === 'BASE') {
        return Buffer.from('export const v = 1;\n', 'utf8')
      }
      if (args[0] === 'cat' && args[2] === '128') {
        return Buffer.from('export const v = 128;\n', 'utf8')
      }
      if (args[0] === 'cat' && args[2] === '127') {
        return Buffer.from('export const v = 127;\n', 'utf8')
      }
      return null
    })

    const svn = new SvnService({ execText, execBuffer })

    const status = await svn.getStatus(dir)
    expect(status.isWorkingCopy).toBe(true)
    expect(status.totalChanges).toBe(4)
    expect(status.hasConflicts).toBe(true)

    // File diff (BASE vs working copy)
    const diff = await svn.getFileDiff(dir, 'src/app.ts')
    expect(diff.identical).toBe(false)
    expect(diff.rows.some((r) => r.leftText === 'export const v = 1;')).toBe(true)
    expect(diff.rows.some((r) => r.rightText === 'export const v = 2;')).toBe(true)

    // Binary file detection
    const binDiff = await svn.getFileDiff(dir, 'icon@2x.png')
    expect(binDiff.isBinary).toBe(true)

    // Revision diff
    const revDiff = await svn.getRevisionFileDiff(dir, '128', '/branches/feat-ai/src/app.ts', 'src/app.ts')
    expect(revDiff.identical).toBe(false)
    expect(revDiff.rows.some((r) => r.leftText === 'export const v = 127;')).toBe(true)
    expect(revDiff.rows.some((r) => r.rightText === 'export const v = 128;')).toBe(true)

    // Add with '@' filename uses peg revision suffix '@'
    await svn.add(dir, ['icon@2x.png'])
    expect(execText).toHaveBeenCalledWith(dir, ['add', '--parents', '--force', '--', 'icon@2x.png@'], undefined)

    // Revert deletes unversioned local file and calls svn revert on tracked file
    await svn.revert(dir, [
      { path: 'src/app.ts', unversioned: false },
      { path: 'temp-unversioned.txt', unversioned: true }
    ])
    expect(execText).toHaveBeenCalledWith(dir, ['revert', '--', 'src/app.ts'])
    expect(fs.existsSync(path.join(dir, 'temp-unversioned.txt'))).toBe(false)

    // Commit, update, cleanup, resolve, log
    await svn.commit(dir, 'feat: test commit', ['src/app.ts'])
    expect(execText).toHaveBeenCalledWith(
      dir,
      ['commit', '-m', 'feat: test commit', '--depth', 'empty', '--', 'src/app.ts'],
      []
    )
    await svn.update(dir)
    await svn.update(dir, { localPath: dir, username: 'user', password: 'session' })
    expect(execText).toHaveBeenCalledWith(
      dir, ['update', '--no-auth-cache', '--username', 'user', '--password', 'session'], ['session']
    )
    await svn.cleanup(dir)
    await svn.resolve(dir, 'src/conflict.ts', 'mine-full')
    expect(execText).toHaveBeenCalledWith(dir, [
      'resolve',
      '--accept',
      'mine-full',
      '--',
      'src/conflict.ts'
    ])

    const log = await svn.getLog(dir, 20)
    expect(log).toHaveLength(1)
    expect(log[0].revision).toBe('128')
  })

  it('keeps bulk add/commit in one command each and always removes their target files', async () => {
    const dir = makeTempDir('sftp-svn-list-')
    const files = Array.from({ length: 1000 }, (_, i) => `new folder/${i}-config@development.txt`)
    const lists: string[] = []
    const svn = new SvnService({
      execText: async (_cwd, args) => {
        expect(args).toContain('--targets')
        const list = args[args.indexOf('--targets') + 1]
        lists.push(list)
        expect(fs.readFileSync(list, 'utf8').trimEnd().split('\n')).toEqual(files.map((p) => p + '@'))
        if (args[0] === 'commit') throw new Error('commit failed')
        return { stdout: '', stderr: '' }
      },
      execBuffer: vi.fn()
    })
    await svn.add(dir, files)
    await expect(svn.commit(dir, 'bulk', files)).rejects.toThrow('commit failed')
    await expect(svn.commit(dir, 'bulk', [...files, 'bad\nname'])).rejects.toThrow(/换行/)
    expect(lists).toHaveLength(2)
    for (const list of lists) expect(fs.existsSync(list)).toBe(false)
  })

  it('blocks flag injection, path traversal, and invalid inputs', async () => {
    const dir = makeTempDir('sftp-svn-sec-')
    const svn = new SvnService({
      execText: vi.fn().mockResolvedValue({ stdout: '', stderr: '' }),
      execBuffer: vi.fn().mockResolvedValue(null)
    })

    await expect(svn.checkout(dir, '--config-option=evil')).rejects.toThrow(/SVN 仓库地址/)
    await expect(svn.checkout(dir, 'javascript://alert(1)')).rejects.toThrow(/SVN 仓库地址/)
    await expect(svn.getRevisionFileDiff(dir, '--all', '/trunk/a.ts')).rejects.toThrow(
      /非法的 SVN 修订版本号/
    )
    await expect(svn.getRevisionFileDiff(dir, '0', '/trunk/a.ts')).rejects.toThrow(
      /非法的 SVN 修订版本号/
    )
    await expect(
      svn.resolve(dir, 'a.ts', '--evil' as 'working')
    ).rejects.toThrow(/非法的 SVN 冲突解决策略/)
    await expect(svn.add(dir, ['../escape.txt'])).rejects.toThrow(/Unsafe relative path/)
    await expect(svn.getFileDiff(dir, '../../etc/passwd')).rejects.toThrow(/Unsafe relative path/)
    await expect(svn.commit(dir, '   ')).rejects.toThrow(/提交说明不能为空/)
    await expect(svn.commit(dir, 'empty', [])).rejects.toThrow(/勾选/)
  })
})
