import { afterAll, describe, expect, it } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { checkVectorModules, REQUIRED_MODULES } from '../vectors.mjs'
import { keccak256, keccak256Hex } from '../vectors/keccak.mjs'

/** A module that verifies `rows` rows against a floor of `minimum`, and fails nothing. */
const moduleSource = (minimum: number, rows: number, extra = ''): string =>
  `${extra}\nexport const MINIMUM = ${minimum}\nexport function verify () { return { failures: [], rows: ${rows}, summary: 'ok' } }\n`

const made: string[] = []

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** A scratch directory standing in for scripts/guards/vectors/. */
function vectorsDir (files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-vectors-'))
  made.push(dir)
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  return dir
}

const failuresOf = async (files: Record<string, string>, required: ReadonlyArray<readonly [string, number]>): Promise<string[]> =>
  (await checkVectorModules({ dir: vectorsDir(files), required })).failures

describe('required modules', () => {
  it('fails when a required module is deleted', async () => {
    const failures = await failuresOf({ 'other-vectors.mjs': moduleSource(1, 5) }, [['key-vectors.mjs', 3]])
    expect(failures.join('\n')).toMatch(/key-vectors\.mjs.*(missing|absent|not found)/i)
  })

  it('fails when a required module is renamed, though the directory still holds a module', async () => {
    const failures = await failuresOf({ 'keys-vectors.mjs': moduleSource(1, 5) }, [['key-vectors.mjs', 3]])
    expect(failures.join('\n')).toMatch(/key-vectors\.mjs/)
  })

  it('passes when every required module is there and meets its floor', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(3, 5) }, [['key-vectors.mjs', 3]])
    expect(failures).toEqual([])
  })

  it('runs a module the list does not name, under its own floor', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(1, 5), 'new-vectors.mjs': moduleSource(9, 2) }, [['key-vectors.mjs', 1]])
    expect(failures.join('\n')).toMatch(/new-vectors\.mjs.*2.*9/s)
  })

  it('keeps every required floor a positive whole number', () => {
    for (const [name, floor] of REQUIRED_MODULES) expect(Number.isInteger(floor) && floor > 0, name).toBe(true)
  })
})

describe('per-module minimum counts', () => {
  it('fails a module that verified fewer rows than the list says, whatever its own floor', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(1, 3) }, [['key-vectors.mjs', 5]])
    expect(failures.join('\n')).toMatch(/key-vectors\.mjs.*3.*5/s)
  })

  it('fails a module that verified fewer rows than its own floor, when the list is lower', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(10, 6) }, [['key-vectors.mjs', 2]])
    expect(failures.join('\n')).toMatch(/key-vectors\.mjs.*6.*10/s)
  })

  it('fails a module that verified nothing', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(0, 0) }, [['key-vectors.mjs', 1]])
    expect(failures.length).toBeGreaterThan(0)
  })

  it('fails a module with no floor of its own, or with no verify function', async () => {
    const noFloor = await failuresOf({ 'a-vectors.mjs': 'export function verify () { return { failures: [], rows: 9 } }' }, [])
    expect(noFloor.join('\n')).toMatch(/a-vectors\.mjs.*MINIMUM/)
    const noVerify = await failuresOf({ 'b-vectors.mjs': 'export const MINIMUM = 1' }, [])
    expect(noVerify.join('\n')).toMatch(/b-vectors\.mjs.*verify/)
  })

  it('carries a module\'s own failures into the report', async () => {
    const failures = await failuresOf({
      'a-vectors.mjs': 'export const MINIMUM = 1\nexport function verify () { return { failures: [\'row 4 does not match\'], rows: 9 } }'
    }, [])
    expect(failures.join('\n')).toContain('row 4 does not match')
  })

  it('fails a module that throws', async () => {
    const failures = await failuresOf({ 'a-vectors.mjs': 'export const MINIMUM = 1\nexport function verify () { throw new Error(\'boom\') }' }, [])
    expect(failures.join('\n')).toMatch(/a-vectors\.mjs.*boom/s)
  })
})

describe('what a module may import', () => {
  const imports: ReadonlyArray<readonly [string, string]> = [
    ['a package', 'import { secp256k1 } from \'@noble/curves/secp256k1\''],
    ['a bare builtin', 'import { createHash } from \'crypto\''],
    ['the code under test', 'import { derivePublicKey } from \'../../src/packages/coin-lib/keys/hd.ts\''],
    ['a parent folder', 'import { x } from \'../vectors.mjs\''],
    ['a side-effect import', 'import \'@noble/curves/secp256k1\''],
    ['a re-export', 'export { secp256k1 } from \'@noble/curves/secp256k1\''],
    ['a dynamic import of a package', 'await import(\'@noble/curves/secp256k1\')'],
    ['a dynamic import of a computed name', 'const name = \'@noble/\' + \'curves\'; await import(name)'],
    ['require', 'const x = require(\'@noble/curves\')'],
    ['createRequire', 'import { createRequire } from \'node:module\'; const r = createRequire(import.meta.url)']
  ]

  for (const [name, line] of imports) {
    it(`fails ${name}`, async () => {
      const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(1, 5, line) }, [['key-vectors.mjs', 1]])
      expect(failures.join('\n'), line).toMatch(/key-vectors\.mjs.*(import|independent)/is)
    })
  }

  it('passes node:* and a sibling', async () => {
    const failures = await failuresOf({
      'key-vectors.mjs': moduleSource(1, 5, 'import { createHash } from \'node:crypto\'\nimport { two } from \'./helper.mjs\''),
      'helper.mjs': 'export const two = 2'
    }, [['key-vectors.mjs', 1]])
    expect(failures).toEqual([])
  })

  it('fails a sibling that imports a package', async () => {
    const failures = await failuresOf({
      'key-vectors.mjs': moduleSource(1, 5, 'import { two } from \'./helper.mjs\''),
      'helper.mjs': 'import { secp256k1 } from \'@noble/curves/secp256k1\'\nexport const two = 2'
    }, [['key-vectors.mjs', 1]])
    expect(failures.join('\n')).toMatch(/helper\.mjs/)
  })

  it('fails a .ts or .cjs sibling, which the scan cannot read', async () => {
    for (const ext of ['ts', 'cjs', 'mts']) {
      const failures = await failuresOf({
        'key-vectors.mjs': moduleSource(1, 5, `import { two } from './helper.${ext}'`),
        [`helper.${ext}`]: 'import { secp256k1 } from \'@noble/curves/secp256k1\'\nexport const two = 2'
      }, [['key-vectors.mjs', 1]])
      expect(failures.join('\n'), ext).toMatch(/helper\.\w+.*cannot read/)
    }
  })

  it('reads a nested module against its own folder', async () => {
    const failures = await failuresOf({
      'key-vectors.mjs': moduleSource(1, 5, 'import { two } from \'./sub/a.mjs\''),
      'sub/a.mjs': 'import { two } from \'./b.mjs\'\nexport { two }',
      'sub/b.mjs': 'import { secp256k1 } from \'@noble/curves/secp256k1\'\nexport const two = 2'
    }, [['key-vectors.mjs', 1]])
    expect(failures.join('\n')).toMatch(/sub\/b\.mjs/)
  })

  it('fails a sibling that does not exist', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(1, 5, 'import { two } from \'./gone.mjs\'') }, [['key-vectors.mjs', 1]])
    expect(failures.join('\n')).toMatch(/gone\.mjs/)
  })

  it('fails a ./ path that climbs out of the folder', async () => {
    const failures = await failuresOf({ 'key-vectors.mjs': moduleSource(1, 5, 'import { x } from \'./../vectors.mjs\'') }, [['key-vectors.mjs', 1]])
    expect(failures.join('\n')).toMatch(/key-vectors\.mjs/)
  })
})

describe('keccak.mjs', () => {
  it('gives keccak-256, not sha3-256, of the empty message', () => {
    expect(keccak256Hex('')).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
    expect(keccak256Hex('')).not.toBe(createHash('sha3-256').update('').digest('hex'))
    expect(createHash('sha3-256').update('').digest('hex')).toBe('a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a')
  })

  it('gives the published digest of "abc"', () => {
    expect(keccak256Hex('abc')).toBe('4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45')
  })

  it('agrees with a second implementation at every length across the rate of 136 bytes', () => {
    const data = randomBytes(700)
    for (let length = 0; length <= 700; length += length < 300 ? 1 : 37) {
      const message = data.subarray(0, length)
      expect(keccak256Hex(message), `length ${String(length)}`).toBe(Buffer.from(keccak_256(message)).toString('hex'))
    }
  })

  it('takes text as UTF-8 and returns 32 bytes', () => {
    expect(keccak256Hex('é')).toBe(keccak256Hex(Buffer.from([0xc3, 0xa9])))
    expect(keccak256('abc')).toHaveLength(32)
  })
})
