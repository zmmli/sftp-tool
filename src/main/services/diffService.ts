import fs from 'fs/promises'
import { diffLines } from 'diff'
import type { DiffLineItem, FileDiffResult, ProjectConfig } from '../../shared/types'
import { resolveLocalPath } from './pathUtils'
import type { SftpManager } from './sftpManager'

const MAX_DIFF_BYTES = 2 * 1024 * 1024 // 2 MB

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function splitLines(text: string): string[] {
  if (!text) return []
  const normalized = text.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n')
  if (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop()
  }
  return parts
}

export function buildSideBySideDiff(localText: string, remoteText: string): {
  identical: boolean
  rows: DiffLineItem[]
} {
  const normLocal = localText.replace(/\r\n/g, '\n')
  const normRemote = remoteText.replace(/\r\n/g, '\n')
  if (normLocal === normRemote) {
    const lines = splitLines(normLocal)
    return {
      identical: true,
      rows: lines.map((line, idx) => ({
        type: 'equal',
        leftLineNumber: idx + 1,
        rightLineNumber: idx + 1,
        leftText: line,
        rightText: line
      }))
    }
  }

  // Diff remote -> local so left = local, right = remote (or left = remote, right = local).
  // In our dual-pane UI: Left pane is Local, Right pane is Remote.
  // So we diff local (old/left) vs remote (new/right), keeping clear left=Local, right=Remote alignment.
  const changes = diffLines(normLocal, normRemote)
  const rows: DiffLineItem[] = []
  let leftLine = 1
  let rightLine = 1

  let i = 0
  while (i < changes.length) {
    const part = changes[i]
    if (!part.added && !part.removed) {
      const lines = splitLines(part.value)
      for (const line of lines) {
        rows.push({
          type: 'equal',
          leftLineNumber: leftLine++,
          rightLineNumber: rightLine++,
          leftText: line,
          rightText: line
        })
      }
      i++
      continue
    }

    // Group adjacent removed (local-only/modified) and added (remote-only/modified) blocks side-by-side
    const removedLines: string[] = []
    const addedLines: string[] = []

    while (i < changes.length && (changes[i].removed || changes[i].added)) {
      if (changes[i].removed) {
        removedLines.push(...splitLines(changes[i].value))
      } else if (changes[i].added) {
        addedLines.push(...splitLines(changes[i].value))
      }
      i++
    }

    const maxLen = Math.max(removedLines.length, addedLines.length)
    for (let k = 0; k < maxLen; k++) {
      const hasLeft = k < removedLines.length
      const hasRight = k < addedLines.length
      rows.push({
        type: hasLeft && hasRight ? 'remove' : hasLeft ? 'remove' : 'add',
        leftLineNumber: hasLeft ? leftLine++ : undefined,
        rightLineNumber: hasRight ? rightLine++ : undefined,
        leftText: hasLeft ? removedLines[k] : undefined,
        rightText: hasRight ? addedLines[k] : undefined
      })
    }
  }

  return { identical: false, rows }
}

export async function compareLocalAndRemoteFile(
  project: ProjectConfig,
  relPath: string,
  sftpManager: SftpManager
): Promise<FileDiffResult> {
  const localFullPath = resolveLocalPath(project.localPath, relPath)

  let localExists = false
  let localBuf: Buffer | null = null
  let localSize: number | undefined
  let localMtimeMs: number | undefined

  try {
    const stat = await fs.stat(localFullPath)
    if (stat.isFile()) {
      localExists = true
      localSize = stat.size
      localMtimeMs = stat.mtimeMs
      if (stat.size > MAX_DIFF_BYTES) {
        return {
          relPath,
          localExists: true,
          remoteExists: false,
          isBinary: false,
          tooLarge: true,
          reason: `本地文件超过 2MB 预览限制 (${(stat.size / 1024 / 1024).toFixed(2)} MB)`,
          localSize,
          localMtimeMs,
          identical: false,
          rows: []
        }
      }
      localBuf = await fs.readFile(localFullPath)
    }
  } catch {
    localExists = false
  }

  const remoteRead = await sftpManager.readRemoteFile(project, relPath, MAX_DIFF_BYTES)
  if (remoteRead.tooLarge) {
    return {
      relPath,
      localExists,
      remoteExists: true,
      isBinary: false,
      tooLarge: true,
      reason: `远程文件超过 2MB 预览限制 (${((remoteRead.size ?? 0) / 1024 / 1024).toFixed(2)} MB)`,
      localSize,
      localMtimeMs,
      remoteSize: remoteRead.size,
      remoteMtimeMs: remoteRead.mtimeMs,
      identical: false,
      rows: []
    }
  }

  const remoteExists = remoteRead.exists
  const remoteBuf = remoteRead.buffer ?? null

  if ((localBuf && isBinaryBuffer(localBuf)) || (remoteBuf && isBinaryBuffer(remoteBuf))) {
    return {
      relPath,
      localExists,
      remoteExists,
      isBinary: true,
      tooLarge: false,
      reason: '检测到二进制文件，暂不支持文本内容对比。',
      localSize,
      localMtimeMs,
      remoteSize: remoteRead.size,
      remoteMtimeMs: remoteRead.mtimeMs,
      identical:
        localBuf !== null && remoteBuf !== null ? Buffer.compare(localBuf, remoteBuf) === 0 : false,
      rows: []
    }
  }

  const localContent = localBuf ? localBuf.toString('utf8') : ''
  const remoteContent = remoteBuf ? remoteBuf.toString('utf8') : ''
  const { identical, rows } = buildSideBySideDiff(localContent, remoteContent)

  return {
    relPath,
    localExists,
    remoteExists,
    isBinary: false,
    tooLarge: false,
    localSize,
    localMtimeMs,
    remoteSize: remoteRead.size,
    remoteMtimeMs: remoteRead.mtimeMs,
    localContent,
    remoteContent,
    identical: localExists && remoteExists && identical,
    rows
  }
}
