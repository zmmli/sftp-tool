import React, { useEffect, useState } from 'react'
import { CheckCircle2, DownloadCloud, Loader2, UploadCloud, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../utils/format'

export const FullSyncModal: React.FC = () => {
  const {
    projects,
    selectedProjectId,
    fullSyncModal,
    downloadProgressByProject,
    openFullSyncModal,
    closeFullSyncModal,
    bumpLocalRefresh,
    showToast
  } = useAppStore()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const isDownload = fullSyncModal.direction === 'download'
  const activeProject = projects.find((p) => p.id === selectedProjectId)
  const targetLabel = activeProject?.sftp.protocol === 'smb' ? '挂载盘' : '远程'
  const progress = selectedProjectId ? downloadProgressByProject[selectedProjectId] : null

  const activeItems = isDownload
    ? fullSyncModal.remoteItems.map((i) => ({
        relPath: i.relPath,
        size: i.remoteSize,
        reason: i.reason
      }))
    : fullSyncModal.items.map((i) => ({
        relPath: i.relPath,
        size: i.localSize,
        reason: i.reason
      }))

  useEffect(() => {
    if (fullSyncModal.open && !fullSyncModal.loading) {
      const list = isDownload ? fullSyncModal.remoteItems : fullSyncModal.items
      setSelected(new Set(list.map((i) => i.relPath)))
    }
  }, [fullSyncModal.open, fullSyncModal.loading, fullSyncModal.items, fullSyncModal.remoteItems, isDownload])

  if (!fullSyncModal.open || !selectedProjectId) return null

  const toggleItem = (relPath: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleApplySelected = async () => {
    const paths = Array.from(selected)
    if (paths.length === 0) return
    setBusy(true)
    try {
      if (isDownload) {
        const res = await window.sftpApi.downloadPaths(selectedProjectId, paths)
        const summary = `已拉取 ${res.downloadedCount} 个文件${
          res.skippedCount > 0 ? `，跳过忽略 ${res.skippedCount} 项` : ''
        }${res.failedCount > 0 ? `，失败 ${res.failedCount} 个` : ''}`
        showToast(res.failedCount > 0 ? 'error' : 'success', summary)
        bumpLocalRefresh()
        closeFullSyncModal()
      } else {
        await window.sftpApi.uploadPaths(selectedProjectId, paths, true)
        showToast('success', `已将 ${paths.length} 个差异文件加入上传队列`)
        closeFullSyncModal()
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              {isDownload ? (
                <DownloadCloud className="w-4 h-4 text-ios-green" />
              ) : (
                <UploadCloud className="w-4 h-4 text-ios-blue" />
              )}
              <h2 className="text-[14px] font-semibold text-ios-label">双向差异扫描</h2>
            </div>

            <div className="inline-flex p-0.5 rounded-full bg-ios-fill shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void openFullSyncModal(selectedProjectId, 'upload')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition ${
                  !isDownload
                    ? 'bg-ios-card text-ios-blue shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                本地 → {targetLabel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void openFullSyncModal(selectedProjectId, 'download')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition ${
                  isDownload
                    ? 'bg-ios-card text-[#1e8e3e] dark:text-[#30d158] shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                {targetLabel} → 本地
              </button>
            </div>
          </div>
          <button
            onClick={closeFullSyncModal}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {fullSyncModal.loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-ios-secondary">
              <Loader2 className={`w-5 h-5 animate-spin ${isDownload ? 'text-ios-green' : 'text-ios-blue'}`} />
              {isDownload
                ? `正在扫描${targetLabel}目录并与本地对比...`
                : `正在对比本地非忽略文件与${targetLabel}目录...`}
            </div>
          ) : fullSyncModal.error ? (
            <div className="py-8 text-center text-ios-red">{fullSyncModal.error}</div>
          ) : activeItems.length === 0 ? (
            <div className="py-12 text-center space-y-2.5">
              <CheckCircle2 className="w-9 h-9 text-ios-green mx-auto" />
              <p className="text-sm font-medium text-ios-label">
                {isDownload
                  ? `未发现${targetLabel}新增或更新于本地的文件！`
                  : `所有本地代码已与${targetLabel}保持一致！`}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-ios-secondary px-1">
                <span>
                  共检测到 {activeItems.length} 个
                  {isDownload ? `${targetLabel}新增或较新` : '本地新增或已修改'}文件
                </span>
                <div className="space-x-3">
                  <button
                    onClick={() => setSelected(new Set(activeItems.map((i) => i.relPath)))}
                    className="text-ios-blue font-medium hover:underline"
                  >
                    全选
                  </button>
                  <button
                    onClick={() => setSelected(new Set())}
                    className="text-ios-secondary hover:underline"
                  >
                    取消全选
                  </button>
                </div>
              </div>

              <div className="divide-y divide-ios-border border border-ios-border rounded-2xl overflow-hidden bg-ios-card shadow-ios-card">
                {activeItems.map((item) => (
                  <label
                    key={item.relPath}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-ios-fill cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selected.has(item.relPath)}
                        onChange={() => toggleItem(item.relPath)}
                        className={`rounded ${isDownload ? 'accent-[#30d158]' : 'accent-[#007aff]'}`}
                      />
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                          item.reason === 'new'
                            ? 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]'
                            : 'bg-ios-blue/15 text-ios-blue'
                        }`}
                      >
                        {item.reason === 'new' ? '新增' : '更新'}
                      </span>
                      <span className="font-mono text-ios-label truncate">{item.relPath}</span>
                    </div>
                    <span className="font-mono text-ios-tertiary shrink-0">
                      {formatBytes(item.size)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 ios-glass border-t border-ios-border flex items-center justify-between gap-3">
          <div className="text-[11px] text-ios-secondary font-mono truncate">
            {busy && isDownload && progress
              ? `正在下载 ${progress.done} / ${progress.total}${
                  progress.currentRelPath ? ` · ${progress.currentRelPath}` : ''
                }`
              : ''}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={closeFullSyncModal}
              disabled={busy}
              className="px-4 py-1.5 rounded-full text-xs font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label disabled:opacity-40 transition"
            >
              关闭
            </button>
            {activeItems.length > 0 && (
              <button
                onClick={() => void handleApplySelected()}
                disabled={selected.size === 0 || busy}
                className={`px-5 py-1.5 rounded-full text-xs font-medium text-white shadow-sm disabled:opacity-40 inline-flex items-center gap-1.5 transition ${
                  isDownload
                    ? 'bg-ios-green hover:brightness-110'
                    : 'bg-ios-blue hover:brightness-110'
                }`}
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isDownload
                  ? busy && progress
                    ? `下载中 ${progress.done}/${progress.total}`
                    : `下载选中的 ${selected.size} 个文件`
                  : `上传选中的 ${selected.size} 个文件`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
