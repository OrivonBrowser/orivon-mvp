import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { HELD_KEY, HELD_VALUE, HELD_WORDS, choiceUnder, chainsOfText, heldAnswer, heldChains, heldText, keepHeld, readHeld } from '../held.js'
import { GNOSIS_SETTINGS_KEY, SETTINGS_KEY, effectiveServers } from '../servers.js'
import type { ServerSettings } from '../servers.js'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'

const answering = (status: number, body?: unknown) => async (path: string): Promise<Pick<Response, 'status' | 'json'>> => {
  expect(path).toBe(OFFER_VALUES)
  return { status, json: async () => await Promise.resolve(body) }
}
const BOTH = new Set(['ethereum', 'gnosis'])

describe('the choice of servers a browser holds, as the page reads it', () => {
  it('holds the chains the host says, and none while the host says none', async () => {
    expect(heldChains(await heldAnswer(answering(200, { values: { [HELD_VALUE]: heldText(['ethereum', 'gnosis']) } })))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, { values: { [HELD_VALUE]: heldText(['gnosis']) } })))).toEqual(new Set(['gnosis']))
    expect(heldChains(await heldAnswer(answering(200, { values: { [HELD_VALUE]: heldText([]) } })))).toEqual(new Set())
    expect(heldChains(await heldAnswer(answering(200, { values: { 'another-text': 'on' } })))).toEqual(new Set())
  })

  it('holds none for a host that is lent no values, which answers 404', async () => {
    expect(heldChains(await heldAnswer(answering(404)))).toEqual(new Set())
  })

  it('holds every chain for anything it cannot read: a refusal, a failure, a body that is not the values, a text that is not chains', async () => {
    expect(heldChains(await heldAnswer(answering(500)))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(403)))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, 'not the values')))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, { values: ['a'] })))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, null)))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, { values: { [HELD_VALUE]: 42 } })))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(answering(200, { values: { [HELD_VALUE]: 'ethereum bitcoin' } })))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(async () => { throw new Error('the host is gone') }))).toEqual(BOTH)
    expect(heldChains(await heldAnswer(async () => ({ status: 200, json: async () => { throw new Error('not JSON') } })))).toEqual(BOTH)
  })

  it('says nothing about the chains when the host cannot be read, so nothing kept is changed on it', async () => {
    expect(await heldAnswer(answering(500))).toBeUndefined()
    expect(await heldAnswer(answering(200, { values: { [HELD_VALUE]: 'ethereum bitcoin' } }))).toBeUndefined()
    expect(await heldAnswer(async () => { throw new Error('the host is gone') })).toBeUndefined()
    expect(await heldAnswer(answering(200, { values: { [HELD_VALUE]: heldText(['gnosis']) } }))).toEqual(new Set(['gnosis']))
  })

  it('reads a text of chains whatever the spaces around them', () => {
    expect(chainsOfText('  gnosis   ethereum ')).toEqual(BOTH)
    expect(chainsOfText('')).toEqual(new Set())
  })

  it('names what the page says in place of saving', () => {
    expect(HELD_WORDS).toBe("This private window goes through one tunnel and asks Orivon's servers only: your own servers cannot be set here.")
  })
})

describe('the servers a client is started on', () => {
  const own: ServerSettings = { choice: 'custom', rpcs: 'https://rpc.example.com/KEY', beacon: 'https://beacon.example.com/KEY', pending: [] }

  it('asks the person\'s servers for a chain nothing holds', () => {
    expect(effectiveServers(choiceUnder(new Set(), 'ethereum', own), ETHEREUM_ENDPOINTS).executionRpcs).toEqual(['https://rpc.example.com/KEY'])
  })

  it('asks Orivon\'s for a chain the browser holds, whatever the storage holds, and leaves the other chain alone', () => {
    const held = new Set(['gnosis' as const])
    expect(effectiveServers(choiceUnder(held, 'gnosis', own), ETHEREUM_ENDPOINTS)).toMatchObject({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, own: { execution: false, consensus: false } })
    expect(choiceUnder(held, 'ethereum', own)).toBe(own)
  })

  it('does not wait on an earlier choice that could not be carried when the browser holds the chain', () => {
    const waiting: ServerSettings = { choice: 'custom', rpcs: '', beacon: '', pending: ['execution'] }
    expect(() => effectiveServers(choiceUnder(new Set(['ethereum' as const]), 'ethereum', waiting), ETHEREUM_ENDPOINTS)).not.toThrow()
  })
})

describe('what the hidden page keeps for the package\'s page', () => {
  const storage = (start: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { readonly values: Map<string, string> } => {
    const values = new Map(Object.entries(start))
    return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) }, removeItem: (key) => { values.delete(key) } }
  }
  const choice = JSON.stringify({ choice: 'custom', rpcs: 'https://rpc.example.com/KEY', beacon: '', pending: [] })

  it('is read as none before the hidden page has said, and as the chains it said after', () => {
    const kept = storage()
    expect(readHeld(kept)).toEqual(new Set())
    keepHeld(kept, new Set(['gnosis', 'ethereum']))
    expect(kept.values.get(HELD_KEY)).toBe('ethereum gnosis')
    expect(readHeld(kept)).toEqual(BOTH)
    keepHeld(kept, new Set())
    expect(kept.values.get(HELD_KEY)).toBe('')
    expect(readHeld(kept)).toEqual(new Set())
  })

  it('takes away the choice kept for a held chain and leaves the other chain\'s alone', () => {
    const kept = storage({ [SETTINGS_KEY]: choice, [GNOSIS_SETTINGS_KEY]: choice })
    keepHeld(kept, new Set(['gnosis']))
    expect(kept.values.has(GNOSIS_SETTINGS_KEY)).toBe(false)
    expect(kept.values.get(SETTINGS_KEY)).toBe(choice)
  })

  it('reads a text that is not chains as every chain held, and a storage that refuses as none read', () => {
    expect(readHeld(storage({ [HELD_KEY]: 'ethereum bitcoin' }))).toEqual(BOTH)
    expect(readHeld({ getItem: () => { throw new Error('refused') } })).toEqual(new Set())
    expect(() => { keepHeld({ getItem: () => { throw new Error('refused') }, setItem: () => {}, removeItem: () => {} }, BOTH as ReadonlySet<'ethereum' | 'gnosis'>) }).not.toThrow()
  })
})
