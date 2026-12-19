import fsp from 'fs/promises'
import path from 'path'
import type { FileSyncBadge, FileTreeNode } from '../../shared/types'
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
