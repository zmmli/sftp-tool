import React, { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, UploadCloud, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../utils/format'

export const FullSyncModal: React.FC = () => {
  const { selectedProjectId, fullSyncModal, closeFullSyncModal, showToast } = useAppStore()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (fullSyncModal.open && !fullSyncModal.loading) {
      setSelected(new Set(fullSyncModal.items.map((i) => i.relPath)))
    }
  }, [fullSyncModal.open, fullSyncModal.loading, fullSyncModal.items])

  if (!fullSyncModal.open || !selectedProjectId) return null

  const toggleItem = (relPath: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleUploadSelected = async () => {
    const paths = Array.from(selected)
    if (paths.length === 0) return
    setUploading(true)
    try {
      await window.sftpApi.uploadPaths(selectedProjectId, paths, true)
      showToast('success', `已将 ${paths.length} 个差异文件加入上传队列`)
      closeFullSyncModal()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UploadCloud className="w-4 h-4 text-ios-blue" />
            <h2 className="text-[14px] font-semibold text-ios-label">本地 → 远程 差异扫描预览</h2>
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
              <Loader2 className="w-5 h-5 animate-spin text-ios-blue" />
              正在对比本地非忽略文件与远程目录...
            </div>
          ) : fullSyncModal.error ? (
            <div className="py-8 text-center text-ios-red">{fullSyncModal.error}</div>
          ) : fullSyncModal.items.length === 0 ? (
            <div className="py-12 text-center space-y-2.5">
              <CheckCircle2 className="w-9 h-9 text-ios-green mx-auto" />
              <p className="text-sm font-medium text-ios-label">
                所有本地代码已与远程服务器保持一致！
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-ios-secondary px-1">
                <span>共检测到 {fullSyncModal.items.length} 个新增或已修改文件</span>
                <div className="space-x-3">
                  <button
                    onClick={() => setSelected(new Set(fullSyncModal.items.map((i) => i.relPath)))}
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
                {fullSyncModal.items.map((item) => (
                  <label
                    key={item.relPath}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-ios-fill cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selected.has(item.relPath)}
                        onChange={() => toggleItem(item.relPath)}
                        className="rounded accent-[#007aff]"
                      />
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                          item.reason === 'new'
                            ? 'bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158]'
                            : 'bg-ios-blue/15 text-ios-blue'
                        }`}
                      >
                        {item.reason === 'new' ? '新增' : '修改'}
                      </span>
                      <span className="font-mono text-ios-label truncate">{item.relPath}</span>
                    </div>
                    <span className="font-mono text-ios-tertiary shrink-0">
                      {formatBytes(item.localSize)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 ios-glass border-t border-ios-border flex items-center justify-end gap-2">
          <button
            onClick={closeFullSyncModal}
            className="px-4 py-1.5 rounded-full text-xs font-medium bg-ios-fill hover:bg-ios-fill-strong text-ios-label transition"
          >
            关闭
          </button>
          {fullSyncModal.items.length > 0 && (
            <button
              onClick={() => void handleUploadSelected()}
              disabled={selected.size === 0 || uploading}
              className="px-5 py-1.5 rounded-full text-xs font-medium bg-ios-blue hover:brightness-110 text-white shadow-sm disabled:opacity-40 inline-flex items-center gap-1.5 transition"
            >
              {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              上传选中的 {selected.size} 个文件
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
