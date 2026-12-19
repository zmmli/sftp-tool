import fs from 'fs'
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
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/**
 * Normalize a remote POSIX path (ensure leading slash, strip trailing slash except root '/').
 */
export function normalizeRemotePath(remotePath: string): string {
  const cleaned = remotePath.trim().replace(/\\/g, '/').replace(/\/+/g, '/')
  if (!cleaned || cleaned === '/') return '/'
  const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`
  const resolved = path.posix.normalize(withLeading)
  if (resolved === '/' || resolved === '.') return '/'
  return resolved.endsWith('/') ? resolved.slice(0, -1) : resolved
}

/**
 * Join a remote root path and a POSIX relative path safely (rejecting path traversal segments).
 */
export function joinRemotePath(remoteRoot: string, relPath: string): string {
  const base = normalizeRemotePath(remoteRoot)
  if (/[\0\r\n]/.test(relPath)) {
    throw new Error(`Unsafe remote relative path: ${relPath}`)
  }
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (!cleanRel) return base

  const segments = cleanRel.split('/')
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`Unsafe remote relative path (traversal blocked): ${relPath}`)
    }
  }

  const normalizedRel = segments.filter((s) => s && s !== '.').join('/')
  if (!normalizedRel) return base
  if (base === '/') return `/${normalizedRel}`
  return `${base}/${normalizedRel}`
}

/**
 * Resolve a POSIX relative path against a local root safely (preventing path traversal).
 */
export function resolveLocalPath(localRoot: string, relPath: string): string {
  if (/[\0]/.test(relPath)) {
    throw new Error(`Unsafe relative path: ${relPath}`)
  }
  const normalizedRoot = path.resolve(localRoot)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const resolved = path.resolve(normalizedRoot, cleanRel)
  const rel = path.relative(normalizedRoot, resolved)
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Unsafe relative path: ${relPath}`)
  }
  return resolved
}

/**
 * Verify that an existing local path's realpath (after resolving symlinks) remains inside localRoot.
 */
export function assertRealPathInsideRoot(localRoot: string, absTarget: string): void {
  const realRoot = fs.realpathSync(path.resolve(localRoot))
  const realTarget = fs.realpathSync(absTarget)
  const rel = path.relative(realRoot, realTarget)
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Unsafe symlink target outside project root`)
  }
}

export function remoteDirname(remoteFullPath: string): string {
  const norm = normalizeRemotePath(remoteFullPath)
  if (norm === '/') return '/'
  const idx = norm.lastIndexOf('/')
  if (idx <= 0) return '/'
  return norm.slice(0, idx)
}
