import { afterEach, describe, expect, it } from 'vitest'
import type { WebsiteScore } from '../../../contracts/index.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { callerOf, levelOfAddress } from '../catalogue-subsystem.js'

const CID_ADDRESS = `ipfs://bafy${'a'.repeat(50)}`

afterEach(() => { routeNothing() })

describe('the caller the score of a catalogue entry is looked up as', () => {
  it('is the https origin of a name, under whichever top-level domain a name resolver serves', () => {
    routeDomains('eth', 'fixturens')
    expect(callerOf('node.eth')).toBe('https://node.eth')
    expect(callerOf('node.fixturens')).toBe('https://node.fixturens')
    expect(callerOf('deep.node.fixturens')).toBe('https://deep.node.fixturens')
  })

  it('follows the resolvers the person has on: a domain no resolver serves any more is the address itself', () => {
    routeDomains('fixturens')
    expect(callerOf('node.fixturens')).toBe('https://node.fixturens')
    routeNothing()
    expect(callerOf('node.fixturens')).toBe('node.fixturens')
  })

  it('is the address itself for a name no resolver serves and for a content address', () => {
    routeDomains('fixturens')
    expect(callerOf('node.nobody')).toBe('node.nobody')
    expect(callerOf(CID_ADDRESS)).toBe(CID_ADDRESS)
  })
})

describe('the level of a catalogue entry', () => {
  function asked (answer: WebsiteScore) {
    const calls: Array<[string, string]> = []
    const ctx = { websiteScore: (caller: string, address: string): Promise<WebsiteScore> => { calls.push([caller, address]); return Promise.resolve(answer) } }
    return { ctx, calls }
  }

  it('is asked of the score lookup as the site, for a name under a top-level domain a resolver serves', async () => {
    routeDomains('fixturens')
    const { ctx, calls } = asked({ provider: 'Test provider', level: 3 })
    expect(await levelOfAddress(ctx, 'node.fixturens')).toBe(3)
    expect(calls).toEqual([['https://node.fixturens', 'node.fixturens']])
  })

  it('is asked as the content address itself for an entry at a content address', async () => {
    const { ctx, calls } = asked({ provider: 'Test provider', level: 2 })
    expect(await levelOfAddress(ctx, CID_ADDRESS)).toBe(2)
    expect(calls).toEqual([[CID_ADDRESS, CID_ADDRESS]])
  })

  it('is null when the provider rates it nowhere, and unsaid when no provider answers or none is on', async () => {
    expect(await levelOfAddress(asked({ provider: 'Test provider', level: null }).ctx, CID_ADDRESS)).toBeNull()
    expect(await levelOfAddress(asked({ provider: null, level: null }).ctx, CID_ADDRESS)).toBeUndefined()
    expect(await levelOfAddress({ websiteScore: undefined }, CID_ADDRESS)).toBeUndefined()
  })
})
