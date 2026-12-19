import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Filter,
  Info,
  ListChecks,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
  Terminal,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type { ProjectConfig, SyncLogLevel } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatBytes, formatTime } from '../utils/format'

interface ActivityDrawerProps {
  project: ProjectConfig | null
}

type DrawerTab = 'logs' | 'queue' | 'ignore'

export const ActivityDrawer: React.FC<ActivityDrawerProps> = ({ project }) => {
  const {
    logsByProject,
    queueByProject,
    clearLogs,
    retryFailed,
    clearFailed,
    openEditProjectModal
  } = useAppStore()

  const [tab, setTab] = useState<DrawerTab>('logs')
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [logLevelFilter, setLogLevelFilter] = useState<'all' | SyncLogLevel>('all')
  const [logSearch, setLogSearch] = useState('')
  const logEndRef = useRef<HTMLDivElement | null>(null)

  const logs = project ? (logsByProject[project.id] ?? []) : []
  const queue = project ? (queueByProject[project.id] ?? []) : []
  const failedCount = queue.filter((t) => t.status === 'failed').length

  const logCounts = useMemo(() => {
    let error = 0
    let warn = 0
    let success = 0
    let info = 0
    for (const l of logs) {
      if (l.level === 'error') error++
      else if (l.level === 'warn') warn++
      else if (l.level === 'success') success++
      else info++
    }
    return { all: logs.length, error, warn, success, info }
  }, [logs])

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase()
    return logs.filter((entry) => {
      if (logLevelFilter !== 'all' && entry.level !== logLevelFilter) return false
      if (!q) return true
      return (
        (entry.relPath ?? '').toLowerCase().includes(q) ||
        entry.message.toLowerCase().includes(q) ||
        (entry.error ?? '').toLowerCase().includes(q)
      )
    })
  }, [logs, logLevelFilter, logSearch])

  useEffect(() => {
    if (!collapsed && tab === 'logs' && logLevelFilter === 'all' && !logSearch.trim()) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [logs.length, collapsed, tab, logLevelFilter, logSearch])

  return (
    <section
      className={`shrink-0 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card flex flex-col overflow-hidden transition-all duration-200 ${
        collapsed ? 'h-11' : expanded ? 'h-[62vh]' : 'h-52'
      }`}
    >
      {/* iOS Segmented Control Header */}
      <div className="h-11 px-3 border-b border-ios-border flex items-center justify-between select-none shrink-0">
        <div className="inline-flex items-center p-0.5 rounded-xl bg-ios-fill gap-0.5">
          <button
            onClick={() => {
              setTab('logs')
              setCollapsed(false)
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-xs font-medium transition ${
              tab === 'logs' && !collapsed
                ? 'bg-ios-card text-ios-label shadow-ios-pill'
                : 'text-ios-secondary hover:text-ios-label'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            同步日志
            <span className="text-[11px] text-ios-tertiary">{logs.length}</span>
          </button>

          <button
            onClick={() => {
              setTab('queue')
              setCollapsed(false)
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-xs font-medium transition ${
              tab === 'queue' && !collapsed
                ? 'bg-ios-card text-ios-label shadow-ios-pill'
                : 'text-ios-secondary hover:text-ios-label'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            传输队列
            <span className="text-[11px] text-ios-tertiary">{queue.length}</span>
            {failedCount > 0 && (
              <span className="px-1.5 rounded-full bg-ios-red text-white text-[10px]">
                {failedCount}
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setTab('ignore')
              setCollapsed(false)
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-xs font-medium transition ${
              tab === 'ignore' && !collapsed
                ? 'bg-ios-card text-ios-label shadow-ios-pill'
                : 'text-ios-secondary hover:text-ios-label'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            忽略规则
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {project && tab === 'logs' && !collapsed && (
            <button
              onClick={() => void clearLogs(project.id)}
              className="text-xs text-ios-secondary hover:text-ios-label inline-flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-ios-fill transition"
            >
              <Trash2 className="w-3 h-3" />
              清空
            </button>
          )}
          {project && tab === 'queue' && !collapsed && failedCount > 0 && (
            <>
              <button
                onClick={() => void retryFailed(project.id)}
                className="text-xs text-ios-blue inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 font-medium transition"
              >
                <RotateCcw className="w-3 h-3" />
                全部重试
              </button>
              <button
                onClick={() => void clearFailed(project.id)}
                className="text-xs text-ios-secondary hover:text-ios-label px-2.5 py-1 rounded-full hover:bg-ios-fill transition"
              >
                清除失败项
              </button>
            </>
          )}
          {!collapsed && (
            <button
              onClick={() => setExpanded((v) => !v)}
              className={`text-xs inline-flex items-center gap-1 px-2.5 py-1 rounded-full transition ${
                expanded
                  ? 'bg-ios-blue/12 text-ios-blue hover:bg-ios-blue/20 font-medium'
                  : 'text-ios-secondary hover:text-ios-label hover:bg-ios-fill'
              }`}
              title={expanded ? '还原底部面板高度' : '放大底部面板以查看更多日志'}
            >
              {expanded ? (
                <>
                  <Minimize2 className="w-3 h-3" />
                  还原
                </>
              ) : (
                <>
                  <Maximize2 className="w-3 h-3" />
                  放大
                </>
              )}
            </button>
          )}
          <button
            onClick={() => {
              setCollapsed((v) => {
                const next = !v
                if (next) setExpanded(false)
                return next
              })
            }}
            className="w-7 h-7 rounded-full hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
            title={collapsed ? '展开底部面板' : '收起底部面板'}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Log Filter & Search Sub-Bar */}
      {!collapsed && project && tab === 'logs' && (
        <div className="px-3.5 py-1.5 border-b border-ios-border bg-ios-bg/45 flex items-center justify-between gap-2 flex-wrap shrink-0 select-none">
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                { id: 'all', label: '全部', count: logCounts.all, activeCls: 'bg-ios-card text-ios-label shadow-ios-pill' },
                { id: 'success', label: '成功', count: logCounts.success, activeCls: 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158] font-medium' },
                { id: 'error', label: '错误', count: logCounts.error, activeCls: 'bg-ios-red/15 text-ios-red font-medium' },
                { id: 'warn', label: '警告', count: logCounts.warn, activeCls: 'bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] font-medium' },
                { id: 'info', label: '信息', count: logCounts.info, activeCls: 'bg-ios-blue/15 text-ios-blue font-medium' }
              ] as const
            ).map((opt) => {
              const active = logLevelFilter === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLogLevelFilter(opt.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] transition ${
                    active ? opt.activeCls : 'text-ios-secondary hover:text-ios-label hover:bg-ios-fill'
                  }`}
                >
                  <span>{opt.label}</span>
                  {opt.count > 0 && (
                    <span
                      className={`text-[10px] font-mono ${
                        opt.id === 'error' && !active
                          ? 'text-ios-red font-semibold'
                          : opt.id === 'warn' && !active
                            ? 'text-[#c96a00] dark:text-[#ff9f0a]'
                            : 'opacity-70'
                      }`}
                    >
                      {opt.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            {(logLevelFilter !== 'all' || logSearch.trim()) && (
              <span className="text-[11px] text-ios-tertiary">
                匹配 {filteredLogs.length} / {logs.length} 条
              </span>
            )}
            <div className="relative w-52">
              <Search className="w-3 h-3 text-ios-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="搜索路径、消息或错误..."
                className="w-full pl-7 pr-6 py-0.5 text-[11px] rounded-full bg-ios-card border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40"
              />
              {logSearch && (
                <button
                  type="button"
                  onClick={() => setLogSearch('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-ios-fill text-ios-tertiary hover:text-ios-label"
                  title="清空搜索"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Content */}
      {!collapsed && (
        <div className="flex-1 overflow-y-auto px-3.5 py-2.5 font-mono text-xs">
          {!project ? (
            <div className="text-ios-tertiary py-6 text-center font-sans">请选择或新建一个项目</div>
          ) : tab === 'logs' ? (
            logs.length === 0 ? (
              <div className="text-ios-tertiary py-6 text-center font-sans">
                暂无同步记录。连接并开启监听后，AI 或编辑器修改本地文件将自动同步并记录在此。
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="text-ios-tertiary py-6 text-center font-sans space-y-2">
                <div>当前筛选条件下暂无匹配的日志记录</div>
                <button
                  type="button"
                  onClick={() => {
                    setLogLevelFilter('all')
                    setLogSearch('')
                  }}
                  className="px-3 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs"
                >
                  重置筛选
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredLogs.map((entry) => {
                  const icon =
                    entry.level === 'error' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-ios-red shrink-0" />
                    ) : entry.level === 'success' ? (
                      entry.direction === 'download' ? (
                        <Download className="w-3.5 h-3.5 text-ios-blue shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-ios-green shrink-0" />
                      )
                    ) : entry.level === 'warn' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-ios-orange shrink-0" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-ios-tertiary shrink-0" />
                    )

                  const textColor =
                    entry.level === 'error'
                      ? 'text-ios-red'
                      : entry.level === 'warn'
                        ? 'text-[#c96a00] dark:text-[#ff9f0a]'
                        : entry.level === 'success'
                          ? 'text-ios-label'
                          : 'text-ios-secondary'

                  return (
                    <div
                      key={entry.id}
                      className="flex items-start gap-2.5 py-1 hover:bg-ios-fill px-2 rounded-lg transition-colors"
                    >
                      <span className="text-ios-tertiary shrink-0">{formatTime(entry.timestamp)}</span>
                      <span className="mt-0.5">{icon}</span>
                      {entry.relPath && (
                        <span className="text-ios-blue shrink-0 max-w-[280px] truncate font-medium">
                          {entry.relPath}
                        </span>
                      )}
                      <span className={`flex-1 break-all ${textColor}`}>
                        {entry.message}
                        {entry.error ? ` — ${entry.error}` : ''}
                      </span>
                      {entry.size !== undefined && (
                        <span className="text-ios-tertiary shrink-0">{formatBytes(entry.size)}</span>
                      )}
                      {entry.durationMs !== undefined && (
                        <span className="text-[#1e8e3e] dark:text-[#30d158] shrink-0">
                          {entry.durationMs}ms
                        </span>
                      )}
                    </div>
                  )
                })}
                <div ref={logEndRef} />
              </div>
            )
          ) : tab === 'queue' ? (
            queue.length === 0 ? (
              <div className="text-ios-tertiary py-6 text-center font-sans">当前传输队列空闲</div>
            ) : (
              <div className="space-y-1.5">
                {queue.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-ios-bg border border-ios-border"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Upload className="w-3.5 h-3.5 text-ios-blue shrink-0" />
                      <span className="text-ios-label truncate">{task.relPath}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium font-sans ${
                          task.status === 'running'
                            ? 'bg-ios-blue/15 text-ios-blue'
                            : task.status === 'failed'
                              ? 'bg-ios-red/15 text-ios-red'
                              : 'bg-ios-fill text-ios-secondary'
                        }`}
                      >
                        {task.status === 'running'
                          ? '上传中'
                          : task.status === 'failed'
                            ? `失败 (${task.attempts}次)`
                            : '排队中'}
                      </span>
                      {task.error && (
                        <span className="text-ios-red truncate max-w-[320px]">{task.error}</span>
                      )}
                    </div>
                    {task.status === 'failed' && (
                      <button
                        onClick={() => void retryFailed(project.id, task.id)}
                        className="px-3 py-0.5 rounded-full bg-ios-blue text-white shrink-0 font-sans text-[11px] font-medium"
                      >
                        重试
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="font-sans space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-ios-secondary">
                  自动读取 <code className="text-ios-blue font-mono">.gitignore</code>：
                  <span
                    className={
                      project.sync.useGitignore
                        ? 'text-[#1e8e3e] dark:text-[#30d158] font-medium'
                        : 'text-ios-tertiary'
                    }
                  >
                    {project.sync.useGitignore ? ' 已开启' : ' 已关闭'}
                  </span>
                  <span className="text-ios-tertiary ml-3">
                    （始终自动跳过 .git/ 及编辑器临时文件 *.tmp / *.swp）
                  </span>
                </div>
                <button
                  onClick={() => openEditProjectModal(project)}
                  className="text-xs px-3 py-1 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium transition"
                >
                  编辑规则
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {project.sync.ignorePatterns.map((pat) => (
                  <span
                    key={pat}
                    className="px-2.5 py-0.5 rounded-full bg-ios-bg border border-ios-border text-ios-secondary font-mono text-[11px]"
                  >
                    {pat}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
