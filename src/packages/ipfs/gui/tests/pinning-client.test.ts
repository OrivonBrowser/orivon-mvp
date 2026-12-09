import { describe, expect, it } from 'vitest'
import { createPinningClient, PINNING_USE_CODE } from '../pinning-client.js'
import type { PinningAnswer, PinningHandle } from '../pinning-client.js'
import { PINNING_NOT_ALLOWED, PINNING_NOT_USED, PINNING_SILENT } from '../words.js'

const VIEW = { set: true, host: 'api.pinata.cloud', persistent: true }
const NOT_SET = { set: false, persistent: false }

/** A `use` that records what it was asked for and hands `handle` (null: the browser gave none), and the arguments each function saw. */
function hostOf (handle: Partial<PinningHandle> | null, asked: string[] = []): { readonly use: (code: string) => Promise<PinningHandle | null>, readonly asked: string[] } {
  return { asked, use: async (code) => { asked.push(code); return handle as PinningHandle | null } }
}

describe('the package page setting the pinning service up', () => {
  it('asks the browser for the pinning code once, and reads the connection through the handle it is given', async () => {
    const host = hostOf({ view: async () => NOT_SET })
    const client = createPinningClient(host)
    expect(await client.view()).toEqual({ view: NOT_SET })
    expect(await client.view()).toEqual({ view: NOT_SET })
    expect(host.asked).toEqual([PINNING_USE_CODE])
    expect(PINNING_USE_CODE).toBe('PINNING_0_1')
  })

  it('hands the address, the gateway and the token to connect and nothing else, and answers the view the integration gave', async () => {
    const seen: unknown[] = []
    const answer: PinningAnswer = { ok: true, outcome: 'kept', view: VIEW }
    const client = createPinningClient(hostOf({ connect: async (input) => { seen.push(input); return answer } }))
    expect(await client.connect('https://api.pinata.cloud/psa', '', 'the-token')).toEqual({ ok: true, view: VIEW })
    expect(seen).toEqual([{ url: 'https://api.pinata.cloud/psa', gateway: '', token: 'the-token' }])
  })

  it('tells a refusal with the field it is about and its words', async () => {
    const refused: PinningAnswer = { ok: false, outcome: 'bad-token', field: 'token', reason: 'the service does not take this token' }
    const client = createPinningClient(hostOf({ connect: async () => refused, forget: async () => ({ ok: true, outcome: 'forgotten', view: NOT_SET }) }))
    expect(await client.connect('https://api.pinata.cloud/psa', '', 'wrong')).toEqual({ ok: false, field: 'token', reason: 'the service does not take this token' })
    expect(await client.forget()).toEqual({ ok: true, view: NOT_SET })
  })

  it('says the browser did not allow it when `use` gives no handle, and for a `use` that is refused, and never calls anything', async () => {
    for (const host of [hostOf(null), { use: async () => await Promise.reject(new Error('denied')) }]) {
      const client = createPinningClient(host)
      expect(await client.view()).toEqual({ problem: PINNING_NOT_ALLOWED })
      expect(await client.connect('https://a.example/psa', '', 't')).toEqual({ ok: false, field: 'service', reason: PINNING_NOT_ALLOWED })
      expect(await client.forget()).toEqual({ ok: false, field: 'service', reason: PINNING_NOT_ALLOWED })
    }
  })

  it('says the version of the package does not use pinning when the browser refuses the use as `denied`, apart from a grant the person did not give', async () => {
    const client = createPinningClient({ use: async () => await Promise.reject(Object.assign(new Error('this code is not one the integration declares'), { code: 'denied' })) })
    expect(await client.view()).toEqual({ problem: PINNING_NOT_USED })
    expect(await client.connect('https://a.example/psa', '', 't')).toEqual({ ok: false, field: 'service', reason: PINNING_NOT_USED })
    expect(await client.forget()).toEqual({ ok: false, field: 'service', reason: PINNING_NOT_USED })
    expect(PINNING_NOT_USED).not.toBe(PINNING_NOT_ALLOWED)
    expect(PINNING_NOT_USED).toMatch(/Update the package/)
    expect(PINNING_NOT_ALLOWED).toMatch(/Allow it/)
  })

  it('says the service could not be reached when a call fails, and carries no word of the call\'s own error or of the token', async () => {
    const boom = async (): Promise<never> => await Promise.reject(Object.assign(new Error('token the-token refused at https://x'), { code: 'unavailable' }))
    const client = createPinningClient(hostOf({ view: boom, connect: boom, forget: boom }))
    const results = [await client.view(), await client.connect('https://a.example/psa', '', 'the-token'), await client.forget()]
    expect(results).toEqual([{ problem: PINNING_SILENT }, { ok: false, field: 'service', reason: PINNING_SILENT }, { ok: false, field: 'service', reason: PINNING_SILENT }])
    expect(JSON.stringify(results)).not.toContain('the-token')
  })
})
