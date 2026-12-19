import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import {
  Eraser,
  FolderOpen,
  Loader2,
  Minus,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Terminal as TerminalIcon
} from 'lucide-react'
import type { ProjectConfig, SshTerminalState } from '@shared/types'
import { useAppStore } from '../store/useAppStore'

interface SshTerminalWorkspaceProps {
  project: ProjectConfig
}

const QUICK_COMMANDS = [
  { label: 'ls -la', cmd: 'ls -la\n' },
  { label: 'pwd', cmd: 'pwd\n' },
  { label: 'git status', cmd: 'git status\n' },
  { label: 'pm2 status', cmd: 'pm2 status\n' },
  { label: 'Ctrl+C', cmd: '\x03' }
]

function escapePosixSingleQuotes(str: string): string {
  return `'${str.replace(/'/g, `'\\''`)}'`
}

export const SshTerminalWorkspace: React.FC<SshTerminalWorkspaceProps> = ({ project }) => {
  const { showToast } = useAppStore()

  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  const [state, setState] = useState<SshTerminalState>('disconnected')
  const [errorMsg, setErrorMsg] = useState<string | undefined>(undefined)
  const [fontSize, setFontSize] = useState(13)
  const [connecting, setConnecting] = useState(false)

  const projectIdRef = useRef(project.id)
  projectIdRef.current = project.id

  const handleConnect = useCallback(async () => {
    const pid = project.id
    setConnecting(true)
    setErrorMsg(undefined)
    try {
      fitRef.current?.fit()
      const cols = termRef.current?.cols ?? 100
      const rows = termRef.current?.rows ?? 28
      const res = await window.sftpApi.sshConnect(pid, cols, rows)
      if (projectIdRef.current === pid) {
        setState(res.state)
        setErrorMsg(res.error)
      }
      termRef.current?.focus()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (projectIdRef.current === pid) {
        setState('error')
        setErrorMsg(msg)
      }
      showToast('error', `SSH 终端连接失败: ${msg}`)
    } finally {
      if (projectIdRef.current === pid) {
        setConnecting(false)
      }
    }
  }, [project.id, showToast])

  const handleDisconnect = useCallback(async () => {
    await window.sftpApi.sshDisconnect(project.id)
    setState('disconnected')
    setErrorMsg(undefined)
  }, [project.id])

  const handleReconnect = useCallback(async () => {
    await window.sftpApi.sshDisconnect(project.id)
    await window.sftpApi.sshClearHistory(project.id)
    termRef.current?.clear()
    await handleConnect()
  }, [project.id, handleConnect])

  const handleClear = useCallback(() => {
    termRef.current?.clear()
    void window.sftpApi.sshClearHistory(project.id)
    termRef.current?.focus()
  }, [project.id])

  const sendCommand = useCallback(
    (cmd: string) => {
      if (state !== 'connected') return
      void window.sftpApi.sshWrite(project.id, cmd)
      termRef.current?.focus()
    },
    [project.id, state]
  )

  const handleCdProjectDir = useCallback(() => {
    const target = project.remotePath?.trim() || '/'
    sendCommand(`cd ${escapePosixSingleQuotes(target)}\n`)
  }, [project.remotePath, sendCommand])

  // Initialize xterm instance whenever active project changes
  useEffect(() => {
    const container = hostRef.current
    if (!container) return

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: '"Cascadia Code", "JetBrains Mono", "SF Mono", Consolas, monospace',
      fontSize,
      lineHeight: 1.35,
      scrollback: 5000,
      theme: {
        background: '#1e1f1c',
        foreground: '#f8f8f2',
        cursor: '#f8f8f0',
        cursorAccent: '#1e1f1c',
        selectionBackground: '#49483e',
        black: '#272822',
        red: '#f92672',
        green: '#a6e22e',
        yellow: '#e6db74',
        blue: '#66d9ef',
        magenta: '#ae81ff',
        cyan: '#66d9ef',
        white: '#f8f8f2',
        brightBlack: '#75715e',
        brightRed: '#ff4d8d',
        brightGreen: '#b6f23e',
        brightYellow: '#fff385',
        brightBlue: '#80e5ff',
        brightMagenta: '#c29eff',
        brightCyan: '#80e5ff',
        brightWhite: '#ffffff'
      }
    })

    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(container)
    fitAddon.fit()

    termRef.current = term
    fitRef.current = fitAddon

    // Support Ctrl+Shift+C/V (Windows/Linux) and Cmd+C/V (macOS) smoothly
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true
      const isCopyShortcut =
        (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyC') ||
        (ev.metaKey && !ev.ctrlKey && ev.code === 'KeyC')
      if (isCopyShortcut) {
        const sel = term.getSelection()
        if (sel) {
          void navigator.clipboard.writeText(sel)
          return false
        }
        return !ev.metaKey
      }
      const isPasteShortcut =
        (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyV') ||
        (ev.metaKey && !ev.ctrlKey && ev.code === 'KeyV')
      if (isPasteShortcut) {
        void navigator.clipboard.readText().then((txt) => {
          if (txt) void window.sftpApi.sshWrite(project.id, txt)
        })
        return false
      }
      return true
    })

    const inputDisposable = term.onData((data) => {
      void window.sftpApi.sshWrite(project.id, data)
    })

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      void window.sftpApi.sshResize(project.id, cols, rows)
    })

    const observer = new ResizeObserver(() => {
      try {
        fitAddon.fit()
      } catch {
        // ignore layout race
      }
    })
    observer.observe(container)

    const unsubData = window.sftpApi.onSshData(({ projectId, data }) => {
      if (projectId === project.id) {
        term.write(data)
      }
    })

    const unsubState = window.sftpApi.onSshState(({ projectId, state: nextState, error }) => {
      if (projectId === project.id) {
        setState(nextState)
        setErrorMsg(error)
      }
    })

    // Sync current backend status & replay history if already connected, else auto-connect
    let cancelled = false
    void window.sftpApi.sshStatus(project.id).then((st) => {
      if (cancelled) return
      setState(st.state)
      setErrorMsg(st.error)
      if (st.history) {
        term.write(st.history)
      }
      if (st.state === 'connected') {
        fitAddon.fit()
        void window.sftpApi.sshResize(project.id, term.cols, term.rows)
        term.focus()
      } else if (st.state === 'disconnected') {
        void handleConnect()
      }
    })

    return () => {
      cancelled = true
      observer.disconnect()
      inputDisposable.dispose()
      resizeDisposable.dispose()
      unsubData()
      unsubState()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  // Apply font size changes live
  useEffect(() => {
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit) return
    term.options.fontSize = fontSize
    fit.fit()
  }, [fontSize])

  const statusBadge = (() => {
    switch (state) {
      case 'connected':
        return {
          dot: 'bg-ios-green',
          text: 'SSH 已连接',
          cls: 'bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158]'
        }
      case 'connecting':
        return {
          dot: 'bg-ios-blue animate-pulse',
          text: '连接中...',
          cls: 'bg-ios-blue/14 text-ios-blue'
        }
      case 'error':
        return {
          dot: 'bg-ios-red',
          text: '连接失败',
          cls: 'bg-ios-red/14 text-ios-red'
        }
      default:
        return {
          dot: 'bg-ios-tertiary',
          text: '未连接',
          cls: 'bg-ios-fill text-ios-secondary'
        }
    }
  })()

  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-2xl bg-ios-card border border-ios-border shadow-ios-card overflow-hidden">
      {/* Terminal Header Bar */}
      <div className="px-4 py-2.5 border-b border-ios-border flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#1e1f1c] flex items-center justify-center shrink-0">
            <TerminalIcon className="w-3.5 h-3.5 text-[#a6e22e]" />
          </div>
          <span className="text-[13px] font-semibold text-ios-label shrink-0">SSH 远程终端</span>
          <span className="text-[11px] font-mono text-ios-secondary bg-ios-fill px-2.5 py-0.5 rounded-full truncate">
            {project.sftp.username}@{project.sftp.host}:{project.sftp.port}
          </span>
          <span
            title={errorMsg}
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${statusBadge.cls}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dot}`} />
            {statusBadge.text}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {state === 'connected' && (
            <>
              <button
                type="button"
                onClick={handleCdProjectDir}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-label transition"
                title={`切换到远程项目目录: ${project.remotePath}`}
              >
                <FolderOpen className="w-3 h-3 text-ios-blue" />
                进入项目目录
              </button>

              <div className="h-4 w-px bg-ios-border mx-0.5" />

              {QUICK_COMMANDS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => sendCommand(q.cmd)}
                  className="px-2 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-mono text-ios-secondary hover:text-ios-label transition hidden xl:inline-flex"
                  title={`发送命令: ${q.label}`}
                >
                  {q.label}
                </button>
              ))}
            </>
          )}

          {/* Font Size Controls */}
          <div className="inline-flex items-center rounded-full bg-ios-fill p-0.5">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(11, s - 1))}
              className="p-1 rounded-full hover:bg-ios-card text-ios-secondary hover:text-ios-label transition"
              title="缩小字体"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="px-1.5 text-[10px] font-mono text-ios-secondary select-none">
              {fontSize}
            </span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(20, s + 1))}
              className="p-1 rounded-full hover:bg-ios-card text-ios-secondary hover:text-ios-label transition"
              title="放大字体"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-secondary hover:text-ios-label transition"
            title="清空终端显示"
          >
            <Eraser className="w-3 h-3" />
            清屏
          </button>

          {state === 'connected' ? (
            <>
              <button
                type="button"
                onClick={() => void handleReconnect()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-[11px] font-medium text-ios-label transition"
                title="重新建立 SSH 会话"
              >
                <RefreshCw className="w-3 h-3" />
                重连
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-red/12 hover:bg-ios-red/20 text-ios-red text-[11px] font-medium transition"
              >
                <PlugZap className="w-3 h-3" />
                断开
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={connecting || state === 'connecting'}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ios-blue hover:brightness-110 text-white text-[11px] font-medium shadow-sm disabled:opacity-45 transition"
            >
              {connecting || state === 'connecting' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Plug className="w-3 h-3" />
              )}
              连接 SSH
            </button>
          )}
        </div>
      </div>

      {/* Error Banner if connection failed */}
      {errorMsg && state === 'error' && (
        <div className="px-4 py-2 bg-ios-red/12 border-b border-ios-red/25 text-xs text-ios-red flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">SSH 连接错误：{errorMsg}</span>
          <button
            type="button"
            onClick={() => void handleConnect()}
            className="px-3 py-0.5 rounded-full bg-ios-red text-white text-[11px] font-medium shrink-0"
          >
            重试连接
          </button>
        </div>
      )}

      {/* Xterm Canvas Container */}
      <div
        className="flex-1 min-h-0 bg-[#1e1f1c] p-2.5 relative overflow-hidden"
        onContextMenu={(e) => {
          e.preventDefault()
          const sel = termRef.current?.getSelection()
          if (sel) {
            void navigator.clipboard.writeText(sel)
            termRef.current?.clearSelection()
            showToast('info', '已复制选中文本')
          } else if (state === 'connected') {
            void navigator.clipboard.readText().then((txt) => {
              if (txt) void window.sftpApi.sshWrite(project.id, txt)
            })
          }
        }}
      >
        <div ref={hostRef} className="w-full h-full" />
      </div>

      {/* Footer Tips */}
      <div className="px-4 py-1.5 border-t border-ios-border bg-ios-bg/60 flex items-center justify-between text-[11px] text-ios-tertiary shrink-0 select-none">
        <span>提示：切换其他视图时 SSH 会话会在后台保持连接</span>
        <span>右键复制/粘贴 · Ctrl+Shift+C / ⌘C 复制 · Ctrl+Shift+V / ⌘V 粘贴</span>
      </div>
    </div>
  )
}
