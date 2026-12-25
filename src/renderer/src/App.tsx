import React, { useEffect } from 'react'
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  FolderPlus,
  Info,
  Radar,
  ShieldCheck
} from 'lucide-react'
import appIcon from './assets/app-icon.png'
import { ActivityDrawer } from './components/ActivityDrawer'
import { DiffPreviewModal } from './components/DiffPreviewModal'
import { DualFilePane } from './components/DualFilePane'
import { EditorWorkspace } from './components/EditorWorkspace'
import { FullSyncModal } from './components/FullSyncModal'
import { GitWorkspace } from './components/GitWorkspace'
import { ProjectModal } from './components/ProjectModal'
import { ProjectSidebar } from './components/ProjectSidebar'
import { ProjectTransferModal } from './components/ProjectTransferModal'
import { SshTerminalWorkspace } from './components/SshTerminalWorkspace'
import { SvnWorkspace } from './components/SvnWorkspace'
import { TopBar } from './components/TopBar'
import { isRemoteSyncProtocol } from '@shared/types'
import { UpdateModal } from './components/UpdateModal'
import { useAppStore } from './store/useAppStore'

export default function App(): React.ReactElement {
  const {
    projects,
    selectedProjectId,
    statuses,
    settings,
    activeView,
    setActiveView,
    toast,
    init,
    openNewProjectModal,
    openImportModal
  } = useAppStore()

  useEffect(() => {
    let cleanup: (() => void) | undefined
    void init().then((fn) => {
      cleanup = fn
    })
    return () => {
      cleanup?.()
    }
  }, [init])

  useEffect(() => {
    const root = document.documentElement
    if (settings.theme === 'dark') {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
  }, [settings.theme])

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null
  const activeStatus = activeProject ? statuses[activeProject.id] : undefined
  const activeProtocol = activeProject?.sftp.protocol ?? 'sftp'
  const isGitOnly = activeProtocol === 'git'
  const isSftp = activeProtocol === 'sftp'
  useEffect(() => {
    if (!isSftp && activeView === 'terminal') {
      setActiveView(isGitOnly ? 'git' : 'files')
    } else if (isGitOnly && activeView === 'files') {
      setActiveView('git')
    }
  }, [isSftp, isGitOnly, activeView, setActiveView])

  return (
    <div className="h-screen w-screen flex flex-col bg-ios-bg text-ios-label overflow-hidden border border-ios-border/60">
      <TopBar project={activeProject} status={activeStatus} />

      <div className="flex-1 min-h-0 flex">
        <ProjectSidebar />

        <main className="flex-1 min-w-0 flex flex-col min-h-0 p-3 gap-3">
          {activeProject ? (
            activeView === 'svn' ? (
              <SvnWorkspace project={activeProject} status={activeStatus} />
            ) : activeView === 'git' || (isGitOnly && activeView !== 'editor') ? (
              <GitWorkspace project={activeProject} status={activeStatus} />
            ) : activeView === 'editor' ? (
              <EditorWorkspace project={activeProject} status={activeStatus} />
            ) : activeView === 'terminal' && isSftp ? (
              <SshTerminalWorkspace project={activeProject} />
            ) : (
              <DualFilePane project={activeProject} status={activeStatus} />
            )
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 rounded-2xl bg-ios-card border border-ios-border shadow-ios-card">
              <div className="max-w-md text-center space-y-6">
                <img
                  src={appIcon}
                  alt="SFTP Auto-Sync"
                  className="w-16 h-16 rounded-[18px] shadow-lg shadow-[#007aff]/25 mx-auto select-none"
                  draggable={false}
                />
                <div className="space-y-2">
                  <h1 className="text-xl font-semibold tracking-tight text-ios-label">
                    欢迎使用 SFTP Auto-Sync
                  </h1>
                  <p className="text-[13px] text-ios-secondary leading-relaxed">
                    支持 SFTP、FTP、SMB 挂载盘同步以及纯 Git 本地仓库管理。本地文件修改后，可按需开启自动监听上传。
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 text-left text-xs">
                  <div className="p-3.5 rounded-2xl bg-ios-bg border border-ios-border space-y-1.5">
                    <div className="w-7 h-7 rounded-xl bg-ios-green/15 flex items-center justify-center">
                      <Radar className="w-4 h-4 text-ios-green" />
                    </div>
                    <div className="font-semibold text-ios-label">外部修改无感上传</div>
                    <div className="text-[11px] text-ios-secondary leading-relaxed">
                      适配原子保存、防抖合并、自动建目录与并发队列
                    </div>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-ios-bg border border-ios-border space-y-1.5">
                    <div className="w-7 h-7 rounded-xl bg-ios-blue/15 flex items-center justify-center">
                      <ShieldCheck className="w-4 h-4 text-ios-blue" />
                    </div>
                    <div className="font-semibold text-ios-label">安全模式与 Diff 对比</div>
                    <div className="text-[11px] text-ios-secondary leading-relaxed">
                      默认不误删远程文件，支持 .gitignore 与代码差异对比
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-2.5 flex-wrap">
                  <button
                    onClick={openNewProjectModal}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-sm font-medium shadow-md shadow-[#007aff]/25 transition active:scale-[0.98]"
                  >
                    <FolderPlus className="w-4 h-4" />
                    新建同步项目
                  </button>
                  <button
                    onClick={openImportModal}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-sm font-medium transition active:scale-[0.98]"
                  >
                    <ArrowDownToLine className="w-4 h-4 text-ios-green" />
                    导入项目配置
                  </button>
                </div>
              </div>
            </div>
          )}

          {(!activeProject || isRemoteSyncProtocol(activeProject.sftp.protocol)) && (
            <ActivityDrawer project={activeProject} />
          )}
        </main>
      </div>

      <ProjectModal />
      <ProjectTransferModal />
      <DiffPreviewModal />
      <FullSyncModal />
      <UpdateModal />

      {/* High-contrast floating Toast (clear in both Light & Dark themes) */}
      {toast && (
        <div
          className={`fixed bottom-12 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full shadow-ios-float border text-xs font-medium inline-flex items-center gap-2 max-w-[80vw] transition-all ${
            toast.type === 'error'
              ? 'bg-[#dc2626] text-white border-[#b91c1c]'
              : toast.type === 'success'
                ? 'bg-[#1c1c1e] dark:bg-[#2c2c2e] text-white border-black/15 dark:border-white/15'
                : 'bg-[#1c1c1e] dark:bg-[#2c2c2e] text-white border-black/15 dark:border-white/15'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-3.5 h-3.5 text-white shrink-0" />
          ) : toast.type === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#30d158] shrink-0" />
          ) : (
            <Info className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
          )}
          <span className="truncate">{toast.text}</span>
        </div>
      )}
    </div>
  )
}
