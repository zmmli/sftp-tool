import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Code2,
  FolderOpen,
  GitBranch,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Pause,
  Play,
  Plug,
  PlugZap,
  Radar,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  UploadCloud,
  X
} from 'lucide-react'
import {
  isRemoteSyncProtocol,
  protocolLabel,
  type ProjectConfig,
  type ProjectRuntimeStatus
} from '@shared/types'
import appIcon from '../assets/app-icon.png'
import { useAppStore } from '../store/useAppStore'
import { IosSwitch } from './IosSwitch'

interface TopBarProps {
  project: ProjectConfig | null
  status: ProjectRuntimeStatus | undefined
}

export const TopBar: React.FC<TopBarProps> = ({ project, status }) => {
  const {
    settings,
    activeView,
    gitStatusByProject,
    svnStatusByProject,
    gitShieldBannerByProject,
    updateState,
    setActiveView,
    setGitShieldBanner,
    openUpdateModal,
    checkForUpdates,
    updateSettings,
    connectProject,
    disconnectProject,
    toggleWatch,
    setPaused,
    resolveBurst,
    openEditProjectModal,
    openFullSyncModal
  } = useAppStore()

  const gitStatus = project ? gitStatusByProject[project.id] : undefined
  const svnStatus = project ? svnStatusByProject[project.id] : undefined
  const gitShieldMsg = project ? gitShieldBannerByProject[project.id] : null

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [busyAction, setBusyAction] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const isMac = window.sftpApi.platform === 'darwin'

  useEffect(() => {
    void window.sftpApi.windowIsMaximized().then(setMaximized)
    void window.sftpApi.windowIsFullscreen().then(setFullscreen)
    const unsubMax = window.sftpApi.onWindowMaximized(setMaximized)
    const unsubFs = window.sftpApi.onWindowFullscreen(setFullscreen)
    return () => {
      unsubMax()
      unsubFs()
    }
  }, [])

  const connState = status?.connectionState ?? 'disconnected'
  const isConnected = connState === 'connected'
  const isConnecting = connState === 'connecting' || connState === 'reconnecting'
  const watching = status?.watching ?? false
  const paused = status?.paused ?? false
  const projectProtocol = project?.sftp.protocol ?? 'sftp'
  const isGitOnly = !isRemoteSyncProtocol(projectProtocol)
  const isSmb = projectProtocol === 'smb'
  const isSftp = projectProtocol === 'sftp'

  const connBadge = (() => {
    switch (connState) {
      case 'connected':
        return {
          dot: 'bg-ios-green',
          text: '已连接',
          cls: 'text-[#1e8e3e] dark:text-[#30d158] bg-ios-green/12'
        }
      case 'connecting':
        return {
          dot: 'bg-ios-blue animate-pulse',
          text: '连接中',
          cls: 'text-ios-blue bg-ios-blue/12'
        }
      case 'reconnecting':
        return {
          dot: 'bg-ios-orange animate-pulse',
          text: '重连中',
          cls: 'text-[#c96a00] dark:text-[#ff9f0a] bg-ios-orange/15'
        }
      case 'error':
        return {
          dot: 'bg-ios-red',
          text: '异常',
          cls: 'text-ios-red bg-ios-red/12'
        }
      default:
        return {
          dot: 'bg-ios-tertiary',
          text: '未连接',
          cls: 'text-ios-secondary bg-ios-fill'
        }
    }
  })()

  const handleToggleConnection = async () => {
    if (!project || busyAction) return
    setBusyAction(true)
    try {
      if (isConnected || isConnecting) {
        await disconnectProject(project.id)
      } else {
        await connectProject(project.id)
      }
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <div className="shrink-0 z-30">
      <header
        onDoubleClick={() => void window.sftpApi.windowToggleMaximize()}
        className={`h-[52px] ios-glass border-b border-ios-border pr-3 flex items-center justify-between gap-2 select-none app-drag ${
          isMac && !fullscreen ? 'pl-[82px]' : 'pl-3'
        }`}
      >
        {/* Left: App Brand + Active Project Pill */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {/* iOS Squircle Brand Icon */}
          <div className="flex items-center gap-2 shrink-0">
            <img
              src={appIcon}
              alt="SFTP Auto-Sync"
              className="w-7 h-7 rounded-[7px] shadow-sm select-none"
              draggable={false}
            />
            <span className="hidden xl:inline font-semibold text-[13px] tracking-tight text-ios-label">
              SFTP Auto-Sync
            </span>
          </div>

          {project && (
            <>
              <div className="h-4 w-px bg-ios-border shrink-0" />
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-semibold text-ios-label truncate max-w-[120px]">
                  {project.name}
                </span>
                <span
                  title={
                    isGitOnly
                      ? project.localPath
                      : isSmb
                        ? project.remotePath
                        : `${project.sftp.username}@${project.sftp.host}`
                  }
                  className="hidden 2xl:inline text-[11px] font-mono text-ios-secondary bg-ios-fill px-2.5 py-0.5 rounded-full truncate max-w-[180px]"
                >
                  {isGitOnly
                    ? `纯 Git · ${project.localPath}`
                    : isSmb
                      ? `SMB · ${project.remotePath}`
                      : `${protocolLabel(project.sftp)} · ${project.sftp.username}@${project.sftp.host}`}
                </span>
                {!isGitOnly && (
                  <span
                    title={status?.connectionError}
                    className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${connBadge.cls}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${connBadge.dot}`} />
                    {connBadge.text}
                  </span>
                )}

                {/* iOS Workspace View Segmented Switcher */}
                <div className="inline-flex items-center p-0.5 rounded-full bg-ios-fill app-no-drag shrink-0 ml-1">
                  {!isGitOnly && (
                    <button
                      onClick={() => setActiveView('files')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                        activeView === 'files'
                          ? 'bg-ios-card text-ios-label shadow-ios-pill'
                          : 'text-ios-secondary hover:text-ios-label'
                      }`}
                    >
                      <FolderOpen className="w-3 h-3" />
                      双栏文件
                    </button>
                  )}
                  <button
                    onClick={() => setActiveView('editor')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      activeView === 'editor'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                    title="Sublime 风格代码与 Markdown 实时预览编辑器"
                  >
                    <Code2 className="w-3 h-3 text-ios-blue" />
                    编辑
                  </button>
                  <button
                    onClick={() => setActiveView('git')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      activeView === 'git'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                  >
                    <GitBranch className="w-3 h-3 text-ios-blue" />
                    <span className="max-w-[72px] truncate">
                      {gitStatus?.isRepo ? gitStatus.branch : 'Git'}
                    </span>
                    {gitStatus?.isRepo && gitStatus.totalChanges > 0 && (
                      <span className="px-1.5 py-0 rounded-full bg-ios-blue text-white text-[10px] leading-4">
                        {gitStatus.totalChanges}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => setActiveView('svn')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      activeView === 'svn'
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                    title={
                      svnStatus?.isWorkingCopy
                        ? `SVN: ${svnStatus.url ?? svnStatus.branchLabel}${svnStatus.revision ? ` (r${svnStatus.revision})` : ''}`
                        : 'SVN 版本控制与 Diff 对比'
                    }
                  >
                    <Layers className="w-3 h-3 text-ios-orange" />
                    <span className="max-w-[72px] truncate">
                      {svnStatus?.isWorkingCopy ? svnStatus.branchLabel : 'SVN'}
                    </span>
                    {svnStatus?.isWorkingCopy && svnStatus.totalChanges > 0 && (
                      <span className="px-1.5 py-0 rounded-full bg-ios-orange text-white text-[10px] leading-4">
                        {svnStatus.totalChanges}
                      </span>
                    )}
                  </button>
                  {isSftp && (
                    <button
                      onClick={() => setActiveView('terminal')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                        activeView === 'terminal'
                          ? 'bg-ios-card text-ios-label shadow-ios-pill'
                          : 'text-ios-secondary hover:text-ios-label'
                      }`}
                      title="内置交互式 SSH 远程终端"
                    >
                      <Terminal className="w-3 h-3 text-ios-green" />
                      终端
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Right: iOS Capsule Controls */}
        <div className="flex items-center gap-1.5 shrink-0 app-no-drag">
          {project && (
            <>
              {!isGitOnly && (
                <>
                  <button
                    onClick={handleToggleConnection}
                    disabled={busyAction}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition active:scale-[0.97] ${
                      isConnected
                        ? 'bg-ios-fill hover:bg-ios-fill-strong text-ios-label'
                        : 'bg-ios-blue hover:brightness-110 text-white shadow-sm'
                    }`}
                  >
                    {isConnecting ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : isConnected ? (
                      <PlugZap className="w-3.5 h-3.5 text-ios-green" />
                    ) : (
                      <Plug className="w-3.5 h-3.5" />
                    )}
                    {isConnected ? '断开连接' : isConnecting ? '取消' : '连接'}
                  </button>

                  <div
                    className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-medium whitespace-nowrap transition ${
                      watching
                        ? 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]'
                        : 'bg-ios-fill text-ios-secondary'
                    }`}
                    title="独立监听开关：开启后，本地文件改动将自动同步到目标目录"
                  >
                    <Radar className={`w-3.5 h-3.5 ${watching && !paused ? 'animate-pulse' : ''}`} />
                    <span>监听</span>
                    <IosSwitch
                      size="sm"
                      checked={watching}
                      onChange={(next) => void toggleWatch(project.id, next)}
                    />
                  </div>

                  {watching && (
                    <button
                      onClick={() => void setPaused(project.id, !paused)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium transition active:scale-[0.97] ${
                        paused
                          ? 'bg-ios-orange/18 text-[#c96a00] dark:text-[#ff9f0a]'
                          : 'bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label'
                      }`}
                      title={paused ? '恢复上传队列' : '临时暂停自动上传'}
                    >
                      {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      {paused ? '恢复' : '暂停'}
                    </button>
                  )}

                  <button
                    onClick={() => void openFullSyncModal(project.id)}
                    disabled={!isConnected}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label disabled:opacity-35 disabled:cursor-not-allowed transition active:scale-[0.97]"
                    title="扫描本地与目标目录的所有文件差异并批量上传"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-ios-blue" />
                    差异扫描
                  </button>
                </>
              )}

              <button
                onClick={() => openEditProjectModal(project)}
                className="w-8 h-8 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition active:scale-95"
                title="项目设置"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {/* Auto-Update Pill (visible when new version available / downloading / ready) */}
          {updateState &&
            (updateState.status === 'available' ||
              updateState.status === 'downloading' ||
              updateState.status === 'downloaded') && (
              <button
                onClick={openUpdateModal}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition active:scale-[0.97] ${
                  updateState.status === 'downloaded'
                    ? 'bg-ios-green text-white shadow-sm'
                    : 'bg-ios-blue/14 text-ios-blue hover:bg-ios-blue/22'
                }`}
                title="点击查看新版本并更新"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {updateState.status === 'downloading'
                  ? `更新中 ${Math.round(updateState.progress?.percent ?? 0)}%`
                  : updateState.status === 'downloaded'
                    ? updateState.downloadedFilePath
                      ? '打开新版 DMG'
                      : '重启安装更新'
                    : `新版本 v${updateState.latestVersion}`}
              </button>
            )}

          {/* Theme Switcher (iOS Light / Dark) */}
          <button
            onClick={() =>
              void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            className="w-8 h-8 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition active:scale-95"
            title={settings.theme === 'dark' ? '切换到 iOS 浅色外观' : '切换到 iOS 深色外观'}
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5 text-[#ff9f0a]" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-[#5856d6]" />
            )}
          </button>

          {/* Preferences Popover */}
          <div className="relative">
            <button
              onClick={() => setSettingsOpen((v) => !v)}
              className="w-8 h-8 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition active:scale-95"
              title="应用偏好设置"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
            {settingsOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setSettingsOpen(false)} />
                <div className="absolute right-0 mt-2.5 w-72 rounded-2xl ios-glass border border-ios-border shadow-ios-float p-4 z-40 space-y-3.5">
                  <div className="text-[13px] font-semibold text-ios-label">偏好设置</div>

                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-ios-label">开机自动启动</div>
                        <div className="text-[11px] text-ios-tertiary">
                          登录系统时自动启动（可配合托盘与项目自动连接）
                        </div>
                      </div>
                      <IosSwitch
                        size="sm"
                        checked={Boolean(settings.autoLaunch)}
                        onChange={(v) => void updateSettings({ autoLaunch: v })}
                      />
                    </div>

                    <div className="h-px bg-ios-border" />

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-ios-label">关闭时最小化到托盘</div>
                        <div className="text-[11px] text-ios-tertiary">后台持续监听 AI 代码改动</div>
                      </div>
                      <IosSwitch
                        size="sm"
                        checked={settings.minimizeToTray}
                        onChange={(v) => void updateSettings({ minimizeToTray: v })}
                      />
                    </div>

                    <div className="h-px bg-ios-border" />

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-ios-label">异常系统通知</div>
                        <div className="text-[11px] text-ios-tertiary">上传失败或断线时弹出提醒</div>
                      </div>
                      <IosSwitch
                        size="sm"
                        checked={settings.notifyOnError}
                        onChange={(v) => void updateSettings({ notifyOnError: v })}
                      />
                    </div>

                    <div className="h-px bg-ios-border" />

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-ios-label inline-flex items-center gap-1">
                          <Link2 className="w-3.5 h-3.5 text-ios-blue" />
                          双栏目录联动浏览
                        </div>
                        <div className="text-[11px] text-ios-tertiary">点击一侧目录自动同步另一侧</div>
                      </div>
                      <IosSwitch
                        size="sm"
                        checked={settings.linkPaneNavigation}
                        onChange={(v) => void updateSettings({ linkPaneNavigation: v })}
                      />
                    </div>

                    <div className="h-px bg-ios-border" />

                    <div className="flex items-center justify-between gap-3 pt-0.5">
                      <div>
                        <div className="text-xs font-medium text-ios-label">软件更新</div>
                        <div className="text-[11px] font-mono text-ios-tertiary">
                          当前 v{updateState?.currentVersion ?? '1.0.0'}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setSettingsOpen(false)
                          openUpdateModal()
                          void checkForUpdates(true)
                        }}
                        className="px-3 py-1 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-xs font-medium transition"
                      >
                        检查更新
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {!isMac && (
            <>
              <div className="h-4 w-px bg-ios-border shrink-0 mx-0.5" />

              {/* Right-aligned Window Controls (Windows / Linux only; macOS uses native left traffic lights) */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => void window.sftpApi.windowMinimize()}
                  className="w-7 h-7 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition active:scale-95"
                  title="最小化"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void window.sftpApi.windowToggleMaximize()}
                  className="w-7 h-7 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label flex items-center justify-center transition active:scale-95"
                  title={maximized ? '还原窗口' : '最大化窗口'}
                >
                  {maximized ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  onClick={() => void window.sftpApi.windowClose()}
                  className="w-7 h-7 rounded-lg hover:bg-[#e81123] text-ios-secondary hover:text-white flex items-center justify-center transition active:scale-95"
                  title={settings.minimizeToTray ? '最小化到托盘' : '关闭窗口'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Git auto-pause banner */}
      {project && gitShieldMsg && (
        <div className="mx-3 mt-2.5 px-4 py-2.5 rounded-2xl bg-ios-blue/12 border border-ios-blue/25 flex items-center justify-between gap-4 text-xs shadow-ios-card">
          <div className="flex items-center gap-2.5 text-ios-label">
            <ShieldCheck className="w-4 h-4 text-ios-blue shrink-0" />
            <span>{gitShieldMsg}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isConnected && (
              <button
                onClick={() => {
                  setGitShieldBanner(project.id, null)
                  void openFullSyncModal(project.id)
                }}
                className="px-3.5 py-1 rounded-full bg-ios-blue text-white font-medium hover:brightness-110 transition"
              >
                扫描并同步差异
              </button>
            )}
            <button
              onClick={() => {
                setGitShieldBanner(project.id, null)
                void setPaused(project.id, false)
              }}
              className="px-3.5 py-1 rounded-full bg-ios-card text-ios-label border border-ios-border hover:bg-ios-fill transition font-medium"
            >
              恢复自动监听
            </button>
            <button
              onClick={() => setGitShieldBanner(project.id, null)}
              className="w-6 h-6 rounded-full hover:bg-ios-fill text-ios-secondary flex items-center justify-center"
              title="关闭提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Burst Protection Floating iOS Banner */}
      {project && status?.burstPaused && (
        <div className="mx-3 mt-2.5 px-4 py-2.5 rounded-2xl bg-ios-orange/14 border border-ios-orange/30 flex items-center justify-between gap-4 text-xs shadow-ios-card">
          <div className="flex items-center gap-2.5 text-ios-label">
            <AlertTriangle className="w-4 h-4 text-ios-orange shrink-0" />
            <span>
              <strong>批量变更熔断保护已触发：</strong>
              短时间内检测到大量文件改动（待上传 {status.burstPendingCount} 个），已自动暂停等待确认。
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void resolveBurst(project.id, 'continue')}
              className="px-3.5 py-1 rounded-full bg-ios-orange text-white font-medium hover:brightness-110 transition"
            >
              继续上传
            </button>
            <button
              onClick={() => void resolveBurst(project.id, 'discard')}
              className="px-3.5 py-1 rounded-full bg-ios-card text-ios-label border border-ios-border hover:bg-ios-fill transition"
            >
              丢弃队列
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
