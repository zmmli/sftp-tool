import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { IgnoreEngine } from '../src/main/services/ignoreEngine'
import {
  copyMarkdownImage,
  createLocalDir,
  createLocalFile,
  createMarkdownFile,
  deleteLocalPath,
  listMarkdownFiles,
  readLocalTextFile,
  renameLocalPath,
  renderImageNamePattern,
  saveMarkdownImage,
  writeLocalTextFile
} from '../src/main/services/localFiles'
import { DEFAULT_IGNORE_PATTERNS } from '../src/shared/types'

const ONE_PIXEL_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

describe('Markdown local file & image paste services', () => {
  let tmpRoot: string
  let externalDir: string
  let ignoreEngine: IgnoreEngine

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sftptool-md-'))
    externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sftptool-ext-img-'))

    fs.mkdirSync(path.join(tmpRoot, 'docs'), { recursive: true })
    fs.mkdirSync(path.join(tmpRoot, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(tmpRoot, 'README.md'), '# Root Readme\n', 'utf8')
    fs.writeFileSync(path.join(tmpRoot, 'docs', 'guide.md'), '# Guide\n', 'utf8')
    fs.writeFileSync(path.join(tmpRoot, 'node_modules', 'pkg', 'README.md'), '# Ignored\n', 'utf8')

    ignoreEngine = new IgnoreEngine(tmpRoot, false, DEFAULT_IGNORE_PATTERNS)
  })

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
    fs.rmSync(externalDir, { recursive: true, force: true })
  })

  it('lists markdown files while skipping ignored folders', async () => {
    const files = await listMarkdownFiles(tmpRoot, ignoreEngine)
    const paths = files.map((f) => f.relPath)
    expect(paths).toContain('README.md')
    expect(paths).toContain('docs/guide.md')
    expect(paths).not.toContain('node_modules/pkg/README.md')
  })

  it('creates, reads, and writes markdown files safely', async () => {
    const created = await createMarkdownFile(tmpRoot, 'notes/todo')
    expect(created).toBe('notes/todo.md')

    const read1 = await readLocalTextFile(tmpRoot, created)
    expect(read1.content).toContain('# todo')

    await writeLocalTextFile(tmpRoot, created, '# Todo\n\n- [x] Done\n')
    const read2 = await readLocalTextFile(tmpRoot, created)
    expect(read2.content).toBe('# Todo\n\n- [x] Done\n')

    await expect(createMarkdownFile(tmpRoot, 'notes/todo.md')).rejects.toThrow('文件已存在')
  })

  it('saves pasted images into relative-assets, project-assets, and custom dirs with accurate relative links', async () => {
    const res1 = await saveMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: 'image/png',
      imageDirMode: 'relative-assets'
    })
    expect(res1.savedRelPath).toMatch(/^docs\/assets\/img-.*\.png$/)
    expect(res1.markdownPath).toMatch(/^\.\/assets\/img-.*\.png$/)
    expect(fs.existsSync(res1.fullPath)).toBe(true)

    const res2 = await saveMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: 'image/png',
      originalName: 'diagram.png',
      imageDirMode: 'project-assets'
    })
    expect(res2.savedRelPath).toBe('assets/images/diagram.png')
    expect(res2.markdownPath).toBe('../assets/images/diagram.png')
    expect(fs.existsSync(res2.fullPath)).toBe(true)

    // Saving again with same originalName should avoid overwrite
    const res2Dup = await saveMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: 'image/png',
      originalName: 'diagram.png',
      imageDirMode: 'project-assets'
    })
    expect(res2Dup.savedRelPath).not.toBe(res2.savedRelPath)
    expect(fs.existsSync(res2Dup.fullPath)).toBe(true)

    const res3 = await saveMarkdownImage(tmpRoot, {
      mdRelPath: 'README.md',
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: 'image/png',
      imageDirMode: 'custom',
      customImageDir: 'public/img'
    })
    expect(res3.savedRelPath).toMatch(/^public\/img\/img-.*\.png$/)
    expect(res3.markdownPath).toMatch(/^\.\/public\/img\/img-.*\.png$/)
    expect(fs.existsSync(res3.fullPath)).toBe(true)
  })

  it('copies external image files into project directory', async () => {
    const externalImg = path.join(externalDir, 'arch cover.png')
    fs.writeFileSync(
      externalImg,
      Buffer.from(ONE_PIXEL_PNG_BASE64.replace(/^data:[^;]+;base64,/, ''), 'base64')
    )

    const res = await copyMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      sourceFilePath: externalImg,
      imageDirMode: 'relative-assets'
    })
    expect(res.savedRelPath).toBe('docs/assets/arch-cover.png')
    expect(res.markdownPath).toBe('./assets/arch-cover.png')
    expect(fs.existsSync(res.fullPath)).toBe(true)
  })

  it('renames pasted and copied images using customizable timestamp + random patterns', async () => {
    const fixedDate = new Date(2026, 11, 19, 13, 55, 15) // 2026-12-19 13:55:15
    const rendered = renderImageNamePattern('{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}', {
      mdRelPath: 'docs/guide.md',
      originalName: 'my photo.png',
      now: fixedDate
    })
    expect(rendered).toMatch(/^20261219135515-[a-z0-9]{6}$/)

    const pasted = await saveMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      dataBase64: ONE_PIXEL_PNG_BASE64,
      mimeType: 'image/png',
      originalName: 'original-screen.png',
      imageDirMode: 'relative-assets',
      imageNamePattern: '{YYYY}{MM}{DD}{HH}{mm}{ss}-{rand6}'
    })
    expect(pasted.savedRelPath).toMatch(/^docs\/assets\/\d{14}-[a-z0-9]{6}\.png$/)
    expect(pasted.markdownPath).toMatch(/^\.\/assets\/\d{14}-[a-z0-9]{6}\.png$/)
    expect(fs.existsSync(pasted.fullPath)).toBe(true)

    const externalImg = path.join(externalDir, 'custom-copy.png')
    fs.writeFileSync(
      externalImg,
      Buffer.from(ONE_PIXEL_PNG_BASE64.replace(/^data:[^;]+;base64,/, ''), 'base64')
    )
    const copied = await copyMarkdownImage(tmpRoot, {
      mdRelPath: 'docs/guide.md',
      sourceFilePath: externalImg,
      imageDirMode: 'relative-assets',
      imageNamePattern: '{md}-{YYYY}{MM}{DD}-{rand4}'
    })
    expect(copied.savedRelPath).toMatch(/^docs\/assets\/guide-\d{8}-[a-z0-9]{4}\.png$/)
    expect(fs.existsSync(copied.fullPath)).toBe(true)
  })

  it('creates arbitrary code files and detects binary files cleanly', async () => {
    const createdTs = await createLocalFile(tmpRoot, 'src/demo.ts', 'export const ok = true\n')
    expect(createdTs).toBe('src/demo.ts')
    const txt = await readLocalTextFile(tmpRoot, createdTs)
    expect(txt.isBinary).toBe(false)
    expect(txt.content).toContain('export const ok = true')

    const binPath = path.join(tmpRoot, 'sample.bin')
    fs.writeFileSync(binPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]))
    const binRead = await readLocalTextFile(tmpRoot, 'sample.bin')
    expect(binRead.isBinary).toBe(true)
    expect(binRead.content).toBe('')
  })

  it('creates dirs, renames and deletes local files safely while blocking root deletion', async () => {
    const dir = await createLocalDir(tmpRoot, 'sandbox/sub')
    expect(dir).toBe('sandbox/sub')
    expect(fs.existsSync(path.join(tmpRoot, 'sandbox', 'sub'))).toBe(true)

    await createLocalFile(tmpRoot, 'sandbox/sub/old.ts', 'export const x = 1\n')
    const renamed = await renameLocalPath(tmpRoot, 'sandbox/sub/old.ts', 'sandbox/sub/new.ts')
    expect(renamed).toBe('sandbox/sub/new.ts')
    expect(fs.existsSync(path.join(tmpRoot, 'sandbox', 'sub', 'old.ts'))).toBe(false)
    expect(fs.existsSync(path.join(tmpRoot, 'sandbox', 'sub', 'new.ts'))).toBe(true)

    await deleteLocalPath(tmpRoot, 'sandbox')
    expect(fs.existsSync(path.join(tmpRoot, 'sandbox'))).toBe(false)

    await expect(deleteLocalPath(tmpRoot, '')).rejects.toThrow('不能删除项目根目录')
  })
})
