import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Eye,
  EyeOff,
  FileJson,
  FolderOpen,
  KeyRound,
  Loader2,
  Lock,
  Settings,
  Shield,
  ShieldCheck,
  Unlock,
  X
} from 'lucide-react'
import type {
  ImportConflictStrategy,
  ImportPreviewResult,
  ProjectExportMode
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { IosSwitch } from './IosSwitch'

function formatExportTime(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', { hour12: false })
}

export const ProjectTransferModal: React.FC = () => {
  const {
    projects,
    transferModal,
    closeTransferModal,
    openExportModal,
    openImportModal,
    selectProject,
    showToast
  } = useAppStore()

  // ==================== Export State ====================
  const [exportMode, setExportMode] = useState<ProjectExportMode>('sanitized')
  const [selectedExportIds, setSelectedExportIds] = useState<Set<string>>(new Set())
  const [includeLocalPaths, setIncludeLocalPaths] = useState(true)
  const [includeSettings, setIncludeSettings] = useState(true)
  const [exportPassphrase, setExportPassphrase] = useState('')
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState('')
  const [showExportPass, setShowExportPass] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')

  // ==================== Import State ====================
  const [importFilePath, setImportFilePath] = useState<string>('')
  const [importPassphrase, setImportPassphrase] = useState('')
  const [showImportPass, setShowImportPass] = useState(false)
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [selectedImportIndices, setSelectedImportIndices] = useState<Set<number>>(new Set())
  const [strategyByIndex, setStrategyByIndex] = useState<Record<number, ImportConflictStrategy>>({})
  const [localPathOverrides, setLocalPathOverrides] = useState<Record<number, string>>({})
  const [keyPathOverrides, setKeyPathOverrides] = useState<Record<number, string>>({})
  const [importSettings, setImportSettings] = useState(true)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')

  useEffect(() => {
    if (!transferModal.open) return
    const currentProjects = useAppStore.getState().projects
    setExportError('')
    setImportError('')
    setExportPassphrase('')
    setExportPassphraseConfirm('')
    setShowExportPass(false)
    setSelectedExportIds(new Set(currentProjects.map((p) => p.id)))
    setIncludeLocalPaths(true)
    setIncludeSettings(true)

    setImportFilePath('')
    setImportPassphrase('')
    setShowImportPass(false)
    setPreview(null)
    setSelectedImportIndices(new Set())
    setStrategyByIndex({})
    setLocalPathOverrides({})
    setKeyPathOverrides({})
    setImportSettings(true)
  }, [transferModal.open])

  const allExportSelected = projects.length > 0 && selectedExportIds.size === projects.length

  const activeImportStats = useMemo(() => {
    if (!preview) return { checked: 0, willApply: 0, missingPathCount: 0 }
    let checked = 0
    let willApply = 0
    let missingPathCount = 0
    for (const item of preview.projects) {
      if (!selectedImportIndices.has(item.index)) continue
      checked++
      const strategy = strategyByIndex[item.index] ?? (item.conflictWith ? 'skip' : 'duplicate')
      if (item.conflictWith && strategy === 'skip') continue
      willApply++
      const effPath = (localPathOverrides[item.index] ?? item.localPath).trim()
      if (!effPath) missingPathCount++
    }
    return { checked, willApply, missingPathCount }
  }, [preview, selectedImportIndices, strategyByIndex, localPathOverrides])

  if (!transferModal.open) return null

  // ==================== Export Handlers ====================

  const toggleExportId = (id: string) => {
    setSelectedExportIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleToggleAllExport = () => {
    if (allExportSelected) {
      setSelectedExportIds(new Set())
    } else {
      setSelectedExportIds(new Set(projects.map((p) => p.id)))
    }
  }

  const handleExportSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setExportError('')

    if (selectedExportIds.size === 0 && !includeSettings) {
      setExportError('请至少勾选一个项目或「附带导出应用偏好设置」')
      return
    }
    if (exportMode === 'encrypted') {
      if (exportPassphrase.length < 4) {
        setExportError('请设置至少 4 位字符的加密口令')
        return
      }
      if (exportPassphrase !== exportPassphraseConfirm) {
        setExportError('两次输入的加密口令不一致')
        return
      }
    }

    setExporting(true)
    try {
      const res = await window.sftpApi.exportProjects({
        projectIds: Array.from(selectedExportIds),
        mode: exportMode,
        passphrase: exportMode === 'encrypted' ? exportPassphrase : undefined,
        includeSettings,
        includeLocalPaths
      })
      if (res.canceled) return

      const parts: string[] = []
      if (res.exportedProjectCount > 0) parts.push(`${res.exportedProjectCount} 个项目`)
      if (res.includedSettings) parts.push('应用偏好设置')
      const modeLabel = res.mode === 'encrypted' ? '加密备份' : '脱敏配置'
      showToast('success', `已导出${modeLabel}（${parts.join(' + ')}）`)
      closeTransferModal()
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(false)
    }
  }

  // ==================== Import Handlers ====================

  const applyPreviewResult = (res: ImportPreviewResult) => {
    setPreview(res)
    if (res.error) {
      setImportError(res.error)
      return
    }
    if (res.requiresPassphrase) {
      setImportError(res.wrongPassphrase ? '解密口令不正确，请重新输入' : '')
      return
    }
    setImportError('')
    setSelectedImportIndices(new Set(res.projects.map((p) => p.index)))
    const defaultStrategies: Record<number, ImportConflictStrategy> = {}
    for (const item of res.projects) {
      defaultStrategies[item.index] = item.conflictWith ? 'duplicate' : 'duplicate'
    }
    setStrategyByIndex(defaultStrategies)
    setLocalPathOverrides({})
    setKeyPathOverrides({})
    setImportSettings(res.hasSettings)
  }

  const handlePickImportFile = async () => {
    setImportError('')
    const picked = await window.sftpApi.pickImportFile()
    if (!picked) return
    setImportFilePath(picked)
    setImportPassphrase('')
    setLoadingPreview(true)
    try {
      const res = await window.sftpApi.previewImportFile(picked)
      applyPreviewResult(res)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingPreview(false)
    }
  }

  const handleUnlockEncryptedFile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!importFilePath || !importPassphrase) {
      setImportError('请输入备份解密口令')
      return
    }
    setLoadingPreview(true)
    setImportError('')
    try {
      const res = await window.sftpApi.previewImportFile(importFilePath, importPassphrase)
      applyPreviewResult(res)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingPreview(false)
    }
  }

  const handleGlobalConflictStrategy = (strategy: ImportConflictStrategy) => {
    if (!preview) return
    setStrategyByIndex((prev) => {
      const next = { ...prev }
      for (const item of preview.projects) {
        if (item.conflictWith) {
          next[item.index] = strategy
        }
      }
      return next
    })
  }

  const handleOverrideLocalPath = async (index: number) => {
    const picked = await window.sftpApi.pickFolder()
    if (picked) {
      setLocalPathOverrides((prev) => ({ ...prev, [index]: picked }))
    }
  }

  const handleOverrideKeyPath = async (index: number) => {
    const picked = await window.sftpApi.pickKeyFile()
    if (picked) {
      setKeyPathOverrides((prev) => ({ ...prev, [index]: picked }))
    }
  }

  const handleApplyImport = async () => {
    if (!preview || preview.requiresPassphrase || preview.error) return
    setImportError('')

    const selections = preview.projects
      .filter((item) => selectedImportIndices.has(item.index))
      .map((item) => ({
        index: item.index,
        strategy: strategyByIndex[item.index] ?? 'duplicate',
        localPathOverride: localPathOverrides[item.index],
        privateKeyPathOverride: keyPathOverrides[item.index]
      }))

    if (selections.length === 0 && !(preview.hasSettings && importSettings)) {
      setImportError('请至少选择一个要导入的项目，或勾选导入应用偏好设置')
      return
    }

    if (activeImportStats.missingPathCount > 0) {
      setImportError(
        `有 ${activeImportStats.missingPathCount} 个待导入项目未指定本地目录，请先点击「选择目录」补全后再导入`
      )
      return
    }

    setImporting(true)
    try {
      const result = await window.sftpApi.applyImport({
        filePath: preview.filePath,
        passphrase: preview.mode === 'encrypted' ? importPassphrase : undefined,
        selections,
        importSettings: preview.hasSettings && importSettings
      })

      if (result.importedProjectIds.length > 0) {
        await selectProject(result.importedProjectIds[0])
      }

      const summary: string[] = []
      if (result.importedCount > 0) summary.push(`新增 ${result.importedCount} 个`)
      if (result.updatedCount > 0) summary.push(`覆盖更新 ${result.updatedCount} 个`)
      if (result.skippedCount > 0) summary.push(`跳过 ${result.skippedCount} 个`)
      if (result.settingsImported) summary.push('已应用偏好设置')
      showToast('success', `导入完成：${summary.join('，') || '无变更'}`)
      closeTransferModal()
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
    }
  }

  const inputCls =
    'w-full px-3 py-2 rounded-xl bg-ios-bg border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 focus:border-ios-blue transition'

  const hasAnyConflict = Boolean(preview?.projects.some((p) => p.conflictWith))

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header with Segmented Switcher */}
        <div className="px-6 py-4 ios-glass border-b border-ios-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-[15px] font-semibold text-ios-label">项目配置导入 / 导出</h2>
            <div className="inline-flex p-0.5 rounded-full bg-ios-fill">
              <button
                type="button"
                onClick={openExportModal}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition ${
                  transferModal.mode === 'export'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <ArrowUpFromLine className="w-3.5 h-3.5 text-ios-blue" />
                导出
              </button>
              <button
                type="button"
                onClick={openImportModal}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition ${
                  transferModal.mode === 'import'
                    ? 'bg-ios-card text-ios-label shadow-ios-pill'
                    : 'text-ios-secondary hover:text-ios-label'
                }`}
              >
                <ArrowDownToLine className="w-3.5 h-3.5 text-ios-green" />
                导入
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={closeTransferModal}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ==================== EXPORT BODY ==================== */}
        {transferModal.mode === 'export' ? (
          <form onSubmit={handleExportSubmit} className="overflow-y-auto p-5 space-y-5 text-xs">
            {/* Security Mode Cards */}
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider px-1">
                导出安全模式
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setExportMode('sanitized')
                    setExportError('')
                  }}
                  className={`text-left p-3.5 rounded-2xl border transition ${
                    exportMode === 'sanitized'
                      ? 'bg-ios-blue/10 border-ios-blue shadow-sm'
                      : 'bg-ios-card border-ios-border hover:bg-ios-fill/50'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ios-label">
                      <Shield className="w-4 h-4 text-ios-blue" />
                      脱敏配置导出
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-blue/15 text-ios-blue font-medium">
                      推荐分享
                    </span>
                  </div>
                  <p className="text-[11px] text-ios-secondary leading-relaxed">
                    不含任何登录密码与私钥口令，输出明文 JSON，适合团队协作或版本库归档。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setExportMode('encrypted')
                    setExportError('')
                  }}
                  className={`text-left p-3.5 rounded-2xl border transition ${
                    exportMode === 'encrypted'
                      ? 'bg-ios-green/10 border-ios-green shadow-sm'
                      : 'bg-ios-card border-ios-border hover:bg-ios-fill/50'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ios-label">
                      <Lock className="w-4 h-4 text-[#1e8e3e] dark:text-[#30d158]" />
                      口令加密备份（含密码）
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/15 text-[#1e8e3e] dark:text-[#30d158] font-medium">
                      换机迁移
                    </span>
                  </div>
                  <p className="text-[11px] text-ios-secondary leading-relaxed">
                    使用 AES-256-GCM 加密项目与已存密码，导入新电脑后自动转为本机系统加密存储。
                  </p>
                </button>
              </div>
            </section>

            {/* Passphrase Inputs for Encrypted Mode */}
            {exportMode === 'encrypted' && (
              <section className="rounded-2xl bg-ios-card border border-ios-green/35 p-4 space-y-3 shadow-ios-card">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-ios-label inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-ios-green" />
                    设置备份加密口令
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExportPass((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-ios-secondary hover:text-ios-label"
                  >
                    {showExportPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {showExportPass ? '隐藏' : '显示'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-ios-secondary font-medium mb-1">加密口令（至少 4 位）</label>
                    <input
                      type={showExportPass ? 'text' : 'password'}
                      value={exportPassphrase}
                      onChange={(e) => setExportPassphrase(e.target.value)}
                      placeholder="请妥善保管此口令"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-ios-secondary font-medium mb-1">确认加密口令</label>
                    <input
                      type={showExportPass ? 'text' : 'password'}
                      value={exportPassphraseConfirm}
                      onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                      placeholder="再次输入口令"
                      className={inputCls}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-ios-tertiary">
                  采用 scrypt 密钥派生 + AES-256-GCM 认证加密；口令不会保存在备份文件中，忘记后无法恢复。
                </p>
              </section>
            )}

            {/* Project Checklist */}
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider">
                  选择要导出的项目（{selectedExportIds.size} / {projects.length}）
                </h3>
                {projects.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAllExport}
                    className="text-[11px] text-ios-blue hover:underline font-medium"
                  >
                    {allExportSelected ? '取消全选' : '全选全部'}
                  </button>
                )}
              </div>

              <div className="rounded-2xl bg-ios-card border border-ios-border shadow-ios-card divide-y divide-ios-border max-h-52 overflow-y-auto">
                {projects.length === 0 ? (
                  <div className="p-6 text-center text-ios-tertiary">
                    当前暂无项目，可仅勾选下方「全局偏好设置」进行导出
                  </div>
                ) : (
                  projects.map((proj) => {
                    const checked = selectedExportIds.has(proj.id)
                    return (
                      <label
                        key={proj.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-ios-fill/50 cursor-pointer transition"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleExportId(proj.id)}
                            className="rounded border-ios-border accent-[#007aff] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-ios-label truncate">{proj.name}</div>
                            <div className="text-[11px] font-mono text-ios-secondary truncate">
                              {(proj.sftp.protocol ?? 'sftp') === 'git'
                                ? `纯 Git · ${proj.localPath}`
                                : (proj.sftp.protocol ?? 'sftp') === 'smb'
                                  ? `SMB · ${proj.remotePath}`
                                  : `${(proj.sftp.protocol ?? 'sftp').toUpperCase()} · ${proj.sftp.username}@${proj.sftp.host}:${proj.sftp.port} → ${proj.remotePath}`}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {proj.sftp.authType === 'privateKey' ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary">
                              私钥
                            </span>
                          ) : proj.sftp.hasSecret ? (
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                                exportMode === 'encrypted'
                                  ? 'bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158]'
                                  : 'bg-ios-fill text-ios-tertiary'
                              }`}
                            >
                              {exportMode === 'encrypted' ? '含密码' : '密码已剥离'}
                            </span>
                          ) : null}
                        </div>
                      </label>
                    )
                  })
                )}
              </div>
            </section>

            {/* Extra Options */}
            <section className="rounded-2xl bg-ios-card border border-ios-border px-4 divide-y divide-ios-border shadow-ios-card">
              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-ios-label">包含本机目录与私钥路径</div>
                  <div className="text-[11px] text-ios-tertiary">
                    关闭后将清空本地目录与私钥文件路径，适合脱敏分享给团队成员自行指定
                  </div>
                </div>
                <IosSwitch size="sm" checked={includeLocalPaths} onChange={setIncludeLocalPaths} />
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-ios-label inline-flex items-center gap-1.5">
                    <Settings className="w-3.5 h-3.5 text-ios-blue" />
                    附带导出应用偏好设置
                  </div>
                  <div className="text-[11px] text-ios-tertiary">
                    包含外观主题、托盘/开机自启、双栏联动浏览、Markdown 图床目录与重命名规则
                  </div>
                </div>
                <IosSwitch size="sm" checked={includeSettings} onChange={setIncludeSettings} />
              </div>
            </section>

            {exportError && (
              <div className="text-ios-red bg-ios-red/12 border border-ios-red/25 rounded-2xl px-4 py-2.5 font-medium">
                {exportError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={closeTransferModal}
                className="px-5 py-2 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium transition"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={exporting}
                className="px-6 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium shadow-sm inline-flex items-center gap-1.5 disabled:opacity-50 transition"
              >
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                )}
                导出为 .sftpsync.json
              </button>
            </div>
          </form>
        ) : (
          /* ==================== IMPORT BODY ==================== */
          <div className="overflow-y-auto p-5 space-y-4 text-xs">
            {/* File Picker Card */}
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 shadow-ios-card flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-ios-blue/12 flex items-center justify-center shrink-0">
                  <FileJson className="w-5 h-5 text-ios-blue" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-ios-label">
                    {importFilePath ? '已选择配置文件' : '选择 SFTP Auto-Sync 导出文件'}
                  </div>
                  <div className="text-[11px] font-mono text-ios-secondary truncate" title={importFilePath}>
                    {importFilePath || '支持脱敏配置与口令加密备份 (.sftpsync.json / .json)'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handlePickImportFile()}
                disabled={loadingPreview}
                className="px-4 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium inline-flex items-center gap-1.5 shrink-0 transition"
              >
                {loadingPreview ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5" />
                )}
                {importFilePath ? '重新选择' : '选择文件'}
              </button>
            </div>

            {/* Passphrase Unlock Prompt for Encrypted Bundle */}
            {preview?.requiresPassphrase && (
              <form
                onSubmit={handleUnlockEncryptedFile}
                className="rounded-2xl bg-ios-card border border-ios-orange/35 p-4 space-y-3 shadow-ios-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-ios-label">
                    <Lock className="w-4 h-4 text-ios-orange" />
                    该文件为加密完整备份，请输入解密口令
                  </div>
                  <span className="text-[11px] text-ios-tertiary">
                    {preview.projectCount ?? 0} 个项目{preview.hasSettings ? ' · 含偏好设置' : ''}
                  </span>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      autoFocus
                      type={showImportPass ? 'text' : 'password'}
                      value={importPassphrase}
                      onChange={(e) => setImportPassphrase(e.target.value)}
                      placeholder="输入导出时设置的加密口令"
                      className={`${inputCls} pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowImportPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ios-tertiary hover:text-ios-label"
                    >
                      {showImportPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={loadingPreview || !importPassphrase}
                    className="px-4 py-2 rounded-xl bg-ios-blue hover:brightness-110 text-white font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition"
                  >
                    {loadingPreview ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    解锁预览
                  </button>
                </div>
              </form>
            )}

            {/* Decrypted / Sanitized Preview Table */}
            {preview && !preview.requiresPassphrase && !preview.error && (
              <>
                <div className="flex items-center justify-between flex-wrap gap-2 px-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                        preview.mode === 'encrypted'
                          ? 'bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158]'
                          : 'bg-ios-blue/14 text-ios-blue'
                      }`}
                    >
                      {preview.mode === 'encrypted' ? (
                        <ShieldCheck className="w-3 h-3" />
                      ) : (
                        <Shield className="w-3 h-3" />
                      )}
                      {preview.mode === 'encrypted' ? '已解密 · 含凭证备份' : '脱敏配置'}
                    </span>
                    {preview.exportedAt && (
                      <span className="text-[11px] text-ios-tertiary">
                        导出于 {formatExportTime(preview.exportedAt)}
                      </span>
                    )}
                  </div>

                  {hasAnyConflict && (
                    <div className="inline-flex items-center gap-1 text-[11px]">
                      <span className="text-ios-tertiary">冲突批量处理：</span>
                      <button
                        type="button"
                        onClick={() => handleGlobalConflictStrategy('skip')}
                        className="px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                      >
                        全部跳过
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGlobalConflictStrategy('duplicate')}
                        className="px-2 py-0.5 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label"
                      >
                        保留两者
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGlobalConflictStrategy('overwrite')}
                        className="px-2 py-0.5 rounded-full bg-ios-orange/14 hover:bg-ios-orange/22 text-[#c96a00] dark:text-[#ff9f0a]"
                      >
                        全部覆盖
                      </button>
                    </div>
                  )}
                </div>

                {/* Preview Project Items */}
                {preview.projects.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider">
                        待导入项目（已选 {selectedImportIndices.size} / {preview.projects.length}）
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedImportIndices(
                            selectedImportIndices.size === preview.projects.length
                              ? new Set()
                              : new Set(preview.projects.map((p) => p.index))
                          )
                        }
                        className="text-[11px] text-ios-blue hover:underline font-medium"
                      >
                        {selectedImportIndices.size === preview.projects.length ? '取消全选' : '全选全部'}
                      </button>
                    </div>

                    <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                      {preview.projects.map((item) => {
                        const checked = selectedImportIndices.has(item.index)
                        const strategy = strategyByIndex[item.index] ?? 'duplicate'
                        const effectiveLocalPath = localPathOverrides[item.index] ?? item.localPath
                        const hasOverriddenPath = Boolean(localPathOverrides[item.index])
                        const effectiveKeyPath = keyPathOverrides[item.index] ?? item.privateKeyPath ?? ''
                        const hasOverriddenKey = Boolean(keyPathOverrides[item.index])
                        const isSkipped = Boolean(item.conflictWith && strategy === 'skip')

                        return (
                          <div
                            key={item.index}
                            className={`rounded-2xl border p-3.5 transition space-y-2 ${
                              checked && !isSkipped
                                ? 'bg-ios-card border-ios-border shadow-ios-card'
                                : 'bg-ios-bg/60 border-ios-border/60 opacity-65'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2.5 min-w-0 cursor-pointer flex-1">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedImportIndices((prev) => {
                                      const next = new Set(prev)
                                      if (next.has(item.index)) next.delete(item.index)
                                      else next.add(item.index)
                                      return next
                                    })
                                  }
                                  className="mt-0.5 rounded border-ios-border accent-[#007aff] shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-ios-label">{item.name}</span>
                                    {item.conflictWith ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] font-medium">
                                        {item.conflictWith.reason === 'both'
                                          ? '同名同目标冲突'
                                          : item.conflictWith.reason === 'target'
                                            ? `与「${item.conflictWith.projectName}」同目标`
                                            : '同名冲突'}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-medium">
                                        新增
                                      </span>
                                    )}
                                    {item.protocol === 'git' ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary">
                                        纯 Git
                                      </span>
                                    ) : item.protocol === 'smb' ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-blue/12 text-ios-blue">
                                        挂载盘
                                      </span>
                                    ) : item.hasSecretInBundle ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-medium inline-flex items-center gap-0.5">
                                        <CheckCircle2 className="w-2.5 h-2.5" />
                                        含凭证
                                      </span>
                                    ) : item.authType === 'password' ? (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary">
                                        导入后需补全密码
                                      </span>
                                    ) : (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-ios-fill text-ios-secondary">
                                        私钥认证
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-mono text-ios-secondary truncate mt-0.5">
                                    {item.protocol === 'git'
                                      ? `纯 Git · ${item.localPath || '待指定本地目录'}`
                                      : item.protocol === 'smb'
                                        ? `SMB · ${item.remotePath}`
                                        : `${item.protocol.toUpperCase()} · ${item.username}@${item.host}:${item.port} → ${item.remotePath}`}
                                  </div>
                                </div>
                              </label>

                              {item.conflictWith && checked && (
                                <select
                                  value={strategy}
                                  onChange={(e) =>
                                    setStrategyByIndex((prev) => ({
                                      ...prev,
                                      [item.index]: e.target.value as ImportConflictStrategy
                                    }))
                                  }
                                  className="px-2.5 py-1 rounded-xl bg-ios-bg border border-ios-border text-[11px] text-ios-label focus:outline-none focus:ring-2 focus:ring-ios-blue/40 shrink-0"
                                >
                                  <option value="duplicate">保留两者 (导入)</option>
                                  <option value="overwrite">覆盖现有项目</option>
                                  <option value="skip">跳过此项目</option>
                                </select>
                              )}
                            </div>

                            {checked && !isSkipped && (
                              <div className="pl-6 space-y-1.5">
                                {item.conflictWith && strategy === 'overwrite' && !item.hasSecretInBundle && (
                                  <div className="text-[11px] text-ios-blue">
                                    仅当协议、服务器、端口、账号和认证方式一致时，才会保留本地凭证。
                                  </div>
                                )}

                                {/* Local Directory Line */}
                                <div className="flex items-center justify-between gap-2 text-[11px] bg-ios-bg rounded-xl px-2.5 py-1.5 border border-ios-border/70">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-ios-tertiary shrink-0">本地目录：</span>
                                    {effectiveLocalPath ? (
                                      <span className="font-mono text-ios-label truncate" title={effectiveLocalPath}>
                                        {effectiveLocalPath}
                                      </span>
                                    ) : (
                                      <span className="text-ios-red font-medium">未指定（必选）</span>
                                    )}
                                    {effectiveLocalPath && !item.localPathExists && !hasOverriddenPath && (
                                      <span
                                        className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] shrink-0"
                                        title="此目录在当前电脑上尚未创建，可直接导入或点右侧重选目录"
                                      >
                                        <AlertTriangle className="w-2.5 h-2.5" />
                                        本机不存在
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void handleOverrideLocalPath(item.index)}
                                    className="px-2 py-0.5 rounded-lg bg-ios-fill hover:bg-ios-fill-strong text-ios-blue font-medium shrink-0 transition"
                                  >
                                    选择目录
                                  </button>
                                </div>

                                {/* Private Key Line (shown when authType is privateKey) */}
                                {item.authType === 'privateKey' && (
                                  <div className="flex items-center justify-between gap-2 text-[11px] bg-ios-bg rounded-xl px-2.5 py-1.5 border border-ios-border/70">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <KeyRound className="w-3 h-3 text-ios-tertiary shrink-0" />
                                      <span className="text-ios-tertiary shrink-0">SSH 私钥：</span>
                                      {effectiveKeyPath ? (
                                        <span className="font-mono text-ios-label truncate" title={effectiveKeyPath}>
                                          {effectiveKeyPath}
                                        </span>
                                      ) : (
                                        <span className="text-ios-tertiary">未指定</span>
                                      )}
                                      {effectiveKeyPath && !item.privateKeyExists && !hasOverriddenKey && (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-ios-orange/15 text-[#c96a00] dark:text-[#ff9f0a] shrink-0">
                                          文件不存在
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleOverrideKeyPath(item.index)}
                                      className="px-2 py-0.5 rounded-lg bg-ios-fill hover:bg-ios-fill-strong text-ios-blue font-medium shrink-0 transition"
                                    >
                                      选择私钥
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Optional Global Settings Import Card */}
                {preview.hasSettings && (
                  <div className="rounded-2xl bg-ios-card border border-ios-border px-4 py-3 shadow-ios-card flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-ios-label inline-flex items-center gap-1.5">
                        <Settings className="w-3.5 h-3.5 text-ios-blue" />
                        同时导入附带的应用偏好设置
                      </div>
                      <div className="text-[11px] text-ios-tertiary mt-0.5">
                        {preview.settingsSummary?.theme
                          ? `主题：${preview.settingsSummary.theme === 'dark' ? '深色' : '浅色'} · `
                          : ''}
                        包含托盘行为、双栏联动与 Markdown 图床配置
                      </div>
                    </div>
                    <IosSwitch size="sm" checked={importSettings} onChange={setImportSettings} />
                  </div>
                )}
              </>
            )}

            {importError && (
              <div className="text-ios-red bg-ios-red/12 border border-ios-red/25 rounded-2xl px-4 py-2.5 font-medium">
                {importError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={closeTransferModal}
                className="px-5 py-2 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleApplyImport()}
                disabled={
                  importing ||
                  !preview ||
                  preview.requiresPassphrase ||
                  Boolean(preview.error) ||
                  (activeImportStats.willApply === 0 && !(preview.hasSettings && importSettings))
                }
                className="px-6 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium shadow-sm inline-flex items-center gap-1.5 disabled:opacity-45 transition"
              >
                {importing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                )}
                确认导入
                {activeImportStats.willApply > 0 ? `（${activeImportStats.willApply} 个项目）` : ''}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
