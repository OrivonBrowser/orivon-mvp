import { parseAst } from 'vite'
import { describe, expect, it } from 'vitest'
import { STRICT_IN_PAGE, strictInPage } from '../bundles/strict-in-page-plugin.js'

function render (code: string): string | undefined {
  const hook = strictInPage().renderChunk as unknown as (this: { parse: typeof parseAst }, code: string) => { code: string } | null
  return hook.call({ parse: parseAst }, code)?.code
}

const isStrict = (fn: unknown): boolean => String(fn).includes("'use strict'")

describe('strictInPage', () => {
  it('turns the marker into the directive, in a function with plain parameters', () => {
    const out = render(`function install (a) {\n  '${STRICT_IN_PAGE}'\n  return this === undefined && a\n}`)
    const install = new Function(`${out ?? ''}\nreturn install`)() as (a: number) => unknown // eslint-disable-line no-new-func
    expect(isStrict(install)).toBe(true)
    expect(install(5)).toBe(5)
  })

  it('wraps a function with default parameters in a strict one that keeps its name and its answer', () => {
    const out = render(`function install (a, b = a + 1) {\n  '${STRICT_IN_PAGE}'\n  return [this === undefined, a, b]\n}`)
    const install = new Function(`${out ?? ''}\nreturn install`)() as (a: number, b?: number) => unknown // eslint-disable-line no-new-func
    expect(isStrict(install)).toBe(true)
    expect(install.name).toBe('install')
    expect(install(1)).toEqual([true, 1, 2])
    expect(install(1, 7)).toEqual([true, 1, 7])
  })

  it('leaves code with no marker alone', () => {
    expect(render('function other () {}')).toBeUndefined()
  })

  it('fails the build for a marker it cannot honour', () => {
    expect(() => render(`const x = '${STRICT_IN_PAGE}'`)).toThrow(STRICT_IN_PAGE)
    expect(() => render(`const f = (a = 1) => {\n  '${STRICT_IN_PAGE}'\n}`)).toThrow(STRICT_IN_PAGE)
  })
})
