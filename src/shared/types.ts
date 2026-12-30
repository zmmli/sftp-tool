export type SftpAuthType = 'password' | 'privateKey'

const PROTOCOL_LABELS = {
  sftp: 'SFTP',
  ftp: 'FTP',
  smb: 'SMB',
  git: 'Git',
  svn: 'SVN'
} as const

export type TransferProtocol = keyof typeof PROTOCOL_LABELS
export const PROJECT_MODES = Object.keys(PROTOCOL_LABELS) as TransferProtocol[]

export function isTransferProtocol(value: unknown): value is TransferProtocol {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROTOCOL_LABELS, value)
}

export interface SftpConnectionConfig {
  /** Older projects and backups omit protocol and always use SFTP. */
  protocol?: TransferProtocol
  host: string
  port: number
  username: string
  authType: SftpAuthType
  /** Password or private key passphrase (only sent over IPC on create/update, stored encrypted on disk) */
  secret?: string
  /** Whether a secret is already saved on disk (sent to renderer instead of plaintext secret) */
  hasSecret?: boolean
  privateKeyPath?: string
}

export function isLocalOnlyProtocol(protocol?: TransferProtocol): protocol is 'git' | 'svn' {
  return protocol === 'git' || protocol === 'svn'
}

export function isRemoteSyncProtocol(protocol: TransferProtocol = 'sftp'): boolean {
  return !isLocalOnlyProtocol(protocol)
}

export function isNetworkProtocol(protocol: TransferProtocol = 'sftp'): boolean {
  return protocol === 'sftp' || protocol === 'ftp'
}

export function defaultPort(protocol: TransferProtocol = 'sftp'): number {
  if (protocol === 'ftp') return 21
  if (!isNetworkProtocol(protocol)) return 0
  return 22
}

export function protocolLabel(config: Pick<SftpConnectionConfig, 'protocol'>): string {
  return PROTOCOL_LABELS[config.protocol ?? 'sftp']
}

/** Never forward stored credentials to a different server, account or protocol. */
export function sameLogin(a: SftpConnectionConfig, b: SftpConnectionConfig): boolean {
  const pa = a.protocol ?? 'sftp'
  const pb = b.protocol ?? 'sftp'
  if (pa !== pb) return false
  if (!isNetworkProtocol(pa)) return true
  return (
    a.host.trim().toLowerCase() === b.host.trim().toLowerCase() &&
    (a.port || defaultPort(pa)) === (b.port || defaultPort(pb)) &&
    a.username.trim() === b.username.trim() &&
    a.authType === b.authType &&
    (a.authType !== 'privateKey' || a.privateKeyPath === b.privateKeyPath)
  )
}

export interface ProjectSyncConfig {
  autoWatch: boolean
  autoConnectOnStartup?: boolean
  debounceMs: number
  concurrency: number
  deleteRemote: boolean
  useGitignore: boolean
  ignorePatterns: string[]
  burstThreshold: number
}

export interface ProjectConfig {
  id: string
  name: string
  localPath: string
  remotePath: string
  sftp: SftpConnectionConfig
  sync: ProjectSyncConfig
  createdAt: string
  updatedAt: string
}

export type ProjectInput = Omit<ProjectConfig, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'

export interface ProjectRuntimeStatus {
  projectId: string
  connectionState: ConnectionState
  connectionError?: string
  watching: boolean
  paused: boolean
  burstPaused: boolean
  burstPendingCount: number
  pendingCount: number
  activeCount: number
  failedCount: number
  lastSyncAt?: string
}

export type FileSyncBadge = 'synced' | 'queued' | 'uploading' | 'failed' | 'ignored' | 'none'

export interface FileTreeNode {
  name: string
  /** POSIX-style relative path from project root (e.g. "src/app.ts") */
  relPath: string
  /** Full local or remote path */
  fullPath: string
  isDirectory: boolean
  size: number
  mtimeMs: number
  syncBadge?: FileSyncBadge
  ignored?: boolean
}

export type SyncDirection = 'upload' | 'download' | 'delete' | 'system'
export type SyncLogLevel = 'info' | 'success' | 'warn' | 'error'

export interface SyncLogEntry {
  id: string
  projectId: string
  timestamp: string
  direction: SyncDirection
  level: SyncLogLevel
  relPath?: string
  message: string
  size?: number
  durationMs?: number
  error?: string
}

export type QueueItemStatus = 'queued' | 'running' | 'failed'

export interface QueueTaskSnapshot {
  id: string
  projectId: string
  relPath: string
  action: 'upload' | 'delete'
  status: QueueItemStatus
  attempts: number
  enqueuedAt: string
  error?: string
}

export interface DiffLineItem {
  type: 'equal' | 'add' | 'remove'
  leftLineNumber?: number
  rightLineNumber?: number
  leftText?: string
  rightText?: string
}

export interface FileDiffResult {
  relPath: string
  localExists: boolean
  remoteExists: boolean
  isBinary: boolean
  tooLarge: boolean
  reason?: string
  localSize?: number
  remoteSize?: number
  localMtimeMs?: number
  remoteMtimeMs?: number
  localContent?: string
  remoteContent?: string
  identical: boolean
  rows: DiffLineItem[]
}

export interface FullSyncDiffItem {
  relPath: string
  localSize: number
  remoteSize?: number
  reason: 'new' | 'modified'
}

export interface RemoteSyncDiffItem {
  relPath: string
  remoteSize: number
  localSize?: number
  reason: 'new' | 'modified'
}

export interface DownloadPathsResult {
  downloadedCount: number
  skippedCount: number
  failedCount: number
  errors: string[]
}

export interface DownloadProgressPayload {
  projectId: string
  done: number
  total: number
  currentRelPath?: string
}

export interface GitChangeItem {
  path: string
  origPath?: string
  indexStatus: string
  worktreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  deleted: boolean
  conflicted?: boolean
}

export interface GitBranchInfo {
  name: string
  current: boolean
  remote: boolean
  upstream?: string
  track?: string
}

export interface GitCommitSummary {
  hash: string
  shortHash: string
  subject: string
  author: string
  relativeTime: string
  dateIso: string
  refs: string[]
}

export interface GitCommitFile {
  status: string
  path: string
  oldPath?: string
}

export interface GitStashItem {
  ref: string
  hash: string
  message: string
  relativeTime: string
}

export interface GitTagInfo {
  name: string
  shortHash: string
  subject: string
}

export interface GitRemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface GitUserConfig {
  localName: string
  localEmail: string
  effectiveName: string
  effectiveEmail: string
}

export type GitResetMode = 'soft' | 'mixed' | 'hard'

export interface GitStatusResult {
  isRepo: boolean
  gitAvailable: boolean
  branch: string
  headCommit?: string
  upstream?: string
  ahead: number
  behind: number
  staged: GitChangeItem[]
  unstaged: GitChangeItem[]
  conflicted: GitChangeItem[]
  ignoredPaths?: string[]
  ignoredStaged?: string[]
  isMerging: boolean
  totalChanges: number
  error?: string
}

export interface GitDiffResult {
  path: string
  staged: boolean
  isBinary: boolean
  tooLarge: boolean
  reason?: string
  oldLabel: string
  newLabel: string
  identical: boolean
  rows: DiffLineItem[]
}

export interface GitSafeOpResult {
  ok: boolean
  output: string
  sftpAutoPaused: boolean
  message: string
}

export type SvnResolveAccept = 'working' | 'base' | 'mine-full' | 'theirs-full'

export interface SvnCredentials {
  /** Working copy in which the user entered these session credentials. */
  localPath: string
  username?: string
  password?: string
}

export interface SvnChangeItem {
  path: string
  status: string
  propsStatus?: string
  commitBlocked?: string
  unversioned: boolean
  deleted: boolean
  conflicted: boolean
  copied?: boolean
  revision?: string
}

export interface SvnStatusResult {
  isWorkingCopy: boolean
  svnAvailable: boolean
  url?: string
  repositoryRoot?: string
  relativeUrl?: string
  branchLabel: string
  revision?: string
  lastChangedRev?: string
  lastChangedAuthor?: string
  changes: SvnChangeItem[]
  unversioned: SvnChangeItem[]
  ignoredPaths?: string[]
  totalChanges: number
  hasConflicts: boolean
  error?: string
}

export interface SvnLogChangedPath {
  action: string
  path: string
  repoPath: string
  copyFromPath?: string
  copyFromRev?: string
  kind?: 'file' | 'dir'
  inWorkingCopy: boolean
}

export interface SvnLogEntry {
  revision: string
  author: string
  dateIso: string
  relativeTime: string
  subject: string
  message: string
  changedPaths: SvnLogChangedPath[]
}

export interface SvnDiffResult {
  path: string
  isBinary: boolean
  tooLarge: boolean
  reason?: string
  oldLabel: string
  newLabel: string
  identical: boolean
  rows: DiffLineItem[]
}

export interface SvnSafeOpResult {
  ok: boolean
  output: string
  sftpAutoPaused: boolean
  message: string
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateDownloadProgress {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

export interface UpdateState {
  status: UpdateStatus
  currentVersion: string
  latestVersion?: string
  releaseName?: string
  releaseNotes?: string
  releaseDate?: string
  releaseUrl: string
  canAutoInstall: boolean
  canDirectDownloadDmg?: boolean
  downloadedFilePath?: string
  platform?: NodeJS.Platform
  progress?: UpdateDownloadProgress
  message?: string
  error?: string
}

export type AppTheme = 'light' | 'dark'
export type MarkdownImageDirMode = 'relative-assets' | 'project-assets' | 'custom'

export interface RemoteBrowseEntry {
  name: string
  fullPath: string
  isDirectory: boolean
  size: number
  mtimeMs: number
}

export interface RemoteBrowseResult {
  currentPath: string
  homePath: string
  entries: RemoteBrowseEntry[]
}

export interface MarkdownFileItem {
  name: string
  relPath: string
  size: number
  mtimeMs: number
}

export interface LocalTextFileContent {
  relPath: string
  content: string
  size: number
  mtimeMs: number
  isBinary?: boolean
}

export interface SaveMarkdownImageRequest {
  mdRelPath: string
  dataBase64: string
  mimeType?: string
  originalName?: string
  imageDirMode?: MarkdownImageDirMode
  customImageDir?: string
  imageNamePattern?: string
}

export interface CopyMarkdownImageRequest {
  mdRelPath: string
  sourceFilePath: string
  imageDirMode?: MarkdownImageDirMode
  customImageDir?: string
  imageNamePattern?: string
}

export interface SavedMarkdownImageResult {
  savedRelPath: string
  markdownPath: string
  fullPath: string
  size: number
}

export type SshTerminalState = 'disconnected' | 'connecting' | 'connected' | 'error'

export interface SshTerminalStatus {
  projectId: string
  state: SshTerminalState
  error?: string
  history?: string
}

export interface AppSettings {
  minimizeToTray: boolean
  autoLaunch: boolean
  notifyOnError: boolean
  linkPaneNavigation: boolean
  theme: AppTheme
  markdownImageDirMode: MarkdownImageDirMode
  markdownCustomImageDir: string
  markdownImageNamePattern: string
}

export const DEFAULT_IGNORE_PATTERNS: string[] = [
  '.git/',
  '.svn/',
  'node_modules/',
  'dist/',
  'build/',
  'out/',
  '__pycache__/',
  '.venv/',
  'venv/',
  '.idea/',
  '.vscode/',
  '*.log',
  '*.tmp',
  '*.swp',
  '~$*'
]

export const DEFAULT_SYNC_CONFIG: ProjectSyncConfig = {
  autoWatch: true,
  autoConnectOnStartup: false,
  debounceMs: 350,
  concurrency: 3,
  deleteRemote: false,
  useGitignore: true,
  ignorePatterns: [...DEFAULT_IGNORE_PATTERNS],
  burstThreshold: 50
}

export type ProjectExportMode = 'sanitized' | 'encrypted'
export type ImportConflictStrategy = 'skip' | 'duplicate' | 'overwrite'

export interface ProjectExportRequest {
  projectIds: string[]
  mode: ProjectExportMode
  passphrase?: string
  includeSettings: boolean
  includeLocalPaths: boolean
}

export interface ProjectExportResult {
  canceled: boolean
  filePath?: string
  exportedProjectCount: number
  includedSettings: boolean
  mode: ProjectExportMode
}

export interface ImportPreviewProjectItem {
  index: number
  protocol: TransferProtocol
  name: string
  localPath: string
  remotePath: string
  host: string
  port: number
  username: string
  authType: SftpAuthType
  privateKeyPath?: string
  hasSecretInBundle: boolean
  localPathExists: boolean
  privateKeyExists: boolean
  conflictWith?: {
    projectId: string
    projectName: string
    reason: 'name' | 'target' | 'both'
  }
  sync: ProjectSyncConfig
}

export interface ImportPreviewResult {
  canceled?: boolean
  filePath: string
  requiresPassphrase: boolean
  wrongPassphrase?: boolean
  error?: string
  mode?: ProjectExportMode
  exportedAt?: string
  appVersion?: string
  projectCount?: number
  projects: ImportPreviewProjectItem[]
  hasSettings: boolean
  settingsSummary?: Partial<AppSettings>
}

export interface ImportProjectSelection {
  index: number
  strategy: ImportConflictStrategy
  localPathOverride?: string
  privateKeyPathOverride?: string
}

export interface ImportApplyRequest {
  filePath: string
  passphrase?: string
  selections: ImportProjectSelection[]
  importSettings: boolean
}

export interface ImportApplyResult {
  importedCount: number
  updatedCount: number
  skippedCount: number
  settingsImported: boolean
  importedProjectIds: string[]
}
