// test:changed reads electron.vite.config.ts
import { runInNewContext } from 'node:vm'
import { parseAst } from 'rollup/parseAst'
import { describe, expect, it } from 'vitest'
import config from '../../../electron.vite.config.js'
import { asciiOutput, asciiSource } from '../bundles/ascii-output-plugin.js'

const escaped = (code: string): string => asciiSource(code, (source) => parseAst(source), 'out.js')

/** Runs `code`, escapes it, runs it again: the text must be ASCII and `result` the same. */
function same (code: string): string {
  const out = escaped(code)
  expect(out).toMatch(/^[\u0000-\u007f]*$/u)
  const run = (source: string): unknown => JSON.parse(JSON.stringify(runInNewContext(`${source}\nresult`)))
  expect(run(out)).toEqual(run(code))
  expect(out.split('\n').length).toBeGreaterThanOrEqual(code.split('\n').length)
  return out
}

describe('the ASCII output step', () => {
  it('escapes strings and templates, a backslash before the character included', () => {
    same('const n = 1\nconst result = ["Open\u2026", \'\u201cq\u201d \u{1f600}\', `${n} \u00d7 \\\u00e9`, "\\\\\u00e9", "\\\u00e9", "a\u2028b", "a\\\u2028b"]')
  })

  it('escapes a regular expression with and without the u and v flags', () => {
    same('const all = [/[\u200e-\u200f]/g, /^\u{1f600}+$/, /^[\u{1f600}]$/u, /^[\u{1f600}]$/v, /\\\u00e9/]\nconst result = all.map((r) => ["\u{1f600}", "\u200e", "\u00e9", "\u{1f600}\u{1f600}"].map((s) => s.search(r)))')
  })

  it('escapes names', () => {
    same('const \u00e9 = 1, \u{20000} = 2\nconst o = { \u00e9, \u{20000} }\nclass C { #\u00e9 = o.\u00e9 + o.\u{20000}; get v () { return this.#\u00e9 } }\nconst result = new C().v')
  })

  it('replaces a character in a comment or between words without ending or starting anything', () => {
    const out = same('// a \u2192 b *\u2215\n/* \u2026 */\nconst\u00a0result = 1 // x\u2028result\n')
    expect(out).toContain('// a ? b')
  })

  it('refuses a tagged template it would change, and leaves an ASCII one alone', () => {
    expect(() => escaped('String.raw`\u2026`')).toThrow(/out\.js.*tagged template/u)
    expect(escaped('String.raw`\\n`; "\u2026"')).toBe('String.raw`\\n`; "\\u2026"')
  })

  it('rewrites a chunk whose only such character is above U+FFFF, and fails the build when one is left', () => {
    const plugin = asciiOutput() as unknown as {
      generateBundle: { handler: (this: unknown, options: unknown, bundle: unknown) => void }
      writeBundle: (this: unknown, options: unknown, bundle: unknown) => void
    }
    const context = { parse: parseAst, error: (message: string) => { throw new Error(message) } }
    const chunk = { type: 'chunk', fileName: 'out.js', code: 'const result = "\u{1f600}"' }
    expect(() => { plugin.writeBundle.call(context, {}, { chunk }) }).toThrow(/out\.js has a character outside ASCII/u)
    plugin.generateBundle.handler.call(context, {}, { chunk })
    expect(chunk.code).toBe('const result = "\\ud83d\\ude00"')
    expect(() => { plugin.writeBundle.call(context, {}, { chunk }) }).not.toThrow()
  })

  it('runs in all three builds', () => {
    for (const build of [config.main, config.preload, config.renderer]) {
      const names = (build?.plugins ?? []).flat().map((plugin) => (plugin as { name?: string }).name)
      expect(names).toContain('orivon:ascii-output')
    }
  })
})
