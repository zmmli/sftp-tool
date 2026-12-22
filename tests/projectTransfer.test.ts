import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { ProjectStore, type SecretCipher } from '../src/main/services/projectStore'
import {
  applyImportBundle,
  buildExportBundleJson,
  previewImportBundle
} from '../src/main/services/projectTransfer'
import { DEFAULT_SYNC_CONFIG } from '../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeMockCipher(tag: string): SecretCipher {
  return {
    encrypt(plain: string): string {
      return `${tag}:${Buffer.from(plain, 'utf8').toString('base64')}`
    },
    decrypt(cipher: string): string {
      const prefix = `${tag}:`
      if (!cipher.startsWith(prefix)) {
        throw new Error('wrong machine cipher')
      }
      return Buffer.from(cipher.slice(prefix.length), 'base64').toString('utf8')
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Project Import / Export (sanitized & encrypted)', () => {
  it.each(['sanitized', 'encrypted'] as const)('round-trips FTP without inheriting an SSH password (%s)', (mode) => {
    const src = new ProjectStore(makeTempDir('ftp-src-'), makeMockCipher('src'))
    const dest = new ProjectStore(makeTempDir('ftp-dest-'), makeMockCipher('dest'))
    const project = src.saveProject({
      name: 'site', localPath: makeTempDir('ftp-site-'), remotePath: '/public_html',
      sftp: {
        protocol: 'ftp', host: 'localhost', port: 2121, username: 'user',
        authType: 'password', secret: 'test-ftp-password'
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })
    const old = dest.saveProject({
      ...project, sftp: { ...project.sftp, protocol: 'sftp', secret: 'test-ssh-password' }
    })
    const passphrase = 'test-only'
    const { json } = buildExportBundleJson(src, {
      projectIds: [project.id], mode, passphrase, includeSettings: false, includeLocalPaths: true
    }, '1.2.2')
    expect(json).not.toContain('test-ftp-password')
    const preview = previewImportBundle(dest, 'backup.json', json, passphrase)
    expect(preview.projects[0]).toMatchObject({
      protocol: 'ftp', port: 2121, conflictWith: { reason: 'name' }
    })
    applyImportBundle(dest, json, {
      filePath: 'backup.json', passphrase, selections: [{ index: 0, strategy: 'overwrite' }],
      importSettings: false
    }, (input) => dest.saveProject(input), (patch) => dest.saveSettings(patch))
    const imported = dest.getProjectWithSecret(old.id)!
    expect(imported.sftp.protocol).toBe('ftp')
    expect(imported.sftp.secret).toBe(mode === 'encrypted' ? 'test-ftp-password' : undefined)
    if (mode === 'sanitized') {
      const legacy = JSON.parse(json)
      delete legacy.payload.projects[0].sftp.protocol
      expect(previewImportBundle(dest, 'legacy.json', JSON.stringify(legacy)).projects[0].protocol).toBe('sftp')
    }
  })

  it('exports sanitized bundle without secrets or local paths and imports with path override + settings', () => {
    const srcStoreDir = makeTempDir('sftp-export-src-')
    const dstStoreDir = makeTempDir('sftp-export-dst-')
    const srcProjDir = makeTempDir('sftp-proj-src-')
    const dstProjDir = makeTempDir('sftp-proj-dst-')

    const srcStore = new ProjectStore(srcStoreDir, makeMockCipher('machineA'))
    const saved = srcStore.saveProject({
      name: 'ai-backend',
      localPath: srcProjDir,
      remotePath: '/var/www/ai-backend',
      sftp: {
        host: '10.0.0.8',
        port: 2222,
        username: 'deploy',
        authType: 'password',
        secret: 'SuperSecretP@ss!'
      },
      sync: {
        ...DEFAULT_SYNC_CONFIG,
        debounceMs: 500,
        concurrency: 5
      }
    })
    srcStore.saveSettings({
      theme: 'dark',
      markdownImageDirMode: 'custom',
      markdownCustomImageDir: 'docs/imgs',
      markdownImageNamePattern: '{md}-{YYYY}{MM}{DD}-{rand4}'
    })

    const { json, exportedProjectCount, includedSettings } = buildExportBundleJson(
      srcStore,
      {
        projectIds: [saved.id],
        mode: 'sanitized',
        includeSettings: true,
        includeLocalPaths: false
      },
      '1.2.1'
    )

    expect(exportedProjectCount).toBe(1)
    expect(includedSettings).toBe(true)
    expect(json).not.toContain('SuperSecretP@ss!')
    expect(json).not.toContain(srcProjDir)

    const dstStore = new ProjectStore(dstStoreDir, makeMockCipher('machineB'))
    const preview = previewImportBundle(dstStore, 'bundle.sftpsync.json', json)
    expect(preview.requiresPassphrase).toBe(false)
    expect(preview.error).toBeUndefined()
    expect(preview.projects).toHaveLength(1)
    expect(preview.projects[0].hasSecretInBundle).toBe(false)
    expect(preview.projects[0].localPath).toBe('')
    expect(preview.projects[0].localPathExists).toBe(false)
    expect(preview.hasSettings).toBe(true)
    expect(preview.settingsSummary?.theme).toBe('dark')

    // Missing localPath without override must be rejected
    expect(() =>
      applyImportBundle(
        dstStore,
        json,
        {
          filePath: 'bundle.sftpsync.json',
          selections: [{ index: 0, strategy: 'duplicate' }],
          importSettings: false
        },
        (input) => dstStore.saveProject(input),
        (patch) => dstStore.saveSettings(patch)
      )
    ).toThrow(/未指定本地项目目录/)

    // Import with localPathOverride and settings enabled succeeds
    const applied = applyImportBundle(
      dstStore,
      json,
      {
        filePath: 'bundle.sftpsync.json',
        selections: [{ index: 0, strategy: 'duplicate', localPathOverride: dstProjDir }],
        importSettings: true
      },
      (input) => dstStore.saveProject(input),
      (patch) => dstStore.saveSettings(patch)
    )

    expect(applied.importedCount).toBe(1)
    expect(applied.settingsImported).toBe(true)

    const dstProjects = dstStore.listProjects()
    expect(dstProjects).toHaveLength(1)
    expect(dstProjects[0].localPath).toBe(path.resolve(dstProjDir))
    expect(dstProjects[0].sftp.hasSecret).toBe(false)
    expect(dstProjects[0].sync.debounceMs).toBe(500)
    expect(dstStore.getSettings().theme).toBe('dark')
    expect(dstStore.getSettings().markdownCustomImageDir).toBe('docs/imgs')
  })

  it('encrypts credentials with passphrase and re-encrypts into destination store on import', () => {
    const srcStoreDir = makeTempDir('sftp-enc-src-')
    const dstStoreDir = makeTempDir('sftp-enc-dst-')
    const projDir = makeTempDir('sftp-enc-proj-')

    const srcStore = new ProjectStore(srcStoreDir, makeMockCipher('machineA'))
    const saved = srcStore.saveProject({
      name: 'prod-api',
      localPath: projDir,
      remotePath: '/srv/prod-api',
      sftp: {
        host: '192.168.10.20',
        port: 22,
        username: 'root',
        authType: 'password',
        secret: 'TopSecret#2026'
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })

    // Short passphrase rejected
    expect(() =>
      buildExportBundleJson(
        srcStore,
        {
          projectIds: [saved.id],
          mode: 'encrypted',
          passphrase: '123',
          includeSettings: false,
          includeLocalPaths: true
        },
        '1.2.1'
      )
    ).toThrow(/口令长度至少需要/)

    const { json } = buildExportBundleJson(
      srcStore,
      {
        projectIds: [saved.id],
        mode: 'encrypted',
        passphrase: 'MyTransferPassword!',
        includeSettings: false,
        includeLocalPaths: true
      },
      '1.2.1'
    )

    // Plaintext secret and host must not appear in encrypted bundle
    expect(json).not.toContain('TopSecret#2026')
    expect(json).not.toContain('192.168.10.20')

    const dstStore = new ProjectStore(dstStoreDir, makeMockCipher('machineB'))

    // Preview without passphrase signals requiresPassphrase
    const lockedPreview = previewImportBundle(dstStore, 'backup.sftpsync.json', json)
    expect(lockedPreview.requiresPassphrase).toBe(true)
    expect(lockedPreview.wrongPassphrase).toBe(false)
    expect(lockedPreview.projectCount).toBe(1)

    // Wrong passphrase returns wrongPassphrase=true
    const badPreview = previewImportBundle(dstStore, 'backup.sftpsync.json', json, 'WrongPass!')
    expect(badPreview.requiresPassphrase).toBe(true)
    expect(badPreview.wrongPassphrase).toBe(true)

    // Correct passphrase decrypts preview cleanly without exposing raw secret
    const okPreview = previewImportBundle(dstStore, 'backup.sftpsync.json', json, 'MyTransferPassword!')
    expect(okPreview.requiresPassphrase).toBe(false)
    expect(okPreview.projects).toHaveLength(1)
    expect(okPreview.projects[0].hasSecretInBundle).toBe(true)
    expect(okPreview.projects[0].localPathExists).toBe(true)

    // Apply import re-encrypts secret under machineB's cipher
    const applied = applyImportBundle(
      dstStore,
      json,
      {
        filePath: 'backup.sftpsync.json',
        passphrase: 'MyTransferPassword!',
        selections: [{ index: 0, strategy: 'duplicate' }],
        importSettings: false
      },
      (input) => dstStore.saveProject(input),
      (patch) => dstStore.saveSettings(patch)
    )
    expect(applied.importedCount).toBe(1)

    const imported = dstStore.getProjectWithSecret(applied.importedProjectIds[0])
    expect(imported?.sftp.secret).toBe('TopSecret#2026')
    expect(imported?.sftp.hasSecret).toBe(true)
  })

  it('handles skip, duplicate, and overwrite conflicts (preserving local secret on sanitized overwrite)', () => {
    const storeDir = makeTempDir('sftp-conflict-store-')
    const projDir = makeTempDir('sftp-conflict-proj-')

    const store = new ProjectStore(storeDir, makeMockCipher('localMachine'))
    const existing = store.saveProject({
      name: 'web-portal',
      localPath: projDir,
      remotePath: '/var/www/portal',
      sftp: {
        host: 'example.com',
        port: 22,
        username: 'ubuntu',
        authType: 'password',
        secret: 'KeepMeSafe!'
      },
      sync: { ...DEFAULT_SYNC_CONFIG, debounceMs: 350 }
    })

    // Build a sanitized bundle with updated debounceMs
    const tempExportStore = new ProjectStore(makeTempDir('sftp-conflict-exp-'), makeMockCipher('exp'))
    const expProj = tempExportStore.saveProject({
      name: 'web-portal',
      localPath: projDir,
      remotePath: '/var/www/portal',
      sftp: {
        host: 'example.com',
        port: 22,
        username: 'ubuntu',
        authType: 'password',
        secret: 'IgnoredInSanitized'
      },
      sync: { ...DEFAULT_SYNC_CONFIG, debounceMs: 900 }
    })
    const { json } = buildExportBundleJson(
      tempExportStore,
      {
        projectIds: [expProj.id],
        mode: 'sanitized',
        includeSettings: false,
        includeLocalPaths: true
      },
      '1.2.1'
    )

    const preview = previewImportBundle(store, 'conflict.sftpsync.json', json)
    expect(preview.projects[0].conflictWith).toEqual({
      projectId: existing.id,
      projectName: 'web-portal',
      reason: 'both'
    })

    // 1. Skip
    const skipRes = applyImportBundle(
      store,
      json,
      {
        filePath: 'conflict.sftpsync.json',
        selections: [{ index: 0, strategy: 'skip' }],
        importSettings: false
      },
      (input) => store.saveProject(input),
      (patch) => store.saveSettings(patch)
    )
    expect(skipRes.skippedCount).toBe(1)
    expect(store.listProjects()).toHaveLength(1)
    expect(store.listProjects()[0].sync.debounceMs).toBe(350)

    // 2. Overwrite from sanitized bundle updates settings but preserves local DPAPI secret
    const overwriteRes = applyImportBundle(
      store,
      json,
      {
        filePath: 'conflict.sftpsync.json',
        selections: [{ index: 0, strategy: 'overwrite' }],
        importSettings: false
      },
      (input) => store.saveProject(input),
      (patch) => store.saveSettings(patch)
    )
    expect(overwriteRes.updatedCount).toBe(1)
    expect(store.listProjects()).toHaveLength(1)
    const afterOverwrite = store.getProjectWithSecret(existing.id)
    expect(afterOverwrite?.sync.debounceMs).toBe(900)
    expect(afterOverwrite?.sftp.secret).toBe('KeepMeSafe!')

    // 3. Duplicate creates a uniquely named copy
    const dupRes = applyImportBundle(
      store,
      json,
      {
        filePath: 'conflict.sftpsync.json',
        selections: [{ index: 0, strategy: 'duplicate' }],
        importSettings: false
      },
      (input) => store.saveProject(input),
      (patch) => store.saveSettings(patch)
    )
    expect(dupRes.importedCount).toBe(1)
    const names = store.listProjects().map((p) => p.name)
    expect(names).toEqual(['web-portal', 'web-portal (导入)'])
  })

  it('rejects tampered encrypted payloads and invalid bundle files gracefully', () => {
    const storeDir = makeTempDir('sftp-tamper-store-')
    const projDir = makeTempDir('sftp-tamper-proj-')
    const store = new ProjectStore(storeDir, makeMockCipher('m1'))
    const saved = store.saveProject({
      name: 'tamper-test',
      localPath: projDir,
      remotePath: '/tmp/app',
      sftp: {
        host: '1.2.3.4',
        port: 22,
        username: 'root',
        authType: 'password',
        secret: 'abc123'
      },
      sync: { ...DEFAULT_SYNC_CONFIG }
    })

    const { json } = buildExportBundleJson(
      store,
      {
        projectIds: [saved.id],
        mode: 'encrypted',
        passphrase: 'good-password',
        includeSettings: false,
        includeLocalPaths: true
      },
      '1.2.1'
    )

    // Tamper with ciphertext
    const parsed = JSON.parse(json)
    const rawBuf = Buffer.from(parsed.cipher.data, 'base64')
    rawBuf[0] ^= 0xff
    parsed.cipher.data = rawBuf.toString('base64')

    const tamperedPreview = previewImportBundle(
      store,
      'tampered.sftpsync.json',
      JSON.stringify(parsed),
      'good-password'
    )
    expect(tamperedPreview.requiresPassphrase).toBe(true)
    expect(tamperedPreview.wrongPassphrase).toBe(true)

    // Invalid format
    const badFile = previewImportBundle(store, 'random.json', '{"hello": "world"}')
    expect(badFile.error).toContain('不是 SFTP Auto-Sync 导出的项目配置文件')
  })
})
