import { describe, expect, it, vi } from 'vitest'
import type { MappingState } from '../../../protocols/ipfs-node/reach.js'
import { NO_WAY_WORDS, createAnnouncer } from '../announcer.js'
import { NOT_NOW } from '../yes-sheet.js'
import { CID, CLEAN, OTHER, SITE, announces, callOf, finding, rejection, setup } from './announcer-rig.test-helpers.js'
import type { Setup } from './announcer-rig.test-helpers.js'

describe('the router\'s port as the way visitors reach this computer', () => {
  it('announces with only the port switch on and no relay named, and opens the port after the yes and before the node announces', async () => {
    const { announcer, events } = setup({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 3, bytes: 1200 })
    expect(events.slice(0, 5)).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
  })

  it('is unavailable, in words that name both ways, with neither a relay nor the port switch', async () => {
    const { announcer, events } = setup({ relay: false, port: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
    expect(NO_WAY_WORDS).toMatch(/Open a port/)
    expect(NO_WAY_WORDS).toMatch(/relay/)
    expect(events).toEqual([])
  })

  it('counts no port as a way when the browser was given no switch for it', async () => {
    const made = setup({ relay: false })
    const bare = createAnnouncer({ verifier: { verifierIpfsPins: async () => { throw new Error('unused') }, verifierIpfsPublish: async () => { throw new Error('unused') } }, check: async () => CLEAN, ask: async () => ({ response: NOT_NOW, checkboxChecked: false }), relaySet: () => false, stats: made.stats })
    expect(await rejection(bare.provide(callOf(), CID))).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
  })

  it('opens no port for a person who said Not now, for a folder the check holds back, or for one the site does not keep', async () => {
    const declined = setup({ port: true })
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(declined.events).not.toContain('open-port')
    const held = setup({ port: true })
    held.state.verdict = { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['a.txt'] }
    await held.announcer.provide(callOf(), CID)
    expect(held.events).not.toContain('open-port')
    const strange = setup({ port: true })
    await rejection(strange.announcer.provide(callOf(), OTHER))
    expect(strange.events).not.toContain('open-port')
  })

  it('opens no port when the call ends while the sheet is up', async () => {
    const { announcer, events, state } = setup({ port: true })
    const controller = new AbortController()
    state.holdSheet = Promise.resolve().then(() => { controller.abort() })
    await rejection(announcer.provide(callOf(SITE, controller.signal), CID))
    expect(events).not.toContain('open-port')
  })

  it('goes on to announce when opening the port fails: the node is asked and the call is not failed by it', async () => {
    const { announcer, state, events } = setup({ port: true })
    state.yesFails = true
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(events).toContain('node:provide')
  })

  it('opens the port for a name published for a folder not announced yet, and for no name of a folder already announced', async () => {
    const first = setup({ port: true })
    expect(await first.announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(first.events).toContain('open-port')
    const announced = setup({ port: true })
    announced.state.provided[SITE] = [{ cid: CID, announced: 1 }]
    await announced.announcer.namePublish(callOf(), 'site', CID)
    expect(announced.events).not.toContain('open-port')
  })

  it('tells the person on the sheet that visitors and the network see this computer\'s address, and how the folder is reached', async () => {
    const { announcer, asked } = setup({ relay: false, port: true })
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.detail).toContain("this computer's public internet address")
    expect(asked[0]?.detail).toMatch(/relay you name/)
    expect(asked[0]?.facts?.join('\n')).toContain('directly once your router opens a port for it')
  })

  it('tells the sheet the relay alone when no port is opened', async () => {
    const { announcer, asked } = setup({ port: false })
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.facts?.join('\n')).toContain('through the relay you set')
    expect(asked[0]?.facts?.join('\n')).not.toContain('router opens a port')
  })
})

describe('published: who can open the sites', () => {
  const reachOf = async (options: Parameters<typeof setup>[0], change: (state: Setup['state']) => void = () => {}): Promise<Record<string, unknown>> => {
    const made = setup(options)
    change(made.state)
    return await made.announcer.published(callOf()) as unknown as Record<string, unknown>
  }

  it('says direct when peers reach the computer and no relay is named', async () => {
    expect(await reachOf({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })).toMatchObject({ relay: 'none', reachable: true, reach: 'direct' })
  })

  it('says relay when peers reach it only through the relay the person named', async () => {
    expect(await reachOf({ relay: true, port: true, mapping: { state: 'none' } })).toMatchObject({ relay: 'set', reachable: true, reach: 'relay' })
  })

  it('says direct when a port is mapped, whichever path the check took, because the address is exposed', async () => {
    expect(await reachOf({ relay: true, port: true, mapping: { state: 'mapped', port: 51_234 } })).toMatchObject({ reach: 'direct' })
  })

  it.each([
    [{ state: 'none' } as MappingState, 'no-port-mapping'],
    [{ state: 'not-public' } as MappingState, 'router-not-public'],
    [{ state: 'mapped', port: 51_234 } as MappingState, 'blocked']
  ])('says unreachable, with the reason, when peers cannot reach it and the router said %j', async (mapping, reason) => {
    expect(await reachOf({ relay: false, port: true, mapping }, (state) => { state.reachable = false })).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason, sites: expect.any(Array) as unknown })
  })

  it('says checking until the node has run long enough, and never a reason before', async () => {
    const answer = await reachOf({ relay: false, port: true, mapping: { state: 'searching' } }, (state) => { state.reachable = false; state.settled = false })
    expect(answer).toMatchObject({ reach: 'checking' })
    expect(answer).not.toHaveProperty('reason')
  })

  it('says tunnel for a node that follows the tunnel with no relay, without waiting', async () => {
    expect(await reachOf({ relay: false, port: true, mapping: { state: 'off' } }, (state) => { state.reachable = false; state.settled = false; state.tunnel = true })).toMatchObject({ reach: 'unreachable', reason: 'tunnel' })
  })

  it('says off, with no reason, while announcing is switched off', async () => {
    const answer = await reachOf({ announcing: false, port: true })
    expect(answer).toMatchObject({ reach: 'off', relay: 'none' })
    expect(answer).not.toHaveProperty('reason')
  })

  it('says unreachable at once, never checking, when there is no way at all and nothing was asked of the router', async () => {
    expect(await reachOf({ relay: false, port: false }, (state) => { state.settled = false })).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
  })

  describe('through a hole punched in the router', () => {
    const punched = { relay: false, port: true, mapping: { state: 'none' } } as const

    it('says punch when the node says its hole is ready, whatever the router said before', async () => {
      for (const mapping of [{ state: 'none' }, { state: 'not-public' }, { state: 'searching' }] as const) {
        expect(await reachOf({ ...punched, mapping }, (state) => { state.punch = 'ready' }), mapping.state).toMatchObject({ relay: 'none', reachable: true, reach: 'punch' })
      }
    })

    it('says unreachable with the node\'s own reason when it finds the router maps each peer apart, or no public relay to introduce it', async () => {
      expect(await reachOf(punched, (state) => { state.punch = 'symmetric-nat'; state.reachable = false })).toMatchObject({ reach: 'unreachable', reason: 'symmetric-nat' })
      expect(await reachOf(punched, (state) => { state.punch = 'no-public-relay'; state.reachable = false })).toMatchObject({ reach: 'unreachable', reason: 'no-public-relay' })
    })

    it('says the node\'s verdict at once, and not a reason of the router, before the node has run as long as an answer about being dialled takes', async () => {
      const answer = await reachOf(punched, (state) => { state.punch = 'symmetric-nat'; state.reachable = false; state.settled = false })
      expect(answer).toMatchObject({ reach: 'unreachable', reason: 'symmetric-nat' })
    })

    it('says checking while the node is still looking for relays, with no reason', async () => {
      const answer = await reachOf(punched, (state) => { state.punch = 'checking'; state.reachable = false })
      expect(answer).toMatchObject({ reach: 'checking' })
      expect(answer).not.toHaveProperty('reason')
    })

    it('says relay when only the relay the person named reaches it, and the punch is not ready', async () => {
      expect(await reachOf({ ...punched, relay: true }, (state) => { state.punch = 'symmetric-nat' })).toMatchObject({ relay: 'set', reach: 'relay' })
    })

    it('follows the node from a verdict to ready and back in the same run, with no restart', async () => {
      const made = setup({ ...punched })
      made.state.reachable = false
      const reads: unknown[] = []
      for (const punch of ['no-public-relay', 'ready', 'no-public-relay', 'ready'] as const) {
        made.state.punch = punch
        made.state.reachable = punch === 'ready'
        reads.push(((await made.announcer.published(callOf())) as unknown as Record<string, unknown>)['reach'])
      }
      expect(reads).toEqual(['unreachable', 'punch', 'unreachable', 'punch'])
    })

    it('reads a node that gives no punch word as before', async () => {
      expect(await reachOf(punched, (state) => { state.reachable = false })).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
    })

    it.each(['symmetric-nat', 'no-public-relay'] as const)('tells the browser the node said %s, whoever asked and whatever the answer reads, and still answers what the node said', async (punch) => {
      const made = setup({ ...punched })
      made.state.punch = punch
      made.state.reachable = false
      expect(await made.announcer.published(callOf())).toMatchObject({ reach: 'unreachable', reason: punch })
      expect(made.state.fallBacks).toEqual([punch])
      const named = setup({ ...punched, relay: true })
      named.state.punch = punch
      expect(await named.announcer.published(callOf())).toMatchObject({ reach: 'relay' })
      expect(named.state.fallBacks).toEqual([punch])
    })

    it('tells the browser nothing for any other word of the node, or for none, or when it reads nothing of the node', async () => {
      for (const punch of ['ready', 'checking', 'off', undefined] as const) {
        const made = setup({ ...punched })
        made.state.punch = punch
        await made.announcer.published(callOf())
        expect(made.state.fallBacks, String(punch)).toEqual([])
      }
      const off = setup({ ...punched, announcing: false })
      off.state.punch = 'symmetric-nat'
      await off.announcer.published(callOf())
      expect(off.state.fallBacks).toEqual([])
    })

    it('answers as ever when the browser cannot send the node back, or throws', async () => {
      const made = setup({ ...punched })
      made.state.punch = 'symmetric-nat'
      made.state.reachable = false
      expect(await made.announcer.published(callOf())).toMatchObject({ reach: 'unreachable', reason: 'symmetric-nat' })
      const throwing = setup({ ...punched })
      throwing.state.punch = 'symmetric-nat'
      throwing.state.reachable = false
      throwing.state.fallThrows = true
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        expect(await throwing.announcer.published(callOf())).toMatchObject({ reach: 'unreachable', reason: 'symmetric-nat' })
        expect(logged).toHaveBeenCalledOnce()
      } finally {
        logged.mockRestore()
      }
      expect(throwing.state.fallBacks).toEqual(['symmetric-nat'])
    })

    it('writes for the report how the node was started and why it fell back from punching', async () => {
      const made = setup({ ...punched })
      made.state.punch = 'symmetric-nat'
      made.state.fallsBack = true
      made.state.fellBack = 'symmetric-nat'
      made.state.via = 'port'
      await made.announcer.published(callOf())
      expect(made.stats.reading().reach).toEqual({ portOpening: true, mapping: 'none', via: 'port', fellBack: 'symmetric-nat', reach: 'unreachable', reason: 'symmetric-nat' })
    })

    it('writes what it found for the report, with how the node was started to be reached', async () => {
      const made = setup({ ...punched })
      made.state.punch = 'ready'
      made.state.via = 'punch'
      await made.announcer.published(callOf())
      expect(made.stats.reading().reach).toEqual({ portOpening: true, mapping: 'none', via: 'punch', fellBack: 'none', reach: 'punch', reason: 'none' })
      expect(made.lines).toContain('[ipfs-announce] reach: punch')
    })
  })

  it('writes the reach it found for the report, by fixed words', async () => {
    const made = setup({ relay: false, port: true, mapping: { state: 'none' } })
    made.state.reachable = false
    await made.announcer.published(callOf())
    expect(made.stats.reading().reach).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(made.lines).toContain('[ipfs-announce] reach: unreachable (no-port-mapping)')
  })
})

describe('telling the person that visitors cannot open the site', () => {
  const settle = async (): Promise<void> => { await vi.waitFor(() => { /* the watch runs outside the call */ }, { timeout: 50 }); await new Promise((resolve) => setTimeout(resolve, 20)) }

  it('shows one sheet with the reason and the options once the node has settled and visitors still cannot reach it', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    await announcer.provide(callOf(), CID)
    await settle()
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
    expect(asked[1]?.kind).toBe('notice')
    expect(asked[1]?.message).toContain('Your router does not offer automatic port opening')
    expect(asked[1]?.detail).toContain('Forward TCP port 51234 to this computer')
  })

  it('tells each reason once in a run, however many sites are announced', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    state.pins[SITE] = [CID, OTHER]
    await announcer.provide(callOf(), CID)
    await settle()
    await announcer.provide(callOf(), OTHER)
    await settle()
    expect(asked.filter((spec) => spec.title === 'Visitors cannot open this site now')).toHaveLength(1)
  })

  it('shows nothing when peers can reach the computer', async () => {
    const { announcer, asked } = setup({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })
    await announcer.provide(callOf(), CID)
    await settle()
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?'])
  })

  it('waits for the node to settle before it says anything', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    state.settled = false
    await announcer.provide(callOf(), CID)
    await settle()
    // The stand-in sleep settles the node: the sheet is shown after a wait, not before it.
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
  })

  it('says nothing and records nothing while the node cannot say what it announces', async () => {
    const { announcer, asked, state, stats } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    state.providedFails = true
    await announcer.provide(callOf(), CID)
    await settle()
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?'])
    expect(stats.reading().reach).toMatchObject({ reach: 'unknown' })
  })

  describe('when the hole is not punched', () => {
    const punched = { relay: false, port: true, mapping: { state: 'none' } } as const

    it.each([
      ['symmetric-nat', 'Your router gives each computer it talks to a different port'],
      ['no-public-relay', 'No public relay answered']
    ] as const)('shows one sheet with the node\'s verdict %s once the node has settled, and it offers a relay the person can name', async (punch, words) => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      state.punch = punch
      await announcer.provide(callOf(), CID)
      await settle()
      expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
      expect(asked[1]?.message).toContain(words)
      expect(asked[1]?.detail).toMatch(/Name a relay in Settings under Web3/)
      expect(asked[1]?.detail).not.toContain('Forward TCP port')
    })

    it.each([
      ['symmetric-nat', 'Your router gives each computer it talks to a different port'],
      ['no-public-relay', 'No public relay answered']
    ] as const)('sends the node back to listening for %s and shows the sheet once it listens and is still not reached, with the port to forward by hand', async (punch, words) => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      state.punch = punch
      state.via = 'punch'
      state.fallsBack = true
      state.onSleep = () => { state.punch = undefined; state.via = 'port' }
      await announcer.provide(callOf(), CID)
      await settle()
      expect(state.fallBacks).toEqual([punch])
      expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
      expect(asked[1]?.message).toContain(words)
      const steps = (asked[1]?.detail ?? '').split('\n').filter((line) => /^\d\. /.test(line))
      expect(steps).toHaveLength(5)
      expect(steps[1]).toMatch(/^2\. Name a relay/)
      expect(steps[2]).toBe('3. Forward TCP port 51234 to this computer, by hand, in your router')
      expect(steps[3]).toMatch(/^4\. Use IPv6/)
    })

    it('shows nothing when the node, listening again, is reached through a port the person forwarded by hand', async () => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      state.punch = 'symmetric-nat'
      state.fallsBack = true
      state.onSleep = () => { state.punch = undefined; state.reachable = true }
      await announcer.provide(callOf(), CID)
      await settle()
      expect(state.fallBacks).toEqual(['symmetric-nat'])
      expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?'])
    })

    it('shows the sheet of a hole that could not be punched, without the steps that need a port, when the browser does not send the node back', async () => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      state.punch = 'symmetric-nat'
      state.via = 'punch'
      await announcer.provide(callOf(), CID)
      await settle()
      expect(state.fallBacks).toEqual(['symmetric-nat'])
      expect((asked[1]?.detail ?? '').split('\n').filter((line) => /^\d\. /.test(line))).toHaveLength(3)
    })

    it('keeps looking while the node is still checking, and tells the person when its verdict comes', async () => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      state.punch = 'checking'
      state.onSleep = () => { state.punch = 'symmetric-nat' }
      await announcer.provide(callOf(), CID)
      await settle()
      expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
      expect(asked[1]?.message).toContain('Your router gives each computer it talks to a different port')
    })

    it('stops looking when the hole is ready, and tells the person nothing', async () => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = true
      state.punch = 'ready'
      await announcer.provide(callOf(), CID)
      await settle()
      expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?'])
      expect(state.settled).toBe(true)
    })

    it('tells each verdict once, and tells the other when the node changes its mind', async () => {
      const { announcer, asked, state } = setup(punched)
      state.reachable = false
      for (const punch of ['no-public-relay', 'symmetric-nat', 'no-public-relay'] as const) {
        state.punch = punch
        await announcer.provide(callOf(), CID)
        await settle()
        await announcer.unprovide(callOf(), CID)
      }
      expect(asked.filter((spec) => spec.title === 'Visitors cannot open this site now').map((spec) => spec.message?.slice(0, 20))).toEqual(['No public relay answ', 'Your router gives ea'])
    })
  })

  it('answers the announce itself before the sheet about visitors, which is shown afterwards', async () => {
    const made = setup({ relay: false, port: true, mapping: { state: 'none' } })
    made.state.reachable = false
    expect(await made.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
  })
})
