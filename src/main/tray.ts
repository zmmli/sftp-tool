import { Menu, Notification, Tray, app, nativeImage, type BrowserWindow } from 'electron'
import type { SyncOrchestrator } from './services/syncOrchestrator'

function createStatusIcon(colorHex: string): Electron.NativeImage {
  // Generate a crisp 16x16 SVG icon embedded as data URL for Windows system tray
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="2" width="28" height="28" rx="7" fill="#0f172a" stroke="${colorHex}" stroke-width="2.5"/>
    <path d="M10 15l6-6 6 6M16 9v14" stroke="${colorHex}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </svg>`
  const img = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  )
  return img.resize({ width: 16, height: 16 })
}

export class TrayManager {
  private tray: Tray | null = null
  private orchestrator: SyncOrchestrator
  private getWindow: () => BrowserWindow | null
  private onQuit: () => void
  private iconIdle = createStatusIcon('#38bdf8')
  private iconActive = createStatusIcon('#22c55e')
  private iconError = createStatusIcon('#ef4444')

  constructor(
    orchestrator: SyncOrchestrator,
    getWindow: () => BrowserWindow | null,
    onQuit: () => void
  ) {
    this.orchestrator = orchestrator
    this.getWindow = getWindow
    this.onQuit = onQuit
  }

  public init(): void {
    if (this.tray) return
    this.tray = new Tray(this.iconIdle)
    this.tray.setToolTip('SFTP Auto-Sync - 就绪')
    this.tray.on('double-click', () => this.showWindow())
    this.refresh()

    this.orchestrator.on('tray-refresh', () => this.refresh())
    this.orchestrator.on('projects-changed', () => this.refresh())
    this.orchestrator.on('notify-error', ({ title, body }) => {
      if (Notification.isSupported()) {
        new Notification({ title, body }).show()
      }
    })
  }

  public showWindow(): void {
    const win = this.getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  public refresh(): void {
    if (!this.tray) return
    const projects = this.orchestrator.listProjects()
    const statuses = this.orchestrator.getAllRuntimeStatuses()

    let watchingCount = 0
    let activeUploads = 0
    let hasError = false

    for (const s of Object.values(statuses)) {
      if (s.watching && !s.paused && !s.burstPaused) watchingCount++
      activeUploads += s.activeCount + s.pendingCount
      if (s.connectionState === 'error' || s.failedCount > 0 || s.burstPaused) {
        hasError = true
      }
    }

    if (hasError) {
      this.tray.setImage(this.iconError)
      this.tray.setToolTip('SFTP Auto-Sync - 存在同步异常或待确认队列')
    } else if (watchingCount > 0 || activeUploads > 0) {
      this.tray.setImage(this.iconActive)
      this.tray.setToolTip(
        `SFTP Auto-Sync - 监听中 (${watchingCount} 个项目${activeUploads > 0 ? `，队列 ${activeUploads}` : ''})`
      )
    } else {
      this.tray.setImage(this.iconIdle)
      this.tray.setToolTip('SFTP Auto-Sync - 待机中')
    }

    const projectMenuItems: Electron.MenuItemConstructorOptions[] =
      projects.length === 0
        ? [{ label: '暂无项目', enabled: false }]
        : projects.map((proj) => {
            const st = statuses[proj.id]
            const watching = st?.watching ?? false
            const statusTag =
              st?.connectionState === 'error'
                ? ' [异常]'
                : watching
                  ? st?.paused
                    ? ' [已暂停]'
                    : ' [监听中]'
                  : ' [未开启]'
            return {
              label: `${proj.name}${statusTag}`,
              type: 'checkbox' as const,
              checked: watching,
              click: () => {
                void this.orchestrator.setWatchEnabled(proj.id, !watching).catch(() => {})
              }
            }
          })

    const contextMenu = Menu.buildFromTemplate([
      {
        label: '显示主窗口',
        click: () => this.showWindow()
      },
      { type: 'separator' },
      {
        label: '暂停全部自动同步',
        click: () => this.orchestrator.setAllPaused(true)
      },
      {
        label: '恢复全部自动同步',
        click: () => this.orchestrator.setAllPaused(false)
      },
      { type: 'separator' },
      ...projectMenuItems,
      { type: 'separator' },
      {
        label: '退出 SFTP Auto-Sync',
        click: () => {
          this.onQuit()
          app.quit()
        }
      }
    ])

    this.tray.setContextMenu(contextMenu)
  }

  public destroy(): void {
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }
}
