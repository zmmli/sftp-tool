import type { GitChangeItem, GitStatusResult } from '../../shared/types'

// VCS paths use '/' separators. Match whole path segments only.
export function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

export class VcsIgnore {
  private readonly keys: Set<string>
  private readonly parents = new Set<string>()

  constructor(readonly paths: string[]) {
    this.keys = new Set(paths.map(pathKey))
    for (const key of this.keys) {
      this.parents.add('.')
      for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
        this.parents.add(key.slice(0, i))
      }
    }
  }

  matches(path: string): boolean {
    const key = pathKey(path)
    if (this.keys.has(key)) return true
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      if (this.keys.has(key.slice(0, i))) return true
    }
    return false
  }

  contains(path: string): boolean {
    return this.parents.has(pathKey(path))
  }
}

export class GitIgnore extends VcsIgnore {
  matchesChange(item: GitChangeItem): boolean {
    return this.matches(item.path) || (!!item.origPath && this.matches(item.origPath))
  }

  filter(status: GitStatusResult): GitStatusResult {
    const visible = (item: GitChangeItem) => !this.matchesChange(item)
    const staged = status.staged.filter(visible)
    const unstaged = status.unstaged.filter(visible)
    return {
      ...status, staged, unstaged,
      ignoredPaths: this.paths,
      ignoredStaged: status.staged.filter((item) => this.matchesChange(item)).map((item) => item.path),
      totalChanges: new Set([...staged, ...unstaged, ...status.conflicted].map((item) => item.path)).size
    }
  }
}
