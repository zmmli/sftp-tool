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

/**
 * Check whether a target path looks like a Windows drive path (e.g. Z:\foo) or UNC path (\\server\share\foo).
 */
export function isWindowsOrUncPath(p: string): boolean {
  const trimmed = p.trim()
  return /^[a-zA-Z]:([\\/]|$)/.test(trimmed) || /^(\\\\|\/\/)[^\\/]+[\\/]+[^\\/]+/.test(trimmed)
}

/**
 * Normalize a mounted SMB target path without clobbering Windows drive letters or UNC prefixes.
 */
export function normalizeSmbPath(targetPath: string): string {
  const trimmed = targetPath.trim()
  if (!trimmed) return ''
  if (/^\/\/[^/]+\/[^/]+/.test(trimmed)) {
    const unc = trimmed.replace(/\//g, '\\')
    return path.win32.normalize(unc).replace(/\\+$/, (m, offset, str) => {
      // Keep trailing slash on bare share root like \\server\share\
      const parts = str.replace(/^\\\\/, '').split('\\').filter(Boolean)
      return parts.length <= 2 ? '\\' : ''
    })
  }
  if (isWindowsOrUncPath(trimmed)) {
    const norm = path.win32.normalize(trimmed)
    // Preserve drive root like Z:\ and UNC share root like \\server\share\
    if (/^[a-zA-Z]:\\$/.test(norm)) return norm
    const uncRoot = /^\\\\[^\\]+\\[^\\]+\\?$/.test(norm)
    if (uncRoot) return norm.endsWith('\\') ? norm : `${norm}\\`
    return norm.replace(/\\+$/, '')
  }
  return path.posix.normalize(trimmed.replace(/\\/g, '/')).replace(/\/+$/, '') || '/'
}

/**
 * Join a POSIX-style relative path onto an SMB root directory safely (blocking traversal).
 */
export function joinSmbPath(smbRoot: string, relPath: string): string {
  const base = normalizeSmbPath(smbRoot)
  if (!base) throw new Error('未配置 SMB 挂载盘目标目录')
  if (/[\0\r\n]/.test(relPath)) {
    throw new Error(`Unsafe SMB relative path: ${relPath}`)
  }
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (!cleanRel) return base

  const segments = cleanRel.split('/')
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`Unsafe SMB relative path (traversal blocked): ${relPath}`)
    }
  }
  const filtered = segments.filter((s) => s && s !== '.')
  if (filtered.length === 0) return base

  if (isWindowsOrUncPath(base)) {
    const resolved = path.win32.resolve(base, filtered.join('\\'))
    const rel = path.win32.relative(base, resolved)
    if (rel === '..' || rel.startsWith('..\\') || path.win32.isAbsolute(rel)) {
      throw new Error(`Unsafe SMB relative path: ${relPath}`)
    }
    return resolved
  }

  const resolved = path.posix.resolve(base, filtered.join('/'))
  const rel = path.posix.relative(base, resolved)
  if (rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) {
    throw new Error(`Unsafe SMB relative path: ${relPath}`)
  }
  return resolved
}

export function smbDirname(fullPath: string): string {
  const norm = normalizeSmbPath(fullPath)
  if (isWindowsOrUncPath(norm)) {
    return path.win32.dirname(norm)
  }
  return path.posix.dirname(norm)
}

export function formatSmbLabel(targetPath: string): string {
  const norm = normalizeSmbPath(targetPath)
  if (!norm) return 'SMB'
  if (/^\\\\/.test(norm)) {
    const parts = norm.replace(/^\\\\/, '').split('\\').filter(Boolean)
    return parts.length >= 2 ? `\\\\${parts[0]}\\${parts[1]}` : norm
  }
  if (/^[a-zA-Z]:/.test(norm)) {
    return norm.slice(0, 2)
  }
  const parts = norm.split('/').filter(Boolean)
  if (parts[0] === 'Volumes' && parts[1]) {
    return `/Volumes/${parts[1]}`
  }
  return norm
}
