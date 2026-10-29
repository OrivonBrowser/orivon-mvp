import { describe, expect, it } from 'vitest'
import { gluePathOf, outputFolderOf } from '../component-files.js'

describe('where a component\'s jco output sits', () => {
  it.each([
    ['/logic/calc.wasm', '/logic/calc.p2/', '/logic/calc.p2/calc.js'],
    ['logic/calc.wasm', 'logic/calc.p2/', 'logic/calc.p2/calc.js'],
    ['calc.wasm', 'calc.p2/', 'calc.p2/calc.js'],
    ['/a/b/c/node-v1.wasm', '/a/b/c/node-v1.p2/', '/a/b/c/node-v1.p2/node-v1.js']
  ])('puts %s beside %s with its glue at %s', (module, folder, glue) => {
    expect(outputFolderOf(module)).toBe(folder)
    expect(gluePathOf(module)).toBe(glue)
  })
})
