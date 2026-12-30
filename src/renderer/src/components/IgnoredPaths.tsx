import React from 'react'

export function IgnoredPaths({ vcs, ignoredPaths, busy, onRestore }: {
  vcs: 'Git' | 'SVN'
  ignoredPaths: string[]
  busy: boolean
  onRestore: (paths: string[]) => void
}) {
  if (!ignoredPaths.length) return null
  return (
    <details className="rounded-xl bg-ios-fill px-2.5 py-2 text-[11px] text-ios-secondary">
      <summary className="cursor-pointer font-medium text-ios-label">
        已忽略 ({ignoredPaths.length}) · 同目录共享
      </summary>
      <div className="flex items-center justify-between gap-2 py-2">
        <span>本机同目录的项目共享规则。路径及子项跳过 {vcs} 提交和 {vcs} 工作区内的所有上传。文件同步不受影响，冲突仍会显示。</span>
        {ignoredPaths.length > 1 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRestore(ignoredPaths)}
            className="shrink-0 text-ios-blue hover:underline disabled:opacity-40"
          >
            全部取消忽略
          </button>
        )}
      </div>
      {ignoredPaths.map((path) => (
        <div key={path} className="flex items-center justify-between gap-2 py-1">
          <span className="break-all font-mono text-ios-label">{path}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => onRestore([path])}
            className="shrink-0 text-ios-blue hover:underline disabled:opacity-40"
          >
            取消忽略
          </button>
        </div>
      ))}
    </details>
  )
}
