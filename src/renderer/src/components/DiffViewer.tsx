import React, { useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, WrapText } from 'lucide-react'
import type { DiffLineItem } from '@shared/types'
import { detectHighlightLanguage, highlightCodeLine } from '../utils/syntaxHighlight'

export interface DiffStats {
  added: number
  removed: number
  hunkCount: number
}

export function computeDiffStats(rows: DiffLineItem[]): DiffStats {
  let added = 0
  let removed = 0
  let hunkCount = 0
  let inHunk = false

  for (const row of rows) {
    if (row.type === 'equal') {
      inHunk = false
      continue
    }
    if (!inHunk) {
      hunkCount++
      inHunk = true
    }
    if (row.leftText !== undefined) removed++
    if (row.rightText !== undefined) added++
  }

  return { added, removed, hunkCount }
}

type DisplayEntry =
  | { kind: 'row'; row: DiffLineItem; originalIndex: number; hunkIndex?: number }
  | { kind: 'collapsed'; hiddenCount: number; key: string }

interface SideBySideDiffViewerProps {
  rows: DiffLineItem[]
  filePath: string
  onlyChanges: boolean
  emptyMessage?: string
  showMiniToolbar?: boolean
}

export const SideBySideDiffViewer: React.FC<SideBySideDiffViewerProps> = ({
  rows,
  filePath,
  onlyChanges,
  emptyMessage = '无内容差异',
  showMiniToolbar = true
}) => {
  const [wordWrap, setWordWrap] = useState(true)
  const [activeHunk, setActiveHunk] = useState(0)
  const hunkRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  const lang = useMemo(() => detectHighlightLanguage(filePath), [filePath])
  const stats = useMemo(() => computeDiffStats(rows), [rows])

  const entries = useMemo<DisplayEntry[]>(() => {
    if (rows.length === 0) return []

    // Assign hunk index to the first row of every changed block
    const hunkStartMap = new Map<number, number>()
    let hunkCounter = 0
    let inHunk = false
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].type !== 'equal') {
        if (!inHunk) {
          hunkStartMap.set(i, hunkCounter++)
          inHunk = true
        }
      } else {
        inHunk = false
      }
    }

    if (!onlyChanges) {
      return rows.map((row, idx) => ({
        kind: 'row',
        row,
        originalIndex: idx,
        hunkIndex: hunkStartMap.get(idx)
      }))
    }

    // Keep +/- 3 lines of context around every changed row
    const CONTEXT = 3
    const keep = new Uint8Array(rows.length)
    let hasAnyChange = false
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].type !== 'equal') {
        hasAnyChange = true
        const start = Math.max(0, i - CONTEXT)
        const end = Math.min(rows.length - 1, i + CONTEXT)
        for (let k = start; k <= end; k++) {
          keep[k] = 1
        }
      }
    }

    if (!hasAnyChange) return []

    const result: DisplayEntry[] = []
    let skipped = 0
    for (let i = 0; i < rows.length; i++) {
      if (keep[i]) {
        if (skipped > 0) {
          result.push({ kind: 'collapsed', hiddenCount: skipped, key: `skip-${i}` })
          skipped = 0
        }
        result.push({
          kind: 'row',
          row: rows[i],
          originalIndex: i,
          hunkIndex: hunkStartMap.get(i)
        })
      } else {
        skipped++
      }
    }
    if (skipped > 0) {
      result.push({ kind: 'collapsed', hiddenCount: skipped, key: 'skip-end' })
    }
    return result
  }, [rows, onlyChanges])

  const jumpToHunk = (direction: 'prev' | 'next') => {
    if (stats.hunkCount === 0) return
    const nextIdx =
      direction === 'next'
        ? (activeHunk + 1) % stats.hunkCount
        : (activeHunk - 1 + stats.hunkCount) % stats.hunkCount
    setActiveHunk(nextIdx)
    const el = hunkRefs.current.get(nextIdx)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  if (entries.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-10 text-center text-xs text-ios-tertiary font-sans">
        {emptyMessage}
      </div>
    )
  }

  hunkRefs.current.clear()

  return (
    <div className="h-full flex flex-col min-h-0">
      {showMiniToolbar && (
        <div className="px-3 py-1 border-b border-ios-border bg-ios-bg/60 flex items-center justify-between gap-2 text-[11px] font-sans shrink-0">
          <div className="flex items-center gap-2.5">
            {stats.hunkCount > 0 ? (
              <>
                <span className="text-ios-secondary">
                  共 <strong className="text-ios-label">{stats.hunkCount}</strong> 处差异
                </span>
                <span className="font-mono text-[#c92a2a] dark:text-[#ff6b6b] bg-red-500/10 px-1.5 py-0.5 rounded-md">
                  -{stats.removed}
                </span>
                <span className="font-mono text-[#1e8e3e] dark:text-[#30d158] bg-emerald-500/12 px-1.5 py-0.5 rounded-md">
                  +{stats.added}
                </span>
              </>
            ) : (
              <span className="text-[#1e8e3e] dark:text-[#30d158] font-medium">无差异行</span>
            )}
            {lang && (
              <span className="text-[10px] font-mono text-ios-tertiary bg-ios-fill px-2 py-0.5 rounded-full uppercase">
                {lang}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {stats.hunkCount > 0 && (
              <div className="inline-flex items-center rounded-full bg-ios-fill p-0.5">
                <button
                  type="button"
                  onClick={() => jumpToHunk('prev')}
                  className="p-0.5 rounded-full hover:bg-ios-card text-ios-secondary hover:text-ios-label transition"
                  title="上一处差异"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpToHunk('next')}
                  className="p-0.5 rounded-full hover:bg-ios-card text-ios-secondary hover:text-ios-label transition"
                  title="下一处差异"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setWordWrap((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full transition ${
                wordWrap
                  ? 'bg-ios-blue/15 text-ios-blue font-medium'
                  : 'bg-ios-fill text-ios-secondary hover:text-ios-label'
              }`}
              title="切换长代码自动换行"
            >
              <WrapText className="w-3 h-3" />
              换行
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto overflow-x-hidden bg-ios-card font-mono text-[12px] leading-[21px] hljs-code">
        {entries.map((entry) => {
          if (entry.kind === 'collapsed') {
            return (
              <div
                key={entry.key}
                className="px-4 py-1 text-center text-[11px] font-sans text-ios-tertiary bg-ios-bg/80 border-y border-ios-border/70 select-none"
              >
                ··· 已折叠 {entry.hiddenCount} 行相同代码 ···
              </div>
            )
          }

          const { row, originalIndex, hunkIndex } = entry
          const isChanged = row.type !== 'equal'
          const leftPresent = row.leftText !== undefined
          const rightPresent = row.rightText !== undefined
          const leftChanged = isChanged && leftPresent
          const rightChanged = isChanged && rightPresent

          const leftHtml = leftPresent ? highlightCodeLine(row.leftText!, lang) : ''
          const rightHtml = rightPresent ? highlightCodeLine(row.rightText!, lang) : ''

          return (
            <div
              key={originalIndex}
              ref={
                hunkIndex !== undefined
                  ? (el) => {
                      if (el) hunkRefs.current.set(hunkIndex, el)
                    }
                  : undefined
              }
              className="grid grid-cols-2 divide-x divide-ios-border hover:bg-ios-fill/30 transition-colors"
            >
              {/* LEFT SIDE */}
              <div
                className={`flex min-w-0 ${
                  leftChanged
                    ? 'bg-red-500/12 dark:bg-red-500/20'
                    : !leftPresent
                      ? 'diff-empty-cell bg-ios-bg/50'
                      : ''
                }`}
              >
                <span
                  className={`w-10 shrink-0 select-none text-right pr-2 text-[11px] border-r border-ios-border/50 ${
                    leftChanged
                      ? 'bg-red-500/15 dark:bg-red-500/25 text-[#c92a2a] dark:text-[#ff8787]'
                      : 'text-ios-tertiary'
                  }`}
                >
                  {row.leftLineNumber ?? ''}
                </span>
                <span
                  className={`w-5 shrink-0 select-none text-center font-bold ${
                    leftChanged ? 'text-[#c92a2a] dark:text-[#ff6b6b]' : 'text-transparent'
                  }`}
                >
                  {leftChanged ? '-' : ' '}
                </span>
                <div
                  className={`flex-1 min-w-0 pr-3 ${
                    wordWrap
                      ? 'whitespace-pre-wrap break-all'
                      : 'whitespace-pre overflow-x-auto'
                  }`}
                  dangerouslySetInnerHTML={{ __html: leftHtml }}
                />
              </div>

              {/* RIGHT SIDE */}
              <div
                className={`flex min-w-0 ${
                  rightChanged
                    ? 'bg-emerald-500/12 dark:bg-emerald-500/20'
                    : !rightPresent
                      ? 'diff-empty-cell bg-ios-bg/50'
                      : ''
                }`}
              >
                <span
                  className={`w-10 shrink-0 select-none text-right pr-2 text-[11px] border-r border-ios-border/50 ${
                    rightChanged
                      ? 'bg-emerald-500/15 dark:bg-emerald-500/25 text-[#1e8e3e] dark:text-[#69db7c]'
                      : 'text-ios-tertiary'
                  }`}
                >
                  {row.rightLineNumber ?? ''}
                </span>
                <span
                  className={`w-5 shrink-0 select-none text-center font-bold ${
                    rightChanged ? 'text-[#1e8e3e] dark:text-[#51cf66]' : 'text-transparent'
                  }`}
                >
                  {rightChanged ? '+' : ' '}
                </span>
                <div
                  className={`flex-1 min-w-0 pr-3 ${
                    wordWrap
                      ? 'whitespace-pre-wrap break-all'
                      : 'whitespace-pre overflow-x-auto'
                  }`}
                  dangerouslySetInnerHTML={{ __html: rightHtml }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
