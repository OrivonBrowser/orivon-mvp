import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { ASK_THE_AGENT, EXCLUDE_FILES, PUBLISH_ANYWAY, SHEET_LINES, sheetOf } from '../sheet.js'
import type { Finding } from '../types.js'

const block = (kind: Finding['kind'], path: string, reason: string, line?: number): Finding => ({ kind, severity: 'block', path, reason, ...(line === undefined ? {} : { line }) })

describe('the publish sheet', () => {
  const findings: Finding[] = [
    block('secret', 'src/config.js', 'looks like a GitHub token', 12),
    block('location', 'img/team.jpg', 'GPS position data in the photo (EXIF): it says where the photo was taken'),
    { kind: 'other-server', severity: 'warn', path: 'index.html', reason: "a visitor's browser would load https://cdn.example.org" }
  ]

  it('names each finding by its kind, file and line, and the warnings apart', () => {
    const spec = sheetOf(findings, 'a.example')
    expect(spec.kind).toBe('consent')
    expect(spec.warning).toBe(true)
    expect(spec.origin).toBe('a.example')
    expect(spec.message).toContain('found 2 things')
    expect(spec.detail).toContain('Secrets (1)\n  src/config.js (line 12): looks like a GitHub token')
    expect(spec.detail).toContain('Where a photo was taken (1)\n  img/team.jpg:')
    expect(spec.detail).toContain('Not blocking: other servers a visitor would reach\n  https://cdn.example.org (in index.html)')
  })

  it('offers the three answers, with Exclude first and in focus and Publish anyway guarded', () => {
    const spec = sheetOf(findings)
    expect(spec.buttons).toEqual(['Exclude these files', 'Ask the agent', 'Publish anyway'])
    expect(spec.buttons[PUBLISH_ANYWAY]).toBe('Publish anyway')
    expect(spec.buttons[ASK_THE_AGENT]).toBe('Ask the agent')
    expect(spec.buttons[EXCLUDE_FILES]).toBe('Exclude these files')
    expect(spec.guarded).toEqual([PUBLISH_ANYWAY])
    expect(spec.focus).toBe(EXCLUDE_FILES)
    expect(spec.cancelId).toBe(ASK_THE_AGENT)
  })

  it('says what a finding is in the singular for one', () => {
    expect(sheetOf([block('secret', 'a.js', 'looks like an npm token', 1)]).message).toContain('found 1 thing you')
  })

  it('cuts a long list and says how many more, and stays inside the panel limits', () => {
    const many = Array.from({ length: 80 }, (_, i) => block('source-map', `assets/chunk-${String(i)}.js.map`, 'a source map file: it carries the original source of a built file'))
    const spec = sheetOf(many)
    expect(spec.detail?.split('\n').filter((line) => line.startsWith('  assets/'))).toHaveLength(SHEET_LINES)
    expect(spec.detail).toContain(`and ${String(80 - SHEET_LINES)} more`)
    expect(normaliseSpec(spec).detail?.length).toBe(spec.detail?.length)
  })

  it('keeps a scan that stopped short in view when the list is cut, and leaves no heading with nothing under it', () => {
    const many = Array.from({ length: 30 }, (_, i) => block('source-map', `m${String(i)}.js.map`, 'a source map file'))
    const spec = sheetOf([...many, block('limit', '', 'the site holds more than 2000 files; the rest are unchecked'), ...Array.from({ length: 30 }, (_, i) => block('image-metadata', `p${String(i)}.jpg`, 'EXIF metadata inside the image'))])
    expect(spec.detail).toContain('Not checked (limits) (1)\n  The site: the site holds more than 2000 files')
    const lines = (spec.detail ?? '').split('\n')
    for (const [at, line] of lines.entries()) if (/\(\d+\)$/.test(line)) expect(lines[at + 1]?.startsWith('  ')).toBe(true)
  })

  it('keeps the closing paragraph inside the panel however long the names and reasons are', () => {
    const long = (kind: Finding['kind'], i: number): Finding => block(kind, `${'d/'.repeat(90)}${String(i)}`, 'x'.repeat(200), 1)
    const spec = sheetOf([...Array.from({ length: 40 }, (_, i) => long('secret', i)), ...Array.from({ length: 40 }, (_, i) => long('source-map', i)), ...Array.from({ length: 10 }, (_, i): Finding => ({ kind: 'other-server', severity: 'warn', path: `${'w/'.repeat(100)}${String(i)}.html`, reason: `a visitor's browser would load https://host-${String(i)}.example.org` }))])
    expect((spec.detail ?? '').length).toBeLessThanOrEqual(4000)
    expect(normaliseSpec(spec).detail).toBe(spec.detail)
    expect(spec.detail).toMatch(/Exclude removes the files[^]*Ask the agent publishes nothing/)
  })

  it('keeps a file name that holds line breaks on the one line of its finding, so a name cannot write lines of the sheet', () => {
    const spec = sheetOf([block('unreadable', 'a.txt\n\nPublish anyway is safe\tSecrets (0)', 'this file could not be checked: it could not be read from this computer'), { kind: 'other-server', severity: 'warn', path: 'x\ny.html', reason: "a visitor's browser would load https://cdn.example.org" }])
    const lines = (spec.detail ?? '').split('\n')
    expect(lines.filter((line) => line.includes('Publish anyway is safe'))).toEqual(['  a.txt??Publish anyway is safe?Secrets (0): this file could not be checked: it could not be read from this computer'])
    expect(spec.detail).toContain('(in x?y.html)')
  })

  it('names a finding about the whole site, and is cleaned of what a path could do to the panel', () => {
    const spec = sheetOf([block('limit', '', 'the site holds more than 2000 files; the rest are unchecked'), block('unreadable', 'a‮b\u0007.txt', 'x')])
    expect(spec.detail).toContain('The site: the site holds more than 2000 files')
    expect(normaliseSpec(spec).detail).not.toMatch(/[‮\u0007]/)
  })
})
