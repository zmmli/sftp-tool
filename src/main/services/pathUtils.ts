import path from 'path'

/**
 * Convert an absolute local file path into a POSIX-style relative path from localRoot.
 * Returns null if fullPath is outside localRoot.
 */
export function toPosixRelPath(localRoot: string, fullPath: string): string | null {
  const normalizedRoot = path.resolve(localRoot)
  const normalizedFull = path.resolve(fullPath)
  const rel = path.relative(normalizedRoot, normalizedFull)
  if (!rel || rel === '.') return ''
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/**
 * Normalize a remote POSIX path (ensure leading slash, strip trailing slash except root '/').
 */
export function normalizeRemotePath(remotePath: string): string {
  const cleaned = remotePath.trim().replace(/\\/g, '/').replace(/\/+/g, '/')
  if (!cleaned || cleaned === '/') return '/'
  const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`
  return withLeading.endsWith('/') ? withLeading.slice(0, -1) : withLeading
}

/**
 * Join a remote root path and a POSIX relative path safely.
 */
export function joinRemotePath(remoteRoot: string, relPath: string): string {
  const base = normalizeRemotePath(remoteRoot)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (!cleanRel) return base
  if (base === '/') return `/${cleanRel}`
  return `${base}/${cleanRel}`
}

/**
 * Resolve a POSIX relative path against a local root safely (preventing path traversal).
 */
export function resolveLocalPath(localRoot: string, relPath: string): string {
  const normalizedRoot = path.resolve(localRoot)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const resolved = path.resolve(normalizedRoot, cleanRel)
  const rel = path.relative(normalizedRoot, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Unsafe relative path: ${relPath}`)
  }
  return resolved
}

export function remoteDirname(remoteFullPath: string): string {
  const norm = normalizeRemotePath(remoteFullPath)
  if (norm === '/') return '/'
  const idx = norm.lastIndexOf('/')
  if (idx <= 0) return '/'
  return norm.slice(0, idx)
}
