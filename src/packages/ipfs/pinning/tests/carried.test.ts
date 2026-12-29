import { describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import { memorySecrets, memoryStore } from '../../main/pinning/tests/pinning-rig.test-helpers.js'
import { takeCarried } from '../carried.js'
import type { CarriedDeps } from '../carried.js'
import { PINNING_CARRIED_SECRET } from '../declaration.js'
import { createPinningConnection } from '../pinning-connection.js'

const TOKEN = 'tk_live_8f3a91c2d7e04b65a1f0'
const RECORD = JSON.stringify({ v: 1, url: 'https://pins.example/psa', token: TOKEN })
const secrets = memorySecrets()
const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

const offerOf = async (record: string): Promise<{ values: Record<string, string>, files: [] }> => ({ values: { [PINNING_CARRIED_SECRET]: toBase64(await secrets.encrypt(new TextEncoder().encode(record))) }, files: [] })

function door (answer: { status: number, body?: unknown }): { fetch: CarriedDeps['fetch'], said: unknown[] } {
  const said: unknown[] = []
  return {
    said,
    fetch: async (input, init) => {
      if (input === OFFER_DONE) {
        said.push(JSON.parse(init?.body ?? 'null'))
        return { ok: true, status: 200, json: async () => ({}) }
      }
      expect(input).toBe(OFFER_INDEX)
      return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body }
    }
  }
}

describe('the connection an earlier version kept in the browser', () => {
  it('is taken in once from what the browser lends, kept as the page\'s own sealed connection, and said to be held', async () => {
    const store = memoryStore()
    const connection = createPinningConnection({ secrets, store })
    const { fetch, said } = door({ status: 200, body: await offerOf(RECORD) })
    expect(await takeCarried({ fetch, secrets, connection })).toBe('taken')
    expect(await connection.get()).toEqual({ url: 'https://pins.example/psa', token: TOKEN })
    expect(said).toEqual([{ ok: true, files: [] }])
    expect(store.value()).not.toContain(TOKEN)
  })

  it('is left with the browser, which keeps it, when it is not a record this build can use', async () => {
    const connection = createPinningConnection({ secrets, store: memoryStore() })
    const { fetch, said } = door({ status: 200, body: await offerOf('not a record') })
    expect(await takeCarried({ fetch, secrets, connection })).toBe('unusable')
    expect(await connection.get()).toBeUndefined()
    expect(said).toEqual([{ ok: false }])
  })

  it('is left with the browser when the page has no secret to open it with', async () => {
    const connection = createPinningConnection({ secrets: undefined, store: memoryStore() })
    const { fetch, said } = door({ status: 200, body: await offerOf(RECORD) })
    expect(await takeCarried({ fetch, secrets: undefined, connection })).toBe('unusable')
    expect(said).toEqual([{ ok: false }])
  })

  it('does not replace a connection the person set up here, and says what was offered is held', async () => {
    const connection = createPinningConnection({ secrets, store: memoryStore() })
    await connection.put({ url: 'https://other.example/psa', token: 'another-token-123456' })
    const { fetch, said } = door({ status: 200, body: await offerOf(RECORD) })
    expect(await takeCarried({ fetch, secrets, connection })).toBe('taken')
    expect((await connection.get())?.url).toBe('https://other.example/psa')
    expect(said).toEqual([{ ok: true, files: [] }])
  })

  it('is nothing when the browser offers none, and waits when it cannot lend yet', async () => {
    const connection = createPinningConnection({ secrets, store: memoryStore() })
    expect(await takeCarried({ ...door({ status: 404 }), secrets, connection })).toBe('none')
    expect(await takeCarried({ ...door({ status: 503, body: { state: 'not-ready' } }), secrets, connection })).toBe('waiting')
    expect(await takeCarried({ ...door({ status: 200, body: { values: {}, files: [] } }), secrets, connection })).toBe('none')
    expect(await takeCarried({ fetch: async () => { throw new Error('down') }, secrets, connection })).toBe('none')
  })
})
