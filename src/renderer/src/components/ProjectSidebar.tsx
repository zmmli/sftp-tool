import React from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  FolderGit2,
  HardDrive,
  Pencil,
  Plus,
  Server,
  Trash2,
  Zap
} from 'lucide-react'
import { isRemoteSyncProtocol, protocolLabel } from '@shared/types'
import { useAppStore } from '../store/useAppStore'

export const ProjectSidebar: React.FC = () => {
  const {
    projects,
    selectedProjectId,
    statuses,
    selectProject,
    openNewProjectModal,
    openEditProjectModal,
    openExportModal,
    openImportModal,
    deleteProject
  } = useAppStore()

  const handleDelete = (e: React.MouseEvent, id: string, name: string) => {
    e.stopPropagation()
    if (window.confirm(`确定要删除项目「${name}」吗？（仅移除同步配置，不会删除本地或远程文件）`)) {
      void deleteProject(id)
    }
  }

  return (
    <aside className="w-60 shrink-0 ios-sidebar-glass border-r border-ios-border flex flex-col select-none">
      <div className="px-4 py-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ios-tertiary">
          项目 ({projects.length})
        </span>
        <button
          onClick={openNewProjectModal}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-ios-blue hover:brightness-110 text-white shadow-sm transition active:scale-95"
        >
          <Plus className="w-3.5 h-3.5" />
          新建
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
        {projects.length === 0 ? (
          <div className="text-center py-10 px-3">
            <div className="w-11 h-11 rounded-2xl bg-ios-fill flex items-center justify-center mx-auto mb-2.5">
              <FolderGit2 className="w-5 h-5 text-ios-tertiary" />
            </div>
            <p className="text-xs text-ios-secondary mb-3">暂无同步项目</p>
            <button
              onClick={openNewProjectModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-ios-blue hover:brightness-110 text-white shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              新建项目
            </button>
          </div>
        ) : (
          projects.map((proj) => {
            const selected = proj.id === selectedProjectId
            const st = statuses[proj.id]
            const conn = st?.connectionState ?? 'disconnected'
            const watching = st?.watching ?? false
            const activeJobs = (st?.activeCount ?? 0) + (st?.pendingCount ?? 0)

            const proto = proj.sftp.protocol ?? 'sftp'
            const isGitOnly = !isRemoteSyncProtocol(proto)
            const isSmb = proto === 'smb'
            const dotClass = isGitOnly
              ? 'bg-ios-blue/70'
              : conn === 'error' || (st?.failedCount ?? 0) > 0
                ? 'bg-ios-red'
                : watching && conn === 'connected'
                  ? st?.paused || st?.burstPaused
                    ? 'bg-ios-orange'
                    : 'bg-ios-green'
                  : conn === 'connected'
                    ? 'bg-ios-blue'
                    : 'bg-ios-tertiary/60'

            return (
              <div
                key={proj.id}
                onClick={() => void selectProject(proj.id)}
                className={`group rounded-xl px-3 py-2.5 cursor-pointer transition-all ${
                  selected
                    ? 'bg-ios-blue text-white shadow-sm shadow-[#007aff]/20'
                    : 'hover:bg-ios-fill text-ios-label'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        selected ? 'ring-2 ring-white/50' : ''
                      } ${dotClass}`}
                    />
                    <span className="text-[13px] font-medium truncate">{proj.name}</span>
                    {!isGitOnly && proj.sync.autoConnectOnStartup && (
                      <span
                        title="已开启启动时自动连接"
                        className={`shrink-0 ${selected ? 'text-white/85' : 'text-ios-blue'}`}
                      >
                        <Zap className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        openEditProjectModal(proj)
                      }}
                      className={`p-1 rounded-lg transition ${
                        selected
                          ? 'hover:bg-white/20 text-white/90'
                          : 'hover:bg-ios-fill-strong text-ios-secondary'
                      }`}
                      title="编辑项目"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      onClick={(e) => handleDelete(e, proj.id, proj.name)}
                      className={`p-1 rounded-lg transition ${
                        selected
                          ? 'hover:bg-white/20 text-white/90'
                          : 'hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red'
                      }`}
                      title="删除项目"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div
                  className={`mt-1 flex items-center justify-between text-[11px] ${
                    selected ? 'text-white/80' : 'text-ios-secondary'
                  }`}
                >
                  <span className="inline-flex items-center gap-1 truncate">
                    {isGitOnly ? (
                      <FolderGit2 className="w-3 h-3 shrink-0 opacity-75" />
                    ) : isSmb ? (
                      <HardDrive className="w-3 h-3 shrink-0 opacity-75" />
                    ) : (
                      <Server className="w-3 h-3 shrink-0 opacity-75" />
                    )}
                    <span className="truncate font-mono">
                      {isGitOnly
                        ? `纯 Git · ${proj.localPath.split(/[\\/]/).filter(Boolean).pop() || proj.localPath}`
                        : isSmb
                          ? `SMB · ${proj.remotePath}`
                          : `${protocolLabel(proj.sftp)} · ${proj.sftp.host}`}
                    </span>
                  </span>
                  {activeJobs > 0 ? (
                    <span
                      className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-medium ${
                        selected ? 'bg-white/20 text-white' : 'bg-ios-blue/15 text-ios-blue'
                      }`}
                    >
                      ↑{activeJobs}
                    </span>
                  ) : watching ? (
                    <span
                      className={`font-medium ${
                        selected ? 'text-white/90' : 'text-[#1e8e3e] dark:text-[#30d158]'
                      }`}
                    >
                      {st?.paused ? '暂停' : '监听中'}
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Bottom Import / Export Action Bar */}
      <div className="px-2.5 py-2.5 border-t border-ios-border flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={openImportModal}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium transition active:scale-[0.98]"
          title="从配置文件导入项目与偏好设置"
        >
          <ArrowDownToLine className="w-3.5 h-3.5 text-ios-green" />
          导入
        </button>
        <button
          type="button"
          onClick={openExportModal}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium transition active:scale-[0.98]"
          title="导出项目配置（支持脱敏导出与口令加密含密码备份）"
        >
          <ArrowUpFromLine className="w-3.5 h-3.5 text-ios-blue" />
          导出
        </button>
      </div>
    </aside>
  )
}
