// The identity seed a private session borrows from the profile that opened it (../seed-store.ts's `LentSeed`): read, never written. Each case is
// a way the profile's file could be changed or a seed could be made by the borrower, which must not happen.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LentSeed, SeedStore } from '../seed-store.js'
import type { SafeStorageLike } from '../seed-store.js'

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-lent-seed-'))
  path = join(dir, 'identity', 'seed.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

interface Counted extends SafeStorageLike {
  readonly encrypted: () => number
  readonly decrypted: () => number
}

/** A keyring whose encryption is a reversible tag; `reseal` makes it ask for the seed to be sealed anew at each read, as a rotated key does. */
function keyring (options: { reseal?: boolean, failDecrypts?: number } = {}): Counted {
  let encrypted = 0
  let decrypted = 0
  let failing = options.failDecrypts ?? 0
  return {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async (plain: string) => { encrypted += 1; return Buffer.from(`enc:${plain}`, 'utf8') },
    decryptStringAsync: async (buffer: Buffer) => {
      decrypted += 1
      if (failing > 0) { failing -= 1; throw new Error('the keyring is locked') }
      return { shouldReEncrypt: options.reseal === true, result: buffer.toString('utf8').slice(4) }
    },
    encrypted: () => encrypted,
    decrypted: () => decrypted
  }
}

/** A profile that has made its seed, and the bytes of its file. */
async function profileSeed (): Promise<{ seed: Uint8Array, file: string }> {
  const { seed } = await new SeedStore(path, keyring()).resolve()
  return { seed, file: readFileSync(path, 'utf8') }
}

describe('LentSeed', () => {
  it('reads the seed the profile sealed', async () => {
    const { seed } = await profileSeed()
    expect(await new LentSeed(path, keyring()).read()).toEqual(seed)
  })

  it('writes nothing: the file is the same bytes, no seal is made, and a keyring that asks for a re-seal is not obeyed', async () => {
    const { seed, file } = await profileSeed()
    const storage = keyring({ reseal: true })
    expect(await new LentSeed(path, storage).read()).toEqual(seed)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(storage.encrypted()).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe(file)
    expect(readdirSync(join(dir, 'identity'))).toEqual(['seed.json'])
  })

  it('makes no seed and no directory when the profile has no file: it reads undefined', async () => {
    const storage = keyring()
    expect(await new LentSeed(join(dir, 'nowhere', 'identity', 'seed.json'), storage).read()).toBeUndefined()
    expect(existsSync(join(dir, 'nowhere'))).toBe(false)
    expect(storage.encrypted()).toBe(0)
  })

  it('reads undefined for a file it cannot use and leaves it as it is', async () => {
    mkdirSync(join(dir, 'identity'))
    for (const text of ['not json', '{"version":2,"ciphertext":"AAAA"}', '{"version":1}', JSON.stringify({ version: 1, ciphertext: Buffer.from('enc:zz').toString('base64') })]) {
      writeFileSync(path, text)
      const storage = keyring()
      expect(await new LentSeed(path, storage).read()).toBeUndefined()
      expect(storage.encrypted()).toBe(0)
      expect(readFileSync(path, 'utf8')).toBe(text)
    }
  })

  it('logs what failed when the file cannot be read, never the file\'s path', async () => {
    mkdirSync(path, { recursive: true }) // something is at the path that readFileSync cannot read as a file
    expect(await new LentSeed(path, keyring()).read()).toBeUndefined()
    const logged = vi.mocked(console.error).mock.calls.map((args) => args.map((arg) => inspect(arg)).join(' ')).join('\n')
    expect(logged).toContain('could not be read')
    expect(logged).toContain('EISDIR')
    expect(logged).not.toContain(dir)
    expect(logged).not.toContain('seed.json')
  })

  it('keeps a success and asks the keyring once, however many ask at once', async () => {
    await profileSeed()
    const storage = keyring()
    const lent = new LentSeed(path, storage)
    const [first, second] = await Promise.all([lent.read(), lent.read()])
    expect(first).toEqual(second)
    await lent.read()
    expect(storage.decrypted()).toBe(1)
  })

  it('does not keep a failure: a keyring that was locked is asked again', async () => {
    const { seed } = await profileSeed()
    const lent = new LentSeed(path, keyring({ failDecrypts: 1 }))
    expect(await lent.read()).toBeUndefined()
    expect(await lent.read()).toEqual(seed)
  })
})
