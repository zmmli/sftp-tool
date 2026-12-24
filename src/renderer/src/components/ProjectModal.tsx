import React, { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Fingerprint,
  FolderOpen,
  FolderSearch,
  KeyRound,
  Loader2,
  ShieldAlert,
  X,
  XCircle
} from 'lucide-react'
import {
  DEFAULT_IGNORE_PATTERNS,
  DEFAULT_SYNC_CONFIG,
  defaultPort,
  sameLogin,
  type ProjectInput,
  type SftpAuthType,
  type SftpConnectionConfig,
  type TransferProtocol
} from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { IosSwitch } from './IosSwitch'
import { RemoteDirPickerModal } from './RemoteDirPickerModal'

export const ProjectModal: React.FC = () => {
  const { projectModalOpen, editingProject, closeProjectModal, saveProject } = useAppStore()

  const [name, setName] = useState('')
  const [localPath, setLocalPath] = useState('')
  const [remotePath, setRemotePath] = useState('/var/www/app')
  const [protocol, setProtocol] = useState<TransferProtocol>('sftp')
  const isFtp = protocol === 'ftp'
  const isSmb = protocol === 'smb'
  const isGitOnly = protocol === 'git'
  const isNetwork = protocol === 'sftp' || protocol === 'ftp'
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [authType, setAuthType] = useState<SftpAuthType>('password')
  const [secret, setSecret] = useState('')
  const [privateKeyPath, setPrivateKeyPath] = useState('')
  const [autoWatch, setAutoWatch] = useState(true)
  const [autoConnectOnStartup, setAutoConnectOnStartup] = useState(false)
  const [debounceMs, setDebounceMs] = useState('350')
  const [concurrency, setConcurrency] = useState('3')
  const [burstThreshold, setBurstThreshold] = useState('50')
  const [deleteRemote, setDeleteRemote] = useState(false)
  const [useGitignore, setUseGitignore] = useState(true)
  const [ignoreText, setIgnoreText] = useState(DEFAULT_IGNORE_PATTERNS.join('\n'))

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [remotePickerOpen, setRemotePickerOpen] = useState(false)
  const [trustedFingerprint, setTrustedFingerprint] = useState<string | null>(null)

  const connection = useMemo<SftpConnectionConfig>(() => {
    const config: SftpConnectionConfig = {
      protocol,
      host: isNetwork ? host.trim() : '',
      port: isNetwork ? Number(port) || defaultPort(protocol) : 0,
      username: isNetwork ? username.trim() : '',
      authType: isNetwork ? authType : 'password',
      secret: isNetwork ? secret || undefined : undefined,
      privateKeyPath: isNetwork && authType === 'privateKey' ? privateKeyPath.trim() : undefined
    }
    config.hasSecret = Boolean(
      isNetwork && editingProject?.sftp.hasSecret && sameLogin(editingProject.sftp, config)
    )
    return config
  }, [protocol, isNetwork, host, port, username, authType, secret, privateKeyPath, editingProject])

  useEffect(() => {
    if (!projectModalOpen) return
    setProtocol(editingProject?.sftp.protocol ?? 'sftp')
    setRemotePickerOpen(false)
    setTestResult(null)
    setErrorMsg('')
    if (editingProject) {
      setName(editingProject.name)
      setLocalPath(editingProject.localPath)
      setRemotePath(editingProject.remotePath)
      setHost(editingProject.sftp.host)
      setPort(String(editingProject.sftp.port))
      setUsername(editingProject.sftp.username)
      setAuthType(editingProject.sftp.authType)
      setSecret('')
      setPrivateKeyPath(editingProject.sftp.privateKeyPath ?? '')
      setAutoWatch(editingProject.sync.autoWatch)
      setAutoConnectOnStartup(Boolean(editingProject.sync.autoConnectOnStartup))
      setDebounceMs(String(editingProject.sync.debounceMs))
      setConcurrency(String(editingProject.sync.concurrency))
      setBurstThreshold(String(editingProject.sync.burstThreshold))
      setDeleteRemote(editingProject.sync.deleteRemote)
      setUseGitignore(editingProject.sync.useGitignore)
      setIgnoreText(editingProject.sync.ignorePatterns.join('\n'))
    } else {
      setName('')
      setLocalPath('')
      setRemotePath('/var/www/app')
      setHost('')
      setPort('22')
      setUsername('root')
      setAuthType('password')
      setSecret('')
      setPrivateKeyPath('')
      setAutoWatch(DEFAULT_SYNC_CONFIG.autoWatch)
      setAutoConnectOnStartup(Boolean(DEFAULT_SYNC_CONFIG.autoConnectOnStartup))
      setDebounceMs(String(DEFAULT_SYNC_CONFIG.debounceMs))
      setConcurrency(String(DEFAULT_SYNC_CONFIG.concurrency))
      setBurstThreshold(String(DEFAULT_SYNC_CONFIG.burstThreshold))
      setDeleteRemote(DEFAULT_SYNC_CONFIG.deleteRemote)
      setUseGitignore(DEFAULT_SYNC_CONFIG.useGitignore)
      setIgnoreText(DEFAULT_IGNORE_PATTERNS.join('\n'))
    }
  }, [projectModalOpen, editingProject])

  useEffect(() => {
    if (!projectModalOpen) return
    const h = host.trim()
    const p = Number(port) || 22
    if (!h || protocol !== 'sftp') {
      setTrustedFingerprint(null)
      return
    }
    let cancelled = false
    void window.sftpApi.getHostKeyFingerprint(h, p).then((fp) => {
      if (!cancelled) setTrustedFingerprint(fp)
    })
    return () => {
      cancelled = true
    }
  }, [projectModalOpen, protocol, host, port, testResult])

  useEffect(() => setTestResult(null), [connection])

  if (!projectModalOpen) return null

  const changeProtocol = (next: TransferProtocol) => {
    if (next === protocol) return
    setProtocol(next)
    const original = editingProject?.sftp
    const restore = original && (original.protocol ?? 'sftp') === next
    setPort(String(restore ? original.port : defaultPort(next)))
    setAuthType(restore ? original.authType : 'password')
    setPrivateKeyPath(restore ? original.privateKeyPath ?? '' : '')
    setSecret('')
    setErrorMsg('')
    setTestResult(null)
    if (!editingProject) {
      if (next === 'ftp') {
        if (username === 'root') setUsername('')
        if (remotePath === '/var/www/app') setRemotePath('/')
      } else if (next === 'smb') {
        setRemotePath('')
      } else if (next === 'git') {
        setRemotePath('')
      } else {
        if (!username) setUsername('root')
        if (!remotePath || remotePath === '/') setRemotePath('/var/www/app')
      }
    } else if (next === 'smb' && !restore && remotePath.startsWith('/var/')) {
      setRemotePath('')
    }
  }

  const handlePickSmbFolder = async () => {
    const picked = await window.sftpApi.pickFolder()
    if (picked) {
      setRemotePath(picked)
      setTestResult(null)
    }
  }

  const handlePickFolder = async () => {
    const picked = await window.sftpApi.pickFolder()
    if (picked) {
      setLocalPath(picked)
      if (!name.trim()) {
        const parts = picked.split(/[\\/]/).filter(Boolean)
        if (parts.length > 0) setName(parts[parts.length - 1])
      }
    }
  }

  const handlePickKey = async () => {
    const picked = await window.sftpApi.pickKeyFile()
    if (picked) setPrivateKeyPath(picked)
  }

  const handleOpenRemotePicker = () => {
    if (isSmb) {
      if (!remotePath.trim()) {
        void handlePickSmbFolder()
        return
      }
      setErrorMsg('')
      setRemotePickerOpen(true)
      return
    }
    if (!host.trim() || !username.trim()) {
      setErrorMsg('请先填写下方的服务器地址与用户名，再连接浏览远程目录')
      return
    }
    if (authType === 'privateKey' && !privateKeyPath.trim()) {
      setErrorMsg('请先选择 SSH 私钥文件，再连接浏览远程目录')
      return
    }
    setErrorMsg('')
    setRemotePickerOpen(true)
  }

  const handleTest = async () => {
    if (isNetwork && (!host.trim() || !username.trim())) {
      setTestResult({ ok: false, message: '请先填写主机地址与用户名' })
      return
    }
    if (isSmb && !remotePath.trim()) {
      setTestResult({ ok: false, message: '请先选择或填写 SMB 挂载盘目标目录' })
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.sftpApi.testConnection(
        editingProject?.id,
        connection,
        remotePath.trim() || (isSmb ? '' : '/')
      )
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !localPath.trim()) {
      setErrorMsg('请填写项目名称和本地项目根目录')
      return
    }
    if (isSmb && !remotePath.trim()) {
      setErrorMsg('请填写或选择 SMB 挂载盘目标目录')
      return
    }
    if (isNetwork && (!remotePath.trim() || !host.trim() || !username.trim())) {
      setErrorMsg('请填写完整的远程目录及服务器连接信息')
      return
    }
    if (isNetwork && authType === 'privateKey' && !privateKeyPath.trim()) {
      setErrorMsg('请选择 SSH 私钥文件')
      return
    }

    setSaving(true)
    setErrorMsg('')
    try {
      const payload: ProjectInput = {
        id: editingProject?.id,
        name: name.trim(),
        localPath: localPath.trim(),
        remotePath: isGitOnly ? '' : remotePath.trim(),
        sftp: connection,
        sync: {
          autoWatch: isGitOnly ? false : autoWatch,
          autoConnectOnStartup: isGitOnly ? false : autoConnectOnStartup,
          debounceMs: Math.max(100, Number(debounceMs) || 350),
          concurrency: isFtp ? 1 : Math.min(10, Math.max(1, Number(concurrency) || 3)),
          burstThreshold: Math.max(10, Number(burstThreshold) || 50),
          deleteRemote: isGitOnly ? false : deleteRemote,
          useGitignore,
          ignorePatterns: ignoreText
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        }
      }
      await saveProject(payload)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const inputCls =
    'w-full px-3 py-2 rounded-xl bg-ios-bg border border-ios-border text-ios-label placeholder:text-ios-tertiary focus:outline-none focus:ring-2 focus:ring-ios-blue/40 focus:border-ios-blue transition'

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-ios-bg border border-ios-border rounded-3xl shadow-ios-float w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* iOS Sheet Header */}
        <div className="px-6 py-4 ios-glass border-b border-ios-border flex items-center justify-between shrink-0">
          <h2 className="text-[15px] font-semibold text-ios-label">
            {editingProject ? `编辑项目 · ${editingProject.name}` : '新建同步项目'}
          </h2>
          <button
            onClick={closeProjectModal}
            className="w-7 h-7 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-secondary hover:text-ios-label flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-5 text-xs">
          {/* Group 1: Project paths */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider px-1">
              项目目录映射
            </h3>
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3 shadow-ios-card">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-ios-label">工作模式</span>
                <div className="inline-flex p-0.5 rounded-xl bg-ios-fill" role="group" aria-label="工作模式">
                  {(
                    [
                      { id: 'sftp', label: 'SFTP' },
                      { id: 'ftp', label: 'FTP' },
                      { id: 'smb', label: 'SMB' },
                      { id: 'git', label: '纯 Git' }
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      disabled={testing}
                      aria-pressed={protocol === mode.id}
                      onClick={() => changeProtocol(mode.id)}
                      className={`px-4 py-1.5 rounded-[10px] font-medium transition ${
                        protocol === mode.id ? 'bg-ios-card text-ios-blue shadow-ios-pill' : 'text-ios-secondary'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
              {isFtp && (
                <div className="flex items-center gap-2 rounded-xl bg-ios-orange/10 px-3 py-2 text-ios-label">
                  <ShieldAlert className="w-4 h-4 text-ios-orange shrink-0" />
                  普通 FTP 使用被动模式，密码和文件以明文传输。请仅在可信网络中使用。
                </div>
              )}
              {isSmb && (
                <div className="flex items-center gap-2 rounded-xl bg-ios-blue/10 px-3 py-2 text-ios-label">
                  <FolderOpen className="w-4 h-4 text-ios-blue shrink-0" />
                  SMB 模式直接读写系统已挂载的共享盘或网络路径（如 <code className="font-mono">Z:\project</code>、<code className="font-mono">\\nas\share\app</code> 或 <code className="font-mono">/Volumes/share/app</code>），无需填写账号密码。
                </div>
              )}
              {isGitOnly && (
                <div className="flex items-center gap-2 rounded-xl bg-ios-green/10 px-3 py-2 text-ios-label">
                  <CheckCircle2 className="w-4 h-4 text-ios-green shrink-0" />
                  纯 Git 模式只需指定本地项目文件夹，无需连接任何服务器，直接用于代码编辑与 Git 管理。
                </div>
              )}
              {editingProject && !sameLogin(editingProject.sftp, connection) && (
                <p className="text-ios-secondary">
                  模式或连接信息已更改。保存后会停止原连接和待同步任务，请重新连接。
                </p>
              )}
              <div>
                <label className="block text-ios-secondary font-medium mb-1">项目名称</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：my-ai-backend"
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-ios-secondary font-medium mb-1">本地项目根目录</label>
                <div className="flex gap-2">
                  <input
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder="例如：D:\work\my-project"
                    className={`${inputCls} flex-1 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={handlePickFolder}
                    className="px-3.5 py-2 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium inline-flex items-center gap-1.5 shrink-0 transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-ios-blue" />
                    选择目录
                  </button>
                </div>
              </div>

              {!isGitOnly && (
                <div>
                  <label className="block text-ios-secondary font-medium mb-1">
                    {isSmb ? 'SMB 挂载盘目标目录' : '远程目标目录'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={remotePath}
                      onChange={(e) => {
                        setRemotePath(e.target.value)
                        setTestResult(null)
                      }}
                      placeholder={
                        isSmb
                          ? '例如：Z:\\projects\\app 或 \\\\nas\\share\\app'
                          : isFtp
                            ? '例如：/public_html'
                            : '例如：/var/www/my-project'
                      }
                      className={`${inputCls} flex-1 font-mono`}
                    />
                    {isSmb ? (
                      <>
                        <button
                          type="button"
                          onClick={handlePickSmbFolder}
                          className="px-3.5 py-2 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium inline-flex items-center gap-1.5 shrink-0 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-ios-green" />
                          选择挂载盘
                        </button>
                        <button
                          type="button"
                          onClick={handleTest}
                          disabled={testing}
                          className="px-3.5 py-2 rounded-xl bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue font-medium inline-flex items-center gap-1.5 shrink-0 transition"
                        >
                          {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          测试访问
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handleOpenRemotePicker}
                        className="px-3.5 py-2 rounded-xl bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue font-medium inline-flex items-center gap-1.5 shrink-0 transition"
                        title="连接服务器并选择远程目录"
                      >
                        <FolderSearch className="w-3.5 h-3.5" />
                        浏览远程
                      </button>
                    )}
                  </div>
                  {isSmb && testResult ? (
                    <p
                      className={`mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium ${
                        testResult.ok ? 'text-[#1e8e3e] dark:text-[#30d158]' : 'text-ios-red'
                      }`}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{testResult.message}</span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-ios-tertiary">
                      {isSmb
                        ? '请先在操作系统中挂载 SMB 共享盘，再选择或粘贴目标目录路径'
                        : '填好下方连接信息后，可点击「浏览远程」选择服务器目录'}
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Group 2: Server connection */}
          {isNetwork && (
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider px-1">
              {protocol.toUpperCase()} 连接（系统钥匙串 / DPAPI 本地加密保存）
            </h3>
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-3.5 shadow-ios-card">
              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-6">
                  <label className="block text-ios-secondary font-medium mb-1">服务器地址</label>
                  <input
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="192.168.1.100 或 example.com"
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-ios-secondary font-medium mb-1">端口</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    placeholder={String(defaultPort(protocol))}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div className="col-span-4">
                  <label className="block text-ios-secondary font-medium mb-1">用户名</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={isFtp ? 'FTP 用户名' : 'root / ubuntu'}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>

              {!isFtp && (
                <div className="inline-flex p-0.5 rounded-xl bg-ios-fill">
                  {(['password', 'privateKey'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={authType === mode}
                      onClick={() => {
                        if (authType !== mode) setSecret('')
                        setAuthType(mode)
                      }}
                      className={`px-4 py-1.5 rounded-[10px] text-xs font-medium transition ${
                        authType === mode ? 'bg-ios-card text-ios-label shadow-ios-pill' : 'text-ios-secondary'
                      }`}
                    >
                      {mode === 'password' ? '密码认证' : 'SSH 私钥认证'}
                    </button>
                  ))}
                </div>
              )}

              {authType === 'privateKey' && (
                <div>
                  <label className="block text-ios-secondary font-medium mb-1">SSH 私钥文件</label>
                  <div className="flex gap-2">
                    <input
                      value={privateKeyPath}
                      onChange={(e) => setPrivateKeyPath(e.target.value)}
                      placeholder="例如：C:\Users\Administrator\.ssh\id_ed25519"
                      className={`${inputCls} flex-1 font-mono`}
                    />
                    <button
                      type="button"
                      onClick={handlePickKey}
                      className="px-3.5 py-2 rounded-xl bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium inline-flex items-center gap-1.5 shrink-0 transition"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-ios-blue" />
                      选择私钥
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-ios-secondary font-medium mb-1">
                  {authType === 'password' ? '登录密码' : '私钥口令 Passphrase（可选）'}
                </label>
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={
                    connection.hasSecret
                      ? '已加密保存，留空则沿用原凭证'
                      : authType === 'password'
                        ? `输入 ${protocol.toUpperCase()} 密码`
                        : '无口令可留空'
                  }
                  className={inputCls}
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing}
                    className="px-4 py-1.5 rounded-full bg-ios-blue/12 hover:bg-ios-blue/20 text-ios-blue font-medium inline-flex items-center gap-1.5 transition"
                  >
                    {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    测试连接
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenRemotePicker}
                    className="px-4 py-1.5 rounded-full bg-ios-green/14 hover:bg-ios-green/22 text-[#1e8e3e] dark:text-[#30d158] font-medium inline-flex items-center gap-1.5 transition"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    连接并选择远程目录
                  </button>
                </div>
                {testResult && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      testResult.ok ? 'text-[#1e8e3e] dark:text-[#30d158]' : 'text-ios-red'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{testResult.message}</span>
                  </span>
                )}
              </div>

              {!isFtp && trustedFingerprint && (
                <div className="pt-2 border-t border-ios-border flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0 text-ios-secondary">
                    <Fingerprint className="w-3.5 h-3.5 text-ios-green shrink-0" />
                    <span className="shrink-0">已信任 SSH 指纹：</span>
                    <span className="font-mono text-ios-label truncate" title={trustedFingerprint}>
                      {trustedFingerprint}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = window.confirm(
                        `确定重置 ${host.trim()}:${Number(port) || 22} 的已信任 SSH 主机指纹吗？（仅在服务器重装或更换密钥时使用）`
                      )
                      if (!ok) return
                      await window.sftpApi.resetHostKey(host.trim(), Number(port) || 22)
                      setTrustedFingerprint(null)
                      setTestResult({ ok: true, message: '已重置 SSH 信任指纹，下次连接将重新记录' })
                    }}
                    className="px-2.5 py-0.5 rounded-full bg-ios-orange/14 hover:bg-ios-orange/22 text-[#c96a00] dark:text-[#ff9f0a] font-medium shrink-0 transition"
                  >
                    重置信任指纹
                  </button>
                </div>
              )}
            </div>
          </section>
          )}

          {/* Group 3: AI Sync & Safety */}
          {!isGitOnly && (
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold text-ios-tertiary uppercase tracking-wider px-1">
              监听同步与安全策略
            </h3>
            <div className="rounded-2xl bg-ios-card border border-ios-border p-4 space-y-4 shadow-ios-card">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-ios-secondary font-medium mb-1">防抖合并 (ms)</label>
                  <input
                    type="number"
                    min={100}
                    value={debounceMs}
                    onChange={(e) => setDebounceMs(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-ios-secondary font-medium mb-1">上传并发数</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={isFtp ? '1' : concurrency}
                    disabled={isFtp}
                    title={isFtp ? '同一个 FTP 连接按顺序传输文件' : undefined}
                    onChange={(e) => setConcurrency(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-ios-secondary font-medium mb-1">熔断阈值（个/2s）</label>
                  <input
                    type="number"
                    min={10}
                    value={burstThreshold}
                    onChange={(e) => setBurstThreshold(e.target.value)}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>

              <div className="divide-y divide-ios-border rounded-xl bg-ios-bg border border-ios-border px-3.5">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-ios-label">软件启动时自动连接</div>
                    <div className="text-[11px] text-ios-tertiary">
                      配合「开机自动启动」实现开机后自动连接到目标目录
                    </div>
                  </div>
                  <IosSwitch
                    size="sm"
                    checked={autoConnectOnStartup}
                    onChange={setAutoConnectOnStartup}
                  />
                </div>

                <div className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-ios-label">启动自动连接时同步开启监听</div>
                    <div className="text-[11px] text-ios-tertiary">
                      手动点击顶部「连接」按钮仅建立连接，监听可通过顶部开关随时启停
                    </div>
                  </div>
                  <IosSwitch size="sm" checked={autoWatch} onChange={setAutoWatch} />
                </div>

                <div className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-ios-label">自动读取项目 .gitignore</div>
                    <div className="text-[11px] text-ios-tertiary">
                      自动跳过版本库忽略的依赖与构建产物，并支持热重载
                    </div>
                  </div>
                  <IosSwitch size="sm" checked={useGitignore} onChange={setUseGitignore} />
                </div>

                <div className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-ios-label inline-flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-ios-orange" />
                      本地删除时同步删除远程文件
                    </div>
                    <div className="text-[11px] text-ios-tertiary">
                      默认关闭（安全模式），防止 AI 重构删文件误删线上文件
                    </div>
                  </div>
                  <IosSwitch size="sm" checked={deleteRemote} onChange={setDeleteRemote} />
                </div>
              </div>

              <div>
                <label className="block text-ios-secondary font-medium mb-1">
                  自定义忽略规则（同时作用于本地与远程目录，每行一条，支持 gitignore 语法）
                </label>
                <textarea
                  rows={4}
                  value={ignoreText}
                  onChange={(e) => setIgnoreText(e.target.value)}
                  className={`${inputCls} font-mono text-xs`}
                />
              </div>
            </div>
          </section>
          )}

          {errorMsg && (
            <div className="text-ios-red bg-ios-red/12 border border-ios-red/25 rounded-2xl px-4 py-2.5 font-medium">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={closeProjectModal}
              className="px-5 py-2 rounded-full bg-ios-fill hover:bg-ios-fill-strong text-ios-label font-medium transition"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2 rounded-full bg-ios-blue hover:brightness-110 text-white font-medium shadow-sm inline-flex items-center gap-1.5 transition"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editingProject ? '保存修改' : '创建项目'}
            </button>
          </div>
        </form>
      </div>

      <RemoteDirPickerModal
        open={remotePickerOpen}
        projectId={editingProject?.id}
        sftp={connection}
        initialPath={remotePath.trim() || '/'}
        onClose={() => setRemotePickerOpen(false)}
        onSelect={(picked) => {
          setRemotePath(picked)
          setRemotePickerOpen(false)
          setTestResult({ ok: true, message: `已指定远程目标目录：${picked}` })
        }}
      />
    </div>
  )
}
