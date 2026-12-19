import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import {
  Bold,
  CheckSquare,
  Code,
  Code2,
  Columns2,
  Eye,
  FilePlus2,
  FileText,
  FolderCog,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Quote,
  RefreshCw,
  Save,
  Search,
  Strikethrough,
  Table,
  UploadCloud
} from 'lucide-react'
import type {
  MarkdownFileItem,
  MarkdownImageDirMode,
  ProjectConfig,
  ProjectRuntimeStatus
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'

interface MarkdownWorkspaceProps {
  project: ProjectConfig
  status: ProjectRuntimeStatus | undefined
}

type ViewMode = 'split' | 'edit' | 'preview'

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
  mdRelPath: string,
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
  const cleanMd = mdRelPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const mdDir = cleanMd.includes('/') ? cleanMd.slice(0, cleanMd.lastIndexOf('/')) : ''
  const resolvedRel = resolvePosixPath(mdDir, decodedPath)
  if (!resolvedRel) return trimmed
  const encodedRel = resolvedRel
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

export const MarkdownWorkspace: React.FC<MarkdownWorkspaceProps> = ({ project, status }) => {
  const {
    settings,
    localRefreshTick,
    activeMarkdownPathByProject,
    openMarkdownFile,
    updateSettings,
    showToast,
    bumpLocalRefresh
  } = useAppStore()

  const activeRelPath = activeMarkdownPathByProject[project.id] ?? null
  const isConnected = status?.connectionState === 'connected'

  const [files, setFiles] = useState<MarkdownFileItem[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(true)

  const [creating, setCreating] = useState(false)
  const [newFileName, setNewFileName] = useState('')

  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [fileLoading, setFileLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pastingImage, setPastingImage] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const [viewMode, setViewMode] = useState<ViewMode>('split')
  const [syncScroll, setSyncScroll] = useState(true)
  const [assetCacheTick, setAssetCacheTick] = useState(1)
  const [imgSettingsOpen, setImgSettingsOpen] = useState(false)
  const [customDirDraft, setCustomDirDraft] = useState(settings.markdownCustomImageDir || 'assets/images')

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const scrollLockRef = useRef<'editor' | 'preview' | null>(null)
  const recentlySavedImagesRef = useRef<string[]>([])

  const isDirty = activeRelPath !== null && content !== savedContent

  useEffect(() => {
    setCustomDirDraft(settings.markdownCustomImageDir || 'assets/images')
  }, [settings.markdownCustomImageDir])

  const loadMarkdownList = useCallback(async () => {
    setListLoading(true)
    try {
      const list = await window.sftpApi.listMarkdownFiles(project.id)
      setFiles(list)
      // Auto-select first markdown file if none selected yet
      const current = useAppStore.getState().activeMarkdownPathByProject[project.id]
      if (!current && list.length > 0) {
        openMarkdownFile(project.id, list[0].relPath)
      }
    } catch (err) {
      showToast('error', `扫描 Markdown 文件失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setListLoading(false)
    }
  }, [project.id, openMarkdownFile, showToast])

  useEffect(() => {
    void loadMarkdownList()
  }, [loadMarkdownList, localRefreshTick])

  const loadFileContent = useCallback(
    async (relPath: string) => {
      setFileLoading(true)
      try {
        const res = await window.sftpApi.readLocalTextFile(project.id, relPath)
        setContent(res.content)
        setSavedContent(res.content)
        recentlySavedImagesRef.current = []
        setAssetCacheTick((t) => t + 1)
      } catch (err) {
        showToast('error', `读取文档失败: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setFileLoading(false)
      }
    },
    [project.id, showToast]
  )

  useEffect(() => {
    if (!activeRelPath) {
      setContent('')
      setSavedContent('')
      return
    }
    void loadFileContent(activeRelPath)
  }, [project.id, activeRelPath, loadFileContent])

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return files
    return files.filter((f) => f.relPath.toLowerCase().includes(q))
  }, [files, searchQuery])

  const handleSelectFile = (relPath: string) => {
    if (relPath === activeRelPath) return
    if (isDirty) {
      const ok = window.confirm('当前文档有未保存的修改，切换将丢弃未保存内容，确定继续吗？')
      if (!ok) return
    }
    openMarkdownFile(project.id, relPath)
  }

  const handleSave = useCallback(
    async (andUpload = false) => {
      if (!activeRelPath || saving) return
      setSaving(true)
      try {
        await window.sftpApi.writeLocalTextFile(project.id, activeRelPath, content)
        setSavedContent(content)
        if (andUpload && isConnected) {
          const uploadList = Array.from(new Set([activeRelPath, ...recentlySavedImagesRef.current]))
          recentlySavedImagesRef.current = []
          const res = await window.sftpApi.uploadPaths(project.id, uploadList, true)
          showToast('success', `已保存并加入上传队列（${res.queuedCount} 个文件）`)
        } else {
          showToast(
            'success',
            status?.watching && !status?.paused
              ? `已保存 ${activeRelPath}（将自动同步到远程）`
              : `已保存 ${activeRelPath}`
          )
        }
      } catch (err) {
        showToast('error', `保存失败: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setSaving(false)
      }
    },
    [activeRelPath, saving, project.id, content, isConnected, status, showToast]
  )

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFileName.trim()) return
    try {
      const createdRel = await window.sftpApi.createMarkdownFile(project.id, newFileName.trim())
      setCreating(false)
      setNewFileName('')
      bumpLocalRefresh()
      openMarkdownFile(project.id, createdRel)
      showToast('success', `已创建文档：${createdRel}`)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  // ==================== Text Manipulation & Formatting Helpers ====================

  const updateEditorSelection = useCallback(
    (nextText: string, selStart: number, selEnd: number) => {
      setContent(nextText)
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(selStart, selEnd)
      })
    },
    []
  )

  const insertAtCursor = useCallback(
    (snippet: string) => {
      const el = textareaRef.current
      if (!el) {
        setContent((prev) => prev + snippet)
        return
      }
      const start = el.selectionStart
      const end = el.selectionEnd
      const next = content.slice(0, start) + snippet + content.slice(end)
      const cursorPos = start + snippet.length
      updateEditorSelection(next, cursorPos, cursorPos)
    },
    [content, updateEditorSelection]
  )

  const applyInlineWrap = useCallback(
    (prefix: string, suffix: string, placeholder: string) => {
      const el = textareaRef.current
      if (!el) return
      const start = el.selectionStart
      const end = el.selectionEnd
      const selected = content.slice(start, end)
      if (selected) {
        // Toggle off if already wrapped
        const before = content.slice(Math.max(0, start - prefix.length), start)
        const after = content.slice(end, end + suffix.length)
        if (before === prefix && after === suffix) {
          const next =
            content.slice(0, start - prefix.length) + selected + content.slice(end + suffix.length)
          updateEditorSelection(next, start - prefix.length, end - prefix.length)
          return
        }
        const next = content.slice(0, start) + prefix + selected + suffix + content.slice(end)
        updateEditorSelection(next, start + prefix.length, end + prefix.length)
      } else {
        const next = content.slice(0, start) + prefix + placeholder + suffix + content.slice(end)
        updateEditorSelection(
          next,
          start + prefix.length,
          start + prefix.length + placeholder.length
        )
      }
    },
    [content, updateEditorSelection]
  )

  const applyHeading = useCallback(
    (level: 1 | 2 | 3 | 4) => {
      const el = textareaRef.current
      if (!el) return
      const start = el.selectionStart
      const end = el.selectionEnd
      const lineStart = content.lastIndexOf('\n', start - 1) + 1
      const lineEndIdx = content.indexOf('\n', end)
      const lineEnd = lineEndIdx === -1 ? content.length : lineEndIdx
      const line = content.slice(lineStart, lineEnd)
      const targetPrefix = `${'#'.repeat(level)} `
      const existingMatch = line.match(/^(#{1,6})\s+/)

      let newLine: string
      let delta: number
      if (existingMatch) {
        if (existingMatch[1].length === level) {
          // Toggle off same heading level
          newLine = line.slice(existingMatch[0].length)
          delta = -existingMatch[0].length
        } else {
          // Replace heading level
          newLine = targetPrefix + line.slice(existingMatch[0].length)
          delta = targetPrefix.length - existingMatch[0].length
        }
      } else {
        newLine = targetPrefix + line
        delta = targetPrefix.length
      }

      const next = content.slice(0, lineStart) + newLine + content.slice(lineEnd)
      updateEditorSelection(next, Math.max(lineStart, start + delta), Math.max(lineStart, end + delta))
    },
    [content, updateEditorSelection]
  )

  const applyLinePrefix = useCallback(
    (prefix: string, ordered = false) => {
      const el = textareaRef.current
      if (!el) return
      const start = el.selectionStart
      const end = el.selectionEnd
      const lineStart = content.lastIndexOf('\n', start - 1) + 1
      const lineEndIdx = content.indexOf('\n', end)
      const lineEnd = lineEndIdx === -1 ? content.length : lineEndIdx
      const block = content.slice(lineStart, lineEnd)
      const lines = block.split('\n')

      const updated = lines
        .map((line, idx) => {
          if (ordered) {
            return /^\d+\.\s+/.test(line) ? line.replace(/^\d+\.\s+/, '') : `${idx + 1}. ${line}`
          }
          if (line.startsWith(prefix)) {
            return line.slice(prefix.length)
          }
          return `${prefix}${line}`
        })
        .join('\n')

      const next = content.slice(0, lineStart) + updated + content.slice(lineEnd)
      updateEditorSelection(next, lineStart, lineStart + updated.length)
    },
    [content, updateEditorSelection]
  )

  const applyBlockTemplate = useCallback(
    (type: 'codeblock' | 'table' | 'hr' | 'link') => {
      const el = textareaRef.current
      if (!el) return
      const start = el.selectionStart
      const end = el.selectionEnd
      const selected = content.slice(start, end)

      if (type === 'link') {
        const label = selected || '链接文本'
        const snippet = `[${label}](https://)`
        const next = content.slice(0, start) + snippet + content.slice(end)
        const urlStart = start + label.length + 3
        updateEditorSelection(next, urlStart, urlStart + 8)
        return
      }

      const needsLeadingNewline = start > 0 && content[start - 1] !== '\n'
      const lead = needsLeadingNewline ? '\n\n' : ''

      if (type === 'codeblock') {
        const body = selected || '// 在这里编写代码'
        const snippet = `${lead}\`\`\`ts\n${body}\n\`\`\`\n`
        const next = content.slice(0, start) + snippet + content.slice(end)
        const bodyStart = start + lead.length + 6
        updateEditorSelection(next, bodyStart, bodyStart + body.length)
      } else if (type === 'table') {
        const snippet = `${lead}| 列标题 1 | 列标题 2 | 列标题 3 |\n| --- | --- | --- |\n| 内容 A | 内容 B | 内容 C |\n`
        const next = content.slice(0, start) + snippet + content.slice(end)
        updateEditorSelection(next, start + snippet.length, start + snippet.length)
      } else if (type === 'hr') {
        const snippet = `${lead}---\n\n`
        const next = content.slice(0, start) + snippet + content.slice(end)
        updateEditorSelection(next, start + snippet.length, start + snippet.length)
      }
    },
    [content, updateEditorSelection]
  )

  // ==================== Image Paste / Drop / Pick ====================

  const handleSaveBlobsToProject = useCallback(
    async (imageFiles: Array<{ blob: Blob; name?: string; mimeType?: string }>) => {
      if (!activeRelPath || imageFiles.length === 0) return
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
            customImageDir: settings.markdownCustomImageDir
          })
          const alt = item.name ? item.name.replace(/\.[^.]+$/, '') : 'image'
          snippets.push(`![${alt}](${res.markdownPath})`)
          savedRelPaths.push(res.savedRelPath)
          recentlySavedImagesRef.current.push(res.savedRelPath)
        }

        insertAtCursor(snippets.join('\n'))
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
      project.id,
      settings.markdownImageDirMode,
      settings.markdownCustomImageDir,
      insertAtCursor,
      showToast
    ]
  )

  const handlePickImageFiles = async () => {
    if (!activeRelPath) return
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
          customImageDir: settings.markdownCustomImageDir
        })
        const baseName = sourceFilePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'image'
        snippets.push(`![${baseName}](${res.markdownPath})`)
        savedRelPaths.push(res.savedRelPath)
        recentlySavedImagesRef.current.push(res.savedRelPath)
      }
      insertAtCursor(snippets.join('\n'))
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

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!activeRelPath) return
    const items = Array.from(e.clipboardData.items ?? [])
    const imageItems: Array<{ blob: Blob; name?: string; mimeType?: string }> = []

    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          imageItems.push({ blob: file, name: file.name, mimeType: file.type })
        }
      }
    }

    if (imageItems.length === 0 && e.clipboardData.files?.length) {
      for (const file of Array.from(e.clipboardData.files)) {
        if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name)) {
          imageItems.push({ blob: file, name: file.name, mimeType: file.type })
        }
      }
    }

    if (imageItems.length > 0) {
      e.preventDefault()
      void handleSaveBlobsToProject(imageItems)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (!activeRelPath) return
    const dropped = Array.from(e.dataTransfer.files ?? []).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f.name)
    )
    if (dropped.length > 0) {
      void handleSaveBlobsToProject(
        dropped.map((f) => ({ blob: f, name: f.name, mimeType: f.type }))
      )
    }
  }

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void handleSave(false)
      return
    }
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      applyInlineWrap('**', '**', '粗体文本')
      return
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault()
      applyInlineWrap('*', '*', '斜体文本')
      return
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault()
      applyInlineWrap('`', '`', 'code')
      return
    }
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      applyBlockTemplate('link')
      return
    }
    if (mod && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault()
      applyHeading(Number(e.key) as 1 | 2 | 3 | 4)
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      insertAtCursor('  ')
    }
  }

  // ==================== Scroll Synchronization ====================

  const handleEditorScroll = () => {
    if (!syncScroll || viewMode !== 'split') return
    if (scrollLockRef.current === 'preview') return
    const ed = textareaRef.current
    const pv = previewRef.current
    if (!ed || !pv) return
    const edMax = ed.scrollHeight - ed.clientHeight
    const pvMax = pv.scrollHeight - pv.clientHeight
    if (edMax <= 0 || pvMax <= 0) return
    scrollLockRef.current = 'editor'
    pv.scrollTop = (ed.scrollTop / edMax) * pvMax
    requestAnimationFrame(() => {
      scrollLockRef.current = null
    })
  }

  const handlePreviewScroll = () => {
    if (!syncScroll || viewMode !== 'split') return
    if (scrollLockRef.current === 'editor') return
    const ed = textareaRef.current
    const pv = previewRef.current
    if (!ed || !pv) return
    const edMax = ed.scrollHeight - ed.clientHeight
    const pvMax = pv.scrollHeight - pv.clientHeight
    if (edMax <= 0 || pvMax <= 0) return
    scrollLockRef.current = 'preview'
    ed.scrollTop = (pv.scrollTop / pvMax) * edMax
    requestAnimationFrame(() => {
      scrollLockRef.current = null
    })
  }

  // ==================== Real-time Markdown Preview HTML ====================

  const previewHtml = useMemo(() => {
    if (!activeRelPath) return ''
    const renderer = new marked.Renderer()
    const defaultImage = renderer.image.bind(renderer)
    renderer.image = (token) => {
      const resolvedHref = buildLocalAssetUrl(
        project.id,
        activeRelPath,
        token.href || '',
        assetCacheTick
      )
      return defaultImage({ ...token, href: resolvedHref })
    }

    const rawHtml = marked.parse(content, {
      gfm: true,
      breaks: true,
      renderer
    }) as string

    return DOMPurify.sanitize(rawHtml, {
      ALLOWED_URI_REGEXP:
        /^(?:(?:https?|mailto|tel|data|blob|local-asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
    })
  }, [content, project.id, activeRelPath, assetCacheTick])

  const stats = useMemo(() => {
    const lines = content ? content.split(/\r?\n/).length : 0
    const chars = content.length
    const words = content.trim() ? content.trim().split(/\s+/).length : 0
    return { lines, chars, words }
  }, [content])

  const imageDirLabel = useMemo(() => {
    if (settings.markdownImageDirMode === 'project-assets') return '根目录 assets/images/'
    if (settings.markdownImageDirMode === 'custom') {
      return `${settings.markdownCustomImageDir || 'assets/images'}/`
    }
    return '文档同级 assets/'
  }, [settings.markdownImageDirMode, settings.markdownCustomImageDir])

  const handleImageDirModeChange = (mode: MarkdownImageDirMode) => {
    void updateSettings({ markdownImageDirMode: mode })
  }

  const toolbarBtnCls =
    'p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition active:scale-95 disabled:opacity-35'

  return (
    <div className="flex-1 min-h-0 flex gap-3">
      {/* LEFT SIDEBAR: Project Markdown Files */}
      {sidebarOpen && (
        <aside className="w-60 shrink-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex flex-col overflow-hidden">
          <div className="px-3.5 py-3 border-b border-ios-border space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-lg bg-ios-blue/14 flex items-center justify-center shrink-0">
                  <FileText className="w-3.5 h-3.5 text-ios-blue" />
                </div>
                <span className="text-[13px] font-semibold text-ios-label truncate">
                  Markdown 文档
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => {
                    setCreating((v) => !v)
                    setNewFileName('')
                  }}
                  className="p-1.5 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue transition"
                  title="新建 Markdown 文件"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void loadMarkdownList()}
                  className="p-1.5 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition"
                  title="重新扫描项目中的 .md 文件"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${listLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {creating && (
              <form
                onSubmit={handleCreateFile}
                className="p-2 rounded-xl bg-ios-bg border border-ios-blue/30 space-y-1.5"
              >
                <input
                  autoFocus
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="例如：docs/guide.md"
                  className="w-full px-2.5 py-1 text-xs font-mono rounded-lg bg-ios-card border border-ios-border text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="px-2 py-0.5 text-[11px] text-ios-secondary hover:text-ios-label"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!newFileName.trim()}
                    className="px-2.5 py-0.5 rounded-full bg-ios-blue text-white text-[11px] font-medium disabled:opacity-40"
                  >
                    创建
                  </button>
                </div>
              </form>
            )}

            <div className="relative">
              <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索 .md 文档..."
                className="w-full pl-7 pr-2.5 py-1 text-[11px] rounded-full bg-ios-fill text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {listLoading && files.length === 0 ? (
              <div className="p-6 text-center text-xs text-ios-tertiary flex items-center justify-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-ios-blue" />
                扫描文档中...
              </div>
            ) : filteredFiles.length === 0 ? (
              <div className="p-6 text-center text-xs text-ios-tertiary space-y-2.5">
                <p>{searchQuery ? '没有匹配的文档' : '项目中暂无 .md 文档'}</p>
                <button
                  onClick={() => setCreating(true)}
                  className="px-3 py-1.5 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium"
                >
                  + 新建 Markdown 文档
                </button>
              </div>
            ) : (
              filteredFiles.map((item) => {
                const isActive = item.relPath === activeRelPath
                const folderPart = item.relPath.includes('/')
                  ? item.relPath.slice(0, item.relPath.lastIndexOf('/'))
                  : ''
                return (
                  <button
                    key={item.relPath}
                    onClick={() => handleSelectFile(item.relPath)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl transition flex items-start gap-2 ${
                      isActive
                        ? 'bg-ios-blue/14 text-ios-blue'
                        : 'hover:bg-ios-fill text-ios-label'
                    }`}
                  >
                    <FileText
                      className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                        isActive ? 'text-ios-blue' : 'text-ios-secondary'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium truncate font-mono">{item.name}</span>
                        {isActive && isDirty && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-ios-orange shrink-0"
                            title="有未保存修改"
                          />
                        )}
                      </div>
                      {folderPart && (
                        <div className="text-[10px] font-mono text-ios-tertiary truncate">
                          {folderPart}
                        </div>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </aside>
      )}

      {/* MAIN EDITOR + LIVE PREVIEW CARD */}
      <div className="flex-1 min-w-0 min-h-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex flex-col overflow-hidden">
        {/* Top File Header & View/Save Actions */}
        <div className="px-3.5 py-2.5 border-b border-ios-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="p-1.5 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label transition shrink-0"
              title={sidebarOpen ? '收起文档列表' : '展开文档列表'}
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
                {isDirty ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] font-medium shrink-0">
                    未保存
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-medium shrink-0">
                    已保存
                  </span>
                )}
                {pastingImage && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-ios-blue shrink-0">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    正在保存图片...
                  </span>
                )}
              </div>
            ) : (
              <span className="text-xs text-ios-tertiary">请选择或新建一个 Markdown 文档</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* View Mode Segmented Control */}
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

            {activeRelPath && (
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
                    title="保存文档并将文档与新粘贴的图片立即上传到 SFTP 服务器"
                  >
                    <UploadCloud className="w-3 h-3" />
                    保存并上传
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Formatting Toolbar */}
        {activeRelPath && viewMode !== 'preview' && (
          <div className="px-3.5 py-1.5 border-b border-ios-border bg-ios-bg/50 flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-0.5 flex-wrap">
              {/* Headings */}
              <button
                type="button"
                onClick={() => applyHeading(1)}
                className={toolbarBtnCls}
                title="一级标题 H1 (Ctrl+1)"
              >
                <Heading1 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => applyHeading(2)}
                className={toolbarBtnCls}
                title="二级标题 H2 (Ctrl+2)"
              >
                <Heading2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => applyHeading(3)}
                className={toolbarBtnCls}
                title="三级标题 H3 (Ctrl+3)"
              >
                <Heading3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => applyHeading(4)}
                className={toolbarBtnCls}
                title="四级标题 H4 (Ctrl+4)"
              >
                <Heading4 className="w-4 h-4" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              {/* Inline Styles */}
              <button
                type="button"
                onClick={() => applyInlineWrap('**', '**', '粗体文本')}
                className={toolbarBtnCls}
                title="粗体 (Ctrl+B)"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyInlineWrap('*', '*', '斜体文本')}
                className={toolbarBtnCls}
                title="斜体 (Ctrl+I)"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyInlineWrap('~~', '~~', '删除线')}
                className={toolbarBtnCls}
                title="删除线"
              >
                <Strikethrough className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyInlineWrap('`', '`', 'code')}
                className={toolbarBtnCls}
                title="行内代码 (Ctrl+E)"
              >
                <Code className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              {/* Block Elements */}
              <button
                type="button"
                onClick={() => applyLinePrefix('> ')}
                className={toolbarBtnCls}
                title="引用块"
              >
                <Quote className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyLinePrefix('- ')}
                className={toolbarBtnCls}
                title="无序列表"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyLinePrefix('1. ', true)}
                className={toolbarBtnCls}
                title="有序列表"
              >
                <ListOrdered className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyLinePrefix('- [ ] ')}
                className={toolbarBtnCls}
                title="任务清单"
              >
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyBlockTemplate('codeblock')}
                className={toolbarBtnCls}
                title="代码块"
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyBlockTemplate('table')}
                className={toolbarBtnCls}
                title="插入表格"
              >
                <Table className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyBlockTemplate('hr')}
                className={toolbarBtnCls}
                title="分割线"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyBlockTemplate('link')}
                className={toolbarBtnCls}
                title="插入超链接 (Ctrl+K)"
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-ios-border mx-1" />

              {/* Insert Image */}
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

            {/* Image Storage Rule Popover + Sync Scroll */}
            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setImgSettingsOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-ios-fill text-[11px] text-ios-secondary hover:text-ios-label transition"
                  title="设置粘贴/插入图片自动保存到项目中的目录规则"
                >
                  <FolderCog className="w-3.5 h-3.5 text-ios-blue" />
                  <span>图床目录：{imageDirLabel}</span>
                </button>

                {imgSettingsOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setImgSettingsOpen(false)} />
                    <div className="absolute right-0 mt-1.5 w-72 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-3.5 z-40 space-y-2.5 text-xs">
                      <div className="font-semibold text-ios-label">粘贴图片自动保存目录</div>
                      <p className="text-[11px] text-ios-tertiary leading-relaxed">
                        使用 Ctrl+V 粘贴截图或拖拽图片时，会自动将图片复制到项目目录并插入相对路径。
                      </p>

                      <div className="space-y-1.5">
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
                              例如 docs/assets/img-xxx.png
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
                                    setImgSettingsOpen(false)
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

        {/* Editor & Live Preview Area */}
        <div
          className="flex-1 min-h-0 flex relative"
          onDragOver={(e) => {
            if (!activeRelPath) return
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
          {dragOver && activeRelPath && (
            <div className="absolute inset-2 z-20 rounded-2xl border-2 border-dashed border-ios-blue bg-ios-blue/10 backdrop-blur-sm flex flex-col items-center justify-center gap-2 pointer-events-none">
              <ImagePlus className="w-8 h-8 text-ios-blue" />
              <div className="text-sm font-semibold text-ios-blue">
                松开鼠标将图片复制到项目目录并自动插入
              </div>
              <div className="text-xs text-ios-secondary">保存位置：{imageDirLabel}</div>
            </div>
          )}

          {!activeRelPath ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-ios-blue/12 flex items-center justify-center">
                <FileText className="w-7 h-7 text-ios-blue" />
              </div>
              <div className="space-y-1.5 max-w-sm">
                <div className="text-sm font-semibold text-ios-label">
                  内置 Markdown 实时预览编辑器
                </div>
                <p className="text-xs text-ios-secondary leading-relaxed">
                  从左侧选择任意 <code className="font-mono">.md</code> 文档开始编辑，支持快捷标题/排版工具栏、实时分屏预览，以及{' '}
                  <strong className="text-ios-label">Ctrl+V 粘贴截图自动保存到项目目录</strong>（开启监听时还会自动同步到 SFTP）。
                </p>
              </div>
              <button
                onClick={() => {
                  setSidebarOpen(true)
                  setCreating(true)
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition active:scale-95"
              >
                <FilePlus2 className="w-4 h-4" />
                新建 Markdown 文档
              </button>
            </div>
          ) : fileLoading ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs text-ios-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
              正在加载文档...
            </div>
          ) : (
            <>
              {/* Source Editor Pane */}
              {viewMode !== 'preview' && (
                <div
                  className={`flex-1 min-w-0 min-h-0 flex flex-col ${
                    viewMode === 'split' ? 'border-r border-ios-border' : ''
                  }`}
                >
                  <textarea
                    ref={textareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    onPaste={handlePaste}
                    onScroll={handleEditorScroll}
                    spellCheck={false}
                    placeholder="开始编写 Markdown... 支持 Ctrl+V 直接粘贴截图，图片将自动保存到项目目录"
                    className="flex-1 w-full h-full resize-none bg-transparent p-5 text-[13.5px] leading-7 font-mono text-ios-label placeholder:text-ios-tertiary focus:outline-none overflow-y-auto"
                  />
                </div>
              )}

              {/* Live Preview Pane */}
              {viewMode !== 'edit' && (
                <div
                  ref={previewRef}
                  onScroll={handlePreviewScroll}
                  className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6 bg-ios-bg/25"
                >
                  {content.trim() ? (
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
              )}
            </>
          )}
        </div>

        {/* Bottom Status Bar */}
        {activeRelPath && (
          <div className="px-4 py-1.5 border-t border-ios-border bg-ios-bg/40 flex items-center justify-between text-[11px] text-ios-tertiary shrink-0">
            <div className="flex items-center gap-3">
              <span>{stats.lines} 行</span>
              <span>{stats.chars} 字符</span>
              <span>{stats.words} 词</span>
            </div>
            <div className="flex items-center gap-3">
              <span>提示：Ctrl+V 粘贴截图 / 拖入图片将自动保存到 {imageDirLabel}</span>
              <span>Ctrl+S 保存</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
