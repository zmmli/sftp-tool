import type { ElectronApi } from './index'

declare global {
  interface Window {
    sftpApi: ElectronApi
  }
}

export {}
