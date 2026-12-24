import crypto from 'crypto'
import fs from 'fs'
import {
  DEFAULT_IGNORE_PATTERNS,
  DEFAULT_SYNC_CONFIG,
  defaultPort,
  isNetworkProtocol,
  type AppSettings,
  type ImportApplyRequest,
  type ImportApplyResult,
  type ImportPreviewProjectItem,
  type ImportPreviewResult,
  type ProjectConfig,
  type ProjectExportMode,
  type ProjectExportRequest,
  type ProjectInput,
  type ProjectSyncConfig,
  type SftpAuthType,
  type TransferProtocol
} from '../../shared/types'
import { normalizeRemotePath, normalizeSmbPath } from './pathUtils'
import type { ProjectStore } from './projectStore'

export const BUNDLE_FORMAT = 'sftp-autosync-bundle'
export const BUNDLE_SCHEMA_VERSION = 1
const BUNDLE_AAD = Buffer.from('sftp-autosync-bundle:v1', 'utf8')
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const MIN_PASSPHRASE_LENGTH = 4

interface BundleProjectRecord {
  name: string
  localPath: string
  remotePath: string
  sftp: {
    protocol: TransferProtocol
    host: string
    port: number
    username: string
    authType: SftpAuthType
    privateKeyPath?: string
    secret?: string
  }
  sync: ProjectSyncConfig
}

interface BundleInnerPayload {
  projects: BundleProjectRecord[]
  settings?: Partial<AppSettings>
}

interface SanitizedExportBundle {
  format: typeof BUNDLE_FORMAT
  schemaVersion: number
  mode: 'sanitized'
  exportedAt: string
  appVersion: string
  projectCount: number
  hasSettings: boolean
  payload: BundleInnerPayload
}

interface EncryptedExportBundle {
  format: typeof BUNDLE_FORMAT
  schemaVersion: number
  mode: 'encrypted'
  exportedAt: string
  appVersion: string
  projectCount: number
  hasSettings: boolean
  kdf: {
    algorithm: 'scrypt'
    N: number
    r: number
    p: number
    salt: string
  }
  cipher: {
    algorithm: 'aes-256-gcm'
    iv: string
    tag: string
    data: string
  }
}

type ExportBundleFile = SanitizedExportBundle | EncryptedExportBundle

type ParsedBundleResult =
  | {
      status: 'ok'
      mode: ProjectExportMode
      exportedAt: string
      appVersion: string
      payload: BundleInnerPayload
    }
  | {
      status: 'requires-passphrase'
      mode: 'encrypted'
      exportedAt: string
      appVersion: string
      projectCount: number
      hasSettings: boolean
    }
  | {
      status: 'wrong-passphrase'
      mode: 'encrypted'
      exportedAt: string
      appVersion: string
      projectCount: number
      hasSettings: boolean
    }
  | {
      status: 'error'
      error: string
    }

function sanitizeSyncConfig(raw: unknown): ProjectSyncConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<ProjectSyncConfig>) : {}
  const patterns = Array.isArray(obj.ignorePatterns)
    ? obj.ignorePatterns.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [...DEFAULT_IGNORE_PATTERNS]

  return {
    autoWatch: typeof obj.autoWatch === 'boolean' ? obj.autoWatch : DEFAULT_SYNC_CONFIG.autoWatch,
    autoConnectOnStartup:
      typeof obj.autoConnectOnStartup === 'boolean'
        ? obj.autoConnectOnStartup
        : Boolean(DEFAULT_SYNC_CONFIG.autoConnectOnStartup),
    debounceMs: Math.max(100, Number(obj.debounceMs) || DEFAULT_SYNC_CONFIG.debounceMs),
    concurrency: Math.min(10, Math.max(1, Number(obj.concurrency) || DEFAULT_SYNC_CONFIG.concurrency)),
    deleteRemote:
      typeof obj.deleteRemote === 'boolean' ? obj.deleteRemote : DEFAULT_SYNC_CONFIG.deleteRemote,
    useGitignore:
      typeof obj.useGitignore === 'boolean' ? obj.useGitignore : DEFAULT_SYNC_CONFIG.useGitignore,
    ignorePatterns: patterns,
    burstThreshold: Math.max(10, Number(obj.burstThreshold) || DEFAULT_SYNC_CONFIG.burstThreshold)
  }
}

export function sanitizeSettingsPatch(raw: unknown): Partial<AppSettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const out: Partial<AppSettings> = {}

  if (typeof src.minimizeToTray === 'boolean') out.minimizeToTray = src.minimizeToTray
  if (typeof src.autoLaunch === 'boolean') out.autoLaunch = src.autoLaunch
  if (typeof src.notifyOnError === 'boolean') out.notifyOnError = src.notifyOnError
  if (typeof src.linkPaneNavigation === 'boolean') out.linkPaneNavigation = src.linkPaneNavigation
  if (src.theme === 'light' || src.theme === 'dark') out.theme = src.theme
  if (
    src.markdownImageDirMode === 'relative-assets' ||
    src.markdownImageDirMode === 'project-assets' ||
    src.markdownImageDirMode === 'custom'
  ) {
    out.markdownImageDirMode = src.markdownImageDirMode
  }
  if (typeof src.markdownCustomImageDir === 'string' && src.markdownCustomImageDir.trim()) {
    out.markdownCustomImageDir = src.markdownCustomImageDir.trim()
  }
  if (typeof src.markdownImageNamePattern === 'string' && src.markdownImageNamePattern.trim()) {
    out.markdownImageNamePattern = src.markdownImageNamePattern.trim()
  }

  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeProjectRecord(raw: unknown, allowSecret: boolean): BundleProjectRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const sftpRaw = obj.sftp && typeof obj.sftp === 'object' ? (obj.sftp as Record<string, unknown>) : null
  if (!sftpRaw) return null

  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!name) return null

  const protocol = (sftpRaw.protocol ?? 'sftp') as TransferProtocol
  if (protocol !== 'sftp' && protocol !== 'ftp' && protocol !== 'smb' && protocol !== 'git') {
    return null
  }

  const isNet = isNetworkProtocol(protocol)
  const host = isNet && typeof sftpRaw.host === 'string' ? sftpRaw.host.trim() : ''
  const username = isNet && typeof sftpRaw.username === 'string' ? sftpRaw.username.trim() : ''
  const remotePathRaw = typeof obj.remotePath === 'string' ? obj.remotePath.trim() : ''

  if (isNet && (!host || !username || !remotePathRaw)) return null
  if (protocol === 'smb' && !remotePathRaw) return null

  const authType: SftpAuthType = isNet && sftpRaw.authType === 'privateKey' ? 'privateKey' : 'password'
  if (protocol === 'ftp' && authType !== 'password') return null
  const portNum = Number(sftpRaw.port)
  const port = isNet
    ? Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535
      ? portNum
      : defaultPort(protocol)
    : 0
  const localPath = typeof obj.localPath === 'string' ? obj.localPath.trim() : ''
  const privateKeyPath =
    isNet && authType === 'privateKey' && typeof sftpRaw.privateKeyPath === 'string' && sftpRaw.privateKeyPath.trim()
      ? sftpRaw.privateKeyPath.trim()
      : undefined
  const secret =
    isNet && allowSecret && typeof sftpRaw.secret === 'string' && sftpRaw.secret.length > 0
      ? sftpRaw.secret
      : undefined

  const normalizedRemotePath =
    protocol === 'git'
      ? ''
      : protocol === 'smb'
        ? normalizeSmbPath(remotePathRaw)
        : normalizeRemotePath(remotePathRaw)

  return {
    name,
    localPath,
    remotePath: normalizedRemotePath,
    sftp: {
      protocol,
      host,
      port,
      username,
      authType,
      privateKeyPath,
      secret
    },
    sync: sanitizeSyncConfig(obj.sync)
  }
}

function targetSignature(
  protocol: TransferProtocol,
  host: string,
  port: number,
  username: string,
  remotePath: string,
  localPath = ''
): string {
  if (protocol === 'git') return `git:${localPath.trim().toLowerCase()}`
  if (protocol === 'smb') return `smb:${normalizeSmbPath(remotePath).toLowerCase()}`
  return `${protocol}:${host.trim().toLowerCase()}:${port}:${username.trim()}:${normalizeRemotePath(remotePath)}`
}

function findConflict(
  existingProjects: ProjectConfig[],
  candidate: BundleProjectRecord
): ImportPreviewProjectItem['conflictWith'] | undefined {
  const nameLower = candidate.name.trim().toLowerCase()
  const sig = targetSignature(
    candidate.sftp.protocol,
    candidate.sftp.host,
    candidate.sftp.port,
    candidate.sftp.username,
    candidate.remotePath,
    candidate.localPath
  )

  const nameMatch = existingProjects.find((p) => p.name.trim().toLowerCase() === nameLower)
  const targetMatch = existingProjects.find(
    (p) => (p.sftp.protocol ?? 'sftp') === candidate.sftp.protocol &&
      targetSignature(
        p.sftp.protocol ?? 'sftp',
        p.sftp.host,
        p.sftp.port,
        p.sftp.username,
        p.remotePath,
        p.localPath
      ) === sig
  )

  if (nameMatch && targetMatch && nameMatch.id === targetMatch.id) {
    return {
      projectId: nameMatch.id,
      projectName: nameMatch.name,
      reason: 'both'
    }
  }
  if (targetMatch) {
    return {
      projectId: targetMatch.id,
      projectName: targetMatch.name,
      reason: 'target'
    }
  }
  if (nameMatch) {
    return {
      projectId: nameMatch.id,
      projectName: nameMatch.name,
      reason: 'name'
    }
  }
  return undefined
}

function directoryExistsSafe(dirPath: string): boolean {
  if (!dirPath.trim()) return false
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function fileExistsSafe(filePath?: string): boolean {
  if (!filePath || !filePath.trim()) return false
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

function makeUniqueImportName(baseName: string, usedNamesLower: Set<string>): string {
  if (!usedNamesLower.has(baseName.trim().toLowerCase())) {
    usedNamesLower.add(baseName.trim().toLowerCase())
    return baseName.trim()
  }
  let candidate = `${baseName.trim()} (导入)`
  let counter = 2
  while (usedNamesLower.has(candidate.toLowerCase())) {
    candidate = `${baseName.trim()} (导入 ${counter})`
    counter++
  }
  usedNamesLower.add(candidate.toLowerCase())
  return candidate
}

export function buildExportBundleJson(
  store: ProjectStore,
  req: ProjectExportRequest,
  appVersion: string
): { json: string; exportedProjectCount: number; includedSettings: boolean } {
  const mode: ProjectExportMode = req.mode === 'encrypted' ? 'encrypted' : 'sanitized'
  if (mode === 'encrypted') {
    if (!req.passphrase || req.passphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new Error(`加密导出口令长度至少需要 ${MIN_PASSPHRASE_LENGTH} 个字符`)
    }
  }

  const wantedIds = new Set(req.projectIds)
  const allProjects = store.listProjects()
  const selectedProjects: BundleProjectRecord[] = []

  for (const pub of allProjects) {
    if (!wantedIds.has(pub.id)) continue
    const full = mode === 'encrypted' ? store.getProjectWithSecret(pub.id) ?? pub : pub
    const localPath = req.includeLocalPaths ? full.localPath : ''
    const privateKeyPath =
      full.sftp.authType === 'privateKey' && req.includeLocalPaths
        ? full.sftp.privateKeyPath
        : undefined

    const record: BundleProjectRecord = {
      name: full.name,
      localPath,
      remotePath: full.remotePath,
      sftp: {
        protocol: full.sftp.protocol ?? 'sftp',
        host: full.sftp.host,
        port: full.sftp.port,
        username: full.sftp.username,
        authType: full.sftp.authType,
        ...(privateKeyPath ? { privateKeyPath } : {}),
        ...(mode === 'encrypted' && full.sftp.secret ? { secret: full.sftp.secret } : {})
      },
      sync: sanitizeSyncConfig(full.sync)
    }
    selectedProjects.push(record)
  }

  const includedSettings = Boolean(req.includeSettings)
  if (selectedProjects.length === 0 && !includedSettings) {
    throw new Error('请至少选择一个项目或勾选「全局偏好设置」再导出')
  }

  const innerPayload: BundleInnerPayload = {
    projects: selectedProjects,
    ...(includedSettings ? { settings: store.getSettings() } : {})
  }

  const exportedAt = new Date().toISOString()

  if (mode === 'encrypted') {
    const salt = crypto.randomBytes(16)
    const iv = crypto.randomBytes(12)
    const key = crypto.scryptSync(req.passphrase!, salt, 32, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P
    })
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(BUNDLE_AAD)
    const plaintext = Buffer.from(JSON.stringify(innerPayload), 'utf8')
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()

    const bundle: EncryptedExportBundle = {
      format: BUNDLE_FORMAT,
      schemaVersion: BUNDLE_SCHEMA_VERSION,
      mode: 'encrypted',
      exportedAt,
      appVersion,
      projectCount: selectedProjects.length,
      hasSettings: includedSettings,
      kdf: {
        algorithm: 'scrypt',
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        salt: salt.toString('base64')
      },
      cipher: {
        algorithm: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        data: encrypted.toString('base64')
      }
    }
    return {
      json: JSON.stringify(bundle, null, 2),
      exportedProjectCount: selectedProjects.length,
      includedSettings
    }
  }

  const bundle: SanitizedExportBundle = {
    format: BUNDLE_FORMAT,
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    mode: 'sanitized',
    exportedAt,
    appVersion,
    projectCount: selectedProjects.length,
    hasSettings: includedSettings,
    payload: innerPayload
  }
  return {
    json: JSON.stringify(bundle, null, 2),
    exportedProjectCount: selectedProjects.length,
    includedSettings
  }
}

export function parseExportBundleJson(rawJson: string, passphrase?: string): ParsedBundleResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { status: 'error', error: '文件不是有效的 JSON 格式' }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { status: 'error', error: '配置文件格式无效' }
  }

  const doc = parsed as Partial<ExportBundleFile>
  if (doc.format !== BUNDLE_FORMAT) {
    return { status: 'error', error: '这不是 SFTP Auto-Sync 导出的项目配置文件' }
  }
  if (typeof doc.schemaVersion !== 'number' || doc.schemaVersion > BUNDLE_SCHEMA_VERSION) {
    return {
      status: 'error',
      error: `不支持的配置文件版本 (v${String(doc.schemaVersion ?? 'unknown')})，请先升级软件`
    }
  }

  const exportedAt = typeof doc.exportedAt === 'string' ? doc.exportedAt : ''
  const appVersion = typeof doc.appVersion === 'string' ? doc.appVersion : ''

  if (doc.mode === 'encrypted') {
    const encDoc = doc as Partial<EncryptedExportBundle>
    const projectCount = typeof encDoc.projectCount === 'number' ? encDoc.projectCount : 0
    const hasSettings = Boolean(encDoc.hasSettings)

    if (!passphrase) {
      return {
        status: 'requires-passphrase',
        mode: 'encrypted',
        exportedAt,
        appVersion,
        projectCount,
        hasSettings
      }
    }

    if (
      !encDoc.kdf ||
      encDoc.kdf.algorithm !== 'scrypt' ||
      !encDoc.cipher ||
      encDoc.cipher.algorithm !== 'aes-256-gcm'
    ) {
      return { status: 'error', error: '加密配置文件元数据损坏或不兼容' }
    }

    const N = Number(encDoc.kdf.N)
    const r = Number(encDoc.kdf.r)
    const p = Number(encDoc.kdf.p)
    if (
      !Number.isInteger(N) ||
      N < 1024 ||
      N > 65536 ||
      !Number.isInteger(r) ||
      r < 1 ||
      r > 16 ||
      !Number.isInteger(p) ||
      p < 1 ||
      p > 4
    ) {
      return { status: 'error', error: '加密参数超出安全范围，已拒绝解密' }
    }

    try {
      const salt = Buffer.from(encDoc.kdf.salt, 'base64')
      const iv = Buffer.from(encDoc.cipher.iv, 'base64')
      const tag = Buffer.from(encDoc.cipher.tag, 'base64')
      const data = Buffer.from(encDoc.cipher.data, 'base64')
      const key = crypto.scryptSync(passphrase, salt, 32, { N, r, p })
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(BUNDLE_AAD)
      decipher.setAuthTag(tag)
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
      const inner = JSON.parse(decrypted) as Partial<BundleInnerPayload>
      const projects = Array.isArray(inner.projects)
        ? inner.projects
            .map((item) => normalizeProjectRecord(item, true))
            .filter((item): item is BundleProjectRecord => item !== null)
        : []
      const settings = sanitizeSettingsPatch(inner.settings)
      return {
        status: 'ok',
        mode: 'encrypted',
        exportedAt,
        appVersion,
        payload: { projects, settings }
      }
    } catch {
      return {
        status: 'wrong-passphrase',
        mode: 'encrypted',
        exportedAt,
        appVersion,
        projectCount,
        hasSettings
      }
    }
  }

  if (doc.mode === 'sanitized') {
    const sanDoc = doc as Partial<SanitizedExportBundle>
    const inner = sanDoc.payload
    if (!inner || typeof inner !== 'object') {
      return { status: 'error', error: '配置文件缺少有效的数据内容' }
    }
    const projects = Array.isArray(inner.projects)
      ? inner.projects
          .map((item) => normalizeProjectRecord(item, false))
          .filter((item): item is BundleProjectRecord => item !== null)
      : []
    const settings = sanitizeSettingsPatch(inner.settings)
    return {
      status: 'ok',
      mode: 'sanitized',
      exportedAt,
      appVersion,
      payload: { projects, settings }
    }
  }

  return { status: 'error', error: '未知的导出模式，无法识别该配置文件' }
}

export function previewImportBundle(
  store: ProjectStore,
  filePath: string,
  rawJson: string,
  passphrase?: string
): ImportPreviewResult {
  const parsed = parseExportBundleJson(rawJson, passphrase)
  if (parsed.status === 'error') {
    return {
      filePath,
      requiresPassphrase: false,
      error: parsed.error,
      projects: [],
      hasSettings: false
    }
  }
  if (parsed.status === 'requires-passphrase' || parsed.status === 'wrong-passphrase') {
    return {
      filePath,
      requiresPassphrase: true,
      wrongPassphrase: parsed.status === 'wrong-passphrase',
      mode: 'encrypted',
      exportedAt: parsed.exportedAt,
      appVersion: parsed.appVersion,
      projectCount: parsed.projectCount,
      projects: [],
      hasSettings: parsed.hasSettings
    }
  }

  const existing = store.listProjects()
  const items: ImportPreviewProjectItem[] = parsed.payload.projects.map((item, index) => ({
    index,
    name: item.name,
    localPath: item.localPath,
    remotePath: item.remotePath,
    protocol: item.sftp.protocol,
    host: item.sftp.host,
    port: item.sftp.port,
    username: item.sftp.username,
    authType: item.sftp.authType,
    privateKeyPath: item.sftp.privateKeyPath,
    hasSecretInBundle: Boolean(item.sftp.secret),
    localPathExists: directoryExistsSafe(item.localPath),
    privateKeyExists:
      item.sftp.authType === 'privateKey' ? fileExistsSafe(item.sftp.privateKeyPath) : true,
    conflictWith: findConflict(existing, item),
    sync: item.sync
  }))

  return {
    filePath,
    requiresPassphrase: false,
    mode: parsed.mode,
    exportedAt: parsed.exportedAt,
    appVersion: parsed.appVersion,
    projectCount: items.length,
    projects: items,
    hasSettings: Boolean(parsed.payload.settings),
    settingsSummary: parsed.payload.settings
  }
}

export function applyImportBundle(
  store: ProjectStore,
  rawJson: string,
  req: ImportApplyRequest,
  saveProjectFn: (input: ProjectInput) => ProjectConfig,
  saveSettingsFn: (patch: Partial<AppSettings>) => AppSettings
): ImportApplyResult {
  const parsed = parseExportBundleJson(rawJson, req.passphrase)
  if (parsed.status === 'requires-passphrase') {
    throw new Error('该配置文件已加密，请先输入解密口令')
  }
  if (parsed.status === 'wrong-passphrase') {
    throw new Error('解密口令错误，请重新输入')
  }
  if (parsed.status === 'error') {
    throw new Error(parsed.error)
  }

  const existingProjects = store.listProjects()
  const usedNamesLower = new Set(existingProjects.map((p) => p.name.trim().toLowerCase()))

  let importedCount = 0
  let updatedCount = 0
  let skippedCount = 0
  const importedProjectIds: string[] = []

  for (const sel of req.selections) {
    const record = parsed.payload.projects[sel.index]
    if (!record) continue

    const conflict = findConflict(store.listProjects(), record)
    if (conflict && sel.strategy === 'skip') {
      skippedCount++
      continue
    }

    const effectiveLocalPath = (sel.localPathOverride ?? record.localPath).trim()
    if (!effectiveLocalPath) {
      throw new Error(`项目「${record.name}」未指定本地项目目录，请先选择目录后再导入`)
    }

    const effectiveKeyPath =
      record.sftp.authType === 'privateKey'
        ? (sel.privateKeyPathOverride ?? record.sftp.privateKeyPath ?? '').trim() || undefined
        : undefined

    if (conflict && sel.strategy === 'overwrite') {
      const existing = store.getProjectPublic(conflict.projectId)
      const saved = saveProjectFn({
        id: conflict.projectId,
        name: record.name,
        localPath: effectiveLocalPath,
        remotePath: record.remotePath,
        sftp: {
          protocol: record.sftp.protocol,
          host: record.sftp.host,
          port: record.sftp.port,
          username: record.sftp.username,
          authType: record.sftp.authType,
          privateKeyPath: effectiveKeyPath,
          // ProjectStore only retains a saved secret for the same login.
          secret: record.sftp.secret || undefined,
          hasSecret: record.sftp.secret ? true : existing?.sftp.hasSecret
        },
        sync: record.sync
      })
      usedNamesLower.add(saved.name.trim().toLowerCase())
      updatedCount++
      importedProjectIds.push(saved.id)
      continue
    }

    const finalName = makeUniqueImportName(record.name, usedNamesLower)
    const saved = saveProjectFn({
      name: finalName,
      localPath: effectiveLocalPath,
      remotePath: record.remotePath,
      sftp: {
        protocol: record.sftp.protocol,
        host: record.sftp.host,
        port: record.sftp.port,
        username: record.sftp.username,
        authType: record.sftp.authType,
        privateKeyPath: effectiveKeyPath,
        secret: record.sftp.secret || undefined,
        hasSecret: Boolean(record.sftp.secret)
      },
      sync: record.sync
    })
    importedCount++
    importedProjectIds.push(saved.id)
  }

  let settingsImported = false
  if (req.importSettings && parsed.payload.settings) {
    saveSettingsFn(parsed.payload.settings)
    settingsImported = true
  }

  return {
    importedCount,
    updatedCount,
    skippedCount,
    settingsImported,
    importedProjectIds
  }
}
