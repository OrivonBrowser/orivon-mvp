// test:changed reads src/standards/ src/broker/policy/standard-code.ts
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { STANDARDS_PURE_FILES, checkStandardsArePure } from '../check-standards-pure.mjs'

/** A root holding every listed file as an empty module, with `overrides` (root-relative path to text) written over them; a `null` leaves the file out. */
function fixture (overrides: Record<string, string | null> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'orivon-standards-pure-'))
  for (const file of STANDARDS_PURE_FILES) {
    const body = overrides[file]
    if (body === null) continue
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), body ?? 'export {}\n')
  }
  return root
}

const FILE = 'src/standards/validate-module.ts'

describe('checkStandardsArePure', () => {
  it('passes the tree as it stands', () => {
    const real = checkStandardsArePure(process.cwd())
    expect(real).toEqual({ ok: true, offenders: [], missing: [] })
  })

  describe('what it must reject', () => {
    it.each([
      ['a package', "import { app } from 'electron'\nexport {}\n", 'electron'],
      ['a type-only package import', "import type { App } from 'electron'\nexport {}\n", 'electron'],
      ['a node builtin', "import { readFileSync } from 'node:fs'\nexport {}\n", 'node:fs'],
      ['a package re-export', "export type { App } from 'electron'\n", 'electron'],
      ['the broker, but for the standard code', "import { derive } from '../broker/policy/derive.js'\nexport {}\n", '../broker/policy/derive.js'],
      ['the loader', "import type { Fetch } from '../loader/fetch/budget.js'\nexport {}\n", '../loader/fetch/budget.js'],
      ['the main process', "import { app } from '../main/app.js'\nexport {}\n", '../main/app.js'],
      ['a file of src/standards/ that is not on the list, which reaches the broker', "import { riskOf } from './risk-table.js'\nexport {}\n", './risk-table.js'],
      ['a folder of src/standards/ that is not on the list', "import { SCHEME } from './schemes/index.js'\nexport {}\n", './schemes/index.js'],
      ['a multi-line import from outside', "import {\n  a,\n  b\n} from '../main/x.js'\nexport {}\n", '../main/x.js']
    ])('fails on %s', (_label, body, specifier) => {
      const result = checkStandardsArePure(fixture({ [FILE]: body }))
      expect(result.ok).toBe(false)
      expect(result.offenders).toEqual([`${FILE} names ${specifier}`])
    })

    it.each([
      ['a side-effect import', "import 'node:buffer'\nexport {}\n"],
      ['a dynamic import', "export const load = async () => await import('./floors.js')\n"],
      ['a require call', "const fs = require('node:fs')\nexport {}\n"]
    ])('fails on %s, a module named with no from clause', (_label, body) => {
      expect(checkStandardsArePure(fixture({ [FILE]: body })).offenders).toEqual([`${FILE} names a module without a from clause`])
    })

    it.each([
      ['a constructor parameter property', 'class Meter {\n  constructor (private readonly budget: number) {}\n}\nexport { Meter }\n', /parameter property/],
      ['a parameter property with a default', "class Refusal extends Error {\n  constructor (message: string, readonly tooBig = false) { super(message) }\n}\nexport { Refusal }\n", /parameter property/],
      ['an enum', 'export enum Kind { A, B }\n', /enum/],
      ['a namespace', 'export namespace Limits { export const MAX = 1 }\n', /namespace/],
      ['an import-equals require', "import fs = require('node:fs')\nexport {}\n", /import equals/]
    ])('fails on %s, syntax Node type stripping cannot run', (_label, body, why) => {
      const result = checkStandardsArePure(fixture({ [FILE]: body }))
      expect(result.ok).toBe(false)
      const stripping = result.offenders.filter((offender) => offender.startsWith(`${FILE} cannot be type-stripped by Node: `))
      expect(stripping).toHaveLength(1)
      expect(stripping[0]).toMatch(why)
    })

    it('fails on any import in the standard code file, which may import nothing', () => {
      const file = 'src/broker/policy/standard-code.ts'
      expect(checkStandardsArePure(fixture({ [file]: "import type { StandardModule } from '../../standards/module-format.js'\nexport {}\n" })).offenders)
        .toEqual([`${file} names ../../standards/module-format.js`])
    })

    it('reports every offender, not just the first, in a stable order', () => {
      const result = checkStandardsArePure(fixture({ [FILE]: "import 'electron'\nimport { a } from 'node:fs'\n", 'src/standards/registry.ts': "import { b } from '../main/b.js'\n" }))
      expect(result.offenders).toEqual([
        'src/standards/registry.ts names ../main/b.js',
        `${FILE} names a module without a from clause`,
        `${FILE} names node:fs`
      ])
    })

    it('fails when a listed file is gone, so a rename cannot take a file out of the guard unseen', () => {
      const result = checkStandardsArePure(fixture({ 'src/standards/meter.ts': null }))
      expect(result).toEqual({ ok: false, offenders: [], missing: ['src/standards/meter.ts'] })
    })
  })

  describe('what it must allow', () => {
    it.each([
      ['a sibling on the list', "import type { FunctionSpec } from './module-format.js'\nexport {}\n"],
      ['a value import of a sibling on the list', "import { SECTIONS } from './floors.js'\nexport {}\n"],
      ['the contracts', "import { USE_LIMITS } from '../contracts/index.js'\nexport {}\n"],
      ['the standard code', "import { parseStandardCode } from '../broker/policy/standard-code.js'\nexport {}\n"],
      ['an inline type import', "import { A, type B } from './module-format.js'\nexport {}\n"],
      ['a multi-line import of the list', "import {\n  FUNCTION_EFFECTS, KEY_KINDS, MODULE_FORMAT\n} from './module-format.js'\nexport {}\n"],
      ['a file of a folder on the list', "import { hasHidden } from './decoders/hidden-characters.js'\nexport {}\n"],
      ['prose about importing in a comment', "// import { app } from 'electron' would break the SDK\n/* require('node:fs') */\nexport {}\n"]
    ])('allows %s', (_label, body) => {
      expect(checkStandardsArePure(fixture({ [FILE]: body }))).toEqual({ ok: true, offenders: [], missing: [] })
    })

    it('allows what type stripping erases: annotations, interfaces, type-only imports, declared fields, generics and assertions', () => {
      const body = [
        "import type { StandardModule } from './module-format.js'",
        'export interface Shape<T> { readonly value: T }',
        'export type Pair = readonly [string, number]',
        'export class Meter<T extends object> {',
        '  private readonly budget: number',
        '  readonly #seen = new Set<T>()',
        '  constructor (budget: number) { this.budget = budget }',
        '  total (items: readonly T[]): number { return (items.length as number) + this.budget }',
        '}',
        'export const none = null as StandardModule | null',
        ''
      ].join('\n')
      expect(checkStandardsArePure(fixture({ [FILE]: body }))).toEqual({ ok: true, offenders: [], missing: [] })
    })

    it('allows the official index its JSON modules, and the files it re-exports', () => {
      const body = "import account from './account-0-1.json'\nimport { createStandardRegistry } from '../registry.js'\nimport type { StandardModule } from '../module-format.js'\nexport {}\n"
      expect(checkStandardsArePure(fixture({ 'src/standards/official/index.ts': body })).ok).toBe(true)
    })

    it('refuses a JSON file that is not of the official folder', () => {
      const result = checkStandardsArePure(fixture({ [FILE]: "import data from './data.json'\nexport {}\n" }))
      expect(result.offenders).toEqual([`${FILE} names ./data.json`])
    })
  })
})
