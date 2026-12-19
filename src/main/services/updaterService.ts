import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import { app, shell } from 'electron'
import { autoUpdater, type ProgressInfo, type UpdateInfo } from 'electron-updater'
import type { UpdateState } from '../../shared/types'
import { compareSemver, normalizeReleaseNotes } from './semver'

const GITHUB_OWNER = 'zmmli'
const GITHUB_REPO = 'sftp-tool'
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
const LATEST_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`

interface GithubReleaseApiPayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
}

function sanitizeGithubReleaseUrl(candidate?: string): string {
  if (!candidate) return RELEASES_PAGE_URL
  try {
    const parsed = new URL(candidate)
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      parsed.pathname.toLowerCase().startsWith(`/${GITHUB_OWNER}/${GITHUB_REPO}`.toLowerCase())
    ) {
      return parsed.toString()
    }
  } catch {
    // fallback to default releases page
  }
  return RELEASES_PAGE_URL
}

export class UpdaterService extends EventEmitter {
  private state: UpdateState
  private onBeforeInstall: () => Promise<void>
  private manualCheckActive = false
  private wired = false

  constructor(onBeforeInstall: () => Promise<void>) {
    super()
    this.onBeforeInstall = onBeforeInstall
    this.state = {
      status: 'idle',
      currentVersion: app.getVersion(),
      releaseUrl: RELEASES_PAGE_URL,
      canAutoInstall: this.detectCanAutoInstall()
    }
  }

  private detectCanAutoInstall(): boolean {
    if (!app.isPackaged) return false
    // Portable single-exe builds set PORTABLE_EXECUTABLE_FILE and cannot do NSIS in-place update
    if (process.env.PORTABLE_EXECUTABLE_FILE) return false
    // Unsigned macOS builds cannot use Squirrel.Mac in-place update without Apple Developer signing
    if (process.platform === 'darwin') return false
    // electron-builder generates app-update.yml inside resources/ for NSIS builds
    const updateCfgPath = path.join(process.resourcesPath, 'app-update.yml')
    return fs.existsSync(updateCfgPath)
  }

  public init(): void {
    if (this.wired) return
    this.wired = true

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false

    autoUpdater.on('checking-for-update', () => {
      this.patchState({
        status: 'checking',
        error: undefined,
        message: '正在检查 GitHub Releases 最新版本...'
      })
    })

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.patchState({
        status: 'available',
        latestVersion: info.version,
        releaseName: info.releaseName || `v${info.version}`,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        releaseDate: info.releaseDate,
        releaseUrl: `${RELEASES_PAGE_URL}/tag/v${info.version}`,
        progress: undefined,
        error: undefined,
        message: `发现新版本 v${info.version}`
      })
    })

    autoUpdater.on('update-not-available', (info: UpdateInfo) => {
      this.patchState({
        status: 'not-available',
        latestVersion: info.version || this.state.currentVersion,
        progress: undefined,
        error: undefined,
        message: `当前已是最新版本 (v${this.state.currentVersion})`
      })
    })

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      this.patchState({
        status: 'downloading',
        progress: {
          percent: Math.round(progress.percent * 10) / 10,
          bytesPerSecond: progress.bytesPerSecond,
          transferred: progress.transferred,
          total: progress.total
        },
        message: `正在下载更新 ${Math.round(progress.percent)}%...`
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this.patchState({
        status: 'downloaded',
        latestVersion: info.version,
        progress: {
          percent: 100,
          bytesPerSecond: 0,
          transferred: this.state.progress?.total ?? 0,
          total: this.state.progress?.total ?? 0
        },
        error: undefined,
        message: `新版本 v${info.version} 下载完成，重启即可安装`
      })
    })

    autoUpdater.on('error', (err: Error) => {
      const msg = err?.message || String(err)
      // When repository has no published releases yet, GitHub returns 404 for latest.yml
      if (msg.includes('404') || msg.toLowerCase().includes('no published versions')) {
        this.patchState({
          status: 'not-available',
          error: undefined,
          message: `当前已是最新版本 v${this.state.currentVersion}（Releases 暂未发布更高版本）`
        })
        return
      }

      if (!this.manualCheckActive && this.state.status === 'checking') {
        this.patchState({ status: 'idle', error: undefined, message: undefined })
        return
      }

      this.patchState({
        status: 'error',
        error: msg,
        message: `检查或下载更新失败：${msg}`
      })
    })
  }

  public getState(): UpdateState {
    return { ...this.state }
  }

  private patchState(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    this.emit('state-change', this.getState())
  }

  public async checkForUpdates(manual = true): Promise<UpdateState> {
    this.manualCheckActive = manual
    this.state.canAutoInstall = this.detectCanAutoInstall()

    if (this.state.status === 'downloading' || this.state.status === 'downloaded') {
      return this.getState()
    }

    // Use native electron-updater when running as an installed NSIS build
    if (this.state.canAutoInstall) {
      try {
        await autoUpdater.checkForUpdates()
      } catch {
        // Error already handled via autoUpdater 'error' listener
      }
      return this.getState()
    }

    // Fallback for dev / portable / win-unpacked mode: query GitHub Releases API directly
    return this.checkViaGithubApi(manual)
  }

  private async checkViaGithubApi(manual: boolean): Promise<UpdateState> {
    this.patchState({
      status: 'checking',
      error: undefined,
      message: '正在检查 GitHub Releases 最新版本...'
    })

    try {
      const resp = await fetch(LATEST_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `SFTP-Auto-Sync/${this.state.currentVersion}`
        }
      })

      if (resp.status === 404) {
        this.patchState({
          status: 'not-available',
          latestVersion: this.state.currentVersion,
          releaseUrl: RELEASES_PAGE_URL,
          error: undefined,
          message: `当前已是最新版本 v${this.state.currentVersion}（仓库暂未发布 Release）`
        })
        return this.getState()
      }

      if (!resp.ok) {
        throw new Error(`GitHub API 请求失败 (HTTP ${resp.status})`)
      }

      const data = (await resp.json()) as GithubReleaseApiPayload
      const tag = (data.tag_name || '').trim()
      const latestVer = tag.replace(/^v/i, '')

      if (latestVer && compareSemver(latestVer, this.state.currentVersion) > 0) {
        this.patchState({
          status: 'available',
          latestVersion: latestVer,
          releaseName: data.name || tag,
          releaseNotes: normalizeReleaseNotes(data.body),
          releaseDate: data.published_at,
          releaseUrl: sanitizeGithubReleaseUrl(data.html_url),
          error: undefined,
          message: `发现新版本 v${latestVer}`
        })
      } else {
        this.patchState({
          status: 'not-available',
          latestVersion: latestVer || this.state.currentVersion,
          releaseUrl: sanitizeGithubReleaseUrl(data.html_url),
          error: undefined,
          message: `当前已是最新版本 (v${this.state.currentVersion})`
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!manual) {
        this.patchState({ status: 'idle', error: undefined, message: undefined })
      } else {
        this.patchState({
          status: 'error',
          error: msg,
          message: `检查更新失败：${msg}`
        })
      }
    }

    return this.getState()
  }

  public async downloadUpdate(): Promise<UpdateState> {
    if (!this.state.canAutoInstall) {
      await this.openReleasePage()
      return this.getState()
    }
    this.manualCheckActive = true
    this.patchState({
      status: 'downloading',
      progress: { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 },
      error: undefined,
      message: '正在准备下载更新包...'
    })
    try {
      await autoUpdater.downloadUpdate()
    } catch {
      // Handled via error event
    }
    return this.getState()
  }

  public async installUpdate(): Promise<void> {
    if (!this.state.canAutoInstall || this.state.status !== 'downloaded') {
      await this.openReleasePage()
      return
    }
    await this.onBeforeInstall()
    autoUpdater.quitAndInstall(false, true)
  }

  public async openReleasePage(): Promise<void> {
    await shell.openExternal(sanitizeGithubReleaseUrl(this.state.releaseUrl))
  }
}
