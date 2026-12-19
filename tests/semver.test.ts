import { describe, expect, it } from 'vitest'
import { compareSemver, normalizeReleaseNotes, parseSemver } from '../src/main/services/semver'

describe('semver and release notes helpers', () => {
  it('parses and compares semantic versions accurately', () => {
    expect(parseSemver('v1.2.3')).toEqual([1, 2, 3])
    expect(parseSemver('2.0.1-beta.1')).toEqual([2, 0, 1])

    expect(compareSemver('1.0.1', '1.0.0')).toBe(1)
    expect(compareSemver('v1.2.0', '1.1.9')).toBe(1)
    expect(compareSemver('1.0.0', 'v1.0.0')).toBe(0)
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1)
  })

  it('normalizes HTML and structured array release notes into clean text', () => {
    expect(normalizeReleaseNotes('<p>新增功能</p><ul><li>自动更新</li><li>Git 联动</li></ul>')).toBe(
      '新增功能\n• 自动更新\n• Git 联动'
    )
    expect(
      normalizeReleaseNotes([
        { version: '1.0.1', note: '修复连接稳定性' },
        { version: '1.0.2', note: '优化 UI' }
      ])
    ).toContain('v1.0.1\n修复连接稳定性')
  })
})
