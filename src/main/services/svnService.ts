import { execFile } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import { promisify } from 'util'
import type {
  SvnChangeItem,
  SvnCredentials,
  SvnDiffResult,
  SvnLogChangedPath,
  SvnLogEntry,
  SvnResolveAccept,
  SvnStatusResult
} from '../../shared/types'
import { buildSideBySideDiff } from './diffService'
import { resolveLocalPath } from './pathUtils'

const execFileAsync = promisify(execFile)
const MAX_DIFF_BYTES = 2 * 1024 * 1024

const ALLOWED_RESOLVE_ACCEPTS = new Set<SvnResolveAccept>([
  'working',
  'base',
  'mine-full',
  'theirs-full'
])

export interface ExecSvnResult {
  stdout: string
  stderr: string
}

export interface SvnCommandExecutor {
  execText(cwd: string, args: string[], secretsToRedact?: string[]): Promise<ExecSvnResult>
  execBuffer(cwd: string, args: string[]): Promise<Buffer | null>
}

function sanitizeErrorMessage(raw: string, secrets?: string[]): string {
  let msg = raw
  if (secrets) {
    for (const secret of secrets) {
      if (secret && secret.length > 0) {
        msg = msg.split(secret).join('***')
      }
    }
  }
  return msg.trim()
}

class DefaultSvnExecutor implements SvnCommandExecutor {
  public async execText(
    cwd: string,
    args: string[],
    secretsToRedact?: string[]
  ): Promise<ExecSvnResult> {
    try {
      const res = await execFileAsync('svn', ['--non-interactive', ...args], {
        cwd,
        windowsHide: true,
        maxBuffer: 15 * 1024 * 1024,
        encoding: 'utf8'
      })
      return {
        stdout: String(res.stdout ?? ''),
        stderr: String(res.stderr ?? '')
      }
    } catch (err) {
      const e = err as Error & {
        stderr?: string | Buffer
        stdout?: string | Buffer
        code?: string | number
      }
      const stderr = Buffer.isBuffer(e.stderr) ? e.stderr.toString('utf8') : String(e.stderr ?? '')
      const stdout = Buffer.isBuffer(e.stdout) ? e.stdout.toString('utf8') : String(e.stdout ?? '')
      const detail = sanitizeErrorMessage(stderr || stdout || e.message || 'SVN 执行失败', secretsToRedact)
      const wrapped = new Error(detail) as Error & { code?: string | number }
      wrapped.code = e.code
      throw wrapped
    }
  }

  public async execBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
    try {
      const res = await execFileAsync('svn', ['--non-interactive', ...args], {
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
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

export function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        if (entity.startsWith('#x')) {
          const cp = Number.parseInt(entity.slice(2), 16)
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
        }
        if (entity.startsWith('#')) {
          const cp = Number.parseInt(entity.slice(1), 10)
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
        }
        return ''
    }
  })
}

function parseXmlAttrs(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(attrSource)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2])
  }
  return attrs
}

function extractTagText(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i')
  const m = re.exec(xml)
  if (!m) return undefined
  return decodeXmlEntities(m[1])
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function encodeRepoPathSegments(repoPath: string): string {
  const cleaned = repoPath.replace(/\\/g, '/')
  const parts = cleaned.split('/')
  return parts.map((seg) => encodeURIComponent(seg)).join('/')
}

export function deriveSvnBranchLabel(relativeUrl?: string, url?: string): string {
  const candidate = relativeUrl ? safeDecodeUri(relativeUrl.replace(/^\^/, '')) : ''
  const trimmed = candidate.replace(/^\/+|\/+$/g, '')
  if (trimmed) {
    const parts = trimmed.split('/')
    if (parts[0] === 'trunk') return 'trunk'
    if ((parts[0] === 'branches' || parts[0] === 'tags') && parts[1]) {
      return `${parts[0]}/${parts[1]}`
    }
    return parts.slice(-2).join('/')
  }
  if (url) {
    try {
      const parsed = new URL(url)
      const segs = safeDecodeUri(parsed.pathname).replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
      if (segs.length > 0) return segs[segs.length - 1]
    } catch {
      // ignore malformed url
    }
  }
  return 'SVN'
}

export interface ParsedSvnInfo {
  url?: string
  repositoryRoot?: string
  relativeUrl?: string
  revision?: string
  lastChangedRev?: string
  lastChangedAuthor?: string
  branchLabel: string
}

export function parseSvnInfoXml(xml: string): ParsedSvnInfo {
  const entryOpen = /<entry\b([^>]*)>/i.exec(xml)
  const entryAttrs = entryOpen ? parseXmlAttrs(entryOpen[1]) : {}
  const url = extractTagText(xml, 'url')?.trim()
  const relativeUrl = extractTagText(xml, 'relative-url')?.trim()
  const repoBlock = /<repository>([\s\S]*?)<\/repository>/i.exec(xml)?.[1] ?? ''
  const repositoryRoot = extractTagText(repoBlock, 'root')?.trim()

  const commitBlockMatch = /<commit\b([^>]*)>([\s\S]*?)<\/commit>/i.exec(xml)
  const commitAttrs = commitBlockMatch ? parseXmlAttrs(commitBlockMatch[1]) : {}
  const lastChangedAuthor = commitBlockMatch
    ? extractTagText(commitBlockMatch[2], 'author')?.trim()
    : undefined

  return {
    url,
    repositoryRoot,
    relativeUrl,
    revision: entryAttrs.revision,
    lastChangedRev: commitAttrs.revision,
    lastChangedAuthor,
    branchLabel: deriveSvnBranchLabel(relativeUrl, url)
  }
}

function mapSvnStatusCode(item: string, props: string, treeConflicted: boolean): string | null {
  if (treeConflicted || item === 'conflicted' || props === 'conflicted') return 'C'
  switch (item) {
    case 'modified':
      return 'M'
    case 'added':
      return 'A'
    case 'deleted':
      return 'D'
    case 'unversioned':
      return '?'
    case 'missing':
      return '!'
    case 'replaced':
      return 'R'
    case 'obstructed':
      return '~'
    case 'incomplete':
      return '!'
    case 'normal':
      if (props === 'modified') return 'M'
      return null
    case 'none':
      if (props === 'modified') return 'M'
      return null
    default:
      return null
  }
}

export function parseSvnStatusXml(xml: string): {
  changes: SvnChangeItem[]
  unversioned: SvnChangeItem[]
  hasConflicts: boolean
} {
  const changes: SvnChangeItem[] = []
  const unversioned: SvnChangeItem[] = []
  let hasConflicts = false

  const entryRe = /<entry\b([^>]*)>([\s\S]*?)<\/entry>/gi
  let m: RegExpExecArray | null
  while ((m = entryRe.exec(xml)) !== null) {
    const entryAttrs = parseXmlAttrs(m[1])
    const body = m[2]
    const rawPath = (entryAttrs.path ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
    if (!rawPath) continue

    const wcMatch = /<wc-status\b([^>]*)\/?>/i.exec(body)
    if (!wcMatch) continue
    const wcAttrs = parseXmlAttrs(wcMatch[1])

    const item = wcAttrs.item ?? 'none'
    const props = wcAttrs.props ?? 'none'
    const treeConflicted = wcAttrs['tree-conflicted'] === 'true'

    if (item === 'ignored' || item === 'external') continue
    // Skip root directory '.' unless it actually has property/conflict changes
    if (rawPath === '.' && props === 'none' && !treeConflicted) continue

    const code = mapSvnStatusCode(item, props, treeConflicted)
    if (!code) continue

    const isUnversioned = item === 'unversioned'
    const isConflicted = code === 'C'
    if (isConflicted) hasConflicts = true

    const changeItem: SvnChangeItem = {
      path: rawPath,
      status: code,
      propsStatus: props !== 'none' && props !== 'normal' ? props : undefined,
      unversioned: isUnversioned,
      deleted: item === 'deleted' || item === 'missing',
      conflicted: isConflicted,
      copied: wcAttrs.copied === 'true',
      revision: wcAttrs.revision
    }

    if (isUnversioned) {
      unversioned.push(changeItem)
    } else {
      changes.push(changeItem)
    }
  }

  return { changes, unversioned, hasConflicts }
}

export function formatRelativeTimeZh(dateIso: string, nowMs = Date.now()): string {
  const ts = Date.parse(dateIso)
  if (!Number.isFinite(ts)) return dateIso
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay} 天前`
  const diffWeek = Math.floor(diffDay / 7)
  if (diffWeek < 5) return `${diffWeek} 周前`
  const diffMonth = Math.floor(diffDay / 30)
  if (diffMonth < 12) return `${diffMonth} 个月前`
  const diffYear = Math.floor(diffDay / 365)
  return `${diffYear} 年前`
}

export function mapRepoPathToWcRelPath(
  repoPath: string,
  wcRelativeUrl?: string
): { relPath: string; inWorkingCopy: boolean } {
  const cleanRepo = repoPath.replace(/\\/g, '/')
  const decodedPrefix = wcRelativeUrl
    ? safeDecodeUri(wcRelativeUrl.replace(/^\^/, '')).replace(/\/+$/, '')
    : ''

  if (!decodedPrefix || decodedPrefix === '/') {
    return { relPath: cleanRepo.replace(/^\/+/, ''), inWorkingCopy: true }
  }
  const normalizedPrefix = decodedPrefix.startsWith('/') ? decodedPrefix : `/${decodedPrefix}`
  if (cleanRepo === normalizedPrefix) {
    return { relPath: '.', inWorkingCopy: true }
  }
  if (cleanRepo.startsWith(`${normalizedPrefix}/`)) {
    return {
      relPath: cleanRepo.slice(normalizedPrefix.length + 1),
      inWorkingCopy: true
    }
  }
  return {
    relPath: cleanRepo.replace(/^\/+/, ''),
    inWorkingCopy: false
  }
}

export function parseSvnLogXml(
  xml: string,
  wcRelativeUrl?: string,
  nowMs = Date.now()
): SvnLogEntry[] {
  const entries: SvnLogEntry[] = []
  const entryRe = /<logentry\b([^>]*)>([\s\S]*?)<\/logentry>/gi
  let m: RegExpExecArray | null

  while ((m = entryRe.exec(xml)) !== null) {
    const attrs = parseXmlAttrs(m[1])
    const body = m[2]
    const revision = attrs.revision?.trim()
    if (!revision) continue

    const author = (extractTagText(body, 'author') ?? 'unknown').trim()
    const dateIso = (extractTagText(body, 'date') ?? '').trim()
    const message = (extractTagText(body, 'msg') ?? '').trim()
    const subject = message.split(/\r?\n/)[0]?.trim() || '(无提交说明)'

    const changedPaths: SvnLogChangedPath[] = []
    const pathsBlock = /<paths>([\s\S]*?)<\/paths>/i.exec(body)?.[1] ?? ''
    const pathRe = /<path\b([^>]*)>([\s\S]*?)<\/path>/gi
    let pm: RegExpExecArray | null
    while ((pm = pathRe.exec(pathsBlock)) !== null) {
      const pAttrs = parseXmlAttrs(pm[1])
      const repoPath = decodeXmlEntities(pm[2]).trim()
      if (!repoPath) continue
      const mapped = mapRepoPathToWcRelPath(repoPath, wcRelativeUrl)
      const kindAttr = pAttrs.kind
      changedPaths.push({
        action: (pAttrs.action ?? 'M').trim(),
        path: mapped.relPath,
        repoPath,
        copyFromPath: pAttrs['copyfrom-path'],
        copyFromRev: pAttrs['copyfrom-rev'],
        kind: kindAttr === 'file' || kindAttr === 'dir' ? kindAttr : undefined,
        inWorkingCopy: mapped.inWorkingCopy
      })
    }

    entries.push({
      revision,
      author,
      dateIso,
      relativeTime: dateIso ? formatRelativeTimeZh(dateIso, nowMs) : '',
      subject,
      message,
      changedPaths
    })
  }

  return entries
}

function validateRepoUrl(repoUrl: string): string {
  const trimmed = repoUrl.trim()
  if (!trimmed) {
    throw new Error('SVN 仓库地址不能为空')
  }
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error(`非法的 SVN 仓库地址: ${trimmed}`)
  }
  if (!/^(https?|svn|svn\+ssh|file):\/\/.+/i.test(trimmed)) {
    throw new Error('SVN 仓库地址必须以 http://、https://、svn://、svn+ssh:// 或 file:// 开头')
  }
  return trimmed
}

function validateRevision(revision: string): string {
  const rev = String(revision).trim()
  if (!/^[1-9]\d*$/.test(rev)) {
    throw new Error(`非法的 SVN 修订版本号: ${revision}`)
  }
  return rev
}

function validateResolveAccept(accept: string): SvnResolveAccept {
  if (!ALLOWED_RESOLVE_ACCEPTS.has(accept as SvnResolveAccept)) {
    throw new Error(`非法的 SVN 冲突解决策略: ${accept}`)
  }
  return accept as SvnResolveAccept
}

function toSafeRelativePath(localPath: string, relPath: string): string {
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!cleaned) {
    throw new Error('文件路径不能为空')
  }
  // Validates path traversal & null bytes
  resolveLocalPath(localPath, cleaned)
  return cleaned
}

function toSvnPegPath(relPath: string): string {
  // Trailing '@' prevents SVN from interpreting an '@' inside a filename as a peg revision
  return relPath.includes('@') ? `${relPath}@` : relPath
}

function buildCredentialArgs(credentials?: SvnCredentials): { args: string[]; secrets: string[] } {
  const args: string[] = []
  const secrets: string[] = []
  const username = credentials?.username?.trim()
  const password = credentials?.password
  if (username) {
    args.push('--username', username)
  }
  if (password) {
    args.push('--password', password)
    secrets.push(password)
  }
  return { args, secrets }
}

function isSvnNotFoundError(err: unknown): boolean {
  const e = err as Error & { code?: string | number }
  if (e?.code === 'ENOENT') return true
  const msg = (e?.message ?? String(err)).toLowerCase()
  return (
    msg.includes('enoent') ||
    msg.includes('not recognized') ||
    msg.includes('command not found') ||
    msg.includes('不是内部或外部命令')
  )
}

export class SvnService {
  private executor: SvnCommandExecutor

  constructor(executor?: SvnCommandExecutor) {
    this.executor = executor ?? new DefaultSvnExecutor()
  }

  public async getStatus(localPath: string): Promise<SvnStatusResult> {
    if (!fs.existsSync(localPath)) {
      return {
        isWorkingCopy: false,
        svnAvailable: true,
        branchLabel: 'SVN',
        changes: [],
        unversioned: [],
        totalChanges: 0,
        hasConflicts: false,
        error: `本地目录不存在: ${localPath}`
      }
    }

    let info: ParsedSvnInfo
    try {
      const infoRes = await this.executor.execText(localPath, ['info', '--xml'])
      info = parseSvnInfoXml(infoRes.stdout)
      if (!info.url && !info.revision) {
        return {
          isWorkingCopy: false,
          svnAvailable: true,
          branchLabel: 'SVN',
          changes: [],
          unversioned: [],
          totalChanges: 0,
          hasConflicts: false
        }
      }
    } catch (err) {
      if (isSvnNotFoundError(err)) {
        return {
          isWorkingCopy: false,
          svnAvailable: false,
          branchLabel: 'SVN',
          changes: [],
          unversioned: [],
          totalChanges: 0,
          hasConflicts: false,
          error:
            '未检测到系统 SVN 命令行工具（svn），请安装 TortoiseSVN（安装时勾选 Command line client tools）或 Subversion CLI 并加入 PATH。'
        }
      }
      return {
        isWorkingCopy: false,
        svnAvailable: true,
        branchLabel: 'SVN',
        changes: [],
        unversioned: [],
        totalChanges: 0,
        hasConflicts: false
      }
    }

    const statusRes = await this.executor.execText(localPath, ['status', '--xml'])
    const parsed = parseSvnStatusXml(statusRes.stdout)

    return {
      isWorkingCopy: true,
      svnAvailable: true,
      url: info.url,
      repositoryRoot: info.repositoryRoot,
      relativeUrl: info.relativeUrl,
      branchLabel: info.branchLabel,
      revision: info.revision,
      lastChangedRev: info.lastChangedRev,
      lastChangedAuthor: info.lastChangedAuthor,
      changes: parsed.changes,
      unversioned: parsed.unversioned,
      totalChanges: parsed.changes.length + parsed.unversioned.length,
      hasConflicts: parsed.hasConflicts
    }
  }

  public async checkout(
    localPath: string,
    repoUrl: string,
    credentials?: SvnCredentials
  ): Promise<string> {
    const safeUrl = validateRepoUrl(repoUrl)
    await fsp.mkdir(localPath, { recursive: true })
    const { args: credArgs, secrets } = buildCredentialArgs(credentials)
    const res = await this.executor.execText(
      localPath,
      ['checkout', ...credArgs, '--', safeUrl, '.'],
      secrets
    )
    return (res.stdout || res.stderr || 'SVN 检出成功').trim()
  }

  public async update(localPath: string, credentials?: SvnCredentials): Promise<string> {
    const { args: credArgs, secrets } = buildCredentialArgs(credentials)
    const res = await this.executor.execText(localPath, ['update', ...credArgs], secrets)
    return (res.stdout || res.stderr || 'SVN 更新完成').trim()
  }

  public async add(localPath: string, paths: string[]): Promise<void> {
    if (!paths || paths.length === 0) return
    const safePaths = paths.map((p) => toSvnPegPath(toSafeRelativePath(localPath, p)))
    await this.executor.execText(localPath, ['add', '--parents', '--force', '--', ...safePaths])
  }

  public async revert(
    localPath: string,
    items: Array<{ path: string; unversioned?: boolean }>
  ): Promise<void> {
    const tracked: string[] = []
    const unversioned: string[] = []

    for (const item of items) {
      const clean = toSafeRelativePath(localPath, item.path)
      if (item.unversioned) {
        unversioned.push(clean)
      } else {
        tracked.push(toSvnPegPath(clean))
      }
    }

    if (tracked.length > 0) {
      await this.executor.execText(localPath, ['revert', '--', ...tracked])
    }

    for (const rel of unversioned) {
      const abs = resolveLocalPath(localPath, rel)
      await fsp.rm(abs, { recursive: true, force: true })
    }
  }

  public async commit(
    localPath: string,
    message: string,
    paths?: string[],
    credentials?: SvnCredentials
  ): Promise<string> {
    const trimmed = message.trim()
    if (!trimmed) {
      throw new Error('提交说明不能为空')
    }
    const { args: credArgs, secrets } = buildCredentialArgs(credentials)
    const args = ['commit', ...credArgs, '-m', trimmed]
    if (paths && paths.length > 0) {
      const safePaths = paths.map((p) => toSvnPegPath(toSafeRelativePath(localPath, p)))
      args.push('--', ...safePaths)
    }
    const res = await this.executor.execText(localPath, args, secrets)
    return (res.stdout || res.stderr || 'SVN 提交成功').trim()
  }

  public async cleanup(localPath: string): Promise<string> {
    const res = await this.executor.execText(localPath, ['cleanup'])
    return (res.stdout || res.stderr || 'SVN 工作副本清理完成').trim()
  }

  public async resolve(
    localPath: string,
    relPath: string,
    accept: SvnResolveAccept
  ): Promise<string> {
    const safeAccept = validateResolveAccept(accept)
    const safePath = toSvnPegPath(toSafeRelativePath(localPath, relPath))
    const res = await this.executor.execText(localPath, [
      'resolve',
      '--accept',
      safeAccept,
      '--',
      safePath
    ])
    return (res.stdout || res.stderr || `已解决冲突: ${relPath}`).trim()
  }

  public async getLog(
    localPath: string,
    limit = 50,
    credentials?: SvnCredentials
  ): Promise<SvnLogEntry[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)))
    let wcRelativeUrl: string | undefined
    try {
      const infoRes = await this.executor.execText(localPath, ['info', '--xml'])
      wcRelativeUrl = parseSvnInfoXml(infoRes.stdout).relativeUrl
    } catch {
      // proceed without wcRelativeUrl
    }

    const { args: credArgs, secrets } = buildCredentialArgs(credentials)
    const res = await this.executor.execText(
      localPath,
      ['log', '--xml', '-v', '-l', String(safeLimit), ...credArgs],
      secrets
    )
    return parseSvnLogXml(res.stdout, wcRelativeUrl)
  }

  public async getFileDiff(localPath: string, relPath: string): Promise<SvnDiffResult> {
    const cleanRel = toSafeRelativePath(localPath, relPath)
    const oldLabel = 'BASE (上次更新基准)'
    const newLabel = '工作副本 (本地当前)'

    const oldBuf = await this.executor.execBuffer(localPath, [
      'cat',
      '-r',
      'BASE',
      '--',
      toSvnPegPath(cleanRel)
    ])

    let newBuf: Buffer | null = null
    const abs = resolveLocalPath(localPath, cleanRel)
    try {
      const st = await fsp.stat(abs)
      if (st.isDirectory()) {
        return {
          path: cleanRel,
          isBinary: false,
          tooLarge: false,
          reason: '所选路径是目录，无文本差异',
          oldLabel,
          newLabel,
          identical: true,
          rows: []
        }
      }
      if (st.size > MAX_DIFF_BYTES) {
        return {
          path: cleanRel,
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

    if ((oldBuf && oldBuf.length > MAX_DIFF_BYTES) || (newBuf && newBuf.length > MAX_DIFF_BYTES)) {
      return {
        path: cleanRel,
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
      isBinary: false,
      tooLarge: false,
      oldLabel,
      newLabel,
      identical,
      rows
    }
  }

  public async getRevisionFileDiff(
    localPath: string,
    revision: string,
    repoPath: string,
    displayPath?: string,
    copyFromPath?: string,
    copyFromRev?: string
  ): Promise<SvnDiffResult> {
    const safeRev = validateRevision(revision)
    const revNum = Number(safeRev)
    const prevRev = revNum > 1 ? String(revNum - 1) : null
    const cleanRepoPath = repoPath.replace(/\\/g, '/')
    if (!cleanRepoPath.startsWith('/')) {
      throw new Error(`非法的 SVN 仓库路径: ${repoPath}`)
    }

    const shownPath = (displayPath || cleanRepoPath.replace(/^\/+/, '')).replace(/\\/g, '/')

    const infoRes = await this.executor.execText(localPath, ['info', '--xml'])
    const info = parseSvnInfoXml(infoRes.stdout)
    const repoRoot = info.repositoryRoot?.replace(/\/+$/, '')
    if (!repoRoot) {
      throw new Error('无法读取 SVN 仓库根地址')
    }

    const newUrl = `${repoRoot}${encodeRepoPathSegments(cleanRepoPath)}@${safeRev}`
    const newBuf = await this.executor.execBuffer(localPath, ['cat', '-r', safeRev, '--', newUrl])

    let oldBuf: Buffer | null = null
    let oldLabel = prevRev ? `r${prevRev} (提交前)` : '(初始修订前)'
    const newLabel = `r${safeRev} (本次提交)`

    if (copyFromPath && copyFromRev && /^[1-9]\d*$/.test(copyFromRev)) {
      const copyUrl = `${repoRoot}${encodeRepoPathSegments(copyFromPath.replace(/\\/g, '/'))}@${copyFromRev}`
      oldBuf = await this.executor.execBuffer(localPath, ['cat', '-r', copyFromRev, '--', copyUrl])
      oldLabel = `r${copyFromRev} (${copyFromPath})`
    } else if (prevRev) {
      const prevUrl = `${repoRoot}${encodeRepoPathSegments(cleanRepoPath)}@${prevRev}`
      oldBuf = await this.executor.execBuffer(localPath, ['cat', '-r', prevRev, '--', prevUrl])
    }

    if ((oldBuf && oldBuf.length > MAX_DIFF_BYTES) || (newBuf && newBuf.length > MAX_DIFF_BYTES)) {
      return {
        path: shownPath,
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
        path: shownPath,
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
      path: shownPath,
      isBinary: false,
      tooLarge: false,
      oldLabel,
      newLabel,
      identical,
      rows
    }
  }
}
