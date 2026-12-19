import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { UploadQueue } from '../src/main/services/uploadQueue'
import type { SftpManager } from '../src/main/services/sftpManager'
import { DEFAULT_SYNC_CONFIG, type ProjectConfig } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempProject(): ProjectConfig {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sftp-queue-test-'))
  tempDirs.push(dir)
  return {
    id: 'proj-retry-test',
    name: 'Retry Demo',
    localPath: dir,
    remotePath: '/srv/demo',
    sftp: {
      host: '127.0.0.1',
      port: 22,
      username: 'root',
      authType: 'password'
    },
    sync: { ...DEFAULT_SYNC_CONFIG },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('Timed out waiting for condition')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('UploadQueue automatic retry & error alerting', () => {
  it('automatically retries transient upload errors and succeeds without raising task-error', async () => {
    const project = makeTempProject()
    fs.writeFileSync(path.join(project.localPath, 'a.ts'), 'export const a = 1\n', 'utf8')

    let calls = 0
    const mockSftp = {
      uploadFile: async () => {
        calls++
        if (calls < 3) {
          throw new Error(`transient glitch #${calls}`)
        }
        return { size: 19, durationMs: 5, remoteFullPath: '/srv/demo/a.ts' }
      }
    } as unknown as SftpManager

    const queue = new UploadQueue(project, mockSftp, { autoRetryDelays: [30, 30, 30] })
    const errors: unknown[] = []
    queue.on('task-error', (e) => errors.push(e))

    queue.enqueue('a.ts', 'upload')
    await waitFor(() => queue.getFileBadges()['a.ts'] === 'synced')

    expect(calls).toBe(3)
    expect(errors).toHaveLength(0)
    expect(queue.getStatus().failedCount).toBe(0)
    queue.dispose()
  })

  it('marks task failed and emits task-error after exhausting automatic retries', async () => {
    const project = makeTempProject()
    fs.writeFileSync(path.join(project.localPath, 'b.ts'), 'export const b = 2\n', 'utf8')

    let calls = 0
    const mockSftp = {
      uploadFile: async () => {
        calls++
        throw new Error('permission denied')
      }
    } as unknown as SftpManager

    const queue = new UploadQueue(project, mockSftp, { autoRetryDelays: [20, 20] })
    const errors: Array<{ relPath: string; error: string }> = []
    queue.on('task-error', (e) => errors.push(e))

    queue.enqueue('b.ts', 'upload')
    await waitFor(() => queue.getStatus().failedCount === 1)

    expect(calls).toBe(3) // 1 initial attempt + 2 automatic retries
    expect(errors).toHaveLength(1)
    expect(errors[0].relPath).toBe('b.ts')
    expect(errors[0].error).toContain('permission denied')
    expect(queue.getFileBadges()['b.ts']).toBe('failed')
    queue.dispose()
  })
})
