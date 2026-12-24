import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import {
  ArrowLeftRight,
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Code,
  Code2,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileJson,
  FilePlus2,
  FileText,
  Folder,
  FolderCog,
  FolderOpen,
  FolderPlus,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Loader2,
  Minus,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Pencil,
  Quote,
  RefreshCw,
  Save,
  Search,
  Strikethrough,
  Table,
  Trash2,
  Upload,
  UploadCloud,
  WrapText,
  X
} from 'lucide-react'
import {
  isRemoteSyncProtocol,
  type FileTreeNode,
  type MarkdownImageDirMode,
  type ProjectConfig,
  type ProjectRuntimeStatus
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../utils/format'
import {
  escapeHtml,
  getLanguageDisplayName,
  highlightCodeBlock,
  isImagePath,
  isMarkdownPath
} from '../utils/syntaxHighlight'
import {
  SublimeCodeEditor,
  type CursorPosition,
  type MarkdownShortcutAction,
  type SublimeEditorHandle
} from './SublimeCodeEditor'

interface EditorWorkspaceProps {
  project: ProjectConfig
  status: ProjectRuntimeStatus | undefined
}

type ViewMode = 'split' | 'edit' | 'preview'

interface OpenTab {
  relPath: string
  content: string
  savedContent: string
  isBinary: boolean
  size: number
  loaded: boolean
  error?: string
}

interface TocHeading {
  id: string
  level: number
  text: string
}

const EDITOR_TREE_WIDTH_KEY = 'sftp-editor-tree-width'
const EDITOR_TREE_DEFAULT_WIDTH = 256
const EDITOR_TREE_MIN_WIDTH = 180
const EDITOR_TREE_MAX_WIDTH = 560

function loadSavedTreeWidth(): number {
  try {
    const raw = window.localStorage.getItem(EDITOR_TREE_WIDTH_KEY)
    if (!raw) return EDITOR_TREE_DEFAULT_WIDTH
    const parsed = Number(raw)
    if (Number.isFinite(parsed)) {
      return Math.min(EDITOR_TREE_MAX_WIDTH, Math.max(EDITOR_TREE_MIN_WIDTH, Math.round(parsed)))
    }
  } catch {
    // ignore storage errors
  }
  return EDITOR_TREE_DEFAULT_WIDTH
}

function resolvePosixPath(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/\\/g, '/')
  const rawParts = cleanRel.startsWith('/')
    ? cleanRel.split('/')
    : [...(baseDir ? baseDir.split('/') : []), ...cleanRel.split('/')]
  const stack: string[] = []
  for (const seg of rawParts) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.join('/')
}

function buildLocalAssetUrl(
  projectId: string,
  baseRelPath: string,
  rawHref: string,
  cacheTick: number
): string {
  const trimmed = rawHref.trim()
  if (!trimmed) return trimmed
  if (/^(https?:|data:|blob:|local-asset:)/i.test(trimmed)) {
    return trimmed
  }
  const [pathPart] = trimmed.split(/[?#]/)
  let decodedPath = pathPart
  try {
    decodedPath = decodeURIComponent(pathPart)
  } catch {
    // keep raw pathPart
  }
  const cleanMd = baseRelPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const mdDir = cleanMd.includes('/') ? cleanMd.slice(0, cleanMd.lastIndexOf('/')) : ''
  const resolvedRel = resolvePosixPath(mdDir, decodedPath)
  if (!resolvedRel) return trimmed
  const encodedRel = resolvedRel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `local-asset://project/${encodeURIComponent(projectId)}/${encodedRel}?v=${cacheTick}`
}

function buildDirectAssetUrl(projectId: string, relPath: string, cacheTick: number): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const encodedRel = clean
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `local-asset://project/${encodeURIComponent(projectId)}/${encodedRel}?v=${cacheTick}`
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('无法读取图片数据'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

function slugifyHeading(text: string, index: number): string {
  const base = text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `md-h-${base || 'section'}-${index}`
}

function getFileIcon(name: string, isDirectory: boolean, isExpanded?: boolean) {
  if (isDirectory) {
    return isExpanded ? (
      <FolderOpen className="w-3.5 h-3.5 text-[#3b9eff] fill-[#3b9eff]/20 shrink-0" />
    ) : (
      <Folder className="w-3.5 h-3.5 text-[#3b9eff] fill-[#3b9eff]/20 shrink-0" />
    )
  }
  const lower = name.toLowerCase()
  if (isMarkdownPath(lower)) {
    return <FileText className="w-3.5 h-3.5 text-[#0ea5e9] shrink-0" />
  }
  if (isImagePath(lower) || lower.endsWith('.svg')) {
    return <FileImage className="w-3.5 h-3.5 text-[#a855f7] shrink-0" />
  }
  if (lower.endsWith('.json') || lower.endsWith('.jsonc')) {
    return <FileJson className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
  }
  if (/\.(ts|tsx|mts|cts)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#3b82f6] shrink-0" />
  }
  if (/\.(js|jsx|mjs|cjs)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#eab308] shrink-0" />
  }
  if (/\.(py|pyw)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#22c55e] shrink-0" />
  }
  if (/\.(css|scss|sass|less)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#ec4899] shrink-0" />
  }
  if (/\.(html|htm|vue|svelte|xml)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#f97316] shrink-0" />
  }
  if (/\.(go|rs|java|kt|c|cpp|h|hpp|php|rb|sql|sh|ps1|yml|yaml|toml)$/.test(lower)) {
    return <FileCode2 className="w-3.5 h-3.5 text-[#06b6d4] shrink-0" />
  }
  return <FileText className="w-3.5 h-3.5 text-ios-secondary shrink-0" />
}

export const EditorWorkspace: React.FC<EditorWorkspaceProps> = ({ project, status }) => {
  const {
    settings,
    localRefreshTick,
    badgesByProject,
    activeEditorPathByProject,
    openFileInEditor,
    openDiffModal,
    updateSettings,
    showToast,
    bumpLocalRefresh
  } = useAppStore()

  const activeRelPath = activeEditorPathByProject[project.id] ?? null
  const isConnected = status?.connectionState === 'connected'
  const badges = badgesByProject[project.id] ?? {}

  // ==================== Hierarchical File Tree State ====================
  const [dirMap, setDirMap] = useState<Record<string, FileTreeNode[]>>({})
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set())
  const [selectedFolder, setSelectedFolder] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [showIgnored, setShowIgnored] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedTreeWidth())
  const [resizingSidebar, setResizingSidebar] = useState(false)

  const [createMode, setCreateMode] = useState<'file' | 'folder' | null>(null)
  const [newPathInput, setNewPathInput] = useState('')
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    node: FileTreeNode
  } | null>(null)

  // ==================== Open Tabs & Editor State ====================
  const [tabs, setTabs] = useState<OpenTab[]>([])
  const [saving, setSaving] = useState(false)
  const [pastingImage, setPastingImage] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [wordWrap, setWordWrap] = useState(true)
  const [forceMonokai, setForceMonokai] = useState<boolean>(true)
  const [cursorPos, setCursorPos] = useState<CursorPosition>({ line: 1, col: 1, selectedChars: 0 })

  // Markdown preview controls
  const [viewMode, setViewMode] = useState<ViewMode>('split')
  const [tocOpen, setTocOpen] = useState(false)
  const [syncScroll, setSyncScroll] = useState(true)
  const [assetCacheTick, setAssetCacheTick] = useState(1)
  const [imgSettingsOpen, setImgSettingsOpen] = useState(false)
  const [customDirDraft, setCustomDirDraft] = useState(
    settings.markdownCustomImageDir || 'assets/images'
  )
  const [namePatternDraft, setNamePatternDraft] = useState(
    settings.markdownImageNamePattern || '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
  )

  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const editorRef = useRef<SublimeEditorHandle | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const scrollLockRef = useRef<'editor' | 'preview' | null>(null)
  const recentlySavedImagesRef = useRef<string[]>([])
  const expandedDirsRef = useRef(expandedDirs)
  expandedDirsRef.current = expandedDirs

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.()
    }
  }, [])

  const handleSidebarResizeStart = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      resizeCleanupRef.current?.()

      const startX = e.clientX
      const startWidth = sidebarWidth
      let latestWidth = startWidth

      const containerWidth = workspaceRef.current?.clientWidth ?? 0
      const dynamicMax =
        containerWidth > 0
          ? Math.min(EDITOR_TREE_MAX_WIDTH, Math.max(EDITOR_TREE_MIN_WIDTH, containerWidth - 360))
          : EDITOR_TREE_MAX_WIDTH

      setResizingSidebar(true)
      const prevCursor = document.body.style.cursor
      const prevUserSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const onMouseMove = (ev: MouseEvent) => {
        const next = Math.round(
          Math.min(dynamicMax, Math.max(EDITOR_TREE_MIN_WIDTH, startWidth + (ev.clientX - startX)))
        )
        latestWidth = next
        setSidebarWidth(next)
      }

      const cleanup = () => {
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
        document.body.style.cursor = prevCursor
        document.body.style.userSelect = prevUserSelect
        setResizingSidebar(false)
        resizeCleanupRef.current = null
      }

      const onMouseUp = () => {
        cleanup()
        try {
          window.localStorage.setItem(EDITOR_TREE_WIDTH_KEY, String(latestWidth))
        } catch {
          // ignore storage errors
        }
      }

      resizeCleanupRef.current = cleanup
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [sidebarWidth]
  )

  const handleSidebarResizeReset = useCallback(() => {
    setSidebarWidth(EDITOR_TREE_DEFAULT_WIDTH)
    try {
      window.localStorage.setItem(EDITOR_TREE_WIDTH_KEY, String(EDITOR_TREE_DEFAULT_WIDTH))
    } catch {
      // ignore storage errors
    }
  }, [])

  const activeTab = useMemo(
    () => (activeRelPath ? tabs.find((t) => t.relPath === activeRelPath) ?? null : null),
    [tabs, activeRelPath]
  )
  const isActiveMarkdown = activeRelPath ? isMarkdownPath(activeRelPath) : false
  const isActiveImage = activeRelPath ? isImagePath(activeRelPath) : false
  const isDirty = activeTab ? activeTab.loaded && !activeTab.isBinary && activeTab.content !== activeTab.savedContent : false
  const editorDark = settings.theme === 'dark' || forceMonokai

  useEffect(() => {
    setCustomDirDraft(settings.markdownCustomImageDir || 'assets/images')
  }, [settings.markdownCustomImageDir])

  useEffect(() => {
    setNamePatternDraft(settings.markdownImageNamePattern || '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}')
  }, [settings.markdownImageNamePattern])

  // Reset workspace state when switching projects
  useEffect(() => {
    setDirMap({})
    setExpandedDirs(new Set())
    setSelectedFolder('')
    setTabs([])
    setSearchQuery('')
    setCreateMode(null)
  }, [project.id])

  // ==================== Load Directory Helpers ====================

  const loadDirectory = useCallback(
    async (relDir: string) => {
      setLoadingDirs((prev) => new Set(prev).add(relDir))
      try {
        const list = await window.sftpApi.listLocalDir(project.id, relDir)
        setDirMap((prev) => ({ ...prev, [relDir]: list }))
      } catch (err) {
        if (relDir === '') {
          showToast('error', `读取项目目录失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev)
          next.delete(relDir)
          return next
        })
      }
    },
    [project.id, showToast]
  )

  const refreshTree = useCallback(async () => {
    const dirsToRefresh = ['', ...Array.from(expandedDirsRef.current)]
    await Promise.all(dirsToRefresh.map((d) => loadDirectory(d)))
  }, [loadDirectory])

  useEffect(() => {
    void refreshTree()
  }, [refreshTree, localRefreshTick])

  const toggleDir = useCallback(
    (relDir: string) => {
      setSelectedFolder(relDir)
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        if (next.has(relDir)) {
          next.delete(relDir)
        } else {
          next.add(relDir)
          if (!dirMap[relDir]) {
            void loadDirectory(relDir)
          }
        }
        return next
      })
    },
    [dirMap, loadDirectory]
  )

  const expandAncestors = useCallback(
    (relPath: string) => {
      const parts = relPath.split('/')
      if (parts.length <= 1) return
      const ancestors: string[] = []
      for (let i = 1; i < parts.length; i++) {
        ancestors.push(parts.slice(0, i).join('/'))
      }
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        for (const a of ancestors) next.add(a)
        return next
      })
      for (const a of ancestors) {
        void loadDirectory(a)
      }
    },
    [loadDirectory]
  )

  // ==================== Open / Load / Switch / Close Tabs ====================

  const loadTabContent = useCallback(
    async (relPath: string) => {
      setTabs((prev) => {
        if (prev.some((t) => t.relPath === relPath)) return prev
        return [
          ...prev,
          {
            relPath,
            content: '',
            savedContent: '',
            isBinary: false,
            size: 0,
            loaded: false
          }
        ]
      })

      try {
        const res = await window.sftpApi.readLocalTextFile(project.id, relPath)
        setTabs((prev) =>
          prev.map((t) =>
            t.relPath === relPath
              ? {
                  ...t,
                  content: res.content,
                  savedContent: res.content,
                  isBinary: Boolean(res.isBinary),
                  size: res.size,
                  loaded: true,
                  error: undefined
                }
              : t
          )
        )
        setAssetCacheTick((n) => n + 1)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setTabs((prev) =>
          prev.map((t) =>
            t.relPath === relPath ? { ...t, loaded: true, error: msg } : t
          )
        )
      }
    },
    [project.id]
  )

  // Ensure activeRelPath is loaded in tabs and ancestors expanded
  useEffect(() => {
    if (!activeRelPath) return
    expandAncestors(activeRelPath)
    const existing = tabs.find((t) => t.relPath === activeRelPath)
    if (!existing) {
      void loadTabContent(activeRelPath)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRelPath, project.id])

  const handleOpenFile = (relPath: string) => {
    const parent = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : ''
    setSelectedFolder(parent)
    openFileInEditor(project.id, relPath)
    if (!tabs.some((t) => t.relPath === relPath)) {
      void loadTabContent(relPath)
    }
  }

  const handleCloseTab = (relPath: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    const target = tabs.find((t) => t.relPath === relPath)
    if (target && target.loaded && !target.isBinary && target.content !== target.savedContent) {
      if (!window.confirm(`文件「${relPath}」有未保存的修改，确定关闭并丢弃更改吗？`)) {
        return
      }
    }
    const idx = tabs.findIndex((t) => t.relPath === relPath)
    const remaining = tabs.filter((t) => t.relPath !== relPath)
    setTabs(remaining)
    if (activeRelPath === relPath) {
      const nextTab = remaining[Math.min(idx, remaining.length - 1)] ?? null
      openFileInEditor(project.id, nextTab ? nextTab.relPath : null)
    }
  }

  const updateActiveContent = useCallback(
    (nextText: string) => {
      if (!activeRelPath) return
      setTabs((prev) =>
        prev.map((t) => (t.relPath === activeRelPath ? { ...t, content: nextText } : t))
      )
    },
    [activeRelPath]
  )

  const handleSave = useCallback(
    async (andUpload = false) => {
      if (!activeTab || !activeTab.loaded || activeTab.isBinary || saving) return
      setSaving(true)
      const targetPath = activeTab.relPath
      const targetContent = activeTab.content
      try {
        const saved = await window.sftpApi.writeLocalTextFile(project.id, targetPath, targetContent)
        setTabs((prev) =>
          prev.map((t) =>
            t.relPath === targetPath
              ? { ...t, savedContent: targetContent, size: saved.size }
              : t
          )
        )
        if (andUpload && isConnected) {
          const uploadList = Array.from(new Set([targetPath, ...recentlySavedImagesRef.current]))
          recentlySavedImagesRef.current = []
          const res = await window.sftpApi.uploadPaths(project.id, uploadList, true)
          showToast('success', `已保存并加入上传队列（${res.queuedCount} 个文件）`)
        } else {
          showToast(
            'success',
            status?.watching && !status?.paused
              ? `已保存 ${targetPath}（将自动同步到远程）`
              : `已保存 ${targetPath}`
          )
        }
      } catch (err) {
        showToast('error', `保存失败: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setSaving(false)
      }
    },
    [activeTab, saving, project.id, isConnected, status, showToast]
  )

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = newPathInput.trim()
    if (!raw || !createMode) return
    try {
      if (createMode === 'folder') {
        const createdDir = await window.sftpApi.createLocalDir(project.id, raw)
        setCreateMode(null)
        setNewPathInput('')
        bumpLocalRefresh()
        setExpandedDirs((prev) => new Set(prev).add(createdDir))
        await refreshTree()
        showToast('success', `已创建文件夹：${createdDir}`)
      } else {
        const createdRel = await window.sftpApi.createLocalFile(project.id, raw)
        setCreateMode(null)
        setNewPathInput('')
        bumpLocalRefresh()
        await refreshTree()
        handleOpenFile(createdRel)
        showToast('success', `已创建文件：${createdRel}`)
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  // ==================== Markdown Formatting Helpers (CodeMirror-powered) ====================

  const applyInlineWrap = useCallback((prefix: string, suffix: string, placeholder: string) => {
    const ed = editorRef.current
    if (!ed || !activeTab) return
    const { start, end, text } = ed.getSelection()
    const full = activeTab.content
    if (text) {
      const before = full.slice(Math.max(0, start - prefix.length), start)
      const after = full.slice(end, end + suffix.length)
      if (before === prefix && after === suffix) {
        ed.replaceRange(
          start - prefix.length,
          end + suffix.length,
          text,
          start - prefix.length,
          end - prefix.length
        )
        return
      }
      ed.replaceRange(start, end, `${prefix}${text}${suffix}`, start + prefix.length, end + prefix.length)
    } else {
      ed.replaceRange(
        start,
        end,
        `${prefix}${placeholder}${suffix}`,
        start + prefix.length,
        start + prefix.length + placeholder.length
      )
    }
  }, [activeTab])

  const applyHeading = useCallback((level: 1 | 2 | 3 | 4) => {
    const ed = editorRef.current
    if (!ed || !activeTab) return
    const { start, end } = ed.getSelection()
    const full = activeTab.content
    const lineStart = full.lastIndexOf('\n', start - 1) + 1
    const lineEndIdx = full.indexOf('\n', end)
    const lineEnd = lineEndIdx === -1 ? full.length : lineEndIdx
    const line = full.slice(lineStart, lineEnd)
    const targetPrefix = `${'#'.repeat(level)} `
    const existingMatch = line.match(/^(#{1,6})\s+/)

    let newLine: string
    let delta: number
    if (existingMatch) {
      if (existingMatch[1].length === level) {
        newLine = line.slice(existingMatch[0].length)
        delta = -existingMatch[0].length
      } else {
        newLine = targetPrefix + line.slice(existingMatch[0].length)
        delta = targetPrefix.length - existingMatch[0].length
      }
    } else {
      newLine = targetPrefix + line
      delta = targetPrefix.length
    }
    ed.replaceRange(
      lineStart,
      lineEnd,
      newLine,
      Math.max(lineStart, start + delta),
      Math.max(lineStart, end + delta)
    )
  }, [activeTab])

  const applyLinePrefix = useCallback((prefix: string, ordered = false) => {
    const ed = editorRef.current
    if (!ed || !activeTab) return
    const { start, end } = ed.getSelection()
    const full = activeTab.content
    const lineStart = full.lastIndexOf('\n', start - 1) + 1
    const lineEndIdx = full.indexOf('\n', end)
    const lineEnd = lineEndIdx === -1 ? full.length : lineEndIdx
    const block = full.slice(lineStart, lineEnd)
    const updated = block
      .split('\n')
      .map((line, idx) => {
        if (ordered) {
          return /^\d+\.\s+/.test(line) ? line.replace(/^\d+\.\s+/, '') : `${idx + 1}. ${line}`
        }
        if (line.startsWith(prefix)) return line.slice(prefix.length)
        return `${prefix}${line}`
      })
      .join('\n')
    ed.replaceRange(lineStart, lineEnd, updated, lineStart, lineStart + updated.length)
  }, [activeTab])

  const applyBlockTemplate = useCallback((type: 'codeblock' | 'table' | 'hr' | 'link') => {
    const ed = editorRef.current
    if (!ed || !activeTab) return
    const { start, end, text } = ed.getSelection()
    const full = activeTab.content

    if (type === 'link') {
      const label = text || '链接文本'
      const snippet = `[${label}](https://)`
      const urlStart = start + label.length + 3
      ed.replaceRange(start, end, snippet, urlStart, urlStart + 8)
      return
    }

    const needsLeadingNewline = start > 0 && full[start - 1] !== '\n'
    const lead = needsLeadingNewline ? '\n\n' : ''

    if (type === 'codeblock') {
      const body = text || '// 在这里编写代码'
      const snippet = `${lead}\`\`\`ts\n${body}\n\`\`\`\n`
      const bodyStart = start + lead.length + 6
      ed.replaceRange(start, end, snippet, bodyStart, bodyStart + body.length)
    } else if (type === 'table') {
      const snippet = `${lead}| 列标题 1 | 列标题 2 | 列标题 3 |\n| --- | --- | --- |\n| 内容 A | 内容 B | 内容 C |\n`
      ed.replaceRange(start, end, snippet)
    } else if (type === 'hr') {
      const snippet = `${lead}---\n\n`
      ed.replaceRange(start, end, snippet)
    }
  }, [activeTab])

  const handleMarkdownShortcut = useCallback(
    (action: MarkdownShortcutAction) => {
      switch (action) {
        case 'bold':
          applyInlineWrap('**', '**', '粗体文本')
          break
        case 'italic':
          applyInlineWrap('*', '*', '斜体文本')
          break
        case 'code':
          applyInlineWrap('`', '`', 'code')
          break
        case 'link':
          applyBlockTemplate('link')
          break
        case 'h1':
          applyHeading(1)
          break
        case 'h2':
          applyHeading(2)
          break
        case 'h3':
          applyHeading(3)
          break
        case 'h4':
          applyHeading(4)
          break
      }
    },
    [applyInlineWrap, applyBlockTemplate, applyHeading]
  )

  // ==================== Markdown Image Paste / Drop / Pick ====================

  const handleSaveBlobsToProject = useCallback(
    async (imageFiles: Array<{ blob: Blob; name?: string; mimeType?: string }>) => {
      if (!activeRelPath || !isActiveMarkdown || imageFiles.length === 0) return
      setPastingImage(true)
      try {
        const snippets: string[] = []
        const savedRelPaths: string[] = []

        for (const item of imageFiles) {
          const dataBase64 = await readBlobAsBase64(item.blob)
          const res = await window.sftpApi.saveMarkdownImage(project.id, {
            mdRelPath: activeRelPath,
            dataBase64,
            mimeType: item.mimeType || item.blob.type || 'image/png',
            originalName: item.name,
            imageDirMode: settings.markdownImageDirMode,
            customImageDir: settings.markdownCustomImageDir,
            imageNamePattern: settings.markdownImageNamePattern
          })
          const alt = item.name ? item.name.replace(/\.[^.]+$/, '') : 'image'
          snippets.push(`![${alt}](${res.markdownPath})`)
          savedRelPaths.push(res.savedRelPath)
          recentlySavedImagesRef.current.push(res.savedRelPath)
        }

        editorRef.current?.insertAtCursor(snippets.join('\n'))
        setAssetCacheTick((t) => t + 1)
        showToast(
          'success',
          savedRelPaths.length === 1
            ? `图片已保存到项目目录：${savedRelPaths[0]}`
            : `已保存 ${savedRelPaths.length} 张图片到项目目录`
        )
      } catch (err) {
        showToast('error', `保存图片失败: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setPastingImage(false)
      }
    },
    [
      activeRelPath,
      isActiveMarkdown,
      project.id,
      settings.markdownImageDirMode,
      settings.markdownCustomImageDir,
      settings.markdownImageNamePattern,
      showToast
    ]
  )

  const handlePickImageFiles = async () => {
    if (!activeRelPath || !isActiveMarkdown) return
    const paths = await window.sftpApi.pickImageFiles()
    if (!paths || paths.length === 0) return
    setPastingImage(true)
    try {
      const snippets: string[] = []
      const savedRelPaths: string[] = []
      for (const sourceFilePath of paths) {
        const res = await window.sftpApi.copyMarkdownImage(project.id, {
          mdRelPath: activeRelPath,
          sourceFilePath,
          imageDirMode: settings.markdownImageDirMode,
          customImageDir: settings.markdownCustomImageDir,
          imageNamePattern: settings.markdownImageNamePattern
        })
        const baseName = sourceFilePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'image'
        snippets.push(`![${baseName}](${res.markdownPath})`)
        savedRelPaths.push(res.savedRelPath)
        recentlySavedImagesRef.current.push(res.savedRelPath)
      }
      editorRef.current?.insertAtCursor(snippets.join('\n'))
      setAssetCacheTick((t) => t + 1)
      showToast(
        'success',
        savedRelPaths.length === 1
          ? `图片已复制到项目目录：${savedRelPaths[0]}`
          : `已复制 ${savedRelPaths.length} 张图片到项目目录`
      )
    } catch (err) {
      showToast('error', `插入图片失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setPastingImage(false)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (!activeRelPath || !isActiveMarkdown) return
    const dropped = Array.from(e.dataTransfer.files ?? []).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f.name)
    )
    if (dropped.length > 0) {
      void handleSaveBlobsToProject(
        dropped.map((f) => ({ blob: f, name: f.name, mimeType: f.type }))
      )
    }
  }

  // ==================== Scroll Synchronization (Markdown) ====================

  const handleEditorScrollRatio = useCallback(
    (ratio: number) => {
      if (!syncScroll || !isActiveMarkdown || viewMode !== 'split') return
      if (scrollLockRef.current === 'preview') return
      const pv = previewRef.current
      if (!pv) return
      const pvMax = pv.scrollHeight - pv.clientHeight
      if (pvMax <= 0) return
      scrollLockRef.current = 'editor'
      pv.scrollTop = ratio * pvMax
      requestAnimationFrame(() => {
        scrollLockRef.current = null
      })
    },
    [syncScroll, isActiveMarkdown, viewMode]
  )

  const handlePreviewScroll = () => {
    if (!syncScroll || !isActiveMarkdown || viewMode !== 'split') return
    if (scrollLockRef.current === 'editor') return
    const pv = previewRef.current
    if (!pv) return
    const pvMax = pv.scrollHeight - pv.clientHeight
    if (pvMax <= 0) return
    scrollLockRef.current = 'preview'
    editorRef.current?.setScrollRatio(pv.scrollTop / pvMax)
    requestAnimationFrame(() => {
      scrollLockRef.current = null
    })
  }

  // ==================== Rich Markdown Preview + TOC + Highlighted Code Blocks ====================

  const { previewHtml, tocHeadings } = useMemo(() => {
    if (!activeTab || !isActiveMarkdown) return { previewHtml: '', tocHeadings: [] as TocHeading[] }
    const headings: TocHeading[] = []
    const renderer = new marked.Renderer()
    const defaultImage = renderer.image.bind(renderer)

    renderer.image = (token) => {
      const resolvedHref = buildLocalAssetUrl(
        project.id,
        activeTab.relPath,
        token.href || '',
        assetCacheTick
      )
      return defaultImage({ ...token, href: resolvedHref })
    }

    renderer.heading = (token) => {
      const renderedInner = renderer.parser.parseInline(token.tokens)
      const plain = token.text.replace(/[*_`~[\]()]/g, '').trim()
      const id = slugifyHeading(plain, headings.length)
      headings.push({ id, level: token.depth, text: plain })
      return `<h${token.depth} id="${id}">${renderedInner}</h${token.depth}>\n`
    }

    renderer.code = (token) => {
      const lang = (token.lang ?? '').trim().split(/\s+/)[0] || ''
      const highlighted = highlightCodeBlock(token.text, lang)
      const langBadge = lang
        ? `<div class="text-[10px] font-mono uppercase tracking-wider text-ios-tertiary mb-1.5 select-none">${escapeHtml(lang)}</div>`
        : ''
      return `<pre class="hljs-code">${langBadge}<code>${highlighted}</code></pre>\n`
    }

    const rawHtml = marked.parse(activeTab.content, {
      gfm: true,
      breaks: true,
      renderer
    }) as string

    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        const href = (node.getAttribute('href') || '').trim()
        if (href && !/^(https?:|mailto:|#)/i.test(href)) {
          node.removeAttribute('href')
        }
        node.setAttribute('rel', 'noopener noreferrer')
      }
    })
    let sanitized = ''
    try {
      sanitized = DOMPurify.sanitize(rawHtml, {
        ADD_ATTR: ['id', 'class'],
        ALLOWED_URI_REGEXP:
          /^(?:(?:https?|mailto|tel|data|blob|local-asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
      })
    } finally {
      DOMPurify.removeHook('afterSanitizeAttributes')
    }
    return { previewHtml: sanitized, tocHeadings: headings }
  }, [activeTab, isActiveMarkdown, project.id, assetCacheTick])

  const stats = useMemo(() => {
    const content = activeTab?.content ?? ''
    const lines = content ? content.split(/\r?\n/).length : 0
    const chars = content.length
    const words = content.trim() ? content.trim().split(/\s+/).length : 0
    const readMinutes = Math.max(1, Math.ceil(chars / 500))
    return { lines, chars, words, readMinutes }
  }, [activeTab?.content])

  const imageDirLabel = useMemo(() => {
    if (settings.markdownImageDirMode === 'project-assets') return '根目录 assets/images/'
    if (settings.markdownImageDirMode === 'custom') {
      return `${settings.markdownCustomImageDir || 'assets/images'}/`
    }
    return '文档同级 assets/'
  }, [settings.markdownImageDirMode, settings.markdownCustomImageDir])

  const imageNamePreview = useMemo(() => {
    const pat = (namePatternDraft || '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}').trim()
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const mdBase = activeRelPath
      ? activeRelPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'readme'
      : 'readme'
    const rendered = pat.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k: string) => {
      switch (k) {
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
        case 'rand4':
          return 'a7k2'
        case 'rand8':
          return 'a7k2m9x4'
        case 'rand':
        case 'rand6':
          return 'a7k2m9'
        case 'name':
          return 'screenshot'
        case 'md':
          return mdBase
        default: {
          const m = k.match(/^rand(\d+)$/i)
          if (m) return 'a7k2m9x4p8q3w6z1'.slice(0, Math.min(16, Math.max(2, Number(m[1]) || 6)))
          return ''
        }
      }
    })
    return `${rendered.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-|-$/g, '') || 'image'}.png`
  }, [namePatternDraft, activeRelPath])

  const handleImageDirModeChange = (mode: MarkdownImageDirMode) => {
    void updateSettings({ markdownImageDirMode: mode })
  }

  const handleCopyPreviewHtml = async () => {
    if (!previewHtml) return
    try {
      await navigator.clipboard.writeText(previewHtml)
      showToast('success', '已复制 Markdown 渲染后的 HTML')
    } catch {
      showToast('error', '复制 HTML 失败')
    }
  }

  const scrollToHeading = (id: string) => {
    const container = previewRef.current
    if (!container) return
    const target = container.querySelector(`#${CSS.escape(id)}`)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  // Close context menu on Escape
  useEffect(() => {
    if (!contextMenu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [contextMenu])

  const handleTreeContextMenu = (e: React.MouseEvent, node: FileTreeNode) => {
    e.preventDefault()
    e.stopPropagation()
    const menuWidth = 210
    const menuHeight = node.isDirectory ? 270 : 280
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth))
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight))
    setContextMenu({ x, y, node })
  }

  const handleRenameLocalNode = async (node: FileTreeNode) => {
    setContextMenu(null)
    const nextName = window.prompt(`重命名${node.isDirectory ? '文件夹' : '文件'}：`, node.name)
    if (!nextName || !nextName.trim() || nextName.trim() === node.name) return
    const parent = node.relPath.includes('/')
      ? node.relPath.slice(0, node.relPath.lastIndexOf('/'))
      : ''
    const nextRel = parent ? `${parent}/${nextName.trim()}` : nextName.trim()
    try {
      const renamed = await window.sftpApi.renameLocal(project.id, node.relPath, nextRel)
      // Update any open tabs whose path matches or sits inside renamed folder
      const oldPrefix = `${node.relPath}/`
      setTabs((prev) =>
        prev.map((t) => {
          if (t.relPath === node.relPath) return { ...t, relPath: renamed }
          if (node.isDirectory && t.relPath.startsWith(oldPrefix)) {
            return { ...t, relPath: `${renamed}/${t.relPath.slice(oldPrefix.length)}` }
          }
          return t
        })
      )
      if (activeRelPath === node.relPath) {
        openFileInEditor(project.id, renamed)
      } else if (node.isDirectory && activeRelPath?.startsWith(oldPrefix)) {
        openFileInEditor(project.id, `${renamed}/${activeRelPath.slice(oldPrefix.length)}`)
      }
      bumpLocalRefresh()
      await refreshTree()
      showToast('success', `已重命名为：${renamed}`)
    } catch (err) {
      showToast('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleDeleteLocalNode = async (node: FileTreeNode) => {
    setContextMenu(null)
    const label = node.isDirectory
      ? `文件夹「${node.relPath}」及其内部所有文件`
      : `文件「${node.relPath}」`
    if (!window.confirm(`确定要从本地永久删除 ${label} 吗？`)) return
    try {
      await window.sftpApi.deleteLocal(project.id, node.relPath)
      const oldPrefix = `${node.relPath}/`
      const remaining = tabs.filter(
        (t) => t.relPath !== node.relPath && !(node.isDirectory && t.relPath.startsWith(oldPrefix))
      )
      setTabs(remaining)
      if (
        activeRelPath === node.relPath ||
        (node.isDirectory && activeRelPath?.startsWith(oldPrefix))
      ) {
        openFileInEditor(project.id, remaining[0]?.relPath ?? null)
      }
      bumpLocalRefresh()
      await refreshTree()
      showToast('info', `已删除本地：${node.relPath}`)
    } catch (err) {
      showToast('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleUploadTreeNode = async (node: FileTreeNode) => {
    setContextMenu(null)
    try {
      const res = await window.sftpApi.uploadPaths(project.id, [node.relPath], true)
      showToast('info', `已加入上传队列：${node.name} (${res.queuedCount} 个文件)`)
    } catch (err) {
      showToast('error', `上传失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleCopyRelPath = async (node: FileTreeNode) => {
    setContextMenu(null)
    try {
      await navigator.clipboard.writeText(node.relPath)
      showToast('info', `已复制路径：${node.relPath}`)
    } catch {
      showToast('error', '复制路径失败')
    }
  }

  const handleAddTreeIgnore = async (node: FileTreeNode) => {
    setContextMenu(null)
    const pattern = node.isDirectory ? `${node.relPath}/` : node.relPath
    await window.sftpApi.addIgnorePattern(project.id, pattern)
    showToast('info', `已加入忽略规则：${pattern}`)
    bumpLocalRefresh()
    await refreshTree()
  }

  // ==================== Recursive File Tree Renderer ====================

  const queryLower = searchQuery.trim().toLowerCase()

  const renderTreeLevel = (relDir: string, depth: number): React.ReactNode => {
    const entries = dirMap[relDir] ?? []
    const visible = entries.filter((node) => {
      if (node.name === '.git') return false
      if (!showIgnored && node.ignored) return false
      if (!queryLower) return true
      if (node.isDirectory) {
        // Keep directories visible if they match or are expanded
        return node.name.toLowerCase().includes(queryLower) || expandedDirs.has(node.relPath)
      }
      return (
        node.name.toLowerCase().includes(queryLower) ||
        node.relPath.toLowerCase().includes(queryLower)
      )
    })

    if (visible.length === 0 && depth === 0) {
      return (
        <div className="p-6 text-center text-xs text-ios-tertiary space-y-2">
          <p>{queryLower ? '没有匹配的文件' : '项目目录为空'}</p>
          {!queryLower && (
            <button
              onClick={() => {
                setCreateMode('file')
                setNewPathInput('')
              }}
              className="px-3 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium"
            >
              + 新建文件
            </button>
          )}
        </div>
      )
    }

    return visible.map((node) => {
      const isExpanded = node.isDirectory && expandedDirs.has(node.relPath)
      const isLoadingDir = node.isDirectory && loadingDirs.has(node.relPath)
      const isActive = !node.isDirectory && node.relPath === activeRelPath
      const tabState = !node.isDirectory ? tabs.find((t) => t.relPath === node.relPath) : undefined
      const isTabDirty =
        tabState && tabState.loaded && !tabState.isBinary && tabState.content !== tabState.savedContent
      const liveBadge = node.ignored ? 'ignored' : (badges[node.relPath] ?? node.syncBadge)

      const badgeDot =
        liveBadge === 'synced'
          ? 'bg-ios-green'
          : liveBadge === 'uploading' || liveBadge === 'queued'
            ? 'bg-ios-orange animate-pulse'
            : liveBadge === 'failed'
              ? 'bg-ios-red'
              : null

      return (
        <React.Fragment key={node.relPath}>
          <button
            type="button"
            onClick={() => {
              if (node.isDirectory) {
                toggleDir(node.relPath)
              } else {
                handleOpenFile(node.relPath)
              }
            }}
            onContextMenu={(e) => handleTreeContextMenu(e, node)}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`w-full text-left pr-2.5 py-1.5 rounded-lg transition flex items-center gap-1.5 text-xs ${
              isActive
                ? 'bg-ios-blue/14 text-ios-blue font-medium'
                : 'hover:bg-ios-fill text-ios-label'
            } ${node.ignored ? 'opacity-45' : ''}`}
            title={node.relPath}
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-ios-tertiary">
              {node.isDirectory ? (
                isLoadingDir ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )
              ) : null}
            </span>

            {getFileIcon(node.name, node.isDirectory, isExpanded)}

            <span className="truncate flex-1 font-mono text-[12px]">{node.name}</span>

            {isTabDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-ios-orange shrink-0"
                title="有未保存修改"
              />
            )}
            {!isTabDirty && badgeDot && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${badgeDot}`}
                title={`同步状态：${liveBadge}`}
              />
            )}
          </button>

          {isExpanded && renderTreeLevel(node.relPath, depth + 1)}
        </React.Fragment>
      )
    })
  }

  const toolbarBtnCls =
    'p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition active:scale-95 disabled:opacity-35'

  return (
    <div ref={workspaceRef} className="flex-1 min-h-0 flex">
      {/* LEFT SIDEBAR: Full Project File Tree */}
      {sidebarOpen && (
        <>
          <aside
            style={{ width: `${sidebarWidth}px` }}
            className="shrink-0 max-w-[60%] rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex flex-col overflow-hidden"
          >
          <div className="px-3 py-2.5 border-b border-ios-border space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-lg bg-ios-blue/14 flex items-center justify-center shrink-0">
                  <Code2 className="w-3.5 h-3.5 text-ios-blue" />
                </div>
                <span className="text-[13px] font-semibold text-ios-label truncate">
                  项目文件
                </span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  onClick={() => {
                    setCreateMode((m) => (m === 'file' ? null : 'file'))
                    setNewPathInput(selectedFolder ? `${selectedFolder}/` : '')
                  }}
                  className="p-1.5 rounded-lg hover:bg-ios-blue/12 text-ios-blue transition"
                  title="新建文件（支持任意扩展名，如 src/app.ts 或 docs/note.md）"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    setCreateMode((m) => (m === 'folder' ? null : 'folder'))
                    setNewPathInput(selectedFolder ? `${selectedFolder}/` : '')
                  }}
                  className="p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition"
                  title="新建文件夹"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setExpandedDirs(new Set())}
                  className="p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition"
                  title="折叠所有文件夹"
                >
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void refreshTree()}
                  className="p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition"
                  title="刷新文件树"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDirs.size > 0 ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {createMode && (
              <form
                onSubmit={handleCreateSubmit}
                className="p-2 rounded-xl bg-ios-bg border border-ios-blue/30 space-y-1.5"
              >
                <div className="text-[10px] font-medium text-ios-secondary">
                  {createMode === 'folder' ? '新建文件夹（相对路径）' : '新建文件（相对路径）'}
                </div>
                <input
                  autoFocus
                  value={newPathInput}
                  onChange={(e) => setNewPathInput(e.target.value)}
                  placeholder={createMode === 'folder' ? '如：src/utils' : '如：src/index.ts 或 README.md'}
                  className="w-full px-2.5 py-1 text-xs font-mono rounded-lg bg-ios-card border border-ios-border text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreateMode(null)}
                    className="px-2 py-0.5 text-[11px] text-ios-secondary hover:text-ios-label"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!newPathInput.trim()}
                    className="px-2.5 py-0.5 rounded-full bg-ios-blue text-white text-[11px] font-medium disabled:opacity-40"
                  >
                    创建
                  </button>
                </div>
              </form>
            )}

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="过滤文件..."
                  className="w-full pl-7 pr-2.5 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowIgnored((v) => !v)}
                className={`px-2 py-1 rounded-full text-[10px] font-medium transition shrink-0 ${
                  showIgnored
                    ? 'bg-ios-blue/15 text-ios-blue'
                    : 'bg-ios-fill text-ios-tertiary hover:text-ios-label'
                }`}
                title="显示/隐藏被忽略的文件（如 node_modules、dist）"
              >
                忽略项
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 select-none">
            {loadingDirs.has('') && !dirMap[''] ? (
              <div className="p-6 text-center text-xs text-ios-tertiary flex items-center justify-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-ios-blue" />
                加载目录中...
              </div>
            ) : (
              renderTreeLevel('', 0)
            )}
          </div>
        </aside>
        {/* Draggable Column Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整项目文件栏宽度"
          onMouseDown={handleSidebarResizeStart}
          onDoubleClick={handleSidebarResizeReset}
          title="左右拖拽调整文件栏宽度（双击恢复默认宽度）"
          className="w-3 shrink-0 cursor-col-resize group flex items-center justify-center select-none"
        >
          <div
            className={`w-[3px] rounded-full transition-all ${
              resizingSidebar
                ? 'h-14 bg-ios-blue'
                : 'h-9 bg-ios-border/70 group-hover:h-12 group-hover:bg-ios-blue/75'
            }`}
          />
        </div>
      </>
      )}

      {/* RIGHT MAIN SUBLIME EDITOR + MARKDOWN PREVIEW CARD */}
      <div className="flex-1 min-w-0 min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex flex-col overflow-hidden">
        {/* Sublime-style Multi-File Tab Strip */}
        {tabs.length > 0 && (
          <div className="px-2 pt-1.5 bg-ios-bg/80 border-b border-ios-border flex items-center gap-1 overflow-x-auto shrink-0 select-none">
            {tabs.map((tab) => {
              const isCurrent = tab.relPath === activeRelPath
              const dirty = tab.loaded && !tab.isBinary && tab.content !== tab.savedContent
              const baseName = tab.relPath.split('/').pop() ?? tab.relPath
              return (
                <div
                  key={tab.relPath}
                  onClick={() => openFileInEditor(project.id, tab.relPath)}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault()
                      handleCloseTab(tab.relPath)
                    }
                  }}
                  title={tab.relPath}
                  className={`group flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-t-xl text-xs font-mono cursor-pointer border-t border-x transition max-w-[200px] shrink-0 ${
                    isCurrent
                      ? 'bg-ios-card text-ios-label border-ios-border -mb-px pb-[7px] font-medium'
                      : 'bg-transparent border-transparent text-ios-secondary hover:text-ios-label hover:bg-ios-fill/60'
                  }`}
                >
                  {getFileIcon(baseName, false)}
                  <span className="truncate">{baseName}</span>
                  {dirty ? (
                    <span
                      className="w-2 h-2 rounded-full bg-ios-orange shrink-0 group-hover:hidden"
                      title="有未保存修改"
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={(e) => handleCloseTab(tab.relPath, e)}
                    className={`p-0.5 rounded-md hover:bg-ios-fill-strong text-ios-tertiary hover:text-ios-label transition ${
                      dirty ? 'hidden group-hover:inline-flex' : 'opacity-60 group-hover:opacity-100'
                    }`}
                    title="关闭标签页"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Top File Action Bar */}
        <div className="px-3.5 py-2 border-b border-ios-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition shrink-0"
              title={sidebarOpen ? '收起文件树' : '展开文件树'}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>

            {activeRelPath ? (
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-mono font-semibold text-ios-label truncate">
                  {activeRelPath}
                </span>
                {activeTab && !activeTab.isBinary && (
                  isDirty ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] font-medium shrink-0">
                      未保存
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-medium shrink-0">
                      已保存
                    </span>
                  )
                )}
                {pastingImage && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-ios-blue shrink-0">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    正在保存图片...
                  </span>
                )}
              </div>
            ) : (
              <span className="text-xs text-ios-tertiary">从左侧文件树选择任意代码或 Markdown 文件开始编辑</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Markdown View Mode Switcher (only shown for Markdown files) */}
            {activeRelPath && isActiveMarkdown && (
              <>
                <div className="inline-flex items-center p-0.5 rounded-full bg-ios-fill">
                  <button
                    onClick={() => setViewMode('edit')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      viewMode === 'edit'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                    title="纯编辑模式"
                  >
                    <PenLine className="w-3 h-3" />
                    编辑
                  </button>
                  <button
                    onClick={() => setViewMode('split')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      viewMode === 'split'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                    title="左右分屏实时预览"
                  >
                    <Columns2 className="w-3 h-3" />
                    分屏
                  </button>
                  <button
                    onClick={() => setViewMode('preview')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      viewMode === 'preview'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                    title="纯预览模式"
                  >
                    <Eye className="w-3 h-3" />
                    预览
                  </button>
                </div>

                {viewMode !== 'edit' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setTocOpen((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                        tocOpen
                          ? 'bg-ios-blue/15 text-ios-blue'
                          : 'bg-ios-fill text-ios-secondary hover:text-ios-label'
                      }`}
                      title="显示/隐藏 Markdown 目录大纲"
                    >
                      <ListTree className="w-3 h-3" />
                      大纲
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyPreviewHtml()}
                      className="p-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label transition"
                      title="复制渲染后的 HTML"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </>
            )}

            {/* Editor Quick Controls (Search, Wrap, Sublime Monokai toggle) */}
            {activeTab && activeTab.loaded && !activeTab.isBinary && (!isActiveMarkdown || viewMode !== 'preview') && (
              <>
                <button
                  type="button"
                  onClick={() => editorRef.current?.openSearch()}
                  className="p-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label transition"
                  title="查找与替换 (Ctrl+F)"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setWordWrap((v) => !v)}
                  className={`p-1.5 rounded-full transition ${
                    wordWrap
                      ? 'bg-ios-blue/15 text-ios-blue'
                      : 'bg-ios-fill text-ios-secondary hover:text-ios-label'
                  }`}
                  title={wordWrap ? '关闭自动换行' : '开启自动换行'}
                >
                  <WrapText className="w-3.5 h-3.5" />
                </button>
                {settings.theme !== 'dark' && (
                  <button
                    type="button"
                    onClick={() => setForceMonokai((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      forceMonokai
                        ? 'bg-[#272822] text-[#a6e22e]'
                        : 'bg-ios-fill text-ios-secondary hover:text-ios-label'
                    }`}
                    title="切换 Sublime Monokai 经典深色编辑器 / 浅色编辑器"
                  >
                    <Palette className="w-3 h-3" />
                    {forceMonokai ? 'Monokai' : '浅色编辑'}
                  </button>
                )}
              </>
            )}

            {/* Save & Save+Upload Buttons */}
            {activeTab && activeTab.loaded && !activeTab.isBinary && (
              <>
                <button
                  onClick={() => void handleSave(false)}
                  disabled={saving || !isDirty}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium disabled:opacity-40 transition active:scale-95"
                  title="保存到本地项目目录 (Ctrl+S)"
                >
                  {saving ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Save className="w-3 h-3" />
                  )}
                  保存
                </button>
                {isConnected && (
                  <button
                    onClick={() => void handleSave(true)}
                    disabled={saving}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ios-green/15 hover:bg-ios-green/25 text-[#1e8e3e] dark:text-[#30d158] text-xs font-medium disabled:opacity-40 transition active:scale-95"
                    title="保存文件并立即上传到远程服务器"
                  >
                    <UploadCloud className="w-3 h-3" />
                    保存并上传
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Markdown Formatting Toolbar (auto-shown for Markdown files) */}
        {activeTab && isActiveMarkdown && !activeTab.isBinary && viewMode !== 'preview' && (
          <div className="px-3.5 py-1.5 border-b border-ios-border bg-ios-bg/50 flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-0.5 flex-wrap">
              <button type="button" onClick={() => applyHeading(1)} className={toolbarBtnCls} title="一级标题 H1 (Ctrl+1)">
                <Heading1 className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => applyHeading(2)} className={toolbarBtnCls} title="二级标题 H2 (Ctrl+2)">
                <Heading2 className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => applyHeading(3)} className={toolbarBtnCls} title="三级标题 H3 (Ctrl+3)">
                <Heading3 className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => applyHeading(4)} className={toolbarBtnCls} title="四级标题 H4 (Ctrl+4)">
                <Heading4 className="w-4 h-4" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              <button type="button" onClick={() => applyInlineWrap('**', '**', '粗体文本')} className={toolbarBtnCls} title="粗体 (Ctrl+B)">
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyInlineWrap('*', '*', '斜体文本')} className={toolbarBtnCls} title="斜体 (Ctrl+I)">
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyInlineWrap('~~', '~~', '删除线')} className={toolbarBtnCls} title="删除线">
                <Strikethrough className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyInlineWrap('`', '`', 'code')} className={toolbarBtnCls} title="行内代码 (Ctrl+E)">
                <Code className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              <button type="button" onClick={() => applyLinePrefix('> ')} className={toolbarBtnCls} title="引用块">
                <Quote className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyLinePrefix('- ')} className={toolbarBtnCls} title="无序列表">
                <List className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyLinePrefix('1. ', true)} className={toolbarBtnCls} title="有序列表">
                <ListOrdered className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyLinePrefix('- [ ] ')} className={toolbarBtnCls} title="任务清单">
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyBlockTemplate('codeblock')} className={toolbarBtnCls} title="代码块">
                <Code2 className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyBlockTemplate('table')} className={toolbarBtnCls} title="插入表格">
                <Table className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyBlockTemplate('hr')} className={toolbarBtnCls} title="分割线">
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => applyBlockTemplate('link')} className={toolbarBtnCls} title="插入超链接 (Ctrl+K)">
                <Link2 className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              <button
                type="button"
                onClick={() => void handlePickImageFiles()}
                disabled={pastingImage}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-ios-blue/10 hover:bg-ios-blue/18 text-ios-blue text-[11px] font-medium transition disabled:opacity-40"
                title="选择本地图片并自动复制到项目目录插入（也支持直接 Ctrl+V 粘贴或拖拽图片）"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                插图
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setImgSettingsOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-ios-fill text-[11px] text-ios-secondary hover:text-ios-label transition"
                  title="设置粘贴/插入图片自动保存到项目中的目录规则"
                >
                  <FolderCog className="w-3.5 h-3.5 text-ios-blue" />
                  <span>图床：{imageDirLabel}</span>
                </button>

                {imgSettingsOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setImgSettingsOpen(false)} />
                    <div className="absolute right-0 mt-1.5 w-80 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-3.5 z-40 space-y-3 text-xs max-h-[75vh] overflow-y-auto">
                      <div className="space-y-1">
                        <div className="font-semibold text-ios-label">粘贴/复制图片保存目录</div>
                        <p className="text-[11px] text-ios-tertiary leading-relaxed">
                          使用 Ctrl+V 粘贴截图、拖入或选择图片时，自动保存到项目目录并按下方规则重命名。
                        </p>
                      </div>

                      <div className="space-y-1">
                        <label className="flex items-start gap-2 p-2 rounded-xl hover:bg-ios-fill cursor-pointer">
                          <input
                            type="radio"
                            name="imgDirMode"
                            checked={settings.markdownImageDirMode === 'relative-assets'}
                            onChange={() => handleImageDirModeChange('relative-assets')}
                            className="mt-0.5 accent-[#007aff]"
                          />
                          <div>
                            <div className="font-medium text-ios-label">当前文档同级 assets/</div>
                            <div className="text-[10px] text-ios-tertiary font-mono">
                              例如 docs/assets/20261219135515-a7k2m9.png
                            </div>
                          </div>
                        </label>

                        <label className="flex items-start gap-2 p-2 rounded-xl hover:bg-ios-fill cursor-pointer">
                          <input
                            type="radio"
                            name="imgDirMode"
                            checked={settings.markdownImageDirMode === 'project-assets'}
                            onChange={() => handleImageDirModeChange('project-assets')}
                            className="mt-0.5 accent-[#007aff]"
                          />
                          <div>
                            <div className="font-medium text-ios-label">项目根目录 assets/images/</div>
                            <div className="text-[10px] text-ios-tertiary font-mono">
                              统一存放在项目 assets/images/
                            </div>
                          </div>
                        </label>

                        <label className="flex items-start gap-2 p-2 rounded-xl hover:bg-ios-fill cursor-pointer">
                          <input
                            type="radio"
                            name="imgDirMode"
                            checked={settings.markdownImageDirMode === 'custom'}
                            onChange={() => handleImageDirModeChange('custom')}
                            className="mt-0.5 accent-[#007aff]"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-ios-label">自定义项目内子目录</div>
                            {settings.markdownImageDirMode === 'custom' && (
                              <div className="flex gap-1.5 mt-1.5">
                                <input
                                  value={customDirDraft}
                                  onChange={(e) => setCustomDirDraft(e.target.value)}
                                  placeholder="例如：public/images"
                                  className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono rounded-lg bg-ios-bg border border-ios-border text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    void updateSettings({
                                      markdownCustomImageDir:
                                        customDirDraft.trim() || 'assets/images'
                                    })
                                    showToast('success', '已更新图片保存目录')
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-ios-blue text-white text-[11px] font-medium shrink-0"
                                >
                                  应用
                                </button>
                              </div>
                            )}
                          </div>
                        </label>
                      </div>

                      <div className="h-px bg-ios-border" />

                      {/* Custom Image Rename Pattern */}
                      <div className="space-y-2">
                        <div className="font-semibold text-ios-label">图片重命名格式</div>

                        <div className="flex flex-wrap gap-1">
                          {[
                            {
                              label: '年月日时分秒+随机',
                              value: '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
                            },
                            {
                              label: 'img-日期-时间-随机',
                              value: 'img-{YYYY}{MM}{DD}-{HH}{mm}{ss}-{rand4}'
                            },
                            {
                              label: '文档名+时间+随机',
                              value: '{md}-{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand4}'
                            },
                            {
                              label: '原文件名+随机',
                              value: '{name}-{rand6}'
                            }
                          ].map((preset) => (
                            <button
                              key={preset.value}
                              type="button"
                              onClick={() => {
                                setNamePatternDraft(preset.value)
                                void updateSettings({ markdownImageNamePattern: preset.value })
                              }}
                              className={`px-2 py-0.5 rounded-full text-[10px] transition border ${
                                settings.markdownImageNamePattern === preset.value
                                  ? 'bg-ios-blue/14 text-ios-blue border-ios-blue/30 font-medium'
                                  : 'bg-ios-bg text-ios-secondary border-ios-border hover:text-ios-label'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex gap-1.5">
                          <input
                            value={namePatternDraft}
                            onChange={(e) => setNamePatternDraft(e.target.value)}
                            placeholder="{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}"
                            className="flex-1 min-w-0 px-2.5 py-1 text-[11px] font-mono rounded-lg bg-ios-bg border border-ios-border text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next =
                                namePatternDraft.trim() || '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
                              setNamePatternDraft(next)
                              void updateSettings({ markdownImageNamePattern: next })
                              showToast('success', '已保存图片重命名规则')
                            }}
                            className="px-2.5 py-1 rounded-lg bg-ios-blue text-white text-[11px] font-medium shrink-0"
                          >
                            保存
                          </button>
                        </div>

                        <div className="px-2.5 py-1.5 rounded-lg bg-ios-bg border border-ios-border text-[10px] font-mono text-ios-secondary truncate">
                          效果预览：<span className="text-ios-blue">{imageNamePreview}</span>
                        </div>

                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {[
                            '{YYYY}',
                            '{MM}',
                            '{DD}',
                            '{HH}',
                            '{mm}',
                            '{ss}',
                            '{rand6}',
                            '{rand4}',
                            '{timestamp}',
                            '{md}',
                            '{name}'
                          ].map((token) => (
                            <button
                              key={token}
                              type="button"
                              onClick={() => setNamePatternDraft((prev) => `${prev}${token}`)}
                              className="px-1.5 py-0.5 rounded bg-ios-fill hover:bg-ios-fill-strong text-[10px] font-mono text-ios-secondary hover:text-ios-label transition"
                              title={`点击插入变量 ${token}`}
                            >
                              {token}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {viewMode === 'split' && (
                <label className="inline-flex items-center gap-1 text-[11px] text-ios-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncScroll}
                    onChange={(e) => setSyncScroll(e.target.checked)}
                    className="rounded border-ios-border accent-[#007aff]"
                  />
                  同步滚动
                </label>
              )}
            </div>
          </div>
        )}

        {/* Editor / Preview Body */}
        <div
          className="flex-1 min-h-0 flex relative"
          onDragOver={(e) => {
            if (!activeRelPath || !isActiveMarkdown) return
            if (Array.from(e.dataTransfer.types).includes('Files')) {
              e.preventDefault()
              setDragOver(true)
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false)
          }}
          onDrop={handleDrop}
        >
          {dragOver && activeRelPath && isActiveMarkdown && (
            <div className="absolute inset-2 z-20 rounded-2xl border-2 border-dashed border-ios-blue bg-ios-blue/10 backdrop-blur-sm flex flex-col items-center justify-center gap-2 pointer-events-none">
              <ImagePlus className="w-8 h-8 text-ios-blue" />
              <div className="text-sm font-semibold text-ios-blue">
                松开鼠标将图片复制到项目目录并自动插入
              </div>
              <div className="text-xs text-ios-secondary">保存位置：{imageDirLabel}</div>
            </div>
          )}

          {!activeTab ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#272822] flex items-center justify-center shadow-md">
                <Code2 className="w-7 h-7 text-[#a6e22e]" />
              </div>
              <div className="space-y-1.5 max-w-md">
                <div className="text-sm font-semibold text-ios-label">
                  Sublime 风格代码与 Markdown 编辑器
                </div>
                <p className="text-xs text-ios-secondary leading-relaxed">
                  从左侧文件树点选任意项目文件即可直接编辑，支持多标签页、语法高亮、代码折叠、
                  <code className="font-mono px-1">Ctrl+F</code> 查找替换与保存自动同步；编辑{' '}
                  <code className="font-mono px-1">.md</code> 时自动开启实时分屏预览、目录大纲与截图粘贴。
                </p>
              </div>
              <button
                onClick={() => {
                  setSidebarOpen(true)
                  setCreateMode('file')
                  setNewPathInput('')
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition active:scale-95"
              >
                <FilePlus2 className="w-4 h-4" />
                新建代码或文档文件
              </button>
            </div>
          ) : !activeTab.loaded ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs text-ios-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
              正在加载 {activeTab.relPath}...
            </div>
          ) : activeTab.error ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-ios-red">
              无法读取文件：{activeTab.error}
            </div>
          ) : activeTab.isBinary ? (
            isActiveImage ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 bg-ios-bg/40 gap-4 overflow-auto">
                <img
                  src={buildDirectAssetUrl(project.id, activeTab.relPath, assetCacheTick)}
                  alt={activeTab.relPath}
                  className="max-w-full max-h-[65vh] rounded-xl border border-ios-border shadow-ios-card object-contain bg-white/80 dark:bg-black/30"
                />
                <div className="text-xs text-ios-secondary font-mono">
                  {activeTab.relPath} · {formatBytes(activeTab.size)}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 text-ios-secondary">
                <FileCode2 className="w-9 h-9 opacity-40" />
                <div className="text-sm font-medium text-ios-label">二进制文件，暂不支持文本编辑</div>
                <div className="text-xs font-mono text-ios-tertiary">
                  {activeTab.relPath} · {formatBytes(activeTab.size)}
                </div>
              </div>
            )
          ) : (
            <>
              {/* Sublime CodeMirror Editor Pane */}
              {(!isActiveMarkdown || viewMode !== 'preview') && (
                <div
                  className={`flex-1 min-w-0 min-h-0 flex flex-col ${
                    isActiveMarkdown && viewMode === 'split' ? 'border-r border-ios-border' : ''
                  }`}
                >
                  <SublimeCodeEditor
                    ref={editorRef}
                    value={activeTab.content}
                    filePath={activeTab.relPath}
                    dark={editorDark}
                    wordWrap={wordWrap}
                    isMarkdown={isActiveMarkdown}
                    placeholderText={
                      isActiveMarkdown
                        ? '开始编写 Markdown... 支持 Ctrl+V 直接粘贴截图自动保存到项目目录'
                        : '在此编写代码... 支持 Ctrl+F 查找替换，Ctrl+S 保存'
                    }
                    onChange={updateActiveContent}
                    onSave={() => void handleSave(false)}
                    onCursorChange={setCursorPos}
                    onScrollRatio={handleEditorScrollRatio}
                    onPasteImage={(items) => void handleSaveBlobsToProject(items)}
                    onMarkdownShortcut={handleMarkdownShortcut}
                  />
                </div>
              )}

              {/* Live Markdown Preview Pane (only for Markdown files) */}
              {isActiveMarkdown && viewMode !== 'edit' && (
                <div className="flex-1 min-w-0 min-h-0 flex">
                  <div
                    ref={previewRef}
                    onScroll={handlePreviewScroll}
                    className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6 bg-ios-bg/25"
                  >
                    {activeTab.content.trim() ? (
                      <article
                        className="md-preview max-w-3xl mx-auto"
                        dangerouslySetInnerHTML={{ __html: previewHtml }}
                      />
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-ios-tertiary">
                        实时预览区域（输入 Markdown 内容后即刻渲染）
                      </div>
                    )}
                  </div>

                  {/* Optional Markdown Outline / TOC Panel */}
                  {tocOpen && (
                    <aside className="w-52 shrink-0 border-l border-ios-border bg-ios-bg/40 p-3 overflow-y-auto">
                      <div className="text-[11px] font-semibold text-ios-secondary uppercase tracking-wider mb-2">
                        目录大纲 ({tocHeadings.length})
                      </div>
                      {tocHeadings.length === 0 ? (
                        <div className="text-[11px] text-ios-tertiary">暂无标题</div>
                      ) : (
                        <div className="space-y-1">
                          {tocHeadings.map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => scrollToHeading(h.id)}
                              style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
                              className="w-full text-left py-1 pr-2 rounded-lg text-[11px] text-ios-secondary hover:text-ios-blue hover:bg-ios-fill truncate transition"
                              title={h.text}
                            >
                              {h.text}
                            </button>
                          ))}
                        </div>
                      )}
                    </aside>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sublime-style Bottom Status Bar */}
        {activeTab && activeTab.loaded && !activeTab.isBinary && (
          <div className="px-4 py-1.5 border-t border-ios-border bg-ios-bg/60 flex items-center justify-between text-[11px] text-ios-secondary font-mono shrink-0 select-none">
            <div className="flex items-center gap-3.5">
              <span>
                Ln {cursorPos.line}, Col {cursorPos.col}
              </span>
              {cursorPos.selectedChars > 0 && (
                <span className="text-ios-blue">已选 {cursorPos.selectedChars} 字符</span>
              )}
              <span className="text-ios-tertiary">{stats.lines} 行</span>
              <span className="text-ios-tertiary">{stats.chars} 字符</span>
              {isActiveMarkdown && (
                <span className="text-ios-tertiary font-sans">约 {stats.readMinutes} 分钟阅读</span>
              )}
            </div>
            <div className="flex items-center gap-3.5">
              {isActiveMarkdown && (
                <span className="text-ios-tertiary font-sans hidden xl:inline">
                  Ctrl+V 粘贴截图 → {imageDirLabel}
                </span>
              )}
              <span className="text-ios-tertiary">Spaces: 2</span>
              <span className="text-ios-tertiary">UTF-8</span>
              <span className="px-2 py-0.5 rounded-md bg-ios-fill text-ios-label font-medium text-[10px]">
                {getLanguageDisplayName(activeTab.relPath)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* File Tree Floating Right-Click Context Menu */}
      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setContextMenu(null)
            }}
          />
          <div
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="fixed z-50 w-52 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-1.5 text-xs select-none"
          >
            <div className="px-2.5 py-1 text-[10px] font-mono text-ios-tertiary truncate border-b border-ios-border/70 mb-1">
              {contextMenu.node.relPath}
            </div>

            {contextMenu.node.isDirectory ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const dir = contextMenu.node.relPath
                    setContextMenu(null)
                    setCreateMode('file')
                    setNewPathInput(`${dir}/`)
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-ios-blue" />
                  在此新建文件
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const dir = contextMenu.node.relPath
                    setContextMenu(null)
                    setCreateMode('folder')
                    setNewPathInput(`${dir}/`)
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-ios-blue" />
                  在此新建文件夹
                </button>
                {isRemoteSyncProtocol(project.sftp.protocol) && (
                  <button
                    type="button"
                    disabled={!isConnected}
                    onClick={() => void handleUploadTreeNode(contextMenu.node)}
                    className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label disabled:opacity-40 flex items-center gap-2 transition text-left"
                  >
                    <Upload className="w-3.5 h-3.5 text-ios-green" />
                    上传此目录到服务器
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const p = contextMenu.node.relPath
                    setContextMenu(null)
                    handleOpenFile(p)
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
                >
                  <PenLine className="w-3.5 h-3.5 text-ios-blue" />
                  打开编辑
                </button>
                {isRemoteSyncProtocol(project.sftp.protocol) && (
                  <>
                    <button
                      type="button"
                      disabled={!isConnected}
                      onClick={() => void handleUploadTreeNode(contextMenu.node)}
                      className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label disabled:opacity-40 flex items-center gap-2 transition text-left"
                    >
                      <Upload className="w-3.5 h-3.5 text-ios-green" />
                      立即上传到服务器
                    </button>
                    <button
                      type="button"
                      disabled={!isConnected}
                      onClick={() => {
                        const p = contextMenu.node.relPath
                        setContextMenu(null)
                        void openDiffModal(project.id, p)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label disabled:opacity-40 flex items-center gap-2 transition text-left"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 text-ios-blue" />
                      与远程文件对比 Diff
                    </button>
                  </>
                )}
              </>
            )}

            <div className="my-1 h-px bg-ios-border/80" />

            <button
              type="button"
              onClick={() => void handleRenameLocalNode(contextMenu.node)}
              className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
            >
              <Pencil className="w-3.5 h-3.5 text-ios-secondary" />
              重命名
            </button>
            <button
              type="button"
              onClick={() => void handleCopyRelPath(contextMenu.node)}
              className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
            >
              <Copy className="w-3.5 h-3.5 text-ios-secondary" />
              复制相对路径
            </button>
            <button
              type="button"
              onClick={() => {
                const p = contextMenu.node.relPath
                setContextMenu(null)
                void window.sftpApi.openInExplorer(project.id, p)
              }}
              className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
            >
              <FolderOpen className="w-3.5 h-3.5 text-ios-secondary" />
              在资源管理器中显示
            </button>
            {!contextMenu.node.ignored && (
              <button
                type="button"
                onClick={() => void handleAddTreeIgnore(contextMenu.node)}
                className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-fill text-ios-label flex items-center gap-2 transition text-left"
              >
                <EyeOff className="w-3.5 h-3.5 text-ios-orange" />
                加入忽略规则
              </button>
            )}

            <div className="my-1 h-px bg-ios-border/80" />

            <button
              type="button"
              onClick={() => void handleDeleteLocalNode(contextMenu.node)}
              className="w-full px-2.5 py-1.5 rounded-xl hover:bg-ios-red/12 text-ios-red flex items-center gap-2 transition text-left font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {contextMenu.node.isDirectory ? '删除文件夹' : '删除文件'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
