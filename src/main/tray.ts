import fs from 'fs'
import { join } from 'path'
import { Menu, Notification, Tray, app, nativeImage, type BrowserWindow } from 'electron'
import type { SyncOrchestrator } from './services/syncOrchestrator'

const IS_MAC = process.platform === 'darwin'
// macOS menu bar icons look crispest at 18pt (36px @2x Retina); Windows tray scales 32px cleanly across DPIs
const TRAY_ICON_SIZE = IS_MAC ? 36 : 32
const TRAY_SCALE_FACTOR = IS_MAC ? 2 : 1

function resolveTrayIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
        join(process.resourcesPath, 'resources', 'icon.png'),
        join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.ico'),
        join(process.resourcesPath, 'resources', 'icon.ico')
      ]
    : [
        join(app.getAppPath(), 'resources', 'icon.png'),
        join(app.getAppPath(), 'build', 'icon.png'),
        join(app.getAppPath(), 'resources', 'icon.ico'),
        join(app.getAppPath(), 'build', 'icon.ico'),
        join(__dirname, '../../resources/icon.png'),
        join(__dirname, '../../resources/icon.ico')
      ]
  return candidates.find((p) => fs.existsSync(p))
}

function blendPixelBgra(
  buf: Buffer,
  offset: number,
  r: number,
  g: number,
  b: number,
  cov: number
): void {
  if (cov <= 0) return
  const alpha = Math.min(1, cov)
  const inv = 1 - alpha
  const dstB = buf[offset]
  const dstG = buf[offset + 1]
  const dstR = buf[offset + 2]
  const dstA = buf[offset + 3]

  buf[offset] = Math.round(b * alpha + dstB * inv)
  buf[offset + 1] = Math.round(g * alpha + dstG * inv)
  buf[offset + 2] = Math.round(r * alpha + dstR * inv)
  buf[offset + 3] = Math.round(255 * alpha + dstA * inv)
}

function createFallbackBrandBitmapBuffer(size: number): Buffer {
  const buf = Buffer.alloc(size * size * 4)
  const radius = size * 0.24
  const pad = 1.5
  const minC = pad
  const maxC = size - 1 - pad

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Signed distance to rounded square
      const cx = Math.max(minC + radius, Math.min(maxC - radius, x))
      const cy = Math.max(minC + radius, Math.min(maxC - radius, y))
      const dist = Math.hypot(x - cx, y - cy) - radius
      const cov = Math.max(0, Math.min(1, 0.5 - dist))
      if (cov <= 0) continue

      const t = (x + y) / (2 * (size - 1))
      const r = Math.round(56 * (1 - t) + 29 * t)
      const g = Math.round(189 * (1 - t) + 78 * t)
      const b = Math.round(248 * (1 - t) + 216 * t)
      blendPixelBgra(buf, (y * size + x) * 4, r, g, b, cov)
    }
  }

  // Draw crisp white upward sync arrow in the center
  const mid = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inShaft = Math.abs(x - mid) <= 1.6 && y >= size * 0.34 && y <= size * 0.72
      const dy = y - size * 0.28
      const inHead = dy >= 0 && dy <= size * 0.24 && Math.abs(Math.abs(x - mid) - dy) <= 1.8
      if (inShaft || inHead) {
        blendPixelBgra(buf, (y * size + x) * 4, 255, 255, 255, 1)
      }
    }
  }

  return buf
}

function buildTrayNativeImage(buf: Buffer, width: number, height: number): Electron.NativeImage {
  return nativeImage.createFromBitmap(buf, {
    width,
    height,
    scaleFactor: TRAY_SCALE_FACTOR
  })
}

function loadBaseTrayBitmap(): { buf: Buffer; width: number; height: number } {
  const iconPath = resolveTrayIconPath()
  if (iconPath) {
    const loaded = nativeImage.createFromPath(iconPath)
    if (!loaded.isEmpty()) {
      const resized = loaded.resize({
        width: TRAY_ICON_SIZE,
        height: TRAY_ICON_SIZE,
        quality: 'best'
      })
      const target = resized.isEmpty() ? loaded : resized
      const { width, height } = target.getSize()
      const bmp = target.toBitmap()
      if (width > 0 && height > 0 && bmp.length === width * height * 4) {
        return { buf: Buffer.from(bmp), width, height }
      }
    }
  }
  return {
    buf: createFallbackBrandBitmapBuffer(TRAY_ICON_SIZE),
    width: TRAY_ICON_SIZE,
    height: TRAY_ICON_SIZE
  }
}

function overlayStatusDotOnBitmap(
  src: Buffer,
  width: number,
  height: number,
  dotRgb: [number, number, number]
): Electron.NativeImage {
  const buf = Buffer.from(src)
  const cx = width * 0.76
  const cy = height * 0.76
  const outerR = width * 0.22
  const innerR = width * 0.15
  const [dotR, dotG, dotB] = dotRgb

  for (let y = Math.max(0, Math.floor(cy - outerR - 2)); y < Math.min(height, Math.ceil(cy + outerR + 2)); y++) {
    for (let x = Math.max(0, Math.floor(cx - outerR - 2)); x < Math.min(width, Math.ceil(cx + outerR + 2)); x++) {
      const d = Math.hypot(x - cx, y - cy)
      const ringCov = Math.max(0, Math.min(1, outerR + 0.5 - d))
      if (ringCov <= 0) continue

      const offset = (y * width + x) * 4
      // White ring border for high contrast on both light and dark taskbars/menu bars
      blendPixelBgra(buf, offset, 255, 255, 255, ringCov)

      const dotCov = Math.max(0, Math.min(1, innerR + 0.5 - d))
      if (dotCov > 0) {
        blendPixelBgra(buf, offset, dotR, dotG, dotB, dotCov)
      }
    }
  }

  return buildTrayNativeImage(buf, width, height)
}

export class TrayManager {
  private tray: Tray | null = null
  private orchestrator: SyncOrchestrator
  private getWindow: () => BrowserWindow | null
  private onQuit: () => void
  private iconIdle: Electron.NativeImage | null = null
  private iconActive: Electron.NativeImage | null = null
  private iconError: Electron.NativeImage | null = null

  constructor(
    orchestrator: SyncOrchestrator,
    getWindow: () => BrowserWindow | null,
    onQuit: () => void
  ) {
    this.orchestrator = orchestrator
    this.getWindow = getWindow
    this.onQuit = onQuit
  }

  private ensureIcons(): {
    idle: Electron.NativeImage
    active: Electron.NativeImage
    error: Electron.NativeImage
  } {
    if (!this.iconIdle || !this.iconActive || !this.iconError) {
      const { buf, width, height } = loadBaseTrayBitmap()
      this.iconIdle = buildTrayNativeImage(buf, width, height)
      this.iconActive = overlayStatusDotOnBitmap(buf, width, height, [34, 197, 94]) // #22c55e green
      this.iconError = overlayStatusDotOnBitmap(buf, width, height, [239, 68, 68]) // #ef4444 red
    }
    return {
      idle: this.iconIdle,
      active: this.iconActive,
      error: this.iconError
    }
  }

  public init(): void {
    if (this.tray) return
    const icons = this.ensureIcons()
    this.tray = new Tray(icons.idle)
    this.tray.setToolTip('SFTP Auto-Sync - 就绪')
    // On macOS, clicking the menu bar icon opens the context menu automatically
    if (!IS_MAC) {
      this.tray.on('click', () => this.showWindow())
      this.tray.on('double-click', () => this.showWindow())
    }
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
    const icons = this.ensureIcons()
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
      this.tray.setImage(icons.error)
      this.tray.setToolTip('SFTP Auto-Sync - 存在同步异常或待确认队列')
    } else if (watchingCount > 0 || activeUploads > 0) {
      this.tray.setImage(icons.active)
      this.tray.setToolTip(
        `SFTP Auto-Sync - 监听中 (${watchingCount} 个项目${activeUploads > 0 ? `，队列 ${activeUploads}` : ''})`
      )
    } else {
      this.tray.setImage(icons.idle)
      this.tray.setToolTip('SFTP Auto-Sync - 待机中')
    }

    const projectMenuItems: Electron.MenuItemConstructorOptions[] =
      projects.length === 0
        ? [{ label: '暂无项目', enabled: false }]
        : projects.map((proj) => {
            if (proj.sftp.protocol === 'git') {
              return {
                label: `${proj.name} [纯 Git]`,
                enabled: false
              }
            }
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
