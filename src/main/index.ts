import fs from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { BrowserWindow, app, net, protocol, safeStorage } from 'electron'
import { registerIpcHandlers } from './ipc'
import { resolveLocalPath } from './services/pathUtils'
import { ProjectStore, type SecretCipher } from './services/projectStore'
import { SyncOrchestrator } from './services/syncOrchestrator'
import { UpdaterService } from './services/updaterService'
import { TrayManager } from './tray'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let isQuitting = false
let orchestrator: SyncOrchestrator | null = null
let trayManager: TrayManager | null = null
let updaterService: UpdaterService | null = null

function createElectronCipher(): SecretCipher {
  return {
    encrypt(plain: string): string {
      if (safeStorage.isEncryptionAvailable()) {
        return `dpapi:${safeStorage.encryptString(plain).toString('base64')}`
      }
      return `b64:${Buffer.from(plain, 'utf8').toString('base64')}`
    },
    decrypt(cipher: string): string {
      if (cipher.startsWith('dpapi:') && safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(cipher.slice(6), 'base64')
        return safeStorage.decryptString(buf)
      }
      if (cipher.startsWith('b64:')) {
        return Buffer.from(cipher.slice(4), 'base64').toString('utf8')
      }
      return cipher
    }
  }
}

function resolveAppIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.ico'),
        join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
        join(process.resourcesPath, 'resources', 'icon.ico')
      ]
    : [
        join(app.getAppPath(), 'resources', 'icon.ico'),
        join(app.getAppPath(), 'resources', 'icon.png'),
        join(app.getAppPath(), 'build', 'icon.ico')
      ]
  return candidates.find((p) => fs.existsSync(p))
}

function createWindow(): void {
  const initialTheme = orchestrator?.getSettings().theme ?? 'light'
  const appIconPath = resolveAppIconPath()
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1040,
    minHeight: 680,
    frame: false,
    icon: appIconPath,
    backgroundColor: initialTheme === 'dark' ? '#1c1c1e' : '#f2f2f7',
    show: false,
    title: 'SFTP Auto-Sync',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('event:window-maximized', true)
  })

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('event:window-maximized', false)
  })

  mainWindow.on('close', (event) => {
    if (!isQuitting && orchestrator?.getSettings().minimizeToTray) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('com.sftptool.autosync')

    const store = new ProjectStore(app.getPath('userData'), createElectronCipher())
    orchestrator = new SyncOrchestrator(store)

    // Serve project-scoped local assets (e.g. images embedded in Markdown preview) safely
    protocol.handle('local-asset', async (request) => {
      try {
        const parsed = new URL(request.url)
        const segments = parsed.pathname.replace(/^\/+/, '').split('/')
        const projectId = decodeURIComponent(segments.shift() ?? '')
        const relPath = segments.map((seg) => decodeURIComponent(seg)).join('/')
        if (!projectId || !relPath || !orchestrator) {
          return new Response('Not Found', { status: 404 })
        }
        const project = orchestrator.listProjects().find((p) => p.id === projectId)
        if (!project) {
          return new Response('Not Found', { status: 404 })
        }
        const absPath = resolveLocalPath(project.localPath, relPath)
        return await net.fetch(pathToFileURL(absPath).toString())
      } catch {
        return new Response('Not Found', { status: 404 })
      }
    })
    updaterService = new UpdaterService(async () => {
      isQuitting = true
      trayManager?.destroy()
      await orchestrator?.shutdown()
    })
    updaterService.init()

    registerIpcHandlers(orchestrator, updaterService, () => mainWindow)
    trayManager = new TrayManager(
      orchestrator,
      () => mainWindow,
      () => {
        isQuitting = true
      }
    )
    trayManager.init()
    createWindow()

    // Silently check GitHub Releases 5 seconds after startup
    setTimeout(() => {
      void updaterService?.checkForUpdates(false)
    }, 5000)
  })

  app.on('before-quit', async () => {
    isQuitting = true
    trayManager?.destroy()
    await orchestrator?.shutdown()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit()
    }
  })
}
