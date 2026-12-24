import fs from 'fs'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { BrowserWindow, Menu, app, net, protocol, safeStorage, shell } from 'electron'
import { registerIpcHandlers } from './ipc'
import { HostKeyStore } from './services/hostKeyStore'
import { assertRealPathInsideRoot, resolveLocalPath } from './services/pathUtils'
import { ProjectStore, type SecretCipher } from './services/projectStore'
import { SftpManager } from './services/sftpManager'
import { SshTerminalService } from './services/sshTerminalService'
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
  const isMac = process.platform === 'darwin'
  const candidates = app.isPackaged
    ? isMac
      ? [
          join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
          join(process.resourcesPath, 'resources', 'icon.png')
        ]
      : [
          join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.ico'),
          join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
          join(process.resourcesPath, 'resources', 'icon.ico')
        ]
    : isMac
      ? [
          join(app.getAppPath(), 'resources', 'icon.png'),
          join(app.getAppPath(), 'build', 'icon.png')
        ]
      : [
          join(app.getAppPath(), 'resources', 'icon.ico'),
          join(app.getAppPath(), 'resources', 'icon.png'),
          join(app.getAppPath(), 'build', 'icon.ico')
        ]
  return candidates.find((p) => fs.existsSync(p))
}

function setupMacApplicationMenu(): void {
  if (process.platform !== 'darwin') return
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function applyAutoLaunchSetting(enabled: boolean): void {
  // Only register Windows/macOS login item for packaged app so dev Electron binary isn't registered
  if (!app.isPackaged) return
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      args: ['--autostart']
    })
  } catch {
    // ignore OS login item errors
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

function isAllowedAppNavigation(targetUrl: string): boolean {
  try {
    if (process.env.ELECTRON_RENDERER_URL) {
      const devOrigin = new URL(process.env.ELECTRON_RENDERER_URL).origin
      return new URL(targetUrl).origin === devOrigin
    }
    const parsed = new URL(targetUrl)
    if (parsed.protocol !== 'file:') return false
    const allowedRendererDir = resolve(__dirname, '../renderer')
    const targetPath = resolve(decodeURIComponent(parsed.pathname).replace(/^\/([a-zA-Z]:)/, '$1'))
    return targetPath.toLowerCase().startsWith(allowedRendererDir.toLowerCase())
  } catch {
    return false
  }
}

function createWindow(startHidden = false): void {
  const initialTheme = orchestrator?.getSettings().theme ?? 'light'
  const appIconPath = resolveAppIconPath()
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1040,
    minHeight: 680,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 18 }
        }
      : { frame: false }),
    icon: appIconPath,
    backgroundColor: initialTheme === 'dark' ? '#1c1c1e' : '#f2f2f7',
    show: false,
    title: 'SFTP Auto-Sync',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // Block external navigation inside the Electron window so preload APIs are never exposed to external origins
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAllowedAppNavigation(url)) return
    event.preventDefault()
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url)
    }
  })

  // Block window.open / target="_blank" popup windows and open safe http(s) links in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  mainWindow.on('ready-to-show', () => {
    if (!startHidden) {
      mainWindow?.show()
    }
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('event:window-maximized', true)
  })

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('event:window-maximized', false)
  })

  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('event:window-fullscreen', true)
  })

  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('event:window-fullscreen', false)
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
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.sftptool.autosync')
    }
    setupMacApplicationMenu()

    const userDataDir = app.getPath('userData')
    const store = new ProjectStore(userDataDir, createElectronCipher())
    const hostKeys = new HostKeyStore(userDataDir)
    const sftpManager = new SftpManager(hostKeys)
    const sshService = new SshTerminalService(hostKeys)
    orchestrator = new SyncOrchestrator(store, sftpManager, undefined, sshService, hostKeys)

    const initialSettings = orchestrator.getSettings()
    applyAutoLaunchSetting(Boolean(initialSettings.autoLaunch))
    orchestrator.on('settings-changed', (nextSettings) => {
      applyAutoLaunchSetting(Boolean(nextSettings.autoLaunch))
    })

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
        assertRealPathInsideRoot(project.localPath, absPath)
        const st = fs.statSync(absPath)
        if (!st.isFile()) {
          return new Response('Forbidden', { status: 403 })
        }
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
    const launchedByAutostart = process.argv.includes('--autostart')
    const startHidden = launchedByAutostart && initialSettings.minimizeToTray
    createWindow(startHidden)

    app.on('activate', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      } else {
        createWindow(false)
      }
    })

    // Auto-connect any projects configured with "autoConnectOnStartup"
    setTimeout(() => {
      void orchestrator?.connectStartupProjects()
    }, 800)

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
