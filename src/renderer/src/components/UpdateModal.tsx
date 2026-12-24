import React from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCw,
  Sparkles,
  UploadCloud,
  X
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../utils/format'

export const UpdateModal: React.FC = () => {
  const { updateState, updateModalOpen, closeUpdateModal, checkForUpdates } = useAppStore()

  if (!updateModalOpen) return null

  const state = updateState
  const status = state?.status ?? 'idle'
  const currentVersion = state?.currentVersion ?? '1.0.0'
  const progress = state?.progress
  const isMac = (state?.platform ?? window.sftpApi.platform) === 'darwin'
  const canDownloadInApp = Boolean(state?.canAutoInstall || state?.canDirectDownloadDmg)

  const handleDownload = () => {
    void window.sftpApi.downloadUpdate()
  }

  const handleInstall = () => {
    void window.sftpApi.installUpdate()
  }

  const handleOpenReleases = () => {
    void window.sftpApi.openReleasePage()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-md overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-ios-blue" />
            <h2 className="text-[14px] font-semibold text-ios-label">软件更新</h2>
          </div>
          <button
            onClick={closeUpdateModal}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* App Identity Card */}
          <div className="rounded-2xl bg-ios-card border border-ios-border p-4 flex items-center gap-3.5 shadow-ios-card">
            <div className="w-12 h-12 rounded-[14px] bg-gradient-to-b from-[#3498ff] to-[#0066ee] flex items-center justify-center shadow-sm shrink-0">
              <UploadCloud className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-ios-label">SFTP Auto-Sync</div>
              <div className="text-[11px] text-ios-secondary mt-0.5 font-mono">
                当前版本 v{currentVersion}
                {state?.latestVersion && status === 'available' && (
                  <span className="text-ios-blue font-semibold"> → v{state.latestVersion}</span>
                )}
                {state?.latestVersion && (status === 'downloading' || status === 'downloaded') && (
                  <span className="text-[#1e8e3e] dark:text-[#30d158] font-semibold">
                    {' '}
                    → v{state.latestVersion}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Status Panel */}
          {status === 'checking' && (
            <div className="rounded-2xl bg-ios-card border border-ios-border p-6 text-center space-y-2.5">
              <Loader2 className="w-6 h-6 animate-spin text-ios-blue mx-auto" />
              <div className="text-ios-secondary">正在连接 GitHub Releases 检查更新...</div>
            </div>
          )}

          {(status === 'idle' || status === 'not-available') && (
            <div className="rounded-2xl bg-ios-card border border-ios-border p-5 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-ios-green mx-auto" />
              <div className="text-[13px] font-medium text-ios-label">
                {state?.message || `当前已是最新版本 (v${currentVersion})`}
              </div>
              <div className="text-[11px] text-ios-tertiary">
                更新源：github.com/zmmli/sftp-tool/releases
              </div>
            </div>
          )}

          {status === 'available' && (
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3 shadow-ios-card">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ios-label">
                  发现新版本 {state?.releaseName || `v${state?.latestVersion}`}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-ios-blue/14 text-ios-blue text-[10px] font-semibold">
                  NEW
                </span>
              </div>

              {state?.releaseNotes ? (
                <div className="max-h-40 overflow-y-auto rounded-xl bg-ios-bg border border-ios-border p-3 text-[11px] text-ios-secondary whitespace-pre-wrap leading-relaxed">
                  {state.releaseNotes}
                </div>
              ) : (
                <p className="text-[11px] text-ios-tertiary">
                  包含新功能优化与问题修复，建议更新体验。
                </p>
              )}

              {!state?.canAutoInstall && (
                <div className="text-[11px] text-[#c96a00] dark:text-[#ff9f0a] bg-ios-orange/12 rounded-xl px-3 py-2">
                  {isMac
                    ? state?.canDirectDownloadDmg
                      ? 'macOS 未签名版本无法热重启替换，但支持应用内直接下载对应架构的 .dmg 安装包并自动打开，拖入「应用程序」覆盖即可（配置与密码会自动保留）。'
                      : 'macOS 未签名版本需前往 GitHub Releases 下载最新 .dmg，打开后拖入「应用程序」覆盖即可（配置与密码会自动保留）。'
                    : '当前为绿色便携版/开发模式，请前往 GitHub Releases 下载安装包（使用 Windows 安装版后支持应用内一键下载并自动安装）。'}
                </div>
              )}
            </div>
          )}

          {status === 'downloading' && (
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3 shadow-ios-card">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ios-label">
                  正在下载 v{state?.latestVersion}...
                </span>
                <span className="font-mono font-semibold text-ios-blue">
                  {Math.round(progress?.percent ?? 0)}%
                </span>
              </div>

              <div className="h-2 rounded-full bg-ios-fill overflow-hidden">
                <div
                  className="h-full bg-ios-blue rounded-full transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(2, progress?.percent ?? 0))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-ios-tertiary">
                <span>
                  {formatBytes(progress?.transferred)} / {formatBytes(progress?.total)}
                </span>
                <span>
                  {progress?.bytesPerSecond ? `${formatBytes(progress.bytesPerSecond)}/s` : '计算中...'}
                </span>
              </div>
            </div>
          )}

          {status === 'downloaded' && (
            <div className="rounded-2xl bg-ios-card border border-ios-border p-5 text-center space-y-2 shadow-ios-card">
              <CheckCircle2 className="w-8 h-8 text-ios-green mx-auto" />
              <div className="text-[13px] font-semibold text-ios-label">
                新版本 v{state?.latestVersion} 已下载就绪
              </div>
              <p className="text-[11px] text-ios-secondary">
                {state?.downloadedFilePath
                  ? '新版 .dmg 已下载到「下载」文件夹，点击下方按钮自动挂载打开，将应用拖入「应用程序」即可完成升级。'
                  : '点击下方按钮将自动停止文件监听、断开服务器连接并重启安装更新。'}
              </p>
            </div>
          )}

          {status === 'error' && (
            <div className="rounded-2xl bg-ios-red/10 border border-ios-red/25 p-4 space-y-2">
              <div className="flex items-center gap-2 text-ios-red font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>更新检查或下载出错</span>
              </div>
              <p className="text-[11px] text-ios-secondary break-all">
                {state?.error || state?.message}
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 ios-glass border-t border-ios-border flex items-center justify-between gap-2">
          <button
            onClick={handleOpenReleases}
            className="inline-flex items-center gap-1 text-xs text-ios-secondary hover:text-ios-blue transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            GitHub Releases
          </button>

          <div className="flex items-center gap-2">
            {status === 'available' && (
              <button
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition"
              >
                {canDownloadInApp ? (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    {isMac ? '下载新版 DMG' : '立即更新'}
                  </>
                ) : (
                  <>
                    <ExternalLink className="w-3.5 h-3.5" />
                    前往下载
                  </>
                )}
              </button>
            )}

            {status === 'downloaded' && (
              <button
                onClick={handleInstall}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ios-green hover:brightness-110 text-white text-xs font-medium shadow-sm transition"
              >
                <RotateCw className="w-3.5 h-3.5" />
                {state?.downloadedFilePath ? '打开 DMG 安装' : '立即重启并安装'}
              </button>
            )}

            {(status === 'idle' || status === 'not-available' || status === 'error') && (
              <button
                onClick={() => void checkForUpdates(true)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white text-xs font-medium shadow-sm transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                检查更新
              </button>
            )}

            <button
              onClick={closeUpdateModal}
              className="px-3.5 py-1.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label text-xs font-medium transition"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
