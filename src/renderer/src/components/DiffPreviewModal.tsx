import React, { useMemo, useState } from 'react'
import { CheckCircle2, Download, Loader2, Upload, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../utils/format'
import { IosSwitch } from './IosSwitch'

export const DiffPreviewModal: React.FC = () => {
  const {
    selectedProjectId,
    diffModal,
    closeDiffModal,
    openDiffModal,
    showToast,
    bumpLocalRefresh,
    bumpRemoteRefresh
  } = useAppStore()
  const [onlyChanges, setOnlyChanges] = useState(false)
  const [acting, setActing] = useState(false)

  const rows = useMemo(() => {
    const all = diffModal.result?.rows ?? []
    if (!onlyChanges) return all
    return all.filter((r) => r.type !== 'equal')
  }, [diffModal.result, onlyChanges])

  if (!diffModal.open || !selectedProjectId) return null

  const res = diffModal.result

  const handlePushLocal = async () => {
    setActing(true)
    try {
      await window.sftpApi.uploadPaths(selectedProjectId, [diffModal.relPath], true)
      showToast('success', `已将本地 ${diffModal.relPath} 加入强制上传队列`)
      setTimeout(() => {
        bumpRemoteRefresh()
        void openDiffModal(selectedProjectId, diffModal.relPath)
      }, 600)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setActing(false)
    }
  }

  const handlePullRemote = async () => {
    setActing(true)
    try {
      await window.sftpApi.downloadFile(selectedProjectId, diffModal.relPath)
      showToast('success', `已用远程版本覆盖本地 ${diffModal.relPath}`)
      bumpLocalRefresh()
      await openDiffModal(selectedProjectId, diffModal.relPath)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setActing(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-card border border-ios-border rounded-3xl shadow-ios-float w-full max-w-6xl h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[14px] font-semibold text-ios-label shrink-0">
              文件预览与差异对比
            </span>
            <span className="text-xs font-mono text-ios-blue bg-ios-blue/10 px-2.5 py-0.5 rounded-full truncate">
              {diffModal.relPath}
            </span>
            {res?.identical && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1e8e3e] dark:text-[#30d158] bg-ios-green/14 px-2.5 py-0.5 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" />
                内容一致
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {res && !res.isBinary && !res.tooLarge && !res.identical && (
              <div className="inline-flex items-center gap-2 text-xs text-ios-secondary mr-1">
                <span>仅看差异</span>
                <IosSwitch size="sm" checked={onlyChanges} onChange={setOnlyChanges} />
              </div>
            )}

            {res?.localExists && (
              <button
                onClick={() => void handlePushLocal()}
                disabled={acting}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-ios-blue hover:brightness-110 text-white shadow-sm disabled:opacity-45 transition"
              >
                <Upload className="w-3.5 h-3.5" />
                本地覆盖远程
              </button>
            )}
            {res?.remoteExists && (
              <button
                onClick={() => void handlePullRemote()}
                disabled={acting}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-ios-green/15 hover:bg-ios-green/25 text-[#1e8e3e] dark:text-[#30d158] disabled:opacity-45 transition"
              >
                <Download className="w-3.5 h-3.5" />
                远程覆盖本地
              </button>
            )}

            <button
              onClick={closeDiffModal}
              className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Column Titles */}
        {res && !res.isBinary && !res.tooLarge && (
          <div className="grid grid-cols-2 divide-x divide-ios-border bg-ios-bg border-b border-ios-border text-xs px-4 py-2 shrink-0">
            <div className="flex items-center justify-between pr-3">
              <span className="font-semibold text-ios-blue">本地文件</span>
              <span className="text-ios-tertiary font-mono">
                {res.localExists ? formatBytes(res.localSize) : '本地不存在'}
              </span>
            </div>
            <div className="flex items-center justify-between pl-3">
              <span className="font-semibold text-[#1e8e3e] dark:text-[#30d158]">远程文件</span>
              <span className="text-ios-tertiary font-mono">
                {res.remoteExists ? formatBytes(res.remoteSize) : '远程不存在'}
              </span>
            </div>
          </div>
        )}

        {/* Diff Body */}
        <div className="flex-1 overflow-auto bg-ios-card font-mono text-xs">
          {diffModal.loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-ios-secondary font-sans">
              <Loader2 className="w-5 h-5 animate-spin text-ios-blue" />
              正在读取本地与远程文件并计算差异...
            </div>
          ) : diffModal.error ? (
            <div className="p-8 text-center text-ios-red font-sans">{diffModal.error}</div>
          ) : res?.isBinary || res?.tooLarge ? (
            <div className="p-10 text-center text-ios-secondary font-sans space-y-2">
              <p className="text-sm font-medium text-ios-label">{res.reason}</p>
              <p className="text-xs text-ios-tertiary">
                本地：{res.localExists ? formatBytes(res.localSize) : '不存在'} | 远程：
                {res.remoteExists ? formatBytes(res.remoteSize) : '不存在'}
              </p>
            </div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center text-ios-tertiary font-sans">文件内容为空</div>
          ) : (
            <div className="min-w-max">
              {rows.map((row, idx) => {
                const leftChanged = row.type !== 'equal' && row.leftText !== undefined
                const rightChanged = row.type !== 'equal' && row.rightText !== undefined
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-2 divide-x divide-ios-border leading-5 hover:bg-ios-fill/50"
                  >
                    {/* Left: Local */}
                    <div
                      className={`flex ${
                        leftChanged
                          ? 'bg-ios-blue/12 text-ios-label'
                          : row.leftText === undefined
                            ? 'bg-ios-bg/70'
                            : 'text-ios-label/90'
                      }`}
                    >
                      <span className="w-11 shrink-0 select-none text-right pr-2.5 text-ios-tertiary border-r border-ios-border/60">
                        {row.leftLineNumber ?? ''}
                      </span>
                      <pre className="px-3 whitespace-pre flex-1 overflow-x-visible">
                        {row.leftText ?? ''}
                      </pre>
                    </div>

                    {/* Right: Remote */}
                    <div
                      className={`flex ${
                        rightChanged
                          ? 'bg-ios-green/14 text-ios-label'
                          : row.rightText === undefined
                            ? 'bg-ios-bg/70'
                            : 'text-ios-label/90'
                      }`}
                    >
                      <span className="w-11 shrink-0 select-none text-right pr-2.5 text-ios-tertiary border-r border-ios-border/60">
                        {row.rightLineNumber ?? ''}
                      </span>
                      <pre className="px-3 whitespace-pre flex-1 overflow-x-visible">
                        {row.rightText ?? ''}
                      </pre>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
