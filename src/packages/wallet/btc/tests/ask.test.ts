import { describe, expect, it } from 'vitest'
import { createBtcAsk } from '../ask.js'
import { FROM } from '../money/tests/rig.js'

const ask = createBtcAsk({ getTransaction: async () => null })
const run = async (name: string, args: readonly number[], again: boolean): Promise<unknown> => await ask({ name, args } as never, FROM as never, [], {}, again)

describe('what the Bitcoin Crypto answers when a key it needs is missing', () => {
  it('asks for it the first time, and says the Account gave none when it is called again without it', async () => {
    expect(await run('legKey', [0], false)).toMatchObject({ kind: 'keys' })
    expect(await run('legKey', [0], true)).toEqual({ ok: false, reason: 'unavailable', words: 'the Account gave no key for this address' })
  })
})
