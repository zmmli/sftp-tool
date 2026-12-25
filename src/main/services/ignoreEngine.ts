import fs from 'fs'
import path from 'path'
import ignore, { type Ignore } from 'ignore'

const HARDCODED_SAFE_IGNORES = [
  '.git/',
  '.git/**',
  '.svn/',
  '.svn/**',
  '*.tmp',
  '*.swp',
  '*.swo',
  '~$*',
  '*.crdownload',
  '*.part',
  '.DS_Store',
  'Thumbs.db'
]

export class IgnoreEngine {
  private matcher: Ignore
  private localPath: string
  private useGitignore: boolean
  private customPatterns: string[]
  private gitignoreLoaded = false

  constructor(localPath: string, useGitignore: boolean, customPatterns: string[]) {
    this.localPath = localPath
    this.useGitignore = useGitignore
    this.customPatterns = [...customPatterns]
    this.matcher = ignore()
    this.reload()
  }

  public updateConfig(localPath: string, useGitignore: boolean, customPatterns: string[]): void {
    this.localPath = localPath
    this.useGitignore = useGitignore
    this.customPatterns = [...customPatterns]
    this.reload()
  }

  public reload(): { gitignoreLoaded: boolean } {
    const ig = ignore()
    ig.add(HARDCODED_SAFE_IGNORES)

    this.gitignoreLoaded = false
    if (this.useGitignore && this.localPath) {
      const gitignorePath = path.join(this.localPath, '.gitignore')
      try {
        if (fs.existsSync(gitignorePath) && fs.statSync(gitignorePath).isFile()) {
          const content = fs.readFileSync(gitignorePath, 'utf8')
          ig.add(content)
          this.gitignoreLoaded = true
        }
      } catch {
        // Ignore unreadable .gitignore
      }
    }

    const sanitizedCustom = this.customPatterns
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && !p.startsWith('#'))
    if (sanitizedCustom.length > 0) {
      ig.add(sanitizedCustom)
    }

    this.matcher = ig
    return { gitignoreLoaded: this.gitignoreLoaded }
  }

  public isGitignoreLoaded(): boolean {
    return this.gitignoreLoaded
  }

  /**
   * Check whether a POSIX relative path should be ignored.
   */
  public isIgnored(relPath: string, isDirectory = false): boolean {
    const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
    if (!normalized) return false

    // Also detect common atomic-save temp names like "file.ts.tmp.12345" or ".#file.ts"
    const baseName = normalized.split('/').pop() || ''
    if (
      baseName.startsWith('.#') ||
      /\.tmp(\.\d+)?$/i.test(baseName) ||
      /\.[a-z0-9]{6,}$/i.test(baseName) && baseName.includes('.tmp.')
    ) {
      return true
    }

    if (isDirectory) {
      return this.matcher.ignores(`${normalized}/`) || this.matcher.ignores(normalized)
    }
    return this.matcher.ignores(normalized)
  }
}
