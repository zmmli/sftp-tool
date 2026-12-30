import type { SvnChangeItem, SvnStatusResult } from '../../shared/types'
import { VcsIgnore } from './vcsIgnore'

export class SvnIgnore extends VcsIgnore {
  filter(status: SvnStatusResult): SvnStatusResult {
    const visible = (item: SvnChangeItem) => item.conflicted || !this.matches(item.path)
    const changes = status.changes.filter(visible)
    const unversioned = status.unversioned.filter(visible)
    return {
      ...status, changes, unversioned,
      ignoredPaths: this.paths,
      totalChanges: changes.length + unversioned.length
    }
  }

  // Only accept current SVN entries, so stale selections and path aliases cannot bypass rules.
  checkTargets(status: SvnStatusResult, paths: string[], operation: 'add' | 'commit'): void {
    const entries = new Map([...status.changes, ...status.unversioned].map((item) => [item.path, item]))
    for (const path of paths) {
      const item = entries.get(path)
      if (!item || item.conflicted || this.matches(path)) {
        throw new Error(`「${path}」已忽略、存在冲突或状态已变化，请刷新 SVN 变更`)
      }
      if (item.commitBlocked) throw new Error(item.commitBlocked)
      if (!this.contains(path)) continue
      // Directory deletes and copies can affect descendants even with --depth empty.
      if (operation === 'add' || item.unversioned || item.deleted || item.copied || item.status === 'R') {
        throw new Error(`「${path}」包含已忽略的路径，请取消勾选该目录或先取消忽略`)
      }
    }
  }
}
