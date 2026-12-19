import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import less from 'highlight.js/lib/languages/less'
import lua from 'highlight.js/lib/languages/lua'
import makefile from 'highlight.js/lib/languages/makefile'
import markdown from 'highlight.js/lib/languages/markdown'
import nginx from 'highlight.js/lib/languages/nginx'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import properties from 'highlight.js/lib/languages/properties'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import scss from 'highlight.js/lib/languages/scss'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('sh', bash)
hljs.registerLanguage('shell', bash)
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('css', css)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('go', go)
hljs.registerLanguage('ini', ini)
hljs.registerLanguage('toml', ini)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('js', javascript)
hljs.registerLanguage('jsx', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('kotlin', kotlin)
hljs.registerLanguage('less', less)
hljs.registerLanguage('lua', lua)
hljs.registerLanguage('makefile', makefile)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('md', markdown)
hljs.registerLanguage('nginx', nginx)
hljs.registerLanguage('php', php)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('properties', properties)
hljs.registerLanguage('python', python)
hljs.registerLanguage('py', python)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('scss', scss)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('swift', swift)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('ts', typescript)
hljs.registerLanguage('tsx', typescript)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('html', xml)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('yml', yaml)

const EXT_TO_LANG: Record<string, { lang: string; label: string }> = {
  ts: { lang: 'typescript', label: 'TypeScript' },
  mts: { lang: 'typescript', label: 'TypeScript' },
  cts: { lang: 'typescript', label: 'TypeScript' },
  tsx: { lang: 'typescript', label: 'TypeScript JSX' },
  js: { lang: 'javascript', label: 'JavaScript' },
  mjs: { lang: 'javascript', label: 'JavaScript' },
  cjs: { lang: 'javascript', label: 'JavaScript' },
  jsx: { lang: 'javascript', label: 'JavaScript JSX' },
  json: { lang: 'json', label: 'JSON' },
  jsonc: { lang: 'json', label: 'JSON' },
  html: { lang: 'xml', label: 'HTML' },
  htm: { lang: 'xml', label: 'HTML' },
  vue: { lang: 'xml', label: 'Vue' },
  svelte: { lang: 'xml', label: 'Svelte' },
  xml: { lang: 'xml', label: 'XML' },
  svg: { lang: 'xml', label: 'SVG' },
  css: { lang: 'css', label: 'CSS' },
  scss: { lang: 'scss', label: 'SCSS' },
  sass: { lang: 'scss', label: 'Sass' },
  less: { lang: 'less', label: 'Less' },
  md: { lang: 'markdown', label: 'Markdown' },
  markdown: { lang: 'markdown', label: 'Markdown' },
  py: { lang: 'python', label: 'Python' },
  pyw: { lang: 'python', label: 'Python' },
  go: { lang: 'go', label: 'Go' },
  rs: { lang: 'rust', label: 'Rust' },
  java: { lang: 'java', label: 'Java' },
  kt: { lang: 'kotlin', label: 'Kotlin' },
  kts: { lang: 'kotlin', label: 'Kotlin' },
  c: { lang: 'c', label: 'C' },
  h: { lang: 'c', label: 'C Header' },
  cpp: { lang: 'cpp', label: 'C++' },
  cc: { lang: 'cpp', label: 'C++' },
  cxx: { lang: 'cpp', label: 'C++' },
  hpp: { lang: 'cpp', label: 'C++ Header' },
  cs: { lang: 'csharp', label: 'C#' },
  php: { lang: 'php', label: 'PHP' },
  rb: { lang: 'ruby', label: 'Ruby' },
  lua: { lang: 'lua', label: 'Lua' },
  swift: { lang: 'swift', label: 'Swift' },
  sql: { lang: 'sql', label: 'SQL' },
  sh: { lang: 'bash', label: 'Shell' },
  bash: { lang: 'bash', label: 'Bash' },
  zsh: { lang: 'bash', label: 'Zsh' },
  ps1: { lang: 'powershell', label: 'PowerShell' },
  yml: { lang: 'yaml', label: 'YAML' },
  yaml: { lang: 'yaml', label: 'YAML' },
  toml: { lang: 'ini', label: 'TOML' },
  ini: { lang: 'ini', label: 'INI' },
  conf: { lang: 'nginx', label: 'Config' },
  env: { lang: 'properties', label: 'Env' },
  properties: { lang: 'properties', label: 'Properties' },
  diff: { lang: 'diff', label: 'Diff' },
  patch: { lang: 'diff', label: 'Patch' }
}

export function isMarkdownPath(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath)
}

export function isImagePath(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i.test(filePath)
}

export function detectHighlightLanguage(filePath: string): string | null {
  const baseName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (baseName === 'dockerfile' || baseName.startsWith('dockerfile.')) return 'dockerfile'
  if (baseName === 'makefile' || baseName === 'gnumakefile') return 'makefile'
  if (baseName.startsWith('.env')) return 'properties'
  if (baseName === 'nginx.conf') return 'nginx'
  if (baseName === '.gitignore' || baseName === '.dockerignore' || baseName === '.npmrc') {
    return 'ini'
  }
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx <= 0) return null
  const ext = baseName.slice(dotIdx + 1)
  return EXT_TO_LANG[ext]?.lang ?? null
}

export function getLanguageDisplayName(filePath: string): string {
  const baseName = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (baseName === 'dockerfile' || baseName.startsWith('dockerfile.')) return 'Dockerfile'
  if (baseName === 'makefile') return 'Makefile'
  if (baseName.startsWith('.env')) return 'Environment'
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx <= 0) return 'Plain Text'
  const ext = baseName.slice(dotIdx + 1)
  return EXT_TO_LANG[ext]?.label ?? ext.toUpperCase()
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function highlightCodeLine(line: string, lang: string | null): string {
  if (!line) return '&nbsp;'
  if (!lang || line.length > 2000) {
    return escapeHtml(line)
  }
  try {
    return hljs.highlight(line, { language: lang, ignoreIllegals: true }).value
  } catch {
    return escapeHtml(line)
  }
}

export function highlightCodeBlock(code: string, langHint?: string): string {
  const cleanLang = (langHint ?? '').trim().toLowerCase()
  if (cleanLang && hljs.getLanguage(cleanLang)) {
    try {
      return hljs.highlight(code, { language: cleanLang, ignoreIllegals: true }).value
    } catch {
      return escapeHtml(code)
    }
  }
  return escapeHtml(code)
}
