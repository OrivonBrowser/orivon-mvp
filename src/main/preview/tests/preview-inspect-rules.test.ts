import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES, createOfficialRegistry } from '../../../standards/official/index.js'
import type { TypeSpec } from '../../../standards/type-spec.js'
import { INSPECT_LIMITS, INSPECT_SANDBOX, boundedText, inspectUrl, inspectionBudgetMs, inspectionHeaders, normalizeInspectPath, planInspection, tidyText } from '../preview-inspect-rules.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

describe('the options of an inspection', () => {
  it('opens the index of a 1280 by 800 view that waits 1.5 s, when nothing is asked', () => {
    const plain = { path: undefined, width: 1280, height: 800, fullPage: false, settleMs: 1500 }
    expect(planInspection(undefined)).toEqual(plain)
    expect(planInspection({})).toEqual(plain)
  })

  it('takes every option inside its bounds, and the bounds themselves', () => {
    expect(planInspection({ path: 'docs/a.html', width: 320, height: 1440, fullPage: true, settleMs: 5000 })).toEqual({ path: 'docs/a.html', width: 320, height: 1440, fullPage: true, settleMs: 5000 })
    expect(planInspection({ width: 1920, height: 200, settleMs: 0 })).toMatchObject({ width: 1920, height: 200, settleMs: 0 })
  })

  it('refuses an option past its bound, of the wrong kind or that is none of the five, whatever the standard let through', () => {
    const refused: unknown[] = [
      null, 'x', 4, [], { width: 319 }, { width: 1921 }, { height: 199 }, { height: 1441 }, { settleMs: -1 }, { settleMs: 5001 }, { width: 640.5 }, { width: '640' },
      { fullPage: 'yes' }, { path: 4 }, { path: '../a' }, { cid: 'x' }, { width: Number.NaN }, { height: Number.POSITIVE_INFINITY }
    ]
    for (const options of refused) expect(planInspection(options), JSON.stringify(options)).toBeUndefined()
  })
})

describe('the path of the page inside the folder', () => {
  it('is a file of the folder: a leading slash is dropped and a trailing one is kept', () => {
    expect(normalizeInspectPath('about.html')).toEqual({ path: 'about.html' })
    expect(normalizeInspectPath('/about.html')).toEqual({ path: 'about.html' })
    expect(normalizeInspectPath('docs/')).toEqual({ path: 'docs/' })
    expect(normalizeInspectPath('')).toEqual({ path: undefined })
    expect(normalizeInspectPath('/')).toEqual({ path: undefined })
  })

  it('is no path at all when a segment is empty or a dot, or holds a character a path never holds', () => {
    for (const path of ['a//b', '../a', 'a/../b', './a', 'a/.', '//a', 'a\\b', 'a?x=1', 'a#top', 'a\u0000b', 'a\nb', 'a/\u007fb', 'x'.repeat(1025)]) expect(normalizeInspectPath(path), JSON.stringify(path)).toBeUndefined()
    expect(normalizeInspectPath('x'.repeat(1024))).toEqual({ path: 'x'.repeat(1024) })
  })

  it('is opened on the host the folder has when published, each segment encoded', () => {
    expect(inspectUrl(CID, undefined)).toBe(`https://${CID}.ipfs.orivon/`)
    expect(inspectUrl(CID, 'docs/a b.html')).toBe(`https://${CID}.ipfs.orivon/docs/a%20b.html`)
    expect(inspectUrl(CID, 'docs/')).toBe(`https://${CID}.ipfs.orivon/docs/`)
    expect(inspectUrl(CID, '100%/x')).toBe(`https://${CID}.ipfs.orivon/100%25/x`)
  })
})

describe('the time an inspection may take', () => {
  it('is what the call has left less the time for the answer to travel, never more than the total and never nothing', () => {
    expect(inspectionBudgetMs(30_000)).toBe(INSPECT_LIMITS.totalMs)
    expect(inspectionBudgetMs(20_000)).toBe(17_000)
    expect(inspectionBudgetMs(3_500)).toBe(1_000)
    expect(inspectionBudgetMs(0)).toBe(1_000)
    expect(inspectionBudgetMs(-5_000)).toBe(1_000)
  })
})

describe('what an inspection\'s page is told to be', () => {
  it('is sandboxed with scripts, its own origin and forms, and no modal dialog, popup or download', () => {
    expect(INSPECT_SANDBOX.split(' ')).toEqual(['sandbox', 'allow-scripts', 'allow-same-origin', 'allow-forms'])
    for (const left of ['allow-modals', 'allow-popups', 'allow-downloads', 'allow-top-navigation', 'allow-pointer-lock']) expect(INSPECT_SANDBOX).not.toContain(left)
  })

  it('adds the sandbox to the policy the answer already carries, and leaves every other header as it is', () => {
    const headers = { 'content-security-policy': "default-src 'self'", 'content-type': 'text/html' }
    expect(inspectionHeaders(headers)).toEqual({ 'content-security-policy': `default-src 'self'; ${INSPECT_SANDBOX}`, 'content-type': 'text/html' })
    expect(headers['content-security-policy']).toBe("default-src 'self'")
    expect(inspectionHeaders({ 'Content-Security-Policy': 'a' })).toEqual({ 'Content-Security-Policy': `a; ${INSPECT_SANDBOX}` })
    expect(inspectionHeaders({ 'content-type': 'text/html' })).toEqual({ 'content-type': 'text/html', 'content-security-policy': INSPECT_SANDBOX })
  })
})

describe('how much of the page is read', () => {
  it('is more than the answer holds, so that tidying the text still leaves the whole bound, and bounded', () => {
    expect(INSPECT_LIMITS.readTextChars).toBeGreaterThan(INSPECT_LIMITS.textChars)
    expect(INSPECT_LIMITS.readTitleChars).toBeGreaterThan(INSPECT_LIMITS.titleChars)
    expect(INSPECT_LIMITS.readTextChars).toBeLessThanOrEqual(INSPECT_LIMITS.textChars * 4)
  })
})

describe('text bounded for an answer', () => {
  it('keeps the text it is given when it fits, with no control character but a line break and a tab', () => {
    expect(boundedText('a\tb\nc', 10)).toEqual({ text: 'a\tb\nc', cut: false })
    expect(boundedText('a\u0000b\u001bc\u007fd', 10).text).toBe('a b c d')
  })

  it('is cut at the bound, and never in the middle of a character made of two units', () => {
    expect(boundedText('abcdef', 4)).toEqual({ text: 'abcd', cut: true })
    const emoji = '\u{1F331}'
    expect(boundedText(`ab${emoji}`, 3)).toEqual({ text: 'ab', cut: true })
    expect(boundedText(`ab${emoji}`, 4)).toEqual({ text: `ab${emoji}`, cut: false })
  })

  it('is tidied: no trailing spaces, no run of blank lines, no blank edge', () => {
    expect(tidyText('  Title  \n\n\n\nBody \t\nmore\n\n')).toBe('Title\n\nBody\nmore')
  })
})

describe('the standard\'s bounds for previewInspect', () => {
  const registry = createOfficialRegistry()
  const fn = OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.functions['previewInspect']
  const options = fn?.args[1]?.type as Extract<TypeSpec, { kind: 'object' }> | undefined
  const result = fn?.result as Extract<TypeSpec, { kind: 'object' }> | undefined
  const integer = (spec: TypeSpec | undefined): { min: number, max: number } => {
    if (spec?.kind !== 'integer') throw new Error('not an integer')
    return { min: spec.min, max: spec.max }
  }

  it('are the bounds the rules hold the options to', () => {
    expect(integer(options?.fields['width'])).toEqual({ min: INSPECT_LIMITS.width.min, max: INSPECT_LIMITS.width.max })
    expect(integer(options?.fields['height'])).toEqual({ min: INSPECT_LIMITS.height.min, max: INSPECT_LIMITS.height.max })
    expect(integer(options?.fields['settleMs'])).toEqual({ min: INSPECT_LIMITS.settleMs.min, max: INSPECT_LIMITS.settleMs.max })
    expect(options?.fields['path']).toEqual({ kind: 'string', maxLength: INSPECT_LIMITS.pathChars })
    expect(fn?.args[1]?.optional).toBe(true)
  })

  it('are the bounds previewInspectFolder holds its options and answer to, and the most it takes of a CAR is what one chunk of an import holds', () => {
    const folder = OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.functions['previewInspectFolder']
    expect(folder?.args[0]?.type).toEqual({ kind: 'bytes', maxBytes: INSPECT_LIMITS.carBytes })
    expect(folder?.args[1]).toEqual(fn?.args[1])
    expect(folder?.result).toEqual(fn?.result)
    expect([folder?.deadlineMs, folder?.effect]).toEqual([fn?.deadlineMs, fn?.effect])
    const chunk = OFFICIAL_MODULES.find((module) => module.code === 'IPFS_0_2')?.functions['importChunk']
    expect(chunk?.args[1]?.type).toEqual({ kind: 'bytes', maxBytes: INSPECT_LIMITS.carBytes })
  })

  it('are the bounds the answer is cut to, so that no answer the rules make is one the standard refuses', () => {
    const list = (name: string): Extract<TypeSpec, { kind: 'array' }> => {
      const spec = result?.fields[name]
      if (spec?.kind !== 'array') throw new Error(`${name} is not a list`)
      return spec
    }
    const strings = (spec: TypeSpec | undefined, name: string): number => {
      const item = spec?.kind === 'object' ? spec.fields[name] : undefined
      if (item?.kind !== 'string') throw new Error(`${name} is not a string`)
      return item.maxLength
    }
    expect(list('errors').maxItems).toBe(INSPECT_LIMITS.errors)
    expect(list('console').maxItems).toBe(INSPECT_LIMITS.consoleLines)
    expect(list('loads').maxItems).toBe(INSPECT_LIMITS.loads)
    expect([strings(list('errors').items, 'message'), strings(list('errors').items, 'source')]).toEqual([INSPECT_LIMITS.messageChars, INSPECT_LIMITS.sourceChars])
    expect([strings(list('console').items, 'message'), strings(list('console').items, 'source')]).toEqual([INSPECT_LIMITS.messageChars, INSPECT_LIMITS.sourceChars])
    expect([strings(list('loads').items, 'path'), strings(list('loads').items, 'reason')]).toEqual([INSPECT_LIMITS.loadPathChars, INSPECT_LIMITS.reasonChars])
    expect(result?.fields['title']).toEqual({ kind: 'string', maxLength: INSPECT_LIMITS.titleChars })
    expect(result?.fields['text']).toEqual({ kind: 'string', maxLength: INSPECT_LIMITS.textChars })
    expect(result?.fields['screenshot']).toEqual({ kind: 'bytes', maxBytes: INSPECT_LIMITS.imageBytes })
    expect(integer(result?.fields['width']).max).toBe(INSPECT_LIMITS.imageSide)
    expect(integer(result?.fields['height']).max).toBe(INSPECT_LIMITS.imageSide)
  })

  it('leave the call a margin: the total an inspection takes is under the function\'s deadline by the margin', () => {
    expect(fn?.deadlineMs).toBeGreaterThanOrEqual(INSPECT_LIMITS.totalMs + INSPECT_LIMITS.marginMs)
  })

  it('accept the longest answer the rules make', () => {
    const full = {
      status: 'loaded', title: 't'.repeat(INSPECT_LIMITS.titleChars), omitted: 5, text: 'x'.repeat(INSPECT_LIMITS.textChars), textCut: true,
      errors: Array.from({ length: INSPECT_LIMITS.errors }, () => ({ message: 'm'.repeat(INSPECT_LIMITS.messageChars), source: 's'.repeat(INSPECT_LIMITS.sourceChars), line: 1_000_000_000 })),
      console: Array.from({ length: INSPECT_LIMITS.consoleLines }, () => ({ level: 'error', message: 'm'.repeat(INSPECT_LIMITS.messageChars), source: 's'.repeat(INSPECT_LIMITS.sourceChars), line: 1 })),
      loads: Array.from({ length: INSPECT_LIMITS.loads }, () => ({ path: 'p'.repeat(INSPECT_LIMITS.loadPathChars), reason: 'r'.repeat(INSPECT_LIMITS.reasonChars) })),
      screenshot: new Uint8Array(INSPECT_LIMITS.imageBytes), mediaType: 'image/jpeg', width: INSPECT_LIMITS.imageSide, height: INSPECT_LIMITS.imageSide, cut: true
    }
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', full).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'previewInspect', { ...full, screenshot: new Uint8Array(INSPECT_LIMITS.imageBytes + 1) }).ok).toBe(false)
  })
})
