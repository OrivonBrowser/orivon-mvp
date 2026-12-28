import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { ORIGIN, profile } from './support.js'

// The copy a set-aside keeps of grants.json is made by the one copier the stores share (`stored-file.ts`'s `writeCopy`), so its guarantees are theirs: a new file,
// forced to disk, read back, and taken away again when it cannot be proved.
const written = vi.hoisted(() => ({ calls: [] as Array<{ copy: string, bytes: string }>, failWith: undefined as Error | undefined }))

vi.mock('../stored-file.js', async (original) => {
  const real = await original<typeof import('../stored-file.js')>()
  return {
    ...real,
    writeCopy: (copy: string, bytes: Buffer): void => {
      written.calls.push({ copy, bytes: bytes.toString('utf8') })
      if (written.failWith !== undefined) throw written.failWith
      real.writeCopy(copy, bytes)
    }
  }
})

function storeWithKept (): { userData: string, store: GrantStore, text: string } {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  const text = JSON.stringify({ version: 1, grants: [{ principal: `integration:${ORIGIN}#price`, origin: ORIGIN, declarationId: 'price', type: 'teleport' }] })
  writeFileSync(join(userData, 'integrations', 'grants.json'), text)
  return { userData, store: new GrantStore(userData, { writable: true, log: () => {} }), text }
}

const copiesIn = (userData: string): string[] => readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))

describe('the copy of grants.json a set-aside keeps', () => {
  it('is written by the shared copier, under the name of the moment, with the bytes of the file', () => {
    written.calls.length = 0
    written.failWith = undefined
    const { userData, store, text } = storeWithKept()
    expect(store.setAsideKept(ORIGIN, 4242)).toEqual({ records: 1, copy: 'grants.set-aside-4242.json' })
    expect(written.calls).toEqual([{ copy: join(userData, 'integrations', 'grants.set-aside-4242.json'), bytes: text }])
    expect(readFileSync(join(userData, 'integrations', 'grants.set-aside-4242.json'), 'utf8')).toBe(text)
  })

  it('stops the set-aside when the shared copier cannot make it, and nothing is written over the file', () => {
    written.calls.length = 0
    written.failWith = new Error('the copy does not hold the bytes of the file')
    const { userData, store, text } = storeWithKept()
    expect(() => store.setAsideKept(ORIGIN, 4243)).toThrow(GrantStoreError)
    expect(() => store.setAsideKept(ORIGIN, 4243)).toThrow(/could not be copied, so nothing was set aside/)
    expect(copiesIn(userData)).toEqual([])
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toBe(text)
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    written.failWith = undefined
  })
})
