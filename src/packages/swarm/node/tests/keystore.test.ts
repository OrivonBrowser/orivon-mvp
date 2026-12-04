import { describe, expect, it } from 'vitest'
import { newSecretKey, openKey as openWithNode, sealKey as sealWithNode } from '../../../../protocols/swarm-node/node-key.js'
import { createMemoryStore } from '../../integration/page-store.js'
import { addressOfKey, ensureKeystore, keptKeyFor, openKey, sealKey } from '../keystore.js'

const PASSWORD = 'ab'.repeat(24)
const OTHER = 'cd'.repeat(24)
const PATH = 'keys/swarm.key'
const textOf = async (store: ReturnType<typeof createMemoryStore>, path: string): Promise<string | undefined> => {
  const bytes = await store.get(path)
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes)
}

describe('the page\'s keystore', () => {
  it('is the format the browser\'s own reader and writer use: each opens what the other sealed, to the same key and address', async () => {
    const key = newSecretKey()
    const fromPage = await sealKey(key, PASSWORD)
    expect(Buffer.from((await openWithNode(fromPage, PASSWORD)) ?? []).toString('hex')).toBe(Buffer.from(key).toString('hex'))
    expect(JSON.parse(fromPage).address).toBe(addressOfKey(key).slice(2))
    const fromNode = await sealWithNode(key, PASSWORD)
    expect(Buffer.from((await openKey(fromNode, PASSWORD)) ?? []).toString('hex')).toBe(Buffer.from(key).toString('hex'))
  })

  it('does not open with another password, and refuses a file that is not a keystore this build writes', async () => {
    const sealed = await sealKey(newSecretKey(), PASSWORD)
    expect(await openKey(sealed, OTHER)).toBeUndefined()
    expect(await openKey('{}', PASSWORD)).toBeUndefined()
    expect(await openKey('not json', PASSWORD)).toBeUndefined()
    const asked = JSON.parse(sealed)
    asked.crypto.kdfparams.c = 2_000_000
    expect(await openKey(JSON.stringify(asked), PASSWORD)).toBeUndefined()
  })

  it('is made at the first start with a kept password, opened at the next with the same wallet, and holds no password', async () => {
    const store = createMemoryStore()
    const first = await ensureKeystore(store, PASSWORD)
    expect(first).toMatchObject({ outcome: 'made', setAside: false })
    expect(first.address).toMatch(/^0x[0-9a-f]{40}$/)
    const text = await textOf(store, PATH)
    expect(text).not.toContain(PASSWORD)
    expect(await store.keys()).toEqual([PATH])
    const second = await ensureKeystore(store, PASSWORD)
    expect(second).toEqual({ outcome: 'opened', setAside: false, address: first.address })
    expect(await textOf(store, PATH)).toBe(text)
  })

  it('sets a keystore the password does not open aside, keeps every copy, and makes a new one', async () => {
    const store = createMemoryStore()
    const old = await ensureKeystore(store, OTHER)
    const oldText = await textOf(store, PATH)
    const next = await ensureKeystore(store, PASSWORD)
    expect(next).toMatchObject({ outcome: 'made', setAside: true })
    expect(next.address).not.toBe(old.address)
    expect(await textOf(store, `${PATH}.unopened`)).toBe(oldText)
    const third = await ensureKeystore(store, 'ef'.repeat(24))
    expect(third.setAside).toBe(true)
    expect(await textOf(store, `${PATH}.unopened-2`)).toBeDefined()
    expect(await textOf(store, `${PATH}.unopened`)).toBe(oldText)
  })

  it('keeps nothing for a password that dies with the run, and starts this run only when the keystore cannot be made', async () => {
    const store = createMemoryStore()
    const run = { value: PASSWORD, kept: false }
    expect(await keptKeyFor(store, run)).toEqual({ secret: run })
    expect(await store.keys()).toEqual([])
    const failing = { ...store, put: async () => { throw new Error('the storage is full') } }
    expect(await keptKeyFor(failing, { value: PASSWORD, kept: true })).toEqual({ secret: { value: PASSWORD, kept: false } })
    expect(await keptKeyFor(store, { value: PASSWORD, kept: true })).toMatchObject({ secret: { kept: true }, address: expect.stringMatching(/^0x[0-9a-f]{40}$/) })
  })
})
