import { execFile } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import os from 'os'
import { promisify } from 'util'
import type {
  GitBranchInfo,
  GitChangeItem,
  GitCommitFile,
  GitCommitSummary,
  GitDiffResult,
  GitRemoteInfo,
  GitResetMode,
  GitStashItem,
  GitStatusResult,
  GitTagInfo,
  GitUserConfig
} from '../../shared/types'
import { buildSideBySideDiff } from './diffService'
import { resolveLocalPath } from './pathUtils'

const execFileAsync = promisify(execFile)
const MAX_DIFF_BYTES = 2 * 1024 * 1024

interface ExecGitResult {
  stdout: string
  stderr: string
}

async function execGit(cwd: string, args: string[], encoding: 'utf8' | 'buffer' = 'utf8'): Promise<ExecGitResult> {
  try {
    const res = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      windowsHide: true,
      maxBuffer: 15 * 1024 * 1024,
      encoding: encoding === 'buffer' ? 'buffer' : 'utf8'
    })
    return {
      stdout: Buffer.isBuffer(res.stdout) ? res.stdout.toString('utf8') : String(res.stdout ?? ''),
      stderr: Buffer.isBuffer(res.stderr) ? res.stderr.toString('utf8') : String(res.stderr ?? '')
    }
  } catch (err) {
    const e = err as Error & { stderr?: string | Buffer; stdout?: string | Buffer; code?: string | number }
    const stderr = Buffer.isBuffer(e.stderr) ? e.stderr.toString('utf8') : String(e.stderr ?? '')
    const stdout = Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : String(e.stdout ?? '')
    const detail = (stderr || stdout || e.message || 'Git 执行失败').trim()
    throw new Error(detail)
  }
}

async function execGitBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
  try {
    const res = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      windowsHide: true,
      maxBuffer: 15 * 1024 * 1024,
      encoding: 'buffer'
    })
    return Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(String(res.stdout ?? ''))
  } catch {
    return null
  }
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function validateBranchName(branchName: string): string {
  const name = branchName.trim()
  if (!name) throw new Error('分支名不能为空')
  if (
    name.startsWith('-') ||
    name.includes('..') ||
    name.includes('@{') ||
    name.endsWith('.lock') ||
    /[\s~^:?*[\]\\]/.test(name) ||
    /[\x00-\x1f\x7f]/.test(name)
  ) {
    throw new Error(`非法的分支名称: ${name}`)
  }
  return name
}

function validateCommitHash(commitHash: string): string {
  const hash = commitHash.trim()
  if (!/^[0-9a-fA-F]{4,64}$/.test(hash)) {
    throw new Error(`非法的 Git 提交哈希: ${commitHash}`)
  }
  return hash
}

function validateStashRef(ref: string): string {
  const trimmed = ref.trim()
  if (!/^stash@\{\d+\}$/.test(trimmed)) {
    throw new Error(`非法的储藏引用: ${ref}`)
  }
  return trimmed
}

function validateRemoteName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed.startsWith('-') || !/^[a-zA-Z0-9._/-]+$/.test(trimmed) || trimmed.includes('..')) {
    throw new Error(`非法的远程仓库名称: ${name}`)
  }
  return trimmed
}

function validateRemoteUrl(url: string): string {
  const trimmed = url.trim()
  if (!trimmed || trimmed.startsWith('-') || /[\0\r\n]/.test(trimmed)) {
    throw new Error(`非法的远程仓库地址: ${url}`)
  }
  return trimmed
}

function validateTagName(tagName: string): string {
  const name = tagName.trim()
  if (
    !name ||
    name.startsWith('-') ||
    name.includes('..') ||
    name.includes('@{') ||
    name.endsWith('.lock') ||
    /[\s~^:?*[\]\\]/.test(name) ||
    /[\x00-\x1f\x7f]/.test(name)
  ) {
    throw new Error(`非法的标签名称: ${tagName}`)
  }
  return name
}

export class GitService {
  public async getStatus(localPath: string): Promise<GitStatusResult> {
    if (!fs.existsSync(localPath)) {
      return {
        isRepo: false,
        gitAvailable: true,
        branch: '',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
        conflicted: [],
        isMerging: false,
        totalChanges: 0,
        error: `本地目录不存在: ${localPath}`
      }
    }

    try {
      const check = await execGit(localPath, ['rev-parse', '--is-inside-work-tree'])
      if (check.stdout.trim() !== 'true') {
        return {
          isRepo: false,
          gitAvailable: true,
          branch: '',
          ahead: 0,
          behind: 0,
          staged: [],
          unstaged: [],
          conflicted: [],
          isMerging: false,
          totalChanges: 0
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const notFound = msg.includes('ENOENT') || msg.toLowerCase().includes('not recognized')
      if (notFound) {
        return {
          isRepo: false,
          gitAvailable: false,
          branch: '',
          ahead: 0,
          behind: 0,
          staged: [],
          unstaged: [],
          conflicted: [],
          isMerging: false,
          totalChanges: 0,
          error: '未检测到系统 Git，请先安装 Git 并加入 PATH。'
        }
      }
      return {
        isRepo: false,
        gitAvailable: true,
        branch: '',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
        conflicted: [],
        isMerging: false,
        totalChanges: 0
      }
    }

    const { stdout } = await execGit(localPath, [
      'status',
      '--porcelain=v2',
      '--branch',
      '--untracked-files=all',
      '-z'
    ])

    let branch = '(detached)'
    let headCommit: string | undefined
    let upstream: string | undefined
    let ahead = 0
    let behind = 0
    const staged: GitChangeItem[] = []
    const unstaged: GitChangeItem[] = []
    const conflicted: GitChangeItem[] = []
    const uniquePaths = new Set<string>()

    const tokens = stdout.split('\0')
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i]
      if (!entry) continue

      if (entry.startsWith('# ')) {
        if (entry.startsWith('# branch.head ')) {
          branch = entry.slice('# branch.head '.length).trim()
        } else if (entry.startsWith('# branch.oid ')) {
          const oid = entry.slice('# branch.oid '.length).trim()
          if (oid !== '(initial)') headCommit = oid
        } else if (entry.startsWith('# branch.upstream ')) {
          upstream = entry.slice('# branch.upstream '.length).trim()
        } else if (entry.startsWith('# branch.ab ')) {
          const m = entry.match(/\+(\d+)\s+-(\d+)/)
          if (m) {
            ahead = Number(m[1]) || 0
            behind = Number(m[2]) || 0
          }
        }
        continue
      }

      if (entry.startsWith('? ')) {
        const relPath = entry.slice(2)
        uniquePaths.add(relPath)
        unstaged.push({
          path: relPath,
          indexStatus: '?',
          worktreeStatus: '?',
          staged: false,
          unstaged: true,
          untracked: true,
          deleted: false
        })
        continue
      }

      if (entry.startsWith('1 ') || entry.startsWith('2 ') || entry.startsWith('u ')) {
        const kind = entry[0]
        const parts = entry.split(' ')
        const xy = parts[1] || '..'
        const x = xy[0] || '.'
        const y = xy[1] || '.'

        let relPath = ''
        let origPath: string | undefined
        if (kind === '1') {
          relPath = parts.slice(8).join(' ')
        } else if (kind === '2') {
          relPath = parts.slice(9).join(' ')
          origPath = tokens[++i]
        } else {
          relPath = parts.slice(10).join(' ')
        }

        if (!relPath) continue
        uniquePaths.add(relPath)

        if (kind === 'u') {
          conflicted.push({
            path: relPath,
            origPath,
            indexStatus: x,
            worktreeStatus: y,
            staged: false,
            unstaged: true,
            untracked: false,
            deleted: false,
            conflicted: true
          })
          continue
        }

        if (x !== '.' && x !== '?') {
          staged.push({
            path: relPath,
            origPath,
            indexStatus: x,
            worktreeStatus: y,
            staged: true,
            unstaged: y !== '.',
            untracked: false,
            deleted: x === 'D'
          })
        }

        if (y !== '.') {
          unstaged.push({
            path: relPath,
            origPath,
            indexStatus: x,
            worktreeStatus: y,
            staged: x !== '.',
            unstaged: true,
            untracked: false,
            deleted: y === 'D'
          })
        }
      }
    }

    const isMerging =
      conflicted.length > 0 ||
      (await execGitBuffer(localPath, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) !== null

    return {
      isRepo: true,
      gitAvailable: true,
      branch,
      headCommit,
      upstream,
      ahead,
      behind,
      staged,
      unstaged,
      conflicted,
      isMerging,
      totalChanges: uniquePaths.size
    }
  }

  public async initRepo(localPath: string): Promise<string> {
    const res = await execGit(localPath, ['init'])
    return res.stdout.trim() || 'Git 仓库初始化成功'
  }

  public async stage(localPath: string, paths?: string[]): Promise<void> {
    if (!paths || paths.length === 0) {
      await execGit(localPath, ['add', '-A'])
    } else {
      await this.stageExact(localPath, paths)
    }
  }

  // Git porcelain paths are repository-relative. Do not interpret filenames as globs.
  public async stageExact(localPath: string, paths: string[]): Promise<void> {
    if (!paths.length) return
    const specs = paths.map((p) => ':(top,literal)' + p)
    if (specs.join(' ').length + specs.length * 3 < 24000) {
      await execGit(localPath, ['add', '-A', '--', ...specs])
      return
    }
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sftp-git-'))
    const file = path.join(dir, 'paths')
    try {
      await fsp.writeFile(file, specs.join('\0') + '\0')
      await execGit(localPath, ['add', '-A', '--pathspec-from-file=' + file, '--pathspec-file-nul'])
    } finally {
      await fsp.rm(file, { force: true })
      await fsp.rmdir(dir)
    }
  }

  public async unstage(localPath: string, paths?: string[]): Promise<void> {
    const hasHead = (await execGitBuffer(localPath, ['rev-parse', '--verify', 'HEAD'])) !== null
    if (!paths || paths.length === 0) {
      if (hasHead) {
        await execGit(localPath, ['reset', 'HEAD'])
      } else {
        await execGit(localPath, ['rm', '--cached', '-r', '.'])
      }
      return
    }
    const specs = paths.map((p) => ':(top,literal)' + p)
    if (hasHead) {
      await execGit(localPath, ['reset', 'HEAD', '--', ...specs])
    } else {
      await execGit(localPath, ['rm', '--cached', '-r', '--', ...specs])
    }
  }

  public async discard(
    localPath: string,
    items: Array<{ path: string; untracked?: boolean }>
  ): Promise<void> {
    const tracked = items.filter((i) => !i.untracked).map((i) => i.path)
    const untracked = items.filter((i) => i.untracked).map((i) => i.path)

    if (tracked.length > 0) {
      await execGit(localPath, ['checkout', '--', ...tracked.map((p) => ':(top,literal)' + p)])
    }
    for (const rel of untracked) {
      const abs = resolveLocalPath(localPath, rel)
      await fsp.rm(abs, { recursive: true, force: true })
    }
  }

  public async commit(
    localPath: string,
    message: string,
    options?: { amend?: boolean }
  ): Promise<string> {
    const trimmed = message.trim()
    if (!trimmed) {
      throw new Error('提交说明不能为空')
    }
    const args = ['commit', '-m', trimmed]
    if (options?.amend) {
      args.splice(1, 0, '--amend')
    }
    const res = await execGit(localPath, args)
    return (res.stdout || res.stderr).trim()
  }

  public async fetch(localPath: string): Promise<string> {
    const res = await execGit(localPath, ['fetch', '--all', '--prune'])
    return (res.stdout || res.stderr || '已获取最新远程信息').trim()
  }

  public async pull(localPath: string, options?: { rebase?: boolean }): Promise<string> {
    const args = options?.rebase ? ['pull', '--rebase'] : ['pull']
    const res = await execGit(localPath, args)
    return (res.stdout || res.stderr || '拉取完成').trim()
  }

  public async push(
    localPath: string,
    options?: { forceWithLease?: boolean; tags?: boolean }
  ): Promise<string> {
    const extra: string[] = []
    if (options?.forceWithLease) extra.push('--force-with-lease')
    if (options?.tags) extra.push('--tags')
    try {
      const res = await execGit(localPath, ['push', ...extra])
      return (res.stdout || res.stderr || '推送完成').trim()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // Automatically set upstream on first push of a new branch
      if (!options?.tags && (msg.includes('has no upstream branch') || msg.includes('set-upstream'))) {
        const status = await this.getStatus(localPath)
        if (status.branch && status.branch !== '(detached)') {
          const res = await execGit(localPath, ['push', '-u', ...extra, 'origin', status.branch])
          return (res.stdout || res.stderr || `已推送并关联 origin/${status.branch}`).trim()
        }
      }
      throw err
    }
  }

  public async listBranches(localPath: string): Promise<GitBranchInfo[]> {
    const { stdout } = await execGit(localPath, [
      'branch',
      '-a',
      '--format=%(HEAD)%09%(refname)%09%(refname:short)%09%(upstream:short)%09%(upstream:track,nobracket)'
    ])
    const branches: GitBranchInfo[] = []
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const [head, fullRef, shortName, upstream, track] = line.split('\t')
      if (!shortName || shortName.endsWith('/HEAD')) continue
      branches.push({
        name: shortName,
        current: head.trim() === '*',
        remote: fullRef.startsWith('refs/remotes/'),
        upstream: upstream || undefined,
        track: track || undefined
      })
    }
    return branches
  }

  public async checkoutBranch(localPath: string, branchName: string): Promise<string> {
    const name = validateBranchName(branchName)
    const res = await execGit(localPath, ['checkout', name])
    return (res.stdout || res.stderr || `已切换到分支 ${name}`).trim()
  }

  public async createBranch(localPath: string, newBranchName: string): Promise<string> {
    const name = validateBranchName(newBranchName)
    const res = await execGit(localPath, ['checkout', '-b', name])
    return (res.stdout || res.stderr || `已创建并切换到分支 ${name}`).trim()
  }

  public async mergeBranch(localPath: string, branchName: string): Promise<string> {
    const name = validateBranchName(branchName)
    const res = await execGit(localPath, ['merge', name])
    return (res.stdout || res.stderr || `已将分支 ${name} 合并到当前分支`).trim()
  }

  public async abortMerge(localPath: string): Promise<string> {
    const res = await execGit(localPath, ['merge', '--abort'])
    return (res.stdout || res.stderr || '已中止合并并恢复工作区').trim()
  }

  public async deleteBranch(localPath: string, branchName: string, force = false): Promise<string> {
    const name = validateBranchName(branchName)
    const flag = force ? '-D' : '-d'
    const res = await execGit(localPath, ['branch', flag, name])
    return (res.stdout || res.stderr || `已删除分支 ${name}`).trim()
  }

  public async listStashes(localPath: string): Promise<GitStashItem[]> {
    const { stdout } = await execGit(localPath, [
      'stash',
      'list',
      '--pretty=format:%gd%x1f%H%x1f%gs%x1f%ar%x1e'
    ])
    const items: GitStashItem[] = []
    for (const record of stdout.split('\x1e')) {
      const cleaned = record.trim()
      if (!cleaned) continue
      const [ref, hash, message, relativeTime] = cleaned.split('\x1f')
      if (!ref) continue
      items.push({
        ref: ref.trim(),
        hash: (hash ?? '').trim(),
        message: (message ?? '').trim(),
        relativeTime: (relativeTime ?? '').trim()
      })
    }
    return items
  }

  public async pushStash(
    localPath: string,
    message?: string,
    includeUntracked = true
  ): Promise<string> {
    const args = ['stash', 'push']
    if (includeUntracked) args.push('-u')
    if (message && message.trim()) {
      args.push('-m', message.trim())
    }
    const res = await execGit(localPath, args)
    return (res.stdout || res.stderr || '已储藏当前工作区改动').trim()
  }

  public async applyStash(localPath: string, ref: string): Promise<string> {
    const safeRef = validateStashRef(ref)
    const res = await execGit(localPath, ['stash', 'apply', safeRef])
    return (res.stdout || res.stderr || `已应用储藏 ${safeRef}`).trim()
  }

  public async popStash(localPath: string, ref: string): Promise<string> {
    const safeRef = validateStashRef(ref)
    const res = await execGit(localPath, ['stash', 'pop', safeRef])
    return (res.stdout || res.stderr || `已弹出储藏 ${safeRef}`).trim()
  }

  public async dropStash(localPath: string, ref: string): Promise<string> {
    const safeRef = validateStashRef(ref)
    const res = await execGit(localPath, ['stash', 'drop', safeRef])
    return (res.stdout || res.stderr || `已删除储藏 ${safeRef}`).trim()
  }

  public async getStashFiles(localPath: string, ref: string): Promise<GitCommitFile[]> {
    const safeRef = validateStashRef(ref)
    const { stdout } = await execGit(localPath, [
      'stash',
      'show',
      '--name-status',
      '--include-untracked',
      safeRef
    ])
    const files: GitCommitFile[] = []
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      const status = parts[0]?.trim() || 'M'
      if (status.startsWith('R') || status.startsWith('C')) {
        files.push({ status: status[0], oldPath: parts[1], path: parts[2] || parts[1] })
      } else if (parts[1]) {
        files.push({ status: status[0], path: parts[1] })
      }
    }
    return files
  }

  public async revertCommit(localPath: string, commitHash: string): Promise<string> {
    const safeHash = validateCommitHash(commitHash)
    const res = await execGit(localPath, ['revert', '--no-edit', safeHash])
    return (res.stdout || res.stderr || `已撤销提交 ${safeHash.slice(0, 7)}`).trim()
  }

  public async resetToCommit(
    localPath: string,
    commitHash: string,
    mode: GitResetMode
  ): Promise<string> {
    const safeHash = validateCommitHash(commitHash)
    if (mode !== 'soft' && mode !== 'mixed' && mode !== 'hard') {
      throw new Error(`不支持的回退模式: ${String(mode)}`)
    }
    const res = await execGit(localPath, ['reset', `--${mode}`, safeHash])
    return (res.stdout || res.stderr || `已回退 (${mode}) 到 ${safeHash.slice(0, 7)}`).trim()
  }

  public async cherryPick(localPath: string, commitHash: string): Promise<string> {
    const safeHash = validateCommitHash(commitHash)
    const res = await execGit(localPath, ['cherry-pick', safeHash])
    return (res.stdout || res.stderr || `已应用提交 ${safeHash.slice(0, 7)}`).trim()
  }

  public async listTags(localPath: string): Promise<GitTagInfo[]> {
    const { stdout } = await execGit(localPath, [
      'tag',
      '-l',
      '--sort=-creatordate',
      '--format=%(refname:short)%09%(objectname:short)%09%(subject)'
    ])
    const tags: GitTagInfo[] = []
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const [name, shortHash, subject] = line.split('\t')
      if (!name) continue
      tags.push({
        name: name.trim(),
        shortHash: (shortHash ?? '').trim(),
        subject: (subject ?? '').trim()
      })
    }
    return tags
  }

  public async createTag(
    localPath: string,
    tagName: string,
    commitHash?: string,
    message?: string
  ): Promise<string> {
    const name = validateTagName(tagName)
    const args = ['tag']
    if (message && message.trim()) {
      args.push('-a', name, '-m', message.trim())
    } else {
      args.push(name)
    }
    if (commitHash && commitHash.trim()) {
      args.push(validateCommitHash(commitHash))
    }
    const res = await execGit(localPath, args)
    return (res.stdout || res.stderr || `已创建标签 ${name}`).trim()
  }

  public async deleteTag(localPath: string, tagName: string): Promise<string> {
    const name = validateTagName(tagName)
    const res = await execGit(localPath, ['tag', '-d', name])
    return (res.stdout || res.stderr || `已删除标签 ${name}`).trim()
  }

  public async pushTag(localPath: string, tagName?: string): Promise<string> {
    if (tagName && tagName.trim()) {
      const name = validateTagName(tagName)
      const res = await execGit(localPath, ['push', 'origin', name])
      return (res.stdout || res.stderr || `已推送标签 ${name}`).trim()
    }
    const res = await execGit(localPath, ['push', '--tags'])
    return (res.stdout || res.stderr || '已推送全部标签').trim()
  }

  public async listRemotes(localPath: string): Promise<GitRemoteInfo[]> {
    const { stdout } = await execGit(localPath, ['remote', '-v'])
    const map = new Map<string, GitRemoteInfo>()
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const m = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/)
      if (!m) continue
      const [, name, url, kind] = m
      const existing = map.get(name) ?? { name, fetchUrl: url, pushUrl: url }
      if (kind === 'fetch') existing.fetchUrl = url
      if (kind === 'push') existing.pushUrl = url
      map.set(name, existing)
    }
    return Array.from(map.values())
  }

  public async addRemote(localPath: string, name: string, url: string): Promise<string> {
    const safeName = validateRemoteName(name)
    const safeUrl = validateRemoteUrl(url)
    const res = await execGit(localPath, ['remote', 'add', safeName, safeUrl])
    return (res.stdout || res.stderr || `已添加远程仓库 ${safeName}`).trim()
  }

  public async setRemoteUrl(localPath: string, name: string, url: string): Promise<string> {
    const safeName = validateRemoteName(name)
    const safeUrl = validateRemoteUrl(url)
    const res = await execGit(localPath, ['remote', 'set-url', safeName, safeUrl])
    return (res.stdout || res.stderr || `已更新远程仓库 ${safeName} 地址`).trim()
  }

  public async removeRemote(localPath: string, name: string): Promise<string> {
    const safeName = validateRemoteName(name)
    const res = await execGit(localPath, ['remote', 'remove', safeName])
    return (res.stdout || res.stderr || `已移除远程仓库 ${safeName}`).trim()
  }

  public async getUserConfig(localPath: string): Promise<GitUserConfig> {
    const readVal = async (args: string[]): Promise<string> => {
      try {
        const res = await execGit(localPath, args)
        return res.stdout.trim()
      } catch {
        return ''
      }
    }
    const [localName, localEmail, effectiveName, effectiveEmail] = await Promise.all([
      readVal(['config', '--local', '--get', 'user.name']),
      readVal(['config', '--local', '--get', 'user.email']),
      readVal(['config', '--get', 'user.name']),
      readVal(['config', '--get', 'user.email'])
    ])
    return { localName, localEmail, effectiveName, effectiveEmail }
  }

  public async setUserConfig(
    localPath: string,
    name: string,
    email: string,
    scope: 'local' | 'global' = 'local'
  ): Promise<GitUserConfig> {
    const flag = scope === 'global' ? '--global' : '--local'
    const cleanName = name.trim()
    const cleanEmail = email.trim()
    if (cleanName) {
      await execGit(localPath, ['config', flag, 'user.name', cleanName])
    }
    if (cleanEmail) {
      await execGit(localPath, ['config', flag, 'user.email', cleanEmail])
    }
    return this.getUserConfig(localPath)
  }

  public async addToGitignore(localPath: string, pattern: string): Promise<string> {
    const clean = pattern.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    if (!clean || /[\0\r\n]/.test(clean)) {
      throw new Error('无效的 .gitignore 规则')
    }
    const giPath = path.join(path.resolve(localPath), '.gitignore')
    let existing = ''
    try {
      existing = await fsp.readFile(giPath, 'utf8')
    } catch {
      existing = ''
    }
    const lines = existing.split(/\r?\n/).map((l) => l.trim())
    if (!lines.includes(clean)) {
      const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
      await fsp.writeFile(giPath, `${existing}${prefix}${clean}\n`, 'utf8')
    }
    return clean
  }

  public async getLog(
    localPath: string,
    limit = 50,
    options?: { skip?: number; search?: string }
  ): Promise<GitCommitSummary[]> {
    const hasHead = (await execGitBuffer(localPath, ['rev-parse', '--verify', 'HEAD'])) !== null
    if (!hasHead) return []

    const search = options?.search?.trim().toLowerCase() ?? ''
    const fetchLimit = search ? Math.max(300, limit) : limit
    const args = ['log', '-n', String(fetchLimit)]
    if (!search && options?.skip && options.skip > 0) {
      args.push('--skip', String(options.skip))
    }
    args.push('--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ar%x1f%aI%x1f%D%x1e')

    const { stdout } = await execGit(localPath, args)

    const commits: GitCommitSummary[] = []
    for (const record of stdout.split('\x1e')) {
      const cleaned = record.trim()
      if (!cleaned) continue
      const [hash, shortHash, subject, author, relativeTime, dateIso, refsRaw] = cleaned.split('\x1f')
      if (!hash) continue
      const refs = refsRaw
        ? refsRaw
            .split(',')
            .map((r) => r.trim())
            .filter(Boolean)
        : []
      commits.push({
        hash,
        shortHash,
        subject: subject ?? '',
        author: author ?? '',
        relativeTime: relativeTime ?? '',
        dateIso: dateIso ?? '',
        refs
      })
    }
    if (search) {
      return commits
        .filter(
          (c) =>
            c.subject.toLowerCase().includes(search) ||
            c.author.toLowerCase().includes(search) ||
            c.hash.toLowerCase().includes(search) ||
            c.refs.some((r) => r.toLowerCase().includes(search))
        )
        .slice(0, limit)
    }
    return commits
  }

  public async getCommitFiles(localPath: string, commitHash: string): Promise<GitCommitFile[]> {
    const safeHash = validateCommitHash(commitHash)
    const { stdout } = await execGit(localPath, [
      'show',
      '--root',
      '-m',
      '--first-parent',
      '--name-status',
      '--pretty=format:',
      safeHash
    ])
    const files: GitCommitFile[] = []
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      const status = parts[0]?.trim() || 'M'
      if (status.startsWith('R') || status.startsWith('C')) {
        files.push({
          status: status[0],
          oldPath: parts[1],
          path: parts[2] || parts[1]
        })
      } else if (parts[1]) {
        files.push({
          status: status[0],
          path: parts[1]
        })
      }
    }
    return files
  }

  public async getCommitFileDiff(
    localPath: string,
    commitHash: string,
    relPath: string,
    oldPath?: string
  ): Promise<GitDiffResult> {
    const safeHash = validateCommitHash(commitHash)
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const cleanOld = (oldPath ?? cleanRel).replace(/\\/g, '/').replace(/^\/+/, '')
    const shortHash = safeHash.slice(0, 7)

    const hasParent =
      (await execGitBuffer(localPath, ['rev-parse', '--verify', `${safeHash}^1`])) !== null

    const oldLabel = hasParent ? `${shortHash}^ (提交前)` : '(初始提交前)'
    const newLabel = `${shortHash} (本次提交)`

    const oldBuf = hasParent
      ? await execGitBuffer(localPath, ['show', `${safeHash}^1:${cleanOld}`])
      : null
    const newBuf = await execGitBuffer(localPath, ['show', `${safeHash}:${cleanRel}`])

    if ((oldBuf && oldBuf.length > MAX_DIFF_BYTES) || (newBuf && newBuf.length > MAX_DIFF_BYTES)) {
      return {
        path: cleanRel,
        staged: false,
        isBinary: false,
        tooLarge: true,
        reason: '文件超过 2MB 差异对比限制',
        oldLabel,
        newLabel,
        identical: false,
        rows: []
      }
    }

    if ((oldBuf && isBinaryBuffer(oldBuf)) || (newBuf && isBinaryBuffer(newBuf))) {
      return {
        path: cleanRel,
        staged: false,
        isBinary: true,
        tooLarge: false,
        reason: '检测到二进制文件，暂不支持文本 Diff 展示',
        oldLabel,
        newLabel,
        identical: false,
        rows: []
      }
    }

    const oldText = oldBuf ? oldBuf.toString('utf8') : ''
    const newText = newBuf ? newBuf.toString('utf8') : ''
    const { identical, rows } = buildSideBySideDiff(oldText, newText)

    return {
      path: cleanRel,
      staged: false,
      isBinary: false,
      tooLarge: false,
      oldLabel,
      newLabel,
      identical,
      rows
    }
  }

  public async getFileDiff(
    localPath: string,
    relPath: string,
    staged: boolean
  ): Promise<GitDiffResult> {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    let oldBuf: Buffer | null = null
    let newBuf: Buffer | null = null
    let oldLabel = 'HEAD'
    let newLabel = '工作区'

    if (staged) {
      oldLabel = 'HEAD (上次提交)'
      newLabel = '暂存区 (Staged)'
      oldBuf = await execGitBuffer(localPath, ['show', `HEAD:${cleanRel}`])
      newBuf = await execGitBuffer(localPath, ['show', `:${cleanRel}`])
    } else {
      oldLabel = '暂存区 / HEAD'
      newLabel = '工作区 (本地当前)'
      oldBuf =
        (await execGitBuffer(localPath, ['show', `:${cleanRel}`])) ??
        (await execGitBuffer(localPath, ['show', `HEAD:${cleanRel}`]))

      const abs = resolveLocalPath(localPath, cleanRel)
      try {
        const st = await fsp.stat(abs)
        if (st.size > MAX_DIFF_BYTES) {
          return {
            path: cleanRel,
            staged,
            isBinary: false,
            tooLarge: true,
            reason: `文件超过 2MB 预览限制 (${(st.size / 1024 / 1024).toFixed(2)} MB)`,
            oldLabel,
            newLabel,
            identical: false,
            rows: []
          }
        }
        newBuf = await fsp.readFile(abs)
      } catch {
        newBuf = null
      }
    }

    if ((oldBuf && oldBuf.length > MAX_DIFF_BYTES) || (newBuf && newBuf.length > MAX_DIFF_BYTES)) {
      return {
        path: cleanRel,
        staged,
        isBinary: false,
        tooLarge: true,
        reason: '文件超过 2MB 差异对比限制',
        oldLabel,
        newLabel,
        identical: false,
        rows: []
      }
    }

    if ((oldBuf && isBinaryBuffer(oldBuf)) || (newBuf && isBinaryBuffer(newBuf))) {
      return {
        path: cleanRel,
        staged,
        isBinary: true,
        tooLarge: false,
        reason: '检测到二进制文件，暂不支持文本 Diff 展示',
        oldLabel,
        newLabel,
        identical: false,
        rows: []
      }
    }

    const oldText = oldBuf ? oldBuf.toString('utf8') : ''
    const newText = newBuf ? newBuf.toString('utf8') : ''
    const { identical, rows } = buildSideBySideDiff(oldText, newText)

    return {
      path: cleanRel,
      staged,
      isBinary: false,
      tooLarge: false,
      oldLabel,
      newLabel,
      identical,
      rows
    }
  }
}
