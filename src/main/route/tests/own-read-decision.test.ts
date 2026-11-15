// The shell's own read of a name the verifier serves waits for its front's decision, so the read carries the secret that keeps the verifier from handing it to the shell.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asOwnRead } from '../../../loader/fetch/own-read.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { setOwnRequests } from '../own-requests.js'
import type { OwnRequests } from '../own-requests.js'
import { createOwnReadDecider, decideBeforeOwnFetch, decideBeforeOwnRead, setOwnReadDecider } from '../own-read-decision.js'
import { DEFAULT_SESSION, frontDeciding } from './own-read-decision.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing(); setOwnReadDecider(undefined); setOwnRequests(undefined) })

const marked = (url: string): boolean => Object.keys(asOwnRead(url)).length > 0

describe('the shell\'s own read of a name nobody has decided yet', () => {
  it('has the front decide the name first, and the read that follows carries the secret once it is content', async () => {
    const { gate, asked } = frontDeciding('content')
    expect(marked('https://kept.eth/a.json')).toBe(false)
    await createOwnReadDecider(gate, () => true, () => DEFAULT_SESSION)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual(['kept.eth'])
    expect(marked('https://kept.eth/a.json')).toBe(true)
  })

  it('is let go once a front answered an address, and the read that follows goes without the secret', async () => {
    const { gate, asked } = frontDeciding('address')
    await createOwnReadDecider(gate, () => true, () => DEFAULT_SESSION)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual(['kept.eth'])
    expect(marked('https://kept.eth/a.json')).toBe(false)
  })

  it('opens no connection for a name a front has decided already', async () => {
    const { gate, asked } = frontDeciding('content')
    NAME_ROUTER.record('kept.eth', 'content', undefined)
    await createOwnReadDecider(gate, () => true, () => DEFAULT_SESSION)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual([])
  })

  it.each([
    ['a host of the internet', 'https://example.com/a.json'],
    ['a plain http address', 'http://kept.eth/a.json'],
    ['a spelling no front decides', 'https://kept.eth./a.json']
  ])('is not waited for when it is %s', async (_what, url) => {
    const { gate, asked } = frontDeciding('content')
    await createOwnReadDecider(gate, () => true, () => DEFAULT_SESSION)({}, url)
    expect(asked).toEqual([])
  })

  it('is not waited for in a session no front files decisions for, which no decision would follow', async () => {
    const { gate, asked } = frontDeciding('content')
    await createOwnReadDecider(gate, () => false, () => DEFAULT_SESSION)({}, 'https://kept.eth/a.json')
    expect(asked).toEqual([])
  })

  it('goes on at once when no decider was set, as in a run with no fronts', async () => {
    await decideBeforeOwnRead({}, 'https://kept.eth/a.json')
    expect(marked('https://kept.eth/a.json')).toBe(false)
  })

  it('is decided through the decider that was set', async () => {
    const { gate } = frontDeciding('content')
    setOwnReadDecider(createOwnReadDecider(gate, () => true, () => DEFAULT_SESSION))
    await decideBeforeOwnRead({}, 'https://kept.eth/a.json')
    expect(marked('https://kept.eth/a.json')).toBe(true)
  })
})

describe('the session a read that names none is decided in', () => {
  it('is the default session, which is where a read with no session of its own leaves', async () => {
    const { gate, asked } = frontDeciding('content')
    const fronted = vi.fn(() => true)
    await createOwnReadDecider(gate, fronted, () => DEFAULT_SESSION)(undefined, 'https://kept.eth/a.json')
    expect(fronted).toHaveBeenCalledWith(DEFAULT_SESSION)
    expect(asked).toEqual(['kept.eth'])
  })
})

describe('the shell\'s own read about a website, which leaves where ownFetch sends it', () => {
  const PROFILE = { name: 'tunnel profile' }
  const SYSTEM = { name: 'system' }
  const url = 'https://kept.eth/orivon.json'
  const requests = (overrides: Partial<OwnRequests>): void => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel: async () => new Response(''), direct: async () => new Response(''), directSession: () => SYSTEM, ...overrides })
  }

  async function sessionDecidedIn (origin: string): Promise<{ readonly fronted: ReturnType<typeof vi.fn>, readonly asked: string[] }> {
    const { gate, asked } = frontDeciding('content')
    const fronted = vi.fn(() => true)
    setOwnReadDecider(createOwnReadDecider(gate, fronted, () => DEFAULT_SESSION))
    await decideBeforeOwnFetch(origin, url)
    return { fronted, asked }
  }

  it('is decided in the default session for a website on no tunnel of its own, with the routes not running at all', async () => {
    const { fronted, asked } = await sessionDecidedIn('https://kept.eth')
    expect(fronted).toHaveBeenCalledWith(DEFAULT_SESSION)
    expect(asked).toEqual(['kept.eth'])
    expect(marked(url)).toBe(true)
  })

  it('is decided in the default session while the whole browser is on the tunnel and the website is routed, since that session is the tunnel\'s', async () => {
    requests({ everywhere: () => true, isRouted: () => true })
    const { fronted } = await sessionDecidedIn('https://kept.eth')
    expect(fronted).toHaveBeenCalledWith(DEFAULT_SESSION)
  })

  it('is decided in the website\'s own tunnel profile when it has one, whatever the browser-wide setting says', async () => {
    requests({ siteSession: async () => PROFILE })
    const { fronted } = await sessionDecidedIn('https://kept.eth')
    expect(fronted).toHaveBeenCalledWith(PROFILE)
    expect(fronted).not.toHaveBeenCalledWith(DEFAULT_SESSION)
  })

  it('is decided in the session on the system\'s proxy for a website set to off while the whole browser is on the tunnel', async () => {
    requests({ everywhere: () => true, isRouted: () => false })
    const { fronted } = await sessionDecidedIn('https://kept.eth')
    expect(fronted).toHaveBeenCalledWith(SYSTEM)
  })

  it('is not waited for, and does not fail, when the website\'s route cannot be had: the read itself is refused', async () => {
    requests({ siteSession: async () => { throw new Error('the tunnel profile is not available') } })
    const { asked } = await sessionDecidedIn('https://kept.eth')
    expect(asked).toEqual([])
  })

  it('goes on at once when no decider was set', async () => {
    await decideBeforeOwnFetch('https://kept.eth', url)
    expect(marked(url)).toBe(false)
  })
})
