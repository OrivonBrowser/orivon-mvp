import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createServer } from 'vite'
import { PLATE_TINTS } from '../../../../trust/mark-values.js'
import { DEFAULT_MARKS } from '../../../../trust/provider-marks.js'
import { MARK_LABELS } from '../../../../trust/web3-mark.js'

const RENDERER = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const SHARED = join(RENDERER, 'pages/shared/web3-marks.css')
const marksText = readFileSync(SHARED, 'utf8')

interface Rule { selector: string, declarations: Map<string, string> }

/** Every innermost `selector { declarations }` block of a stylesheet, whatever at-rule it sits in. */
function rulesOf (css: string): Rule[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@import[^;]*;/g, '')
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] as string).trim(),
    declarations: new Map((match[2] as string).split(';').map((part) => part.split(/:(.*)/s)).filter((pair) => (pair[0] ?? '').trim() !== '').map((pair) => [(pair[0] as string).trim(), (pair[1] ?? '').trim()]))
  }))
}

function stylesheets (): string[] {
  return (readdirSync(RENDERER, { recursive: true }) as string[]).filter((name) => name.endsWith('.css')).map((name) => join(RENDERER, name)).sort()
}

/** The stylesheets a sheet pulls in with `@import`, followed to any depth, itself first. */
function reach (file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const match of readFileSync(file, 'utf8').matchAll(/@import\s+'([^']+)'/g)) {
    const target = resolve(dirname(file), match[1] as string)
    if (existsSync(target)) reach(target, seen)
  }
  return seen
}

describe('the shared mark stylesheet', () => {
  it('imports as plain text: no @import and no url(), so a document with none of an entry\'s sheets can carry it', async () => {
    expect(marksText.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/@import|url\(/)
    const server = await createServer({ root: RENDERER, logLevel: 'silent', server: { middlewareMode: true } })
    try {
      const result = await server.transformRequest('/pages/shared/web3-marks.css?raw')
      expect(result?.code).toBe(`export default ${JSON.stringify(marksText)}`)
    } finally {
      await server.close()
    }
  })

  it('declares the four level colours and the shield rule of each level', () => {
    const shared = rulesOf(marksText)
    expect([...shared.flatMap((rule) => [...rule.declarations.keys()])].filter((name) => /^--wlevel[1-4]$/.test(name)).sort()).toEqual(['--wlevel1', '--wlevel2', '--wlevel3', '--wlevel4'])
    for (const level of [1, 2, 3, 4]) {
      const rule = shared.find((candidate) => candidate.selector === `.web3-shield[data-level='${String(level)}']`)
      expect(rule?.declarations.get('color')).toBe(`var(--wlevel${String(level)})`)
    }
  })

  it('draws every mark the vocabulary names from --tone and --ink alone', () => {
    const shared = rulesOf(marksText)
    for (const label of Object.values(MARK_LABELS)) {
      const rule = shared.find((candidate) => candidate.selector === `.web3-mark[data-mark='${label}']`)
      expect([label, rule?.declarations.has('--tone'), rule?.declarations.has('--ink')]).toEqual([label, true, true])
    }
    const base = shared.find((candidate) => candidate.selector === '.web3-mark')
    expect(base?.declarations.get('color')).toBe('var(--ink)')
    expect(base?.declarations.get('background')).toContain('var(--tone)')
  })

  it('draws the three graded marks in the look provider-marks.ts names as Orivon\'s own', () => {
    const shared = rulesOf(marksText)
    const dark = rulesOf(marksText.slice(marksText.indexOf('@media (prefers-color-scheme: dark)')))
    for (const look of Object.values(DEFAULT_MARKS)) {
      const selector = `.web3-mark[data-mark='${look.label}']`
      expect([look.label, shared.find((rule) => rule.selector === selector)?.declarations.get('--tone')]).toEqual([look.label, look.tone])
      expect([look.label, shared.find((rule) => rule.selector === selector)?.declarations.get('--ink')]).toEqual([look.label, look.ink.light])
      expect([look.label, dark.find((rule) => rule.selector === selector)?.declarations.get('--ink')]).toEqual([look.label, look.ink.dark])
    }
  })

  it('draws the plate at the tints a provider\'s ink is checked at: the one at rest, and the one under the pointer', () => {
    const shared = rulesOf(marksText)
    const tintOf = (selector: string): number | undefined => {
      const found = /color-mix\(in srgb, var\(--tone\) (\d+)%, transparent\)/.exec(shared.find((rule) => rule.selector === selector)?.declarations.get('background') ?? '')?.[1]
      return found === undefined ? undefined : Number(found) / 100
    }
    expect([tintOf('.web3-mark'), tintOf('button.web3-mark:hover')]).toEqual([...PLATE_TINTS])
  })

  it('is imported by every entry that draws a shield or a mark', () => {
    const entries = [
      join(RENDERER, 'style.css'),
      join(RENDERER, 'site-info/style.css'),
      join(RENDERER, 'overlay/style.css'),
      join(RENDERER, 'newtab/style.css'),
      ...readdirSync(join(RENDERER, 'pages'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(RENDERER, 'pages', entry.name, 'style.css')).filter(existsSync)
    ]
    expect(entries.length).toBeGreaterThan(12)
    expect(entries.filter((entry) => !reach(entry).has(SHARED)).map((entry) => relative(RENDERER, entry))).toEqual([])
  })
})

describe('every other stylesheet under src/renderer', () => {
  const others = stylesheets().filter((file) => file !== SHARED)
  const PLACEMENT = /^(display|vertical-align|order|align-self|justify-self|flex-shrink|margin(-[a-z]+)*)$/

  it('declares no level colour and no shield colour by level', () => {
    expect(others.length).toBeGreaterThan(40)
    const offenders = others.flatMap((file) => rulesOf(readFileSync(file, 'utf8')).flatMap((rule) => [
      ...[...rule.declarations.keys()].filter((name) => /^--wlevel[1-4]$/.test(name)).map((name) => `${name} in ${rule.selector}`),
      ...(/\.web3-shield[^,]*\[data-level\s*=/.test(rule.selector) ? [`shield by level: ${rule.selector}`] : [])
    ].map((what) => `${relative(RENDERER, file)}: ${what}`)))
    expect(offenders).toEqual([])
  })

  it('styles a mark only by where it sits, never by how it looks', () => {
    const offenders = others.flatMap((file) => rulesOf(readFileSync(file, 'utf8')).flatMap((rule) => {
      if (!/web3-mark/.test(rule.selector)) return []
      const look = [...rule.declarations.keys()].filter((name) => !PLACEMENT.test(name))
      const states = /data-mark|data-warned|::|:hover|:focus/.test(rule.selector) ? ['state or part of the mark'] : []
      return [...look, ...states].map((what) => `${relative(RENDERER, file)}: ${rule.selector} { ${what} }`)
    }))
    expect(offenders).toEqual([])
  })
})
