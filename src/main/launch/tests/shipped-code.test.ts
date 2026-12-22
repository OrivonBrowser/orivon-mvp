import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadShippedCode, makeShippedCode, removeShippedCode, shippedCodePaths } from '../shipped-code.js'

const require = createRequire(import.meta.url)
let folder = ''
const warn = vi.fn<(line: string) => void>()

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-shipped-code-')) })
afterEach(() => {
  vi.restoreAllMocks()
  warn.mockReset()
  rmSync(folder, { recursive: true, force: true })
})

function file (name: string, content: string): string {
  const path = join(folder, name)
  writeFileSync(path, content)
  return path
}

/** A bundle with its compiled form beside it, as a package holds them. */
function shipped (content: string, name = 'index.js'): string {
  const path = file(name, content)
  makeShippedCode(path)
  return path
}

const load = (path: string): any => loadShippedCode(path, warn)?.exports

const notUsed = (reason: string): string => `[orivon] shipped compiled code not used: ${reason}`

/** The `line:column` of the first frame of what `boom` throws. */
function thrownAt (exports: { boom: () => void }): string | undefined {
  try { exports.boom() } catch (error) { return /:(\d+:\d+)\)?$/m.exec((error as Error).stack ?? '')?.[1] }
  return undefined
}

describe('loadShippedCode', () => {
  it('runs the bundle with its data when both hashes match, as require would', () => {
    const path = shipped('"use strict"\nexports.where = [__filename, __dirname, this === module.exports, require("node:path").basename(__filename)]\n')
    expect(load(path).where).toEqual([path, folder, true, 'index.js'])
    expect(warn).not.toHaveBeenCalled()
  })

  it('refuses data of another source of the same length, which V8 would accept and run in place of it', () => {
    const path = shipped('exports.version = "old"\n')
    writeFileSync(path, 'exports.version = "new"\n')
    expect(load(path)).toBeUndefined()
    expect(warn.mock.calls).toEqual([[notUsed('it was made from another source')]])
    expect(require(path).version).toBe('new')
  })

  it('never gives damaged data to V8', () => {
    const path = shipped('exports.ran = true\n')
    const data = readFileSync(shippedCodePaths(path).data)
    data[data.length - 1] = (data[data.length - 1] as number) ^ 1
    writeFileSync(shippedCodePaths(path).data, data)
    const script = vi.spyOn(vm, 'Script')
    expect(load(path)).toBeUndefined()
    expect(script).not.toHaveBeenCalled()
    expect(warn.mock.calls).toEqual([[notUsed('its data is damaged')]])
  })

  it('falls back, having run nothing, when V8 refuses data its hashes vouch for', () => {
    const count = 'globalThis.shippedRuns = (globalThis.shippedRuns ?? 0) + 1\n'
    const path = shipped(count)
    const paths = shippedCodePaths(path)
    // A source of another length, with a hash that vouches for it: what V8 itself refuses. (Its own compilation
    // cache answers for a source this process has already compiled, so the source has to be a new one.)
    writeFileSync(path, `${count}\n`)
    const hashes = JSON.parse(readFileSync(paths.hashes, 'utf8')) as { data: string }
    writeFileSync(paths.hashes, JSON.stringify({ ...hashes, source: createHash('sha256').update(readFileSync(path)).digest('hex') }))
    expect(load(path)).toBeUndefined()
    expect((globalThis as { shippedRuns?: number }).shippedRuns).toBeUndefined()
    expect(warn.mock.calls).toEqual([[notUsed('V8 refused its data')]])
  })

  it('says one line for hashes that cannot be read', () => {
    const path = shipped('exports.ran = true\n')
    appendFileSync(shippedCodePaths(path).hashes, '}')
    expect(load(path)).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it.each(['data', 'hashes'] as const)('says nothing in a build with no %s file', (missing) => {
    const path = shipped('exports.ran = true\n')
    rmSync(shippedCodePaths(path)[missing])
    expect(load(path)).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })

  it('passes on what the bundle throws, having run it once and left it out of the cache', () => {
    const path = shipped('globalThis.shippedThrows = (globalThis.shippedThrows ?? 0) + 1\nthrow new Error("its own")\n')
    expect(() => load(path)).toThrow('its own')
    expect((globalThis as { shippedThrows?: number }).shippedThrows).toBe(1)
    expect(require.cache[path]).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })

  it('is in the module cache while it runs, so a file that requires it back meets the same exports', () => {
    file('chunk.js', 'module.exports = require("./index.js")\n')
    const path = shipped('exports.back = require("./chunk.js")\n')
    const exports = load(path)
    expect(exports.back).toBe(exports)
    expect(require(path)).toBe(exports)
  })

  it('resolves a relative import() and require from the bundle\'s own folder', async () => {
    file('beside.mjs', 'export default "imported"\n')
    file('beside.js', 'module.exports = "required"\n')
    const path = shipped('exports.both = async () => [(await import("./beside.mjs")).default, require("./beside.js")]\n')
    const emitted = vi.spyOn(process, 'emitWarning')
    await expect(load(path).both()).resolves.toEqual(['imported', 'required'])
    // Node's warning that the default loader is experimental is not printed: a package would print it at every start.
    expect(emitted.mock.calls.filter(([warning]) => String(warning).includes('USE_MAIN_CONTEXT_DEFAULT_LOADER'))).toEqual([])
  })

  it.each([
    ['its first line', 'exports.boom = () => { throw new Error("x") }\n'],
    ['a later line', '"use strict"\n\nexports.boom = () => { throw new Error("x") }\n']
  ])('names the line and column of a throw on %s as require does', (_which, content) => {
    const expected = thrownAt(require(file('plain.js', content)))
    expect(expected).toBeDefined()
    expect(thrownAt(load(shipped(content)))).toBe(expected)
  })
})

describe('makeShippedCode and removeShippedCode', () => {
  it('writes the data and the SHA-256 of the source and of the data, and removes both', () => {
    const path = file('index.js', 'exports.a = 1\n')
    const paths = shippedCodePaths(path)
    const size = makeShippedCode(path)
    const sha256 = (name: string): string => createHash('sha256').update(readFileSync(name)).digest('hex')
    expect(readFileSync(paths.data)).toHaveLength(size)
    expect(JSON.parse(readFileSync(paths.hashes, 'utf8'))).toEqual({ source: sha256(path), data: sha256(paths.data) })
    removeShippedCode(path)
    removeShippedCode(path)
    expect(load(path)).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
