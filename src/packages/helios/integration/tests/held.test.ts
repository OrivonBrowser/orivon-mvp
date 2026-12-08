import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { HELD_VALUE, HELD_WORDS, choiceUnder, chainsOfText, heldChains, heldText } from '../held.js'
import { effectiveServers } from '../servers.js'
import type { ServerSettings } from '../servers.js'
import { DEFAULT_ENDPOINTS } from '../../../../main/verifier/endpoints.js'

const answering = (status: number, body?: unknown) => async (path: string): Promise<Pick<Response, 'status' | 'json'>> => {
  expect(path).toBe(OFFER_VALUES)
  return { status, json: async () => await Promise.resolve(body) }
}
const BOTH = new Set(['ethereum', 'gnosis'])

describe('the choice of servers a browser holds, as the page reads it', () => {
  it('holds the chains the host says, and none while the host says none', async () => {
    expect(await heldChains(answering(200, { values: { [HELD_VALUE]: heldText(['ethereum', 'gnosis']) } }))).toEqual(BOTH)
    expect(await heldChains(answering(200, { values: { [HELD_VALUE]: heldText(['gnosis']) } }))).toEqual(new Set(['gnosis']))
    expect(await heldChains(answering(200, { values: { [HELD_VALUE]: heldText([]) } }))).toEqual(new Set())
    expect(await heldChains(answering(200, { values: { 'another-text': 'on' } }))).toEqual(new Set())
  })

  it('holds none for a host that is lent no values, which answers 404', async () => {
    expect(await heldChains(answering(404))).toEqual(new Set())
  })

  it('holds every chain for anything it cannot read: a refusal, a failure, a body that is not the values, a text that is not chains', async () => {
    expect(await heldChains(answering(500))).toEqual(BOTH)
    expect(await heldChains(answering(403))).toEqual(BOTH)
    expect(await heldChains(answering(200, 'not the values'))).toEqual(BOTH)
    expect(await heldChains(answering(200, { values: ['a'] }))).toEqual(BOTH)
    expect(await heldChains(answering(200, null))).toEqual(BOTH)
    expect(await heldChains(answering(200, { values: { [HELD_VALUE]: 42 } }))).toEqual(BOTH)
    expect(await heldChains(answering(200, { values: { [HELD_VALUE]: 'ethereum bitcoin' } }))).toEqual(BOTH)
    expect(await heldChains(async () => { throw new Error('the host is gone') })).toEqual(BOTH)
    expect(await heldChains(async () => ({ status: 200, json: async () => { throw new Error('not JSON') } }))).toEqual(BOTH)
  })

  it('reads a text of chains whatever the spaces around them', () => {
    expect(chainsOfText('  gnosis   ethereum ')).toEqual(BOTH)
    expect(chainsOfText('')).toEqual(new Set())
  })

  it('names what the page says in place of saving', () => {
    expect(HELD_WORDS).toBe("This private window goes through Nym and asks Orivon's servers only: your own servers cannot be set here.")
  })
})

describe('the servers a client is started on', () => {
  const own: ServerSettings = { choice: 'custom', rpcs: 'https://rpc.example.com/KEY', beacon: 'https://beacon.example.com/KEY', pending: [] }

  it('asks the person\'s servers for a chain nothing holds', () => {
    expect(effectiveServers(choiceUnder(new Set(), 'ethereum', own), DEFAULT_ENDPOINTS).executionRpcs).toEqual(['https://rpc.example.com/KEY'])
  })

  it('asks Orivon\'s for a chain the browser holds, whatever the storage holds, and leaves the other chain alone', () => {
    const held = new Set(['gnosis' as const])
    expect(effectiveServers(choiceUnder(held, 'gnosis', own), DEFAULT_ENDPOINTS)).toMatchObject({ executionRpcs: DEFAULT_ENDPOINTS.executionRpcs, consensusRpc: DEFAULT_ENDPOINTS.consensusRpc, own: { execution: false, consensus: false } })
    expect(choiceUnder(held, 'ethereum', own)).toBe(own)
  })

  it('does not wait on an earlier choice that could not be carried when the browser holds the chain', () => {
    const waiting: ServerSettings = { choice: 'custom', rpcs: '', beacon: '', pending: ['execution'] }
    expect(() => effectiveServers(choiceUnder(new Set(['ethereum' as const]), 'ethereum', waiting), DEFAULT_ENDPOINTS)).not.toThrow()
  })
})
