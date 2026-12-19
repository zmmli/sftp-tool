import crypto from 'crypto'
import fsp from 'fs/promises'
import path from 'path'
import type {
  CopyMarkdownImageRequest,
  FileSyncBadge,
  FileTreeNode,
  LocalTextFileContent,
  MarkdownFileItem,
  MarkdownImageDirMode,
  SavedMarkdownImageResult,
  SaveMarkdownImageRequest
} from '../../shared/types'
import type { IgnoreEngine } from './ignoreEngine'
import { resolveLocalPath } from './pathUtils'

export async function listLocalDir(
  localRoot: string,
  relDir: string,
  ignoreEngine: IgnoreEngine,
  badges: Record<string, FileSyncBadge>
): Promise<FileTreeNode[]> {
  const targetDir = resolveLocalPath(localRoot, relDir)
  const entries = await fsp.readdir(targetDir, { withFileTypes: true })
  const cleanRelDir = relDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')

  const nodes: FileTreeNode[] = []
  for (const entry of entries) {
    const relPath = cleanRelDir ? `${cleanRelDir}/${entry.name}` : entry.name
    const fullPath = path.join(targetDir, entry.name)
    const isDirectory = entry.isDirectory()
    const ignored = ignoreEngine.isIgnored(relPath, isDirectory)

    let size = 0
    let mtimeMs = 0
    try {
      const stat = await fsp.stat(fullPath)
      size = isDirectory ? 0 : stat.size
      mtimeMs = stat.mtimeMs
    } catch {
      // skip inaccessible entries
    }

    nodes.push({
      name: entry.name,
      relPath,
      fullPath,
      isDirectory,
      size,
      mtimeMs,
      ignored,
      syncBadge: ignored ? 'ignored' : badges[relPath] ?? 'none'
    })
  }

  nodes.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })

  return nodes
}

export async function collectLocalFilesRecursive(
  localRoot: string,
  relTarget: string,
  ignoreEngine: IgnoreEngine
): Promise<string[]> {
  const fullTarget = resolveLocalPath(localRoot, relTarget)
  const stat = await fsp.stat(fullTarget)
  const cleanRel = relTarget.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')

  if (stat.isFile()) {
    return cleanRel ? [cleanRel] : []
  }

  const results: string[] = []
  const walk = async (absDir: string, relDir: string): Promise<void> => {
    const entries = await fsp.readdir(absDir, { withFileTypes: true })
    for (const entry of entries) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
      const isDir = entry.isDirectory()
      if (ignoreEngine.isIgnored(relPath, isDir)) continue
      const absPath = path.join(absDir, entry.name)
      if (isDir) {
        await walk(absPath, relPath)
      } else if (entry.isFile()) {
        results.push(relPath)
      }
    }
  }

  await walk(fullTarget, cleanRel)
  return results
}

const MARKDOWN_EXT_RE = /\.(md|markdown)$/i
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'])
const MAX_IMAGE_BYTES = 20 * 1024 * 1024 // 20 MB

function formatTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function extFromMime(mimeType?: string): string {
  const mime = (mimeType ?? '').toLowerCase().split(';')[0].trim()
  switch (mime) {
    case 'image/jpeg':
    case 'image/jpg':
      return '.jpg'
    case 'image/gif':
      return '.gif'
    case 'image/webp':
      return '.webp'
    case 'image/svg+xml':
      return '.svg'
    case 'image/bmp':
      return '.bmp'
    case 'image/png':
    default:
      return '.png'
  }
}

function sanitizeImageBaseName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return cleaned.slice(0, 64)
}

function resolveTargetImageDirRel(
  mdRelPath: string,
  mode: MarkdownImageDirMode = 'relative-assets',
  customImageDir?: string
): string {
  const cleanMd = mdRelPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const mdDir = cleanMd.includes('/') ? cleanMd.slice(0, cleanMd.lastIndexOf('/')) : ''

  if (mode === 'project-assets') {
    return 'assets/images'
  }
  if (mode === 'custom') {
    const cleaned = (customImageDir ?? '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
    if (cleaned && !cleaned.split('/').includes('..')) {
      return cleaned
    }
    return 'assets/images'
  }
  // default: 'relative-assets'
  return mdDir ? `${mdDir}/assets` : 'assets'
}

function randomAlphaNum(length: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length]
  }
  return out
}

export function renderImageNamePattern(
  pattern: string,
  options: { mdRelPath: string; originalName?: string; now?: Date }
): string {
  const d = options.now ?? new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const rawBase = options.originalName
    ? path.basename(options.originalName, path.extname(options.originalName))
    : ''
  const lowerBase = rawBase.trim().toLowerCase()
  const isGeneric =
    !lowerBase ||
    lowerBase === 'image' ||
    lowerBase === 'paste' ||
    lowerBase === 'blob' ||
    lowerBase === 'screenshot'
  const cleanOrigName = isGeneric ? 'img' : sanitizeImageBaseName(rawBase) || 'img'
  const mdBase = sanitizeImageBaseName(
    path.basename(options.mdRelPath, path.extname(options.mdRelPath))
  ) || 'doc'

  const replaced = pattern.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, rawKey: string) => {
    switch (rawKey) {
      case 'YYYY':
      case 'yyyy':
        return String(d.getFullYear())
      case 'MM':
        return pad(d.getMonth() + 1)
      case 'DD':
      case 'dd':
        return pad(d.getDate())
      case 'HH':
      case 'hh':
        return pad(d.getHours())
      case 'mm':
        return pad(d.getMinutes())
      case 'ss':
      case 'SS':
        return pad(d.getSeconds())
      case 'timestamp':
      case 'ts':
        return String(d.getTime())
      case 'rand':
      case 'rand6':
        return randomAlphaNum(6)
      case 'rand4':
        return randomAlphaNum(4)
      case 'rand8':
        return randomAlphaNum(8)
      case 'name':
        return cleanOrigName
      case 'md':
        return mdBase
      default: {
        const randMatch = rawKey.match(/^rand(\d+)$/i)
        if (randMatch) {
          const len = Math.min(16, Math.max(2, Number(randMatch[1]) || 6))
          return randomAlphaNum(len)
        }
        return ''
      }
    }
  })

  return sanitizeImageBaseName(replaced) || `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${randomAlphaNum(6)}`
}

async function pickUniqueImageFileName(
  absDir: string,
  mdRelPath: string,
  originalName?: string,
  mimeType?: string,
  imageNamePattern?: string
): Promise<string> {
  const rawExt = originalName ? path.extname(originalName).toLowerCase() : ''
  const ext = ALLOWED_IMAGE_EXTS.has(rawExt) ? rawExt : extFromMime(mimeType)

  let candidateBase: string
  if (imageNamePattern && imageNamePattern.trim()) {
    candidateBase = renderImageNamePattern(imageNamePattern.trim(), {
      mdRelPath,
      originalName
    })
  } else {
    const rawBase = originalName ? path.basename(originalName, path.extname(originalName)) : ''
    const lowerBase = rawBase.trim().toLowerCase()
    const isGenericPaste =
      !lowerBase || lowerBase === 'image' || lowerBase === 'paste' || lowerBase === 'blob' || lowerBase === 'screenshot'

    if (isGenericPaste) {
      const rand = crypto.randomBytes(2).toString('hex')
      candidateBase = `img-${formatTimestamp()}-${rand}`
    } else {
      candidateBase = sanitizeImageBaseName(rawBase) || `img-${formatTimestamp()}`
    }
  }

  let fileName = `${candidateBase}${ext}`
  try {
    await fsp.access(path.join(absDir, fileName))
    // Collision -> append short random suffix
    fileName = `${candidateBase}-${randomAlphaNum(4)}${ext}`
  } catch {
    // Does not exist, safe to use
  }
  return fileName
}

function buildMarkdownRelativeImagePath(mdRelPath: string, savedRelPath: string): string {
  const cleanMd = mdRelPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const mdDir = cleanMd.includes('/') ? cleanMd.slice(0, cleanMd.lastIndexOf('/')) : ''
  let rel = path.posix.relative(mdDir || '.', savedRelPath)
  if (!rel.startsWith('.') && !rel.startsWith('/')) {
    rel = `./${rel}`
  }
  return rel.replace(/ /g, '%20')
}

export async function listMarkdownFiles(
  localRoot: string,
  ignoreEngine: IgnoreEngine,
  maxFiles = 1000
): Promise<MarkdownFileItem[]> {
  const results: MarkdownFileItem[] = []

  const walk = async (absDir: string, relDir: string, depth: number): Promise<void> => {
    if (depth > 12 || results.length >= maxFiles) return
    let entries: import('fs').Dirent[]
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (results.length >= maxFiles) break
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
      const isDir = entry.isDirectory()
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      if (ignoreEngine.isIgnored(relPath, isDir)) continue

      const absPath = path.join(absDir, entry.name)
      if (isDir) {
        await walk(absPath, relPath, depth + 1)
      } else if (entry.isFile() && MARKDOWN_EXT_RE.test(entry.name)) {
        try {
          const stat = await fsp.stat(absPath)
          results.push({
            name: entry.name,
            relPath,
            size: stat.size,
            mtimeMs: stat.mtimeMs
          })
        } catch {
          // ignore unreadable file
        }
      }
    }
  }

  await walk(path.resolve(localRoot), '', 0)

  results.sort((a, b) => {
    const aDepth = a.relPath.split('/').length
    const bDepth = b.relPath.split('/').length
    if (aDepth !== bDepth) return aDepth - bDepth
    return a.relPath.localeCompare(b.relPath, undefined, { sensitivity: 'base' })
  })

  return results
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

export async function readLocalTextFile(
  localRoot: string,
  relPath: string,
  maxBytes = 5 * 1024 * 1024
): Promise<LocalTextFileContent> {
  const absPath = resolveLocalPath(localRoot, relPath)
  const stat = await fsp.stat(absPath)
  if (!stat.isFile()) {
    throw new Error(`目标不是文件: ${relPath}`)
  }
  if (stat.size > maxBytes) {
    throw new Error(`文件过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，暂不支持在线编辑`)
  }
  const buf = await fsp.readFile(absPath)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (isBinaryBuffer(buf)) {
    return {
      relPath: cleanRel,
      content: '',
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      isBinary: true
    }
  }
  return {
    relPath: cleanRel,
    content: buf.toString('utf8'),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    isBinary: false
  }
}

export async function writeLocalTextFile(
  localRoot: string,
  relPath: string,
  content: string
): Promise<{ size: number; mtimeMs: number }> {
  const absPath = resolveLocalPath(localRoot, relPath)
  await fsp.mkdir(path.dirname(absPath), { recursive: true })
  await fsp.writeFile(absPath, content, 'utf8')
  const stat = await fsp.stat(absPath)
  return {
    size: stat.size,
    mtimeMs: stat.mtimeMs
  }
}

export async function createLocalFile(
  localRoot: string,
  relPath: string,
  initialContent?: string
): Promise<string> {
  const cleanRel = relPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) {
    throw new Error('请输入有效的文件路径')
  }
  const absPath = resolveLocalPath(localRoot, cleanRel)
  try {
    await fsp.access(absPath)
    throw new Error(`文件已存在: ${cleanRel}`)
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('文件已存在')) {
      throw err
    }
  }

  let body = initialContent ?? ''
  if (initialContent === undefined && MARKDOWN_EXT_RE.test(cleanRel)) {
    const baseTitle = path.basename(cleanRel, path.extname(cleanRel))
    body = `# ${baseTitle}\n\n`
  }
  await fsp.mkdir(path.dirname(absPath), { recursive: true })
  await fsp.writeFile(absPath, body, 'utf8')
  return cleanRel
}

export async function createLocalDir(localRoot: string, relDir: string): Promise<string> {
  const cleanRel = relDir.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) {
    throw new Error('请输入有效的文件夹路径')
  }
  const absPath = resolveLocalPath(localRoot, cleanRel)
  await fsp.mkdir(absPath, { recursive: true })
  return cleanRel
}

export async function renameLocalPath(
  localRoot: string,
  oldRelPath: string,
  newRelPath: string
): Promise<string> {
  const cleanOld = oldRelPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const cleanNew = newRelPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanOld || !cleanNew) {
    throw new Error('路径不能为空')
  }
  const absOld = resolveLocalPath(localRoot, cleanOld)
  const absNew = resolveLocalPath(localRoot, cleanNew)
  if (absOld === absNew) return cleanNew

  try {
    await fsp.access(absNew)
    throw new Error(`目标已存在: ${cleanNew}`)
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('目标已存在')) {
      throw err
    }
  }

  await fsp.mkdir(path.dirname(absNew), { recursive: true })
  await fsp.rename(absOld, absNew)
  return cleanNew
}

export async function deleteLocalPath(localRoot: string, relPath: string): Promise<void> {
  const cleanRel = relPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) {
    throw new Error('不能删除项目根目录')
  }
  const absTarget = resolveLocalPath(localRoot, cleanRel)
  const absRoot = path.resolve(localRoot)
  if (absTarget === absRoot) {
    throw new Error('不能删除项目根目录')
  }
  await fsp.rm(absTarget, { recursive: true, force: true })
}

export async function createMarkdownFile(
  localRoot: string,
  relPath: string,
  initialContent?: string
): Promise<string> {
  let cleanRel = relPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) {
    throw new Error('请输入有效的 Markdown 文件路径')
  }
  if (!MARKDOWN_EXT_RE.test(cleanRel)) {
    cleanRel = `${cleanRel}.md`
  }
  const absPath = resolveLocalPath(localRoot, cleanRel)
  try {
    await fsp.access(absPath)
    throw new Error(`文件已存在: ${cleanRel}`)
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('文件已存在')) {
      throw err
    }
  }

  const baseTitle = path.basename(cleanRel, path.extname(cleanRel))
  const defaultBody = initialContent ?? `# ${baseTitle}\n\n`
  await fsp.mkdir(path.dirname(absPath), { recursive: true })
  await fsp.writeFile(absPath, defaultBody, 'utf8')
  return cleanRel
}

export async function saveMarkdownImage(
  localRoot: string,
  req: SaveMarkdownImageRequest
): Promise<SavedMarkdownImageResult> {
  const cleanBase64 = req.dataBase64.replace(/^data:[^;]+;base64,/, '')
  const buffer = Buffer.from(cleanBase64, 'base64')
  if (buffer.length === 0) {
    throw new Error('图片数据为空')
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('图片大小超过 20MB 限制')
  }

  const targetDirRel = resolveTargetImageDirRel(
    req.mdRelPath,
    req.imageDirMode ?? 'relative-assets',
    req.customImageDir
  )
  const targetDirAbs = resolveLocalPath(localRoot, targetDirRel)
  await fsp.mkdir(targetDirAbs, { recursive: true })

  const fileName = await pickUniqueImageFileName(
    targetDirAbs,
    req.mdRelPath,
    req.originalName,
    req.mimeType,
    req.imageNamePattern
  )
  const savedRelPath = targetDirRel ? `${targetDirRel}/${fileName}` : fileName
  const fullPath = resolveLocalPath(localRoot, savedRelPath)

  await fsp.writeFile(fullPath, buffer)
  const stat = await fsp.stat(fullPath)

  return {
    savedRelPath,
    markdownPath: buildMarkdownRelativeImagePath(req.mdRelPath, savedRelPath),
    fullPath,
    size: stat.size
  }
}

export async function copyMarkdownImage(
  localRoot: string,
  req: CopyMarkdownImageRequest
): Promise<SavedMarkdownImageResult> {
  const sourceAbs = path.resolve(req.sourceFilePath)
  const ext = path.extname(sourceAbs).toLowerCase()
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    throw new Error(`仅支持复制图片文件 (${Array.from(ALLOWED_IMAGE_EXTS).join(', ')})`)
  }
  const statSrc = await fsp.stat(sourceAbs)
  if (!statSrc.isFile()) {
    throw new Error('选择的图片文件不存在')
  }
  if (statSrc.size > MAX_IMAGE_BYTES) {
    throw new Error('图片大小超过 20MB 限制')
  }

  const originalName = path.basename(sourceAbs)
  const targetDirRel = resolveTargetImageDirRel(
    req.mdRelPath,
    req.imageDirMode ?? 'relative-assets',
    req.customImageDir
  )
  const targetDirAbs = resolveLocalPath(localRoot, targetDirRel)
  await fsp.mkdir(targetDirAbs, { recursive: true })

  const fileName = await pickUniqueImageFileName(
    targetDirAbs,
    req.mdRelPath,
    originalName,
    undefined,
    req.imageNamePattern
  )
  const savedRelPath = targetDirRel ? `${targetDirRel}/${fileName}` : fileName
  const fullPath = resolveLocalPath(localRoot, savedRelPath)

  await fsp.copyFile(sourceAbs, fullPath)
  const stat = await fsp.stat(fullPath)

  return {
    savedRelPath,
    markdownPath: buildMarkdownRelativeImagePath(req.mdRelPath, savedRelPath),
    fullPath,
    size: stat.size
  }
}
