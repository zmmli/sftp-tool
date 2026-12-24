import React, { useCallback, useEffect, useState } from 'react'
import {
  Check,
  Globe,
  Loader2,
  Pencil,
  Plus,
  Send,
  Tag,
  Trash2,
  User,
  X
} from 'lucide-react'
import type { GitRemoteInfo, GitTagInfo, GitUserConfig } from '@shared/types'
import { useAppStore } from '../store/useAppStore'

interface GitRepoSettingsModalProps {
  open: boolean
  projectId: string
  projectName: string
  initialTab?: 'remotes' | 'tags' | 'identity'
  onClose: () => void
  onChanged: () => void
}

export const GitRepoSettingsModal: React.FC<GitRepoSettingsModalProps> = ({
  open,
  projectId,
  projectName,
  initialTab = 'remotes',
  onClose,
  onChanged
}) => {
  const { showToast } = useAppStore()
  const [tab, setTab] = useState<'remotes' | 'tags' | 'identity'>(initialTab)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  // Remotes
  const [remotes, setRemotes] = useState<GitRemoteInfo[]>([])
  const [newRemoteName, setNewRemoteName] = useState('origin')
  const [newRemoteUrl, setNewRemoteUrl] = useState('')
  const [editingRemote, setEditingRemote] = useState<string | null>(null)
  const [editingUrl, setEditingUrl] = useState('')

  // Tags
  const [tags, setTags] = useState<GitTagInfo[]>([])
  const [newTagName, setNewTagName] = useState('')
  const [newTagMsg, setNewTagMsg] = useState('')

  // Identity
  const [userCfg, setUserCfg] = useState<GitUserConfig | null>(null)
  const [userName, setUserName] = useState('')
  const [userEmail, setUserEmail] = useState('')
  const [scope, setScope] = useState<'local' | 'global'>('local')

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [r, t, u] = await Promise.all([
        window.sftpApi.gitListRemotes(projectId),
        window.sftpApi.gitListTags(projectId),
        window.sftpApi.gitGetUserConfig(projectId)
      ])
      setRemotes(r)
      setTags(t)
      setUserCfg(u)
      setUserName(u.localName || u.effectiveName)
      setUserEmail(u.localEmail || u.effectiveEmail)
      setNewRemoteName(r.some((x) => x.name === 'origin') ? '' : 'origin')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [projectId, showToast])

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setEditingRemote(null)
    setNewRemoteUrl('')
    setNewTagName('')
    setNewTagMsg('')
    void loadAll()
  }, [open, initialTab, loadAll])

  if (!open) return null

  const handleAddRemote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newRemoteName.trim() || !newRemoteUrl.trim()) return
    setBusy(true)
    try {
      await window.sftpApi.gitAddRemote(projectId, newRemoteName.trim(), newRemoteUrl.trim())
      showToast('success', `已添加远程仓库 ${newRemoteName.trim()}`)
      setNewRemoteName('')
      setNewRemoteUrl('')
      await loadAll()
      onChanged()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveRemoteUrl = async (name: string) => {
    if (!editingUrl.trim()) return
    setBusy(true)
    try {
      await window.sftpApi.gitSetRemoteUrl(projectId, name, editingUrl.trim())
      showToast('success', `已更新远程 ${name} 地址`)
      setEditingRemote(null)
      await loadAll()
      onChanged()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveRemote = async (name: string) => {
    if (!window.confirm(`确定要移除远程仓库「${name}」吗？`)) return
    setBusy(true)
    try {
      await window.sftpApi.gitRemoveRemote(projectId, name)
      showToast('info', `已移除远程仓库 ${name}`)
      await loadAll()
      onChanged()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTagName.trim()) return
    setBusy(true)
    try {
      await window.sftpApi.gitCreateTag(
        projectId,
        newTagName.trim(),
        undefined,
        newTagMsg.trim() || undefined
      )
      showToast('success', `已创建标签 ${newTagName.trim()}`)
      setNewTagName('')
      setNewTagMsg('')
      await loadAll()
      onChanged()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteTag = async (name: string) => {
    if (!window.confirm(`确定要删除本地标签「${name}」吗？`)) return
    setBusy(true)
    try {
      await window.sftpApi.gitDeleteTag(projectId, name)
      showToast('info', `已删除本地标签 ${name}`)
      await loadAll()
      onChanged()
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePushTag = async (name?: string) => {
    setBusy(true)
    try {
      await window.sftpApi.gitPushTag(projectId, name)
      showToast('success', name ? `已推送标签 ${name} 到远程` : '已推送全部标签到远程')
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!userName.trim() && !userEmail.trim()) {
      showToast('error', '请填写姓名或邮箱')
      return
    }
    setBusy(true)
    try {
      const updated = await window.sftpApi.gitSetUserConfig(
        projectId,
        userName.trim(),
        userEmail.trim(),
        scope
      )
      setUserCfg(updated)
      showToast('success', `已保存 Git 提交者身份（${scope === 'global' ? '全局' : '当前仓库'}）`)
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const inputCls =
    'w-full px-3 py-1.5 rounded-xl bg-ios-bg border border-ios-border text-xs text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 focus:border-ios-blue transition'

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-xl max-h-[82vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 ios-glass border-b border-ios-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-[14px] font-semibold text-ios-label truncate">
              Git 仓库管理 · {projectName}
            </h2>
            <div className="inline-flex p-0.5 rounded-full bg-ios-fill shrink-0">
              {(
                [
                  { id: 'remotes', label: '远程仓库', icon: Globe },
                  { id: 'tags', label: `标签 (${tags.length})`, icon: Tag },
                  { id: 'identity', label: '提交身份', icon: User }
                ] as const
              ).map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                      tab === item.id
                        ? 'bg-ios-card text-ios-label shadow-ios-pill'
                        : 'text-ios-secondary hover:text-ios-label'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs space-y-4">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-ios-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-ios-blue" />
              正在读取 Git 仓库配置...
            </div>
          ) : tab === 'remotes' ? (
            <>
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider px-1">
                  已配置远程仓库 ({remotes.length})
                </div>
                {remotes.length === 0 ? (
                  <div className="rounded-2xl bg-ios-card border border-ios-border p-5 text-center text-ios-tertiary">
                    尚未绑定远程仓库，可在下方添加 origin 地址（GitHub / Gitee / GitLab 等）
                  </div>
                ) : (
                  <div className="space-y-2">
                    {remotes.map((r) => (
                      <div
                        key={r.name}
                        className="rounded-2xl bg-ios-card border border-ios-border p-3 space-y-2 shadow-ios-card"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-ios-blue">{r.name}</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRemote(r.name)
                                setEditingUrl(r.fetchUrl)
                              }}
                              className="p-1 rounded-lg hover:bg-ios-fill text-ios-secondary hover:text-ios-label"
                              title="修改远程地址"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveRemote(r.name)}
                              className="p-1 rounded-lg hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                              title="移除远程仓库"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {editingRemote === r.name ? (
                          <div className="flex gap-2">
                            <input
                              value={editingUrl}
                              onChange={(e) => setEditingUrl(e.target.value)}
                              className={`${inputCls} flex-1 font-mono`}
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveRemoteUrl(r.name)}
                              className="px-3 py-1 rounded-xl bg-ios-blue text-white font-medium shrink-0"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingRemote(null)}
                              className="px-2.5 py-1 rounded-xl bg-ios-fill text-ios-secondary shrink-0"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <div className="font-mono text-[11px] text-ios-secondary break-all">
                            {r.fetchUrl}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form
                onSubmit={handleAddRemote}
                className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3 shadow-ios-card"
              >
                <div className="font-semibold text-ios-label">添加远程仓库</div>
                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-4">
                    <input
                      value={newRemoteName}
                      onChange={(e) => setNewRemoteName(e.target.value)}
                      placeholder="名称，如 origin"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="col-span-8">
                    <input
                      value={newRemoteUrl}
                      onChange={(e) => setNewRemoteUrl(e.target.value)}
                      placeholder="https://github.com/user/repo.git 或 git@..."
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy || !newRemoteName.trim() || !newRemoteUrl.trim()}
                    className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium disabled:opacity-40 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    添加远程
                  </button>
                </div>
              </form>
            </>
          ) : tab === 'tags' ? (
            <>
              <form
                onSubmit={handleCreateTag}
                className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-2.5 shadow-ios-card"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ios-label">在当前 HEAD 新建标签</span>
                  {tags.length > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePushTag()}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-ios-green/14 hover:bg-ios-green/22 text-[#1e8e3e] dark:text-[#30d158] text-[11px] font-medium transition"
                    >
                      <Send className="w-3 h-3" />
                      推送全部标签
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-5">
                    <input
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      placeholder="标签名，如 v1.3.0"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="col-span-7">
                    <input
                      value={newTagMsg}
                      onChange={(e) => setNewTagMsg(e.target.value)}
                      placeholder="附注说明（可选，留空创建轻量标签）"
                      className={inputCls}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy || !newTagName.trim()}
                    className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium disabled:opacity-40 transition"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    创建标签
                  </button>
                </div>
              </form>

              <div className="space-y-1.5">
                {tags.length === 0 ? (
                  <div className="rounded-2xl bg-ios-card border border-ios-border p-5 text-center text-ios-tertiary">
                    当前仓库暂无标签
                  </div>
                ) : (
                  tags.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-xl bg-ios-card border border-ios-border px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-ios-green/14 text-[#1e8e3e] dark:text-[#30d158] font-mono text-[11px] font-medium shrink-0">
                          {t.name}
                        </span>
                        <span className="font-mono text-[11px] text-ios-blue shrink-0">
                          {t.shortHash}
                        </span>
                        <span className="text-ios-secondary truncate">{t.subject}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePushTag(t.name)}
                          className="px-2.5 py-0.5 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue text-[11px] font-medium"
                          title="推送此标签到 origin"
                        >
                          推送
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteTag(t.name)}
                          className="p-1 rounded-full hover:bg-ios-red/15 text-ios-secondary hover:text-ios-red"
                          title="删除本地标签"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <form
              onSubmit={handleSaveIdentity}
              className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3.5 shadow-ios-card"
            >
              <div className="text-[11px] text-ios-secondary">
                当前生效身份：
                <span className="font-mono text-ios-label">
                  {userCfg?.effectiveName || '(未设置)'} &lt;{userCfg?.effectiveEmail || '未设置'}&gt;
                </span>
              </div>

              <div>
                <label className="block text-ios-secondary font-medium mb-1">用户名 (user.name)</label>
                <input
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="例如：Your Name"
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-ios-secondary font-medium mb-1">邮箱 (user.email)</label>
                <input
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  placeholder="例如：you@example.com"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <div className="inline-flex p-0.5 rounded-xl bg-ios-fill">
                  {(
                    [
                      { id: 'local', label: '仅当前仓库' },
                      { id: 'global', label: '系统全局 (--global)' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScope(opt.id)}
                      className={`px-3 py-1 rounded-[10px] text-[11px] font-medium transition ${
                        scope === opt.id
                          ? 'bg-ios-card text-ios-label shadow-ios-pill'
                          : 'text-ios-secondary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 px-4 py-1.5 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium disabled:opacity-40 transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  保存身份
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
