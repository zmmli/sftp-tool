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

  it('supports stash, merge conflicts + abort, tags, remotes, user config, revert/reset/cherry-pick, log search, and .gitignore', async () => {
    const repoDir = makeTempDir('sftp-git-adv-')
    await git.initRepo(repoDir)

    // User config get/set
    const cfg = await git.setUserConfig(repoDir, 'Alice Dev', 'alice@example.com', 'local')
    expect(cfg.localName).toBe('Alice Dev')
    expect(cfg.localEmail).toBe('alice@example.com')

    fs.writeFileSync(path.join(repoDir, 'file.txt'), 'line1\n', 'utf8')
    await git.stage(repoDir)
    await git.commit(repoDir, 'feat: base')
    const baseBranch = (await git.getStatus(repoDir)).branch

    // Remotes CRUD
    await git.addRemote(repoDir, 'origin', 'https://example.com/demo/repo.git')
    expect((await git.listRemotes(repoDir))[0]?.fetchUrl).toBe('https://example.com/demo/repo.git')
    await git.setRemoteUrl(repoDir, 'origin', 'https://example.com/demo/repo2.git')
    expect((await git.listRemotes(repoDir))[0]?.fetchUrl).toBe('https://example.com/demo/repo2.git')
    await git.removeRemote(repoDir, 'origin')
    expect(await git.listRemotes(repoDir)).toHaveLength(0)

    // Stash push / list / files / pop / drop
    fs.writeFileSync(path.join(repoDir, 'file.txt'), 'line1\nstash-change\n', 'utf8')
    fs.writeFileSync(path.join(repoDir, 'temp-new.txt'), 'untracked', 'utf8')
    await git.pushStash(repoDir, 'wip stash', true)
    expect((await git.getStatus(repoDir)).totalChanges).toBe(0)

    const stashes = await git.listStashes(repoDir)
    expect(stashes).toHaveLength(1)
    expect(stashes[0].message).toContain('wip stash')
    const stashFiles = await git.getStashFiles(repoDir, stashes[0].ref)
    expect(stashFiles.some((f) => f.path === 'file.txt')).toBe(true)

    await git.popStash(repoDir, stashes[0].ref)
    expect(fs.readFileSync(path.join(repoDir, 'file.txt'), 'utf8')).toContain('stash-change')
    expect(fs.existsSync(path.join(repoDir, 'temp-new.txt'))).toBe(true)

    // .gitignore helper
    await git.addToGitignore(repoDir, 'temp-new.txt')
    expect((await git.getStatus(repoDir)).unstaged.some((u) => u.path === 'temp-new.txt')).toBe(false)
    await git.discard(repoDir, [{ path: 'file.txt', untracked: false }])
    await git.stage(repoDir)
    await git.commit(repoDir, 'chore: add gitignore')

    // Branch merge conflict detection + abort + clean merge + deleteBranch
    await git.createBranch(repoDir, 'feat/conflict')
    fs.writeFileSync(path.join(repoDir, 'file.txt'), 'from-feature\n', 'utf8')
    await git.stage(repoDir)
    await git.commit(repoDir, 'feat: feature edit')
    const featureHash = (await git.getLog(repoDir, 1))[0].hash

    await git.checkoutBranch(repoDir, baseBranch)
    fs.writeFileSync(path.join(repoDir, 'file.txt'), 'from-main\n', 'utf8')
    await git.stage(repoDir)
    await git.commit(repoDir, 'fix: main edit')

    await expect(git.mergeBranch(repoDir, 'feat/conflict')).rejects.toThrow()
    const conflictStatus = await git.getStatus(repoDir)
    expect(conflictStatus.isMerging).toBe(true)
    expect(conflictStatus.conflicted.some((c) => c.path === 'file.txt')).toBe(true)

    await git.abortMerge(repoDir)
    const afterAbort = await git.getStatus(repoDir)
    expect(afterAbort.isMerging).toBe(false)
    expect(afterAbort.conflicted).toHaveLength(0)

    // Tags create / list / delete
    await git.createTag(repoDir, 'v0.1.0', undefined, 'first release')
    const tags = await git.listTags(repoDir)
    expect(tags.some((t) => t.name === 'v0.1.0')).toBe(true)
    await git.deleteTag(repoDir, 'v0.1.0')
    expect(await git.listTags(repoDir)).toHaveLength(0)

    // Log search
    const found = await git.getLog(repoDir, 20, { search: 'main edit' })
    expect(found).toHaveLength(1)
    expect(found[0].subject).toBe('fix: main edit')

    // Revert + Reset soft
    const beforeRevertHash = found[0].hash
    await git.revertCommit(repoDir, beforeRevertHash)
    expect(fs.readFileSync(path.join(repoDir, 'file.txt'), 'utf8').trim()).toBe('line1')
    await git.resetToCommit(repoDir, beforeRevertHash, 'hard')
    expect(fs.readFileSync(path.join(repoDir, 'file.txt'), 'utf8').trim()).toBe('from-main')

    // Cherry-pick on clean file
    await git.createBranch(repoDir, 'feat/cp-source')
    fs.writeFileSync(path.join(repoDir, 'extra.ts'), 'export const ok = true\n', 'utf8')
    await git.stage(repoDir)
    await git.commit(repoDir, 'feat: add extra')
    const cpHash = (await git.getLog(repoDir, 1))[0].hash
    await git.checkoutBranch(repoDir, baseBranch)
    await git.cherryPick(repoDir, cpHash)
    expect(fs.existsSync(path.join(repoDir, 'extra.ts'))).toBe(true)

    // Delete branch (force)
    await git.deleteBranch(repoDir, 'feat/conflict', true)
    await git.deleteBranch(repoDir, 'feat/cp-source', true)
    expect(featureHash).toBeTruthy()

    // Flag injection guards
    await expect(git.applyStash(repoDir, '--evil')).rejects.toThrow(/非法的储藏引用/)
    await expect(git.createTag(repoDir, '--bad')).rejects.toThrow(/非法的标签名称/)
    await expect(git.addRemote(repoDir, '-origin', 'https://a.com/b.git')).rejects.toThrow(/非法的远程仓库名称/)
  })
})
