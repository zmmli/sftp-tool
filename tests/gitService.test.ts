import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { GitService } from '../src/main/services/gitService'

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

describe('GitService end-to-end operations', () => {
  const git = new GitService()

  it('initializes repo, handles Chinese filenames, staging, diff, discard, branches, and log', async () => {
    const repoDir = makeTempDir('sftp-git-e2e-')

    // 1. Not a git repo yet
    const beforeInit = await git.getStatus(repoDir)
    expect(beforeInit.isRepo).toBe(false)
    expect(beforeInit.gitAvailable).toBe(true)

    // 2. Init & configure local git user for tests
    await git.initRepo(repoDir)
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir })

    // 3. Create files including a Chinese filename
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const v = 1;\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, '说明.md'), '# 测试文档\n', 'utf8')

    const st1 = await git.getStatus(repoDir)
    expect(st1.isRepo).toBe(true)
    expect(st1.totalChanges).toBe(2)
    expect(st1.unstaged.some((f) => f.path === '说明.md' && f.untracked)).toBe(true)

    // 4. Stage and unstage before initial commit (unborn HEAD edge case)
    await git.stage(repoDir, ['app.ts'])
    const stStaged = await git.getStatus(repoDir)
    expect(stStaged.staged.some((f) => f.path === 'app.ts')).toBe(true)

    await git.unstage(repoDir, ['app.ts'])
    const stUnstaged = await git.getStatus(repoDir)
    expect(stUnstaged.staged).toHaveLength(0)

    // 5. Stage all & commit
    await git.stage(repoDir)
    await git.commit(repoDir, 'feat: initial commit')

    const stClean = await git.getStatus(repoDir)
    expect(stClean.totalChanges).toBe(0)
    const defaultBranch = stClean.branch

    // 6. Modify tracked file -> inspect Side-by-Side Diff -> discard restores file
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const v = 2;\nexport const ai = true;\n', 'utf8')
    const diff = await git.getFileDiff(repoDir, 'app.ts', false)
    expect(diff.identical).toBe(false)
    expect(diff.rows.some((r) => r.leftText === 'export const v = 1;')).toBe(true)
    expect(diff.rows.some((r) => r.rightText === 'export const v = 2;')).toBe(true)

    await git.discard(repoDir, [{ path: 'app.ts', untracked: false }])
    expect(fs.readFileSync(path.join(repoDir, 'app.ts'), 'utf8').trim()).toBe('export const v = 1;')

    // 7. Create branch, make second commit, inspect log & commit files, switch back
    await git.createBranch(repoDir, 'feat/ai-patch')
    fs.writeFileSync(path.join(repoDir, 'app.ts'), 'export const v = 3;\n', 'utf8')
    await git.stage(repoDir)
    await git.commit(repoDir, 'fix: ai patch v3')

    const branches = await git.listBranches(repoDir)
    expect(branches.some((b) => b.name === 'feat/ai-patch' && b.current)).toBe(true)

    const log = await git.getLog(repoDir, 10)
    expect(log).toHaveLength(2)
    expect(log[0].subject).toBe('fix: ai patch v3')

    const commitFiles = await git.getCommitFiles(repoDir, log[0].hash)
    expect(commitFiles).toHaveLength(1)
    expect(commitFiles[0].path).toBe('app.ts')

    // 7b. Inspect historical commit file diff (both normal commit and initial root commit)
    const commitDiff = await git.getCommitFileDiff(repoDir, log[0].hash, 'app.ts')
    expect(commitDiff.identical).toBe(false)
    expect(commitDiff.rows.some((r) => r.leftText === 'export const v = 1;')).toBe(true)
    expect(commitDiff.rows.some((r) => r.rightText === 'export const v = 3;')).toBe(true)

    const rootCommitDiff = await git.getCommitFileDiff(repoDir, log[1].hash, 'app.ts')
    expect(rootCommitDiff.identical).toBe(false)
    expect(rootCommitDiff.oldLabel).toContain('初始提交前')
    expect(rootCommitDiff.rows.some((r) => r.rightText === 'export const v = 1;')).toBe(true)

    await git.checkoutBranch(repoDir, defaultBranch)
    expect(fs.readFileSync(path.join(repoDir, 'app.ts'), 'utf8').trim()).toBe('export const v = 1;')
  })
})
