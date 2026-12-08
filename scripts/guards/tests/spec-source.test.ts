import { describe, expect, it } from 'vitest'
import { findSuiteSwitches, findTests } from '../spec-source.mjs'

describe('findTests', () => {
  it('reads plain, gated, skipped and template-string titles with their modifiers and lines', () => {
    const source = [
      "it('plain', () => {})",
      "it.skipIf(!ORDINARY_BUILD)(",
      "  'gated',",
      '  async () => {}',
      ')',
      "test.skip('off', () => {})",
      'it(`tpl`, () => {})'
    ].join('\n')
    expect(findTests(source)).toEqual([
      { title: 'plain', modifiers: '', line: 1, dynamic: false },
      { title: 'gated', modifiers: '.skipIf(!ORDINARY_BUILD)', line: 3, dynamic: false },
      { title: 'off', modifiers: '.skip', line: 6, dynamic: false },
      { title: 'tpl', modifiers: '', line: 7, dynamic: false }
    ])
  })

  it('keeps a nested call inside a skipIf condition as one modifier', () => {
    expect(findTests("it.skipIf(!existsSync(join(a, 'b')))('x', () => {})")[0]?.modifiers).toBe(".skipIf(!existsSync(join(a, 'b')))")
  })

  it('does not count a call inside a comment or a string, or flags an interpolating title', () => {
    const source = [
      "// it('[app:a] in a line comment', () => {})",
      "/* it('[app:b] in a block comment', () => {}) */",
      "const text = \"it('[app:c] in a string', () => {})\"",
      "it('[app:d] real', () => {})",
      "it(`[app:e] ${x ? 'a' : 'b'} templated`, () => {})"
    ].join('\n')
    expect(findTests(source).map((t) => [t.title.slice(0, 9), t.dynamic])).toEqual([['[app:d] r', false], ['[app:e] $', true]])
  })

  it('finds a test after a regular expression that holds a quote or a backtick', () => {
    const source = [
      'const A = /#([A-Za-z0-9_-]{16})"$/',
      "const B = /it's|`/g",
      'const C = x.replace(/[/\'"`]/g, "")',
      'const D = a / b / c',
      "it('[app:after-regex] real', () => {})"
    ].join('\n')
    expect(findTests(source).map((t) => t.title)).toEqual(['[app:after-regex] real'])
  })

  it('finds a test after a template literal whose expression holds a quote, a backtick or a nested template', () => {
    const source = [
      "const A = `x://${'a'.repeat(70)}/`",
      "const B = `${'`'} and ${`inner ${'}'}`} done`",
      "const C = `it('[app:in-template] no', () => {})`",
      "it('[app:after-template] real', () => {})"
    ].join('\n')
    expect(findTests(source).map((t) => t.title)).toEqual(['[app:after-template] real'])
  })

  it('does not let an unterminated quote in one line hide the tests after it', () => {
    const source = ["const A = 'oops", "it('[app:next-line] real', () => {})"].join('\n')
    expect(findTests(source).map((t) => t.title)).toEqual(['[app:next-line] real'])
  })

  it('finds a suite-level switch', () => {
    expect(findSuiteSwitches("describe.skip('x', () => {})\ndescribe('y', () => {})")).toEqual(['describe.skip'])
  })
})
